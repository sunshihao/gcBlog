/**
 * Blog output conformance — docs/SPEC.md §5 and §8 item 4.
 *
 * Serves the built `apps/blog/dist` through scripts/qa/serve-dist.mjs and
 * checks the static output the same way a reader (and a crawler) sees it.
 *
 * Env: SITE_BASE_URL (default http://127.0.0.1:4321), DIST_DIR (default apps/blog/dist).
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { test } from 'node:test'

const SITE = (process.env.SITE_BASE_URL ?? 'http://127.0.0.1:4321').replace(/\/+$/, '')
const DIST = path.resolve(process.env.DIST_DIR ?? 'apps/blog/dist')
const API_BASE = (process.env.BLOG_API_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, '')

const POSTS = ['hello-remix-3', 'sqlite-is-enough', 'markdown-longform-guide']

async function get(pathname) {
  const res = await fetch(`${SITE}${pathname}`)
  return { res, text: await res.text() }
}

function distFile(relative) {
  return path.join(DIST, relative)
}

function readDist(relative) {
  return fs.readFileSync(distFile(relative), 'utf8')
}

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, files)
    else files.push(full)
  }
  return files
}

/** Mirrors scripts/qa/serve-dist.mjs resolution: file, dir/index.html, or .html. */
function distHas(urlPath) {
  let clean
  try {
    clean = decodeURIComponent(urlPath.split('?')[0].split('#')[0])
  } catch {
    return false
  }
  const relative = clean.replace(/^\/+/, '')
  const candidates =
    relative === '' || relative.endsWith('/')
      ? [path.join(relative, 'index.html')]
      : [relative, path.join(relative, 'index.html'), `${relative}.html`]

  return candidates.some((candidate) => {
    const full = path.resolve(DIST, candidate)
    if (full !== DIST && !full.startsWith(DIST + path.sep)) return false
    try {
      return fs.statSync(full).isFile()
    } catch {
      return false
    }
  })
}

function assertWellFormedXml(xml, label) {
  try {
    execFileSync('xmllint', ['--noout', '-'], {
      input: xml,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
  } catch (error) {
    if (error.code === 'ENOENT') {
      // xmllint is unavailable: fall back to a structural sanity check.
      assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/, `${label}: XML prolog`)
      assert.match(xml, /<\/[A-Za-z0-9:-]+>\s*$/, `${label}: closing root tag`)
      return
    }
    assert.fail(`${label} is not well-formed XML: ${error.stderr?.toString() ?? error.message}`)
  }
}

// ---------------------------------------------------------------------------
// Routes and content
// ---------------------------------------------------------------------------

test('blog: home renders featured, latest posts and tag cloud from seed data', async () => {
  const { res, text } = await get('/')
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /text\/html/)
  assert.match(text, /<html lang="zh-CN"/)
  assert.match(text, /你好，Remix 3/)
  assert.match(text, /SQLite 就够用了/)
  assert.match(text, /用 Markdown 写长文/)
  assert.match(text, /精选/)
  assert.match(text, /最新文章/)
  assert.match(text, /href="\/tags\/remix"/)
  assert.match(text, /data-theme|theme-toggle/)
  assert.ok(!text.includes('draft-next-post'), 'home must not link a draft')
})

test('blog: every published post renders real content and interactions', async () => {
  for (const slug of POSTS) {
    const { res, text } = await get(`/posts/${slug}/`)
    assert.equal(res.status, 200, `/posts/${slug}/ should render`)
    assert.match(text, /<article class="[^"]*article-card/, `${slug}: article markup`)
    assert.match(text, /<h1 class="[^"]*article-title/, `${slug}: title`)
    assert.match(text, /分钟阅读/, `${slug}: reading time`)
    assert.match(text, /data-post-actions/, `${slug}: like/view interactions`)
    assert.match(text, /data-comments/, `${slug}: comment section`)
    assert.ok(
      text.includes(`data-api-base="${API_BASE}"`),
      `${slug}: API base for client JS should be ${API_BASE}`,
    )
    assert.match(text, /class="prose"/, `${slug}: rendered markdown body`)
  }

  const hello = (await get('/posts/hello-remix-3/')).text
  assert.match(hello, /Gas City Blog/, 'author shown')
  assert.match(hello, /hljs/, 'code blocks are highlighted')
  assert.match(hello, /href="\/tags\/remix"/, 'tag link')

  const longform = (await get('/posts/markdown-longform-guide/')).text
  assert.match(longform, /class="toc__list"/, 'long post shows a table of contents')
  assert.match(longform, /class="heading-anchor"/, 'headings have stable anchors')
  assert.match(longform, /class="post-nav"/, 'previous/next navigation')

  const sqlite = (await get('/posts/sqlite-is-enough/')).text
  assert.match(sqlite, /class="related-posts"/, 'posts sharing a tag are related')
  assert.match(sqlite, /data:image\/svg\+xml/, 'seed cover image renders')
})

test('blog: tag archive, paginated archive, about and search pages render', async () => {
  const tag = await get('/tags/remix/')
  assert.equal(tag.res.status, 200)
  assert.match(tag.text, /#Remix/)
  assert.match(tag.text, /3 篇文章/)
  assert.match(tag.text, /你好，Remix 3/)

  const page = await get('/page/1/')
  assert.equal(page.res.status, 200)
  assert.match(page.text, /全部文章/)
  assert.match(page.text, /第 1 \/ 1 页/)

  const about = await get('/about')
  assert.equal(about.res.status, 200)
  assert.match(about.text, /关于这个博客/)
  assert.match(about.text, /Astro 7/)

  const search = await get('/search')
  assert.equal(search.res.status, 200)
  assert.match(search.text, /data-search-form/)
  assert.match(search.text, /name="robots" content="noindex"/)
  assert.match(search.text, /你好，Remix 3/, 'noscript fallback lists posts')
})

test('blog: category archives, nav, article meta, cards and sidebar use real categories', async () => {
  const index = await get('/categories/')
  assert.equal(index.res.status, 200)
  assert.match(index.text, /class="page-title">分类</)
  assert.match(index.text, /href="\/categories\/remix"[\s\S]*?Remix[\s\S]*?2 篇/)
  assert.match(index.text, /href="\/categories\/sqlite"[\s\S]*?SQLite[\s\S]*?1 篇/)

  // Scope archive-list assertions to the page's own <ul class="post-list">:
  // the sidebar legitimately lists recent posts from every category.
  const mainList = (html) => html.split('<ul class="post-list')[1]?.split('</ul>')[0] ?? ''

  const remix = await get('/categories/remix/')
  assert.equal(remix.res.status, 200)
  assert.match(remix.text, /<h1 class="page-title">Remix<\/h1>/)
  assert.match(remix.text, /2 篇文章/)
  assert.match(remix.text, /你好，Remix 3/)
  assert.match(remix.text, /用 Markdown 写长文/)
  assert.ok(
    !mainList(remix.text).includes('SQLite 就够用了'),
    'the Remix category list must not contain the SQLite-category post',
  )

  const sqlite = await get('/categories/sqlite/')
  assert.equal(sqlite.res.status, 200)
  assert.match(sqlite.text, /SQLite 就够用了/)
  assert.ok(
    !mainList(sqlite.text).includes('你好，Remix 3'),
    'the SQLite category list contains only posts from that category',
  )

  const uncategorized = await get('/categories/uncategorized/')
  assert.equal(uncategorized.res.status, 200)
  assert.match(uncategorized.text, /这个分类下还没有文章/)

  // Header nav exposes 分类 once the API returns categories.
  const home = await get('/')
  assert.match(home.text, /href="\/categories"[^>]*>\s*分类/)

  // Article meta, list-card badges and the sidebar widget all link the
  // post's own category (not the first tag, not the tag archive).
  const sqlitePost = (await get('/posts/sqlite-is-enough/')).text
  assert.match(
    sqlitePost,
    /class="article-meta__category" href="\/categories\/sqlite">SQLite</,
    'article meta category',
  )
  assert.match(
    sqlitePost,
    /class="category-chip post-item__category" href="\/categories\/remix">Remix</,
    'related cards show their own category',
  )
  assert.match(home.text, /href="\/categories\/remix"[^>]*>\s*Remix/)
  assert.match(home.text, /class="category-chip post-item__category" href="\/categories\/remix"/)

  const sidebar = home.text.split('id="widget-categories"')[1]?.split('</section>')[0] ?? ''
  assert.ok(sidebar.includes('href="/categories/remix"'), 'sidebar categories widget: Remix')
  assert.match(sidebar, /Remix<\/span>\s*<span class="widget__count">2</)
  assert.ok(sidebar.includes('href="/categories/sqlite"'), 'sidebar categories widget: SQLite')
  assert.match(sidebar, /SQLite<\/span>\s*<span class="widget__count">1</)

  // Tag index counts stay consistent with the published-post counts.
  const tagsIndex = (await get('/tags/')).text
  assert.match(tagsIndex, /href="\/tags\/remix"[^>]*>Remix<span class="tag-pill__count">3</)
  assert.match(tagsIndex, /href="\/tags\/sqlite"[^>]*>SQLite<span class="tag-pill__count">1</)
  const tagRemix = (await get('/tags/remix/')).text
  assert.match(tagRemix, /<h1 class="page-title">#Remix<\/h1>/)
  assert.match(tagRemix, /3 篇文章/)
})

test('blog: 404 page renders and unknown routes return a real 404', async () => {
  const direct = await get('/404')
  assert.equal(direct.res.status, 200)
  assert.match(direct.text, /这一页不见了/)
  assert.match(direct.text, /返回首页/)

  const missing = await get('/definitely-not-a-page')
  assert.equal(missing.res.status, 404)
  assert.match(missing.text, /这一页不见了/)
})

test('blog: SEO metadata (canonical, OG, JSON-LD) is present', async () => {
  const home = (await get('/')).text
  assert.match(home, /rel="canonical" href="http:\/\/localhost:4321"/)
  assert.match(home, /property="og:title"/)
  assert.match(home, /property="og:type" content="website"/)
  assert.match(home, /property="og:url"/)
  assert.match(home, /property="og:description"/)
  assert.match(home, /name="description"/)

  const post = (await get('/posts/hello-remix-3/')).text
  assert.match(post, /property="og:type" content="article"/)
  assert.match(post, /property="article:published_time"/)
  assert.match(post, /property="article:author"/)
  assert.match(post, /rel="canonical" href="http:\/\/localhost:4321\/posts\/hello-remix-3"/)
  assert.match(post, /application\/ld\+json/)
  assert.match(post, /"@type":"BlogPosting"/)
  assert.match(post, /"headline":"你好，Remix 3"/)
})

// ---------------------------------------------------------------------------
// Feeds, sitemap, search index
// ---------------------------------------------------------------------------

test('blog: RSS is well-formed XML with every published post and no drafts', async () => {
  const { res, text } = await get('/rss.xml')
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /xml/)
  assertWellFormedXml(text, 'rss.xml')

  const items = text.match(/<item>/g) ?? []
  assert.equal(items.length, POSTS.length, 'RSS should contain one item per published post')
  for (const slug of POSTS) {
    assert.match(text, new RegExp(`/posts/${slug}`), `RSS should link ${slug}`)
  }
  assert.match(text, /<language>zh-CN<\/language>/)
  assert.ok(!text.includes('draft-next-post'), 'RSS must not include drafts')
})

test('blog: sitemap index and sitemap-0 are well-formed and complete', async () => {
  const index = await get('/sitemap-index.xml')
  assert.equal(index.res.status, 200)
  assert.match(index.res.headers.get('content-type') ?? '', /xml/)
  assertWellFormedXml(index.text, 'sitemap-index.xml')
  assert.match(index.text, /<sitemapindex/)
  assert.match(index.text, /sitemap-0\.xml/)

  const sitemap = await get('/sitemap-0.xml')
  assert.equal(sitemap.res.status, 200)
  assertWellFormedXml(sitemap.text, 'sitemap-0.xml')
  assert.match(sitemap.text, /<urlset/)
  assert.match(sitemap.text, /<loc>http:\/\/localhost:4321<\/loc>/)
  assert.match(sitemap.text, /\/about<\/loc>/)
  for (const slug of POSTS) {
    assert.match(sitemap.text, new RegExp(`/posts/${slug}<\\/loc>`), `sitemap should list ${slug}`)
  }
  assert.match(sitemap.text, /\/tags\/remix<\/loc>/)
  assert.match(sitemap.text, /\/categories<\/loc>/)
  assert.match(sitemap.text, /\/categories\/remix<\/loc>/)
  assert.match(sitemap.text, /\/categories\/sqlite<\/loc>/)
  assert.ok(!sitemap.text.includes('draft-next-post'), 'sitemap must not include drafts')
})

test('blog: robots.txt points at the sitemap and disallows /search', async () => {
  const { res, text } = await get('/robots.txt')
  assert.equal(res.status, 200)
  assert.match(text, /User-agent: \*/)
  assert.match(text, /Allow: \//)
  assert.match(text, /Disallow: \/search/)
  assert.match(text, /Sitemap: http:\/\/localhost:4321\/sitemap-index\.xml/)
})

test('blog: search index loads, covers published posts only, and has search fields', async () => {
  const { res, text } = await get('/search-index.json')
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /application\/json/)

  const entries = JSON.parse(text)
  assert.ok(Array.isArray(entries))
  assert.equal(entries.length, POSTS.length)
  for (const entry of entries) {
    for (const key of ['title', 'url', 'excerpt', 'tags', 'text']) {
      assert.ok(key in entry, `search entry missing "${key}"`)
    }
    assert.match(entry.url, /^\/posts\//)
    assert.ok(entry.text.length > 50, 'search text should contain the post body')
    assert.ok(Array.isArray(entry.tags))
  }
  assert.ok(entries.some((entry) => entry.title.includes('Remix 3')))
  assert.ok(!text.includes('draft-next-post'), 'search index must not include drafts')
})

// ---------------------------------------------------------------------------
// Links, payload size, draft leakage
// ---------------------------------------------------------------------------

test('blog: every internal href/src in the built HTML resolves to a file', async () => {
  const htmlFiles = walk(DIST).filter((file) => file.endsWith('.html'))
  assert.ok(htmlFiles.length >= 8, 'expected several built HTML files')

  const failures = []
  let checked = 0
  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, 'utf8')
    for (const match of html.matchAll(/(?:href|src)="([^"]*)"/g)) {
      let target = match[1].replace(/&amp;/g, '&')
      if (!target.startsWith('/')) continue
      if (target.startsWith('//')) continue
      if (target.startsWith('/uploads/')) continue // API-hosted media
      checked += 1
      if (!distHas(target)) {
        failures.push(`${path.relative(DIST, file)} -> ${match[1]}`)
      }
    }
  }

  assert.ok(checked > 50, `expected to check many internal links, checked ${checked}`)
  assert.deepEqual(failures, [], `broken internal links:\n${failures.join('\n')}`)
})

test('blog: article-page client JS stays under the 30KB gzip budget', async () => {
  const html = readDist('posts/hello-remix-3/index.html')
  let totalGzip = 0
  const parts = []

  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    const [, attrs, inline] = match
    if (/type="application\/ld\+json"/.test(attrs)) continue // structured data, not client JS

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
      parts.push(`${src}: ${(bytes.length / 1024).toFixed(1)}KB raw / ${(gz / 1024).toFixed(2)}KB gzip`)
      continue
    }

    if (/type="application\/json"/.test(attrs)) continue
    const gz = gzipSync(Buffer.from(inline, 'utf8')).length
    totalGzip += gz
    parts.push(`inline script: ${(gz / 1024).toFixed(2)}KB gzip`)
  }

  console.log(`[qa] article JS payload: ${(totalGzip / 1024).toFixed(2)}KB gzip\n  ${parts.join('\n  ')}`)
  assert.ok(totalGzip > 0, 'article page should ship some client JS for interactions')
  assert.ok(
    totalGzip <= 30 * 1024,
    `article-page client JS is ${(totalGzip / 1024).toFixed(2)}KB gzip (budget 30KB)`,
  )
})

test('blog: build output is compact and no draft content leaks anywhere', async () => {
  const files = walk(DIST)
  let totalBytes = 0
  let uploadBytes = 0
  for (const file of files) {
    const size = fs.statSync(file).size
    totalBytes += size
    // The prebuild step mirrors apps/admin/data/uploads into the site; that is
    // environment-dependent media, not shipped code. Budget the code output.
    if (path.relative(DIST, file).split(path.sep)[0] === 'uploads') uploadBytes += size
  }
  const codeBytes = totalBytes - uploadBytes
  console.log(
    `[qa] dist: ${files.length} files, ${(totalBytes / 1024 / 1024).toFixed(2)} MB total ` +
      `(${(codeBytes / 1024 / 1024).toFixed(2)} MB excluding uploads/, ${(uploadBytes / 1024 / 1024).toFixed(2)} MB media)`,
  )
  assert.ok(
    codeBytes < 10 * 1024 * 1024,
    `dist code output is unexpectedly large: ${codeBytes} bytes (excluding uploads/)`,
  )

  const textFiles = files.filter((file) => /\.(html|xml|json|txt)$/.test(file))
  for (const file of textFiles) {
    const content = fs.readFileSync(file, 'utf8')
    assert.ok(
      !content.includes('draft-next-post'),
      `draft slug leaked into ${path.relative(DIST, file)}`,
    )
    assert.ok(
      !content.includes('下一篇文章（草稿）'),
      `draft title leaked into ${path.relative(DIST, file)}`,
    )
  }
})
