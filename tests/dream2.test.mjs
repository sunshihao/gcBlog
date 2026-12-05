/**
 * Dream2.0 Plus 版面还原验收 — docs/style-restore-dream2.md §4 — bead blog-4oa.
 *
 * Two layers:
 *
 * 1. Default build (`apps/blog/dist`, built by gate.sh step 3a from the seed
 *    data): every route answers, and the home/post/archives/categories/tags
 *    markup is asserted against the eight §4 acceptance bullets — banner,
 *    notice (when configured), cover + small cards, pagination, breadcrumb,
 *    meta row, cover, copyright, prev/next, related, comments, timeline,
 *    grids, sidebar order/sticky/drawer, visual tokens, budgets, a11y.
 *
 * 2. Fixture rebuild (needs the admin up): the seed theme has an empty
 *    `index_notice`, a single-page home and no covers, so the config-driven
 *    branches cannot be seen in the default output. The last test saves the
 *    theme, configures a notice + a non-default widget order + a default
 *    cover, adds enough published posts to force pagination, rebuilds into a
 *    throw-away `--outDir`, asserts those branches, and restores the theme
 *    and the seed post count in `finally`.
 *
 * Env: SITE_BASE_URL, DIST_DIR, BLOG_API_URL, ADMIN_BASE_URL, ADMIN_PASSWORD.
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { jsonRequest, login, request } from './helpers.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SITE = (process.env.SITE_BASE_URL ?? 'http://127.0.0.1:4321').replace(/\/+$/, '')
const DIST = path.resolve(process.env.DIST_DIR ?? path.join(ROOT, 'apps/blog/dist'))

// The card language and tokens are prescribed by docs/style-restore-dream2.md.
const TOKENS = {
  darkBg: '#080c28',
  darkSurface: /rgba\(40,\s*44,\s*52,\s*\.6\)/,
  darkBorder: '#414243',
  darkShadow: /1px 1px 3px 1px #1b1b1b/i,
  lightSurface: /rgba\(255,\s*255,\s*255,\s*\.94\)/,
  lightBorder: '#ebeef5',
  radiusCard: /--radius-card:\s*8px/,
}

const BLOG_RUNTIME_DEPS = [
  '@astrojs/rss',
  '@gascity/shared',
  'astro',
  'highlight.js',
  'marked',
  'marked-highlight',
]

async function get(pathname) {
  const res = await fetch(`${SITE}${pathname}`)
  return { res, text: await res.text() }
}

function readDist(relative) {
  return fs.readFileSync(path.join(DIST, relative), 'utf8')
}

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, files)
    else files.push(full)
  }
  return files
}

/** All CSS the site ships: emitted .css files plus any inlined <style> blocks. */
function distCss() {
  const parts = []
  for (const file of walk(DIST)) {
    if (file.endsWith('.css')) {
      parts.push(fs.readFileSync(file, 'utf8'))
      continue
    }
    if (!file.endsWith('.html')) continue
    const html = fs.readFileSync(file, 'utf8')
    for (const match of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) parts.push(match[1])
  }
  return parts.join('\n')
}

/**
 * Slice one element out of the HTML: starts at `startMarker` and returns up to
 * the matching close tag of `tagName` (depth-aware, so nested divs/uls do not
 * cut the slice short). Empty when the marker is absent.
 */
function section(html, startMarker, tagName) {
  const from = html.indexOf(startMarker)
  if (from === -1) return ''
  const openRe = new RegExp(`<${tagName}\\b`, 'gi')
  const closeRe = new RegExp(`</${tagName}>`, 'gi')
  let depth = 0
  let index = from
  while (index < html.length) {
    openRe.lastIndex = index
    closeRe.lastIndex = index
    const open = openRe.exec(html)
    const close = closeRe.exec(html)
    if (!close) return html.slice(from)
    if (open && open.index < close.index) {
      depth += 1
      index = open.index + 1
    } else {
      depth -= 1
      index = close.index + `</${tagName}>`.length
      if (depth === 0) return html.slice(from, index)
    }
  }
  return html.slice(from)
}

/** Rendered sidebar widget ids, in DOM order. */
function widgetOrder(html) {
  const aside = section(html, '<aside class="site-sidebar', 'aside')
  return [...aside.matchAll(/id="widget-(profile|categories|tags|recent|random|notice)"/g)].map(
    (match) => match[1],
  )
}

function assertHeadingOrder(html, label) {
  const levels = [...html.matchAll(/<h([1-6])\b/g)].map((match) => Number(match[1]))
  assert.ok(levels.length > 0, `${label}: expected headings`)
  assert.equal(levels[0], 1, `${label}: the page must start with a single h1`)
  assert.equal(levels.filter((level) => level === 1).length, 1, `${label}: exactly one h1`)
  for (let index = 1; index < levels.length; index += 1) {
    assert.ok(
      levels[index] - levels[index - 1] <= 1,
      `${label}: heading level jumps from h${levels[index - 1]} to h${levels[index]}`,
    )
  }
}

async function themeValues() {
  const { res, data } = await jsonRequest('/api/theme')
  assert.equal(res.status, 200, 'GET /api/theme must answer')
  return data.values
}

async function buildFixture(outDir) {
  execFileSync(
    'npm',
    ['run', 'build', '-w', 'apps/blog', '--', '--outDir', outDir],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        BLOG_API_URL: process.env.ADMIN_BASE_URL ?? 'http://127.0.0.1:3000',
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 300_000,
    },
  )
  assert.ok(fs.existsSync(path.join(outDir, 'index.html')), 'fixture build output missing')
}

// ---------------------------------------------------------------------------
// 1. Routes (docs/style-restore-dream2.md §4: every page must pass)
// ---------------------------------------------------------------------------

test('dream2: every route renders (home, post, archives, taxonomy, about, search, 404)', async () => {
  const routes = [
    '/',
    '/posts/hello-remix-3/',
    '/posts/sqlite-is-enough/',
    '/posts/markdown-longform-guide/',
    '/archives',
    '/page/1/',
    '/categories/',
    '/categories/remix/',
    '/tags/',
    '/tags/remix/',
    '/about',
    '/search',
  ]

  for (const route of routes) {
    const { res, text } = await get(route)
    assert.equal(res.status, 200, `${route} should return 200`)
    assert.match(res.headers.get('content-type') ?? '', /text\/html/, `${route}: HTML`)
    assert.match(text, /<html[^>]*lang="zh-CN"/, `${route}: lang`)
  }

  const direct = await get('/404')
  assert.equal(direct.res.status, 200, '/404 is a real page')
  assert.match(direct.text, /这一页不见了/)

  const missing = await get('/definitely-not-a-page')
  assert.equal(missing.res.status, 404, 'unknown routes must be 404')
  assert.match(missing.text, /这一页不见了/)
})

// ---------------------------------------------------------------------------
// 2. §4.1 Home: banner → notice → cover card + small cards → pagination
// ---------------------------------------------------------------------------

test('dream2 home: banner, cover card, small cards and card meta from seed data', async () => {
  const { res, text } = await get('/')
  assert.equal(res.status, 200)
  const theme = await themeValues()

  // Banner: full-bleed hero with the site title, subtitle, socials and the
  // scroll hint. The seed theme has no hero image, so the built-in artwork
  // carries the background.
  const banner = section(text, '<section class="home-hero banner', 'section')
  assert.ok(banner, 'home must open with the banner section')
  assert.match(banner, /aria-labelledby="hero-title"/)
  assert.match(banner, new RegExp(`id="hero-title">${theme.site_title}<`), 'banner title')
  assert.match(banner, new RegExp(`banner-info-desc">${theme.site_subtitle}<`), 'banner subtitle')
  assert.match(banner, /class="banner-info-social"[^>]*aria-label="社交链接"/, 'social links')
  assert.match(banner, /class="banner-social banner-social--rss" href="\/rss\.xml"/, 'RSS social')
  assert.match(banner, /class="home-hero__scroll banner-slide" href="#latest"/, 'scroll arrow')
  assert.match(banner, /class="home-hero__art"/, 'built-in hero artwork')
  assert.match(text, /id="hero-title"/)

  // Notice bar: config-gated (SPEC §6.4). Empty seed config → no empty bar.
  if (String(theme.index_notice ?? '').trim() === '') {
    assert.ok(!text.includes('data-index-notice'), 'no notice bar without index_notice config')
  } else {
    assert.match(text, /class="index-notice" data-index-notice/, 'notice bar')
    assert.match(text, /data-notice-close/, 'notice dismiss button')
  }

  // Cards: first item is the big cover card, the rest are left-thumb small
  // cards; all carry category, date, views and excerpt. Counts come from the
  // live API (the build read the same DB state) so a stray fixture does not
  // make the structure assertion flaky.
  const published = await jsonRequest('/api/posts?status=published&limit=10')
  const total = published.data.total
  const totalPages = Math.max(1, Math.ceil(total / 10))
  const list = section(text, '<ul class="post-list post-list--home">', 'ul')
  assert.ok(list, 'home feed list')
  const items = list.split('<li class="post-list__item">').slice(1)
  assert.equal(items.length, Math.min(10, total), 'page 1 card count')
  assert.match(items[0], /class="card post-item post-item--cover card-cover"/, 'first card is cover')
  for (const item of items.slice(1)) {
    assert.match(item, /class="card post-item post-item--small card-small/, 'rest are small cards')
  }

  // First card = newest post (2026-11-28), cover, category badge, excerpt, meta.
  assert.match(items[0], /href="\/posts\/markdown-longform-guide"/, 'cover card links the newest post')
  assert.match(items[0], /class="details__excerpt"/, 'cover card excerpt')
  assert.match(items[0], /<time datetime="2026-11-28/, 'cover card date')
  assert.match(items[0], /次?阅读/, 'cover card view count')
  assert.match(items[0], /分钟阅读/, 'cover card reading time')
  assert.match(items[0], /class="category">\s*<a href="\/categories\/remix"/, 'cover card category badge')

  const smallCards = items.slice(1).join('\n')
  assert.match(smallCards, /class="post-item__featured">精选/, 'featured badge survives the restore')
  assert.match(smallCards, /class="category-chip post-item__category" href="\/categories\//, 'small card category chip')
  assert.match(smallCards, /<time datetime="2026-11-/, 'small card date')
  assert.match(smallCards, /class="main-content post-item__excerpt"/, 'small card excerpt')

  // Pagination: the seed is a single page; the meta line and /page/1 prove
  // the paginated route stays wired (the >1 page markup is asserted on the
  // fixture build in the last test).
  assert.match(
    text,
    new RegExp(`class="section-heading__meta">\\s*${total} 篇 · 第 1 / ${totalPages} 页`),
    'page counter',
  )
  if (totalPages === 1) {
    assert.ok(!text.includes('class="pagination"'), 'no pagination markup for a single page')
  }

  // Tag cloud remains part of the home page.
  const cloud = section(text, '<section class="tag-cloud"', 'section')
  assert.match(cloud, /href="\/tags\/remix"[^>]*>Remix<span class="tag-pill__count">3</, 'tag cloud counts')
})

// ---------------------------------------------------------------------------
// 3. §4.2 Post detail: breadcrumb → title → meta → body → copyright → nav
// ---------------------------------------------------------------------------

test('dream2 post: breadcrumb, meta row, anchors, copyright, prev/next, related, comments', async () => {
  const hello = (await get('/posts/hello-remix-3/')).text

  const breadcrumb = section(hello, '<nav class="breadcrumb"', 'nav')
  assert.ok(breadcrumb, 'breadcrumb nav')
  assert.match(breadcrumb, /aria-label="面包屑"/)
  assert.match(breadcrumb, /<a href="\/">首页<\/a>/, 'breadcrumb root')
  assert.match(breadcrumb, /<a href="\/categories\/remix">Remix<\/a>/, 'breadcrumb category')
  assert.match(breadcrumb, /class="breadcrumb__current" aria-current="page">你好，Remix 3</, 'breadcrumb current')

  assert.match(hello, /<h1 class="article-title">你好，Remix 3<\/h1>/, 'title')

  const meta = section(hello, '<div class="article-meta">', 'div')
  assert.ok(meta, 'meta row')
  assert.match(meta, /article-meta__author[\s\S]*?>Gas City Blog</, 'author')
  assert.match(meta, /<time datetime="2026-11-02/, 'publish date')
  assert.match(meta, /字</, 'word count')
  assert.match(meta, /次浏览</, 'view count')
  assert.match(meta, /分钟阅读</, 'reading time')
  assert.match(meta, /class="article-meta__category" href="\/categories\/remix">Remix</, 'category')

  // Body + heading anchors.
  assert.match(hello, /<div class="prose">/, 'rendered markdown body')
  assert.match(hello, /class="heading-anchor"/, 'headings keep their anchors')

  // Copyright block: author, link, license, note.
  const copyright = section(hello, '<aside class="copyright"', 'aside')
  assert.ok(copyright, 'copyright block')
  assert.match(copyright, /class="copyright-title">你好，Remix 3</)
  assert.match(copyright, /class="copyright-link" href="http:\/\/localhost:4321\/posts\/hello-remix-3"/)
  assert.match(copyright, /作者/)
  assert.match(copyright, /许可[\s\S]*?CC BY-NC-SA 4\.0/, 'license')
  assert.match(copyright, /本文作者：Gas City Blog，转载请注明出处。/, 'copyright note')

  assert.match(hello, /<nav class="post-nav" aria-label="上一篇和下一篇">/, 'prev/next nav')
  assert.match(hello, /class="post-nav__label">← 上一篇|class="post-nav__label">下一篇 →/, 'prev/next links')

  assert.match(hello, /data-comments/, 'comment section')

  // Related posts appear when another published post shares a tag.
  const sqlite = (await get('/posts/sqlite-is-enough/')).text
  const related = section(sqlite, '<section class="related-posts"', 'section')
  assert.ok(related, 'related posts section')
  assert.match(related, /id="related-heading">相关文章/)
  assert.match(related, /class="card post-item post-item--card card-grid/, 'related cards use the grid card')

  // Long post: TOC as sticky aside + mobile drawer, with h2/h3 anchors.
  const longform = (await get('/posts/markdown-longform-guide/')).text
  assert.match(longform, /<details class="toc-card toc-card--aside" open>/, 'aside TOC open by default')
  assert.match(longform, /<details class="toc-card toc-card--drawer">/, 'drawer TOC closed by default')
  assert.match(longform, /toc-drawer__toggle/, 'drawer toggle')
  assert.match(longform, /<ol class="toc__list">/, 'TOC list')
  assert.match(longform, /class="toc__item"/, 'TOC items')
  assert.match(longform, /href="#[^"]+"/, 'TOC anchors')
  assert.match(longform, /<div class="post-aside post-aside--sticky">/, 'sticky post aside')

  const article = section(longform, '<article class="card article-card">', 'article')
  assertHeadingOrder(article, 'post article')
})

// ---------------------------------------------------------------------------
// 4. §4.3 Archives: year-grouped timeline with counts and month headings
// ---------------------------------------------------------------------------

test('dream2 archives: year-grouped timeline, month headings and reuse by /page/1', async () => {
  const published = await jsonRequest('/api/posts?status=published&limit=100')
  const total = published.data.total
  const november = published.data.items.filter((post) =>
    String(post.published_at ?? '').startsWith('2026-11'),
  ).length
  const { res, text } = await get('/archives')
  assert.equal(res.status, 200)
  assert.match(text, /<h1 class="page-title page-title--compact">归档<\/h1>/)
  assert.match(text, new RegExp(`${total} 篇文章 · 按年分组`))

  const card = section(text, '<div class="card archive-card">', 'div')
  assert.ok(card, 'archive card')
  assert.match(card, /class="archive-group" aria-label="2026 年"/, 'year group')
  assert.match(
    card,
    new RegExp(`class="timeline-title">\\s*2026 年\\s*<span class="timeline-title__count">${total}</span>`),
    'year + count',
  )
  assert.match(
    card,
    new RegExp(`class="timeline-month">\\s*11 月\\s*<span class="timeline-month__count">${november}</span>`),
    'month heading + count',
  )
  const entries = card.match(/<article class="media">/g) ?? []
  assert.equal(entries.length, total, 'one timeline entry per published post')
  assert.match(card, /class="media-content"[\s\S]*?href="\/posts\/markdown-longform-guide"/, 'post link')
  assert.match(card, /class="media-content"[\s\S]*?href="\/categories\/remix"/, 'category link')
  assert.ok(!text.includes('draft-next-post'), 'draft is not in the timeline')

  const page = await get('/page/1/')
  assert.equal(page.res.status, 200)
  assert.match(page.text, /全部文章/, 'paginated archive title')
  assert.match(page.text, new RegExp(`第 1 / ${Math.max(1, Math.ceil(total / 10))} 页`))
  assert.match(page.text, /class="card archive-card"/, 'page/1 reuses the timeline')
})

// ---------------------------------------------------------------------------
// 5. §4.4 Categories / tags: grid cards + counts, archives reuse home cards
// ---------------------------------------------------------------------------

test('dream2 taxonomy pages: category/tag grids with counts and card lists', async () => {
  // Counts are computed from the live API (published-only counts), the same
  // data the build consumed; this tolerates the API suite's `qa-tag` leftover.
  const categoryData = await jsonRequest('/api/categories')
  const categoryCount = categoryData.data.items.length
  const categoryPosts = categoryData.data.items.reduce((sum, item) => sum + item.count, 0)
  const tagData = await jsonRequest('/api/tags?limit=200')
  const tagCount = tagData.data.items.length
  const tagMarks = tagData.data.items.reduce((sum, item) => sum + item.count, 0)
  const remixTagCount = tagData.data.items.find((item) => item.slug === 'remix')?.count

  const categories = await get('/categories/')
  assert.equal(categories.res.status, 200)
  assert.match(categories.text, /<h1 class="page-title">分类<\/h1>/)
  assert.match(
    categories.text,
    new RegExp(`class="tag-header__count">\\s*${categoryCount} 个分类 · ${categoryPosts} 篇文章`),
  )
  const grid = section(categories.text, '<ul class="category-grid">', 'ul')
  assert.ok(grid, 'category grid')
  assert.match(
    grid,
    /href="\/categories\/remix"[\s\S]*?class="category-card__name">Remix<\/span>[\s\S]*?class="category-card__count">2 篇/,
    'Remix grid card count',
  )
  assert.match(
    grid,
    /href="\/categories\/sqlite"[\s\S]*?class="category-card__name">SQLite<\/span>[\s\S]*?class="category-card__count">1 篇/,
    'SQLite grid card count',
  )

  const remix = await get('/categories/remix/')
  assert.equal(remix.res.status, 200)
  assert.match(remix.text, /<h1 class="page-title">Remix<\/h1>/)
  assert.match(
    remix.text,
    new RegExp(
      `${categoryData.data.items.find((item) => item.slug === 'remix')?.count} 篇文章`,
    ),
  )
  const remixList = section(remix.text, '<ul class="post-list post-list--home">', 'ul')
  assert.ok(remixList.includes('post-item--small'), 'category archive reuses the home card')
  assert.ok(!remixList.includes('SQLite 就够用了'), 'only this category’s posts')

  const tags = await get('/tags/')
  assert.equal(tags.res.status, 200)
  assert.match(tags.text, /<h1 class="page-title">标签<\/h1>/)
  assert.match(
    tags.text,
    new RegExp(`class="tag-header__count">\\s*${tagCount} 个标签 · ${tagMarks} 次标记`),
  )
  const tagCard = section(tags.text, '<div class="tags-field">', 'div')
  assert.match(tagCard, /class="tag-pill tag-card" href="\/tags\/remix"[^>]*>Remix<span class="tag-pill__count">3</)
  assert.match(tagCard, /class="tag-pill tag-card" href="\/tags\/sqlite"[^>]*>SQLite<span class="tag-pill__count">1</)

  const tagRemix = await get('/tags/remix/')
  assert.equal(tagRemix.res.status, 200)
  assert.match(tagRemix.text, /#Remix<\/h1>/)
  assert.match(tagRemix.text, new RegExp(`${remixTagCount} 篇文章`))
  assert.match(tagRemix.text, /class="post-list post-list--home"/)
})

// ---------------------------------------------------------------------------
// 6. §4.5 Sidebar: config order, sticky on wide screens, drawer on mobile
// ---------------------------------------------------------------------------

test('dream2 sidebar: widgets render in theme order, sticky aside, mobile drawer', async () => {
  const theme = await themeValues()
  const home = (await get('/')).text
  const post = (await get('/posts/hello-remix-3/')).text

  for (const [label, html] of [
    ['home', home],
    ['post', post],
  ]) {
    const aside = section(html, '<aside class="site-sidebar', 'aside')
    assert.ok(aside, `${label}: sidebar aside`)
    assert.match(aside, /data-sidebar/, `${label}: data hook`)
    assert.match(aside, /aria-label="侧栏"/)
    if (theme.sidebar_sticky) {
      assert.match(aside, /class="site-sidebar site-sidebar--sticky"/, `${label}: sticky class`)
      assert.match(
        html,
        /class="post-aside post-aside--sticky"|class="page-shell"/,
        `${label}: layout wrapper`,
      )
    }
    assert.match(
      aside,
      /class="sidebar-toggle" type="button" data-sidebar-toggle aria-expanded="false" aria-controls="sidebar-panels"/,
      `${label}: drawer toggle`,
    )
    assert.match(aside, /class="site-sidebar__backdrop" data-sidebar-backdrop hidden/, `${label}: backdrop`)
    assert.match(aside, /class="site-sidebar__inner" id="sidebar-panels"/, `${label}: drawer panel`)
  }

  // Widgets follow `sidebar_widgets`, minus the ones with nothing to render
  // (notice needs index_notice; categories/tags need data).
  const emptyNotice = String(theme.index_notice ?? '').trim() === ''
  const expected = theme.sidebar_widgets.filter(
    (widget) => widget === 'profile' || widget === 'categories' || widget === 'tags' ||
      widget === 'recent' || widget === 'random' || (widget === 'notice' && !emptyNotice),
  )
  assert.deepEqual(widgetOrder(home), expected, 'home widget order follows the theme config')
  assert.deepEqual(widgetOrder(post), expected, 'post widget order follows the theme config')

  // The drawer/sticky behaviour is CSS-only: assert the built stylesheet
  // carries both breakpoints and the open state used by the toggle script.
  // The minifier rewrites `(max-width: 1023.98px)` to `(width<=1023.98px)`,
  // so match the tokens rather than the authored media syntax.
  const css = distCss()
  assert.match(css, /1023\.98px/, 'mobile breakpoint')
  assert.match(css, /\.site-sidebar__inner/, 'drawer panel rules')
  assert.match(css, /\.site-sidebar\.is-open \.site-sidebar__inner/, 'drawer open state')
  assert.match(css, /1024px/, 'wide breakpoint')
  assert.match(css, /\.site-sidebar--sticky \.site-sidebar__inner/, 'sticky rules')
  assert.match(css, /\.sidebar-toggle/, 'mobile sidebar pill')
})

// ---------------------------------------------------------------------------
// 7. §4.6 Visual tokens (dark `.night` default + light) and a11y primitives
// ---------------------------------------------------------------------------

test('dream2 tokens: dark/light Dream2.0 values, radii, reduced motion, focus rings', async () => {
  const css = distCss()
  assert.ok(css.length > 1000, 'built stylesheet present')
  assert.ok(css.includes(TOKENS.darkBg), 'dark background #080c28')
  assert.match(css, TOKENS.darkSurface, 'dark card rgba(40,44,52,.6)')
  assert.ok(css.includes(TOKENS.darkBorder), 'dark border #414243')
  assert.match(css, TOKENS.darkShadow, 'dark shadow 1px 1px 3px 1px #1b1b1b')
  assert.match(css, TOKENS.radiusCard, 'card radius 8px')
  assert.match(css, TOKENS.lightSurface, 'light card rgba(255,255,255,.94)')
  assert.ok(css.includes(TOKENS.lightBorder), 'light border #ebeef5')
  assert.match(css, /:root\[data-theme="?light"?\]/, 'manual light theme selector')
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/, 'reduced motion')
  assert.match(css, /:focus-visible/, 'visible focus ring')
  assert.match(css, /\.back-to-top/, 'back-to-top control')

  const home = (await get('/')).text
  assert.match(home, /<html[^>]*data-default-dark="true"/, 'dark is the default')
  assert.match(home, /name="theme-color" content="#080c28" media="\(prefers-color-scheme: dark\)"/)
  assert.match(home, /name="theme-color" content="#ffffff" media="\(prefers-color-scheme: light\)"/)
  assert.match(home, /data-theme-toggle|theme-toggle/, 'theme toggle control')
  assert.match(home, /class="back-to-top" type="button" data-back-to-top aria-label="回到顶部"/, 'back-to-top')
  assert.match(home, /data-back-to-top[\s\S]*?classList\.toggle\('is-visible'/, 'back-to-top script')

  // Default (dark) build: the light theme is a manual selector, not a media
  // query, so both palettes are present in one stylesheet.
  assert.ok(!css.includes('@media (prefers-color-scheme: dark)'), 'theme choice is explicit, not OS-forced')
})

test('dream2 a11y: heading order, breadcrumb/sidebar labels, single h1', async () => {
  const home = (await get('/')).text
  assertHeadingOrder(home, 'home')

  const archives = (await get('/archives')).text
  assertHeadingOrder(archives, 'archives')

  const about = (await get('/about')).text
  assertHeadingOrder(about, 'about')

  for (const page of [home, archives]) {
    assert.match(page, /aria-label="侧栏"/, 'sidebar landmark label')
    assert.match(page, /<main id="main">/, 'main landmark')
    assert.match(page, /<footer class="site-footer">/, 'footer landmark')
  }
})

// ---------------------------------------------------------------------------
// 8. §4.7 Performance: no new runtime deps, article JS < 30KB gzip
// ---------------------------------------------------------------------------

test('dream2 budget: no new runtime dependencies and article JS under 30KB gzip', async () => {
  const blogPackage = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps/blog/package.json'), 'utf8'))
  assert.deepEqual(
    Object.keys(blogPackage.dependencies ?? {}).sort(),
    [...BLOG_RUNTIME_DEPS].sort(),
    'apps/blog runtime dependencies must not grow for the layout restore',
  )

  const html = readDist('posts/hello-remix-3/index.html')
  let totalGzip = 0
  const parts = []
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    const [, attrs, inline] = match
    if (/type="application\/ld\+json"/.test(attrs)) continue
    const src = attrs.match(/\bsrc="([^"]+)"/)?.[1]
    if (src) {
      if (/^https?:\/\//.test(src) || src.startsWith('//')) continue
      const file = path.resolve(DIST, src.replace(/^\/+/, ''))
      if (!file.startsWith(DIST + path.sep) || !fs.existsSync(file)) {
        assert.fail(`script ${src} is not in the build output`)
      }
      const bytes = fs.readFileSync(file)
      const gz = gzipSync(bytes).length
      totalGzip += gz
      parts.push(`${src}: ${(gz / 1024).toFixed(2)}KB gzip`)
      continue
    }
    if (/type="application\/json"/.test(attrs)) continue
    const gz = gzipSync(Buffer.from(inline, 'utf8')).length
    totalGzip += gz
    parts.push(`inline: ${(gz / 1024).toFixed(2)}KB gzip`)
  }
  console.log(`[dream2] article JS: ${(totalGzip / 1024).toFixed(2)}KB gzip\n  ${parts.join('\n  ')}`)
  assert.ok(totalGzip > 0, 'article page ships the interaction scripts')
  assert.ok(totalGzip <= 30 * 1024, `article JS is ${(totalGzip / 1024).toFixed(2)}KB gzip (budget 30KB)`)
})

// ---------------------------------------------------------------------------
// 9. Fixture rebuild: config-gated branches (notice, widget order, pagination,
//    post cover) — saved/restored around the build.
// ---------------------------------------------------------------------------

test('dream2 fixture: notice bar, configured widget order, pagination and post cover', async () => {
  await login()

  const before = await themeValues()
  const saved = {
    index_notice: before.index_notice,
    sidebar_widgets: before.sidebar_widgets,
    default_cover: before.default_cover,
  }

  const DATA_URI =
    'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2016%209%22%3E%3Crect%20width%3D%2216%22%20height%3D%229%22%20fill%3D%22%23080c28%22%2F%3E%3C%2Fsvg%3E'
  const NOTICE = 'QA 通知条：Dream2.0 结构验收'
  const ORDER = ['tags', 'recent', 'profile', 'categories', 'random', 'notice']
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gascity-dream2-fixture-'))

  let baseline = 0
  const created = []
  const removePost = async (post) => {
    await request(`/api/posts/${post.id}`, { method: 'DELETE', useSession: true })
  }
  const restoreTheme = async () => {
    const res = await request('/api/theme', {
      method: 'PUT',
      useSession: true,
      json: { values: saved },
    })
    assert.equal(res.status, 200, 'theme restore must succeed')
  }

  try {
    // Leftovers from an aborted local rerun would collide on the slug.
    const existing = await jsonRequest('/api/posts?status=all&limit=100', { useSession: true })
    for (const post of existing.data.items) {
      if (post.slug.startsWith('qa-dream2-fixture-')) await removePost(post)
    }
    baseline = (await jsonRequest('/api/posts?status=published&limit=100')).data.total

    // Enough published posts to make the home feed span two pages (10/page).
    for (let index = 1; index <= 8; index += 1) {
      const { res, data } = await jsonRequest('/api/posts', {
        method: 'POST',
        useSession: true,
        json: {
          title: `QA 版面夹具 ${index}`,
          slug: `qa-dream2-fixture-${index}`,
          content_md: `## 夹具 ${index}\n\n用于分页与卡片结构的验收。`,
          cover_url: DATA_URI,
          status: 'published',
          tags: [],
        },
      })
      assert.equal(res.status, 201, `fixture post ${index} created`)
      created.push(data)
    }

    const put = await jsonRequest('/api/theme', {
      method: 'PUT',
      useSession: true,
      json: {
        values: {
          index_notice: NOTICE,
          sidebar_widgets: ORDER,
          default_cover: DATA_URI,
        },
      },
    })
    assert.equal(put.res.status, 200)
    assert.equal(put.data.updated, 3, 'notice, widget order and default cover saved')

    buildFixture(fixtureDir)

    const home = fs.readFileSync(path.join(fixtureDir, 'index.html'), 'utf8')

    // §4.1 notice bar, dismissible.
    const notice = section(home, '<div class="index-notice" data-index-notice>', 'div')
    assert.ok(notice.includes(NOTICE), 'configured notice text renders')
    assert.match(notice, /data-notice-close/, 'notice close button')
    assert.match(home, /gascity:notice-dismissed/, 'dismissal persists in sessionStorage')

    // §4.5 all six widgets in the configured order.
    assert.deepEqual(widgetOrder(home), ORDER, 'widget order follows theme config')

    // §4.1 cover + small cards and pagination with a second page.
    const fixtureTotal = baseline + 8
    const fixturePages = Math.ceil(fixtureTotal / 10)
    const list = section(home, '<ul class="post-list post-list--home">', 'ul')
    const items = list.split('<li class="post-list__item">').slice(1)
    assert.equal(items.length, Math.min(10, fixtureTotal), 'page 1 is full')
    assert.match(items[0], /post-item--cover card-cover/, 'first card stays the cover card')
    assert.match(items[0], /class="cover-image"/, 'cover card renders a real cover image')
    for (const item of items.slice(1)) {
      assert.match(item, /post-item--small card-small/, 'rest stay small cards')
      assert.match(item, /class="small-image"/, 'small cards render their thumbnails')
    }
    assert.match(home, /class="pagination" aria-label="分页"/, 'pagination appears past one page')
    assert.match(home, /class="pagination"[\s\S]*?href="\/page\/2"/, 'next page link')

    const page2 = path.join(fixtureDir, 'page/2/index.html')
    assert.ok(fs.existsSync(page2), 'page 2 is generated')
    assert.match(fs.readFileSync(page2, 'utf8'), new RegExp(`第 2 / ${fixturePages} 页`))

    // §4.2 post cover from `post.default_cover`.
    const postHtml = fs.readFileSync(path.join(fixtureDir, 'posts/hello-remix-3/index.html'), 'utf8')
    const cover = section(postHtml, '<figure class="article-cover">', 'figure')
    assert.match(cover, /<img src="data:image\/svg\+xml/, 'seed post gets the configured default cover')
  } finally {
    for (const post of created) {
      try {
        await removePost(post)
      } catch {
        // best effort; the seed step reseeds the DB on the next gate run
      }
    }
    await restoreTheme()
    fs.rmSync(fixtureDir, { recursive: true, force: true })
  }

  const after = await themeValues()
  assert.equal(after.index_notice, saved.index_notice, 'notice config restored')
  assert.deepEqual(after.sidebar_widgets, saved.sidebar_widgets, 'widget order restored')
  assert.equal(after.default_cover, saved.default_cover, 'default cover restored')

  const published = await jsonRequest('/api/posts?status=published&limit=100')
  assert.equal(published.data.total, baseline, 'published post count restored')
})
