/**
 * Theme config build-output conformance — docs/SPEC.md §6.4, bead blog-ag8
 * items 2/3/6/7.
 *
 * Runs against an already-built `apps/blog/dist`:
 *   THEME_BUILD_MODE=custom   the fixture values from tests/fixtures/theme-custom.json
 *                             were PUT to the admin before the build
 *   THEME_BUILD_MODE=default  theme_config is empty (fresh/reset) or the theme
 *                             endpoint was unavailable (built-in fallback)
 *
 * Env: DIST_DIR (default apps/blog/dist), SITE_BASE_URL (optional; when set,
 * every built route is fetched and must answer 200).
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { test } from 'node:test'

const DIST = path.resolve(process.env.DIST_DIR ?? 'apps/blog/dist')
const MODE = process.env.THEME_BUILD_MODE ?? 'default'
const SITE = (process.env.SITE_BASE_URL ?? '').replace(/\/+$/, '')
const CUSTOM = JSON.parse(
  fs.readFileSync(new URL('./fixtures/theme-custom.json', import.meta.url), 'utf8'),
)

const QA_MARKER = '7f3a'
const DEFAULT_TITLE = 'Gas City Blog'
const DEFAULT_SUBTITLE = '记录、思考与折腾'
const DEFAULT_FOOTER = '© 2026 Gas City Blog'
const DEFAULT_STYLE = [
  '--accent-config:#89a876',
  '--reading-max:734px',
  'font-size:17px',
]
const CUSTOM_STYLE = [
  `--accent-config:${CUSTOM.accent_color}`,
  `--reading-max:${CUSTOM.content_width}px`,
  `font-size:${CUSTOM.font_size}px`,
]

/** Routes the SPEC requires the seed build to produce. */
const CORE_ROUTES = [
  '/',
  '/page/1/',
  '/posts/hello-remix-3/',
  '/posts/markdown-longform-guide/',
  '/posts/sqlite-is-enough/',
  '/about/',
  '/search/',
  '/tags/remix/',
  '/tags/sqlite/',
]

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, files)
    else files.push(full)
  }
  return files
}

function readDist(relative) {
  return fs.readFileSync(path.join(DIST, relative), 'utf8')
}

/** Every built page, as a site path ending in `/` (index.html). */
function builtRoutes() {
  return walk(DIST)
    .filter((file) => file.endsWith(`${path.sep}index.html`))
    .map((file) => `/${path.relative(DIST, path.dirname(file)).split(path.sep).join('/')}/`)
    .map((route) => route.replace(/^\/\.\//, '/'))
    .sort()
}

function htmlPages() {
  return walk(DIST).filter((file) => file.endsWith('.html'))
}

/**
 * Client-JS payload for one page (same accounting as tests/blog.test.mjs):
 * inline scripts and local src files, gzip-compressed, excluding JSON data
 * blocks (ld+json / search index payloads are not executable JS).
 */
function jsPayloadGzip(file) {
  const html = fs.readFileSync(file, 'utf8')
  let total = 0
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    const [, attrs, inline] = match
    if (/application\/(?:ld\+json|json)/.test(attrs)) continue

    const src = attrs.match(/\bsrc="([^"]+)"/)?.[1]
    if (src) {
      if (/^(?:https?:)?\/\//.test(src)) continue
      const scriptFile = path.resolve(DIST, src.replace(/^\/+/, ''))
      if (!scriptFile.startsWith(DIST + path.sep) || !fs.existsSync(scriptFile)) {
        assert.fail(`${path.relative(DIST, file)}: script ${src} is missing from dist`)
      }
      total += gzipSync(fs.readFileSync(scriptFile)).length
      continue
    }
    total += gzipSync(Buffer.from(inline, 'utf8')).length
  }
  return total
}

test('theme-build: route coverage — every SPEC route and every built page exists', async () => {
  assert.ok(['custom', 'default'].includes(MODE), `unknown THEME_BUILD_MODE: ${MODE}`)

  for (const route of CORE_ROUTES) {
    const file = path.join(DIST, route, 'index.html')
    assert.ok(fs.existsSync(file), `missing built route ${route}`)
  }
  assert.ok(fs.existsSync(path.join(DIST, '404.html')), 'missing 404.html')

  if (!SITE) return
  for (const route of builtRoutes()) {
    const res = await fetch(`${SITE}${route}`)
    assert.equal(res.status, 200, `${route} should answer 200`)
    assert.match(res.headers.get('content-type') ?? '', /text\/html/, `${route}: content-type`)
    await res.text()
  }
})

test('theme-build: every page keeps client JS under the 30KB gzip budget', () => {
  const measurements = []
  for (const file of htmlPages()) {
    const gz = jsPayloadGzip(file)
    measurements.push(`${path.relative(DIST, file)}: ${(gz / 1024).toFixed(2)}KB gzip`)
    assert.ok(
      gz <= 30 * 1024,
      `${path.relative(DIST, file)} ships ${(gz / 1024).toFixed(2)}KB gzip (budget 30KB)`,
    )
  }
  console.log(`[qa] per-page client JS (mode=${MODE}):\n  ${measurements.join('\n  ')}`)
})

if (MODE === 'custom') {
  test('theme-build: custom values land in every page head/style', () => {
    const pages = htmlPages()
    assert.ok(pages.length >= 10)
    for (const file of pages) {
      const html = fs.readFileSync(file, 'utf8')
      const label = path.relative(DIST, file)
      const styleAttr = html.match(/<html\b[^>]*\bstyle="([^"]*)"/)?.[1]
      assert.ok(styleAttr, `${label}: <html style> is missing`)
      for (const fragment of CUSTOM_STYLE) {
        assert.ok(styleAttr.includes(fragment), `${label}: html style should include ${fragment}`)
      }
    }
  })

  test('theme-build: home renders title/subtitle/notice/footer/inline CSS from theme', () => {
    const html = readDist('index.html')
    assert.ok(html.includes(`<title>${CUSTOM.site_title}`), 'document title')
    assert.match(html, new RegExp(`<h1[^>]*>${CUSTOM.site_title}</h1>`), 'hero title')
    assert.ok(html.includes(CUSTOM.site_subtitle), 'hero subtitle')
    assert.ok(html.includes(CUSTOM.index_notice), 'index notice banner')
    assert.match(html, /class="index-notice__text"/, 'notice banner markup')
    assert.ok(html.includes(CUSTOM.footer_text), 'footer text')
    assert.ok(html.includes(CUSTOM.inline_css), 'inline CSS injected verbatim')
    assert.match(html, /<style[^>]*>\.qa-theme-marker\{color:#7f3ac2\}<\/style>/, 'inline CSS in head')
  })

  test('theme-build: sidebar follows sidebar_widgets order/subset', () => {
    const html = readDist('index.html')
    const order = ['recent', 'tags', 'profile'].map((widget) =>
      html.indexOf(`id="widget-${widget}"`),
    )
    assert.ok(order.every((index) => index >= 0), 'configured widgets all render')
    assert.deepEqual([...order].sort((a, b) => a - b), order, 'configured order preserved')
    for (const hidden of ['categories', 'random', 'notice']) {
      assert.equal(
        html.indexOf(`id="widget-${hidden}"`),
        -1,
        `widget ${hidden} must not render`,
      )
    }
  })

  test('theme-build: post page honors meta_views=false and show_toc=false', () => {
    const html = readDist('posts/markdown-longform-guide/index.html')
    assert.ok(!html.includes('class="toc-card'), 'TOC markup must be absent')
    // One "次浏览" comes from the interactions widget; the article meta row
    // would add a second one when meta_views is on.
    assert.equal(html.split('次浏览').length - 1, 1, 'views meta row must be hidden')
    assert.ok(html.includes('data-view-count'), 'interactions widget still renders')
  })

  test('theme-build: popup notice renders with once/session localStorage logic', () => {
    for (const relative of ['index.html', 'posts/hello-remix-3/index.html']) {
      const html = readDist(relative)
      assert.match(html, /class="pop-notice"/, `${relative}: popup markup`)
      assert.ok(html.includes(`data-pop-mode="${CUSTOM.pop_mode}"`), `${relative}: pop mode`)
      assert.ok(html.includes(`data-pop-delay="${CUSTOM.pop_delay}"`), `${relative}: pop delay`)
      assert.ok(html.includes(CUSTOM.pop_title), `${relative}: popup title`)
      assert.ok(html.includes(CUSTOM.pop_content), `${relative}: popup content`)
      assert.ok(html.includes('gascity:pop-notice'), `${relative}: localStorage key for once mode`)
      assert.ok(html.includes('window.localStorage'), `${relative}: localStorage branch`)
      assert.ok(html.includes('window.sessionStorage'), `${relative}: sessionStorage branch`)
    }
  })
} else {
  test('theme-build: default values land in every page head/style', () => {
    for (const file of htmlPages()) {
      const html = fs.readFileSync(file, 'utf8')
      const label = path.relative(DIST, file)
      const styleAttr = html.match(/<html\b[^>]*\bstyle="([^"]*)"/)?.[1]
      assert.ok(styleAttr, `${label}: <html style> is missing`)
      for (const fragment of DEFAULT_STYLE) {
        assert.ok(styleAttr.includes(fragment), `${label}: html style should include ${fragment}`)
      }
    }
  })

  test('theme-build: home renders the built-in defaults and no QA fixture values', () => {
    const html = readDist('index.html')
    assert.ok(html.includes(`<title>${DEFAULT_TITLE}`), 'default document title')
    assert.ok(html.includes(DEFAULT_SUBTITLE), 'default subtitle')
    assert.ok(html.includes(DEFAULT_FOOTER), 'default footer text')
    assert.equal(html.indexOf('index-notice__text'), -1, 'empty index_notice renders nothing')
    assert.equal(html.indexOf('class="pop-notice"'), -1, 'pop_enabled=false renders no popup')
    assert.equal(html.indexOf('data-pop-mode="'), -1, 'no popup mode markup')

    for (const file of walk(DIST)) {
      if (!/\.(?:html|json|xml|txt|js|css)$/.test(file)) continue
      const text = fs.readFileSync(file, 'utf8')
      assert.equal(
        text.includes(QA_MARKER),
        false,
        `${path.relative(DIST, file)} leaks the QA fixture marker`,
      )
    }
  })

  test('theme-build: post page shows the default TOC and views meta', () => {
    const html = readDist('posts/markdown-longform-guide/index.html')
    assert.ok(html.includes('class="toc-card'), 'TOC markup renders by default')
    assert.equal(html.split('次浏览').length - 1, 2, 'meta row + interactions both show views')
    assert.ok(html.includes('data-view-count'))
  })

  test('theme-build: sidebar uses the default widget order', () => {
    const html = readDist('index.html')
    const order = ['profile', 'categories', 'tags', 'recent', 'random'].map((widget) =>
      html.indexOf(`id="widget-${widget}"`),
    )
    assert.ok(order.every((index) => index >= 0), 'default widgets all render')
    assert.deepEqual([...order].sort((a, b) => a - b), order, 'default order preserved')
    assert.equal(
      html.indexOf('id="widget-notice"'),
      -1,
      'empty index_notice hides the notice widget',
    )
  })
}
