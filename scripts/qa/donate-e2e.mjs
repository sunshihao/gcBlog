#!/usr/bin/env node
/**
 * Headless browser check for the article donate popover + like/view actions
 * (bead blog-gh6, SPEC §6.7.2 / §5).
 *
 * Dependency-free: launches Chrome (`CHROME_BIN` or the macOS default) with
 * the DevTools protocol over Node's built-in WebSocket, drives real mouse /
 * keyboard input, and reads computed geometry. No Playwright/Puppeteer.
 *
 * Usage:
 *   node scripts/qa/donate-e2e.mjs --base http://127.0.0.1:4321
 *   node scripts/qa/donate-e2e.mjs --base http://localhost:4321 --slug my-post
 *
 * What it asserts:
 *   desktop (1440x900)
 *     - popover starts hidden and hovering the inline button does NOT open it
 *     - click opens it above the button, fully inside the viewport, QR loaded,
 *       position:absolute (not fixed)
 *     - click outside closes; click + Esc closes and returns focus
 *     - like click POSTs /api/posts/:slug/reactions 200 -> aria-pressed,
 *       "已喜欢", count +1
 *     - first visit POSTs /api/posts/:slug/views once -> 204
 *   mobile (390x844)
 *     - click opens a fixed bottom drawer at full width with its mask
 *     - mask click closes it
 *
 * It picks a published post whose donate block renders and whose like count
 * is 0, so "+1" is observable (the reaction is keyed by IP hash, so a post
 * liked earlier from this machine would not increment again).
 *
 * Exit code 0 = all checks pass. Writes screenshots + a log under
 * $TMPDIR/gascity-qa-artifacts/donate-<base-slug>/.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const args = process.argv.slice(2)
function arg(name, fallback = undefined) {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

const BASE = (arg('base', 'http://127.0.0.1:4321')).replace(/\/+$/, '')
const CHROME =
  process.env.CHROME_BIN ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const ARTIFACTS = path.join(
  process.env.QA_ARTIFACTS_DIR || path.join(os.tmpdir(), 'gascity-qa-artifacts'),
  `donate-${BASE.replace(/[^a-z0-9]+/gi, '-')}`,
)

let failures = 0
const logLines = []
function say(line) {
  console.log(line)
  logLines.push(line)
}
function pass(label, detail = '') {
  say(`PASS  ${label}${detail ? `  [${detail}]` : ''}`)
}
function fail(label, detail = '') {
  failures += 1
  say(`FAIL  ${label}${detail ? `  [${detail}]` : ''}`)
}
function check(cond, label, detail = '') {
  if (cond) pass(label, detail)
  else fail(label, detail)
  return cond
}

// ---------------------------------------------------------------------------
// HTTP helpers against the blog origin (the dev/preview proxy forwards /api).
// ---------------------------------------------------------------------------
async function getJson(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`)
  return res.json()
}

async function pickPost() {
  const theme = await getJson(`${BASE}/api/theme`)
  const t = theme.values ?? {}
  const qr = Boolean(t.donate_wechat || t.donate_alipay)
  if (!t.donate_enabled || !qr) {
    if (arg('require-donate')) {
      throw new Error(
        `donate not configured on this site (donate_enabled=${t.donate_enabled}, qr=${qr}) — cannot run the visual checks`,
      )
    }
    say(
      `SKIP  donate block not configured on ${BASE} (donate_enabled=${t.donate_enabled}, qr=${qr}) — nothing to verify`,
    )
    return null
  }
  const list = await getJson(`${BASE}/api/posts?status=published&limit=50`)
  const items = list.items ?? []
  if (items.length === 0) throw new Error('no published posts')
  for (const item of items.slice(0, 15)) {
    const post = await getJson(`${BASE}/api/posts/${encodeURIComponent(item.slug)}`)
    const effective = post.donate_enabled === null ? Boolean(t.donate_enabled) : Boolean(post.donate_enabled)
    if (effective && (post.likes ?? 0) === 0) return post
  }
  const fallback = await getJson(`${BASE}/api/posts/${encodeURIComponent(items[0].slug)}`)
  say(`WARN  no published post with likes=0 — falling back to ${fallback.slug}; "+1" may be idempotent`)
  return fallback
}

// ---------------------------------------------------------------------------
// Minimal CDP client.
// ---------------------------------------------------------------------------
class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
    this.id = 0
    this.pending = new Map()
    this.events = []
    this.sessionId = undefined
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = resolve
      this.ws.onerror = (e) => reject(new Error(`CDP socket error: ${e?.message ?? e}`))
    })
    this.ws.onmessage = (event) => {
      let msg
      try {
        msg = JSON.parse(event.data)
      } catch {
        return
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`))
        else resolve(msg.result)
      } else if (msg.method) {
        this.events.push(msg)
      }
    }
  }

  send(method, params = {}, sessionId = this.sessionId) {
    const id = ++this.id
    const payload = { id, method, params }
    if (sessionId) payload.sessionId = sessionId
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify(payload))
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`CDP timeout: ${method}`))
        }
      }, 15000)
    })
  }

  close() {
    try {
      this.ws.close()
    } catch {
      /* ignore */
    }
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer()
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
    srv.on('error', reject)
  })
}

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return await res.json()
    } catch {
      /* not up yet */
    }
    await sleep(150)
  }
  throw new Error(`timeout waiting for ${url}`)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  fs.mkdirSync(ARTIFACTS, { recursive: true })

  const slugOverride = arg('slug')
  const post = slugOverride
    ? await getJson(`${BASE}/api/posts/${encodeURIComponent(slugOverride)}`)
    : await pickPost()
  if (!post) {
    fs.writeFileSync(path.join(ARTIFACTS, 'donate-e2e.log'), logLines.join('\n') + '\n')
    process.exit(0)
  }
  const slug = post.slug
  say(`INFO  base=${BASE} post=${slug} likes=${post.likes} views=${post.views}`)

  const debugPort = await freePort()
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'donate-qa-profile-'))
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-sandbox',
      // Without these the headless window backgrounds/occludes the page after
      // ~40ms, which fires window blur -> focusout/focusin on the donate
      // button (re-opening the popover after Esc) and freezes CSS entry
      // animations mid-flight (drawer measured at translateY(100%)).
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

  let cdp
  try {
    const version = await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`)
    cdp = new Cdp(version.webSocketDebuggerUrl)
    await cdp.ready

    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' }, undefined)
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    cdp.sessionId = sessionId

    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Network.enable')
    // Keep the page focused and visible: a backgrounded page fires window
    // blur -> focusout/focusin on the donate button (which the popover's
    // focusin handler treats as "open") and pauses CSS entry animations.
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    try {
      await cdp.send('Page.setWebLifecycleState', { state: 'active' })
    } catch {
      // older Chrome builds reject this; the flags above already help
    }
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
    })

    // ---- helpers bound to the session -------------------------------------
    const evaluate = async (expression, { awaitPromise = false } = {}) => {
      const res = await cdp.send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise,
      })
      if (res.exceptionDetails) {
        throw new Error(
          `evaluate failed: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`,
        )
      }
      return res.result.value
    }
    const mouseMove = (x, y) =>
      cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 })
    const click = async (x, y) => {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    }
    const pressEscape = async () => {
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'rawKeyDown',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
        nativeVirtualKeyCode: 27,
      })
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
        nativeVirtualKeyCode: 27,
      })
    }
    const waitFor = async (expression, timeoutMs = 8000, intervalMs = 120) => {
      const start = Date.now()
      while (Date.now() - start < timeoutMs) {
        if (await evaluate(expression)) return true
        await sleep(intervalMs)
      }
      return false
    }
    const state = () =>
      evaluate(`(() => {
        const pop = document.querySelector('[data-donate-pop]');
        const mask = document.querySelector('[data-donate-mask]');
        const btn = document.querySelector('[data-donate-toggle]');
        if (!pop || !btn) return { missing: true };
        const r = pop.getBoundingClientRect();
        const cs = getComputedStyle(pop);
        const img = pop.querySelector('img');
        const ir = img ? img.getBoundingClientRect() : null;
        const ms = mask ? getComputedStyle(mask) : null;
        return {
          hidden: pop.hidden,
          maskHidden: mask ? mask.hidden : true,
          maskDisplay: ms ? ms.display : 'none',
          pos: cs.position,
          radius: cs.borderTopLeftRadius,
          rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height },
          qr: img ? { complete: img.complete, naturalWidth: img.naturalWidth, w: ir.width, h: ir.height } : null,
          expanded: btn.getAttribute('aria-expanded'),
          viewport: { w: innerWidth, h: innerHeight },
        };
      })()`)
    const rectOf = (selector) =>
      evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      })()`)
    const centerOf = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 })
    // The popover has a 120ms entry animation (desktop: translateY(6px)->0,
    // mobile drawer: translate(-50%,100%)->(-50%,0)); measure only once it has
    // settled, or the rect reads mid-flight.
    const settlePopover = async (timeoutMs = 3000) => {
      const start = Date.now()
      while (Date.now() - start < timeoutMs) {
        if ((await evaluate(`document.querySelector('[data-donate-pop]')?.getAnimations().length ?? 0`)) === 0) return true
        await sleep(80)
      }
      return false
    }
    const shot = async (name) => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
      const file = path.join(ARTIFACTS, name)
      fs.writeFileSync(file, Buffer.from(data, 'base64'))
      return file
    }
    // A hidden/backgrounded page invalidates both the Esc and drawer checks;
    // surface it in any failure detail rather than silently mismeasuring.
    const pageVisibility = () =>
      evaluate(`({ state: document.visibilityState, focus: document.hasFocus() })`).then(
        (v) => `${v.state}/focus=${v.focus}`,
      )

    // Track API calls the page performs.
    const requests = new Map()
    const apiCalls = [] // {method, url, status}
    const eventLoop = setInterval(() => {
      while (cdp.events.length) {
        const ev = cdp.events.shift()
        if (ev.method === 'Network.requestWillBeSent') {
          requests.set(ev.params.requestId, {
            method: ev.params.request.method,
            url: ev.params.request.url,
          })
        } else if (ev.method === 'Network.responseReceived') {
          const req = requests.get(ev.params.requestId)
          if (req && /\/api\/posts\/[^/]+\/(reactions|views)/.test(req.url)) {
            apiCalls.push({ method: req.method, url: req.url, status: ev.params.response.status })
          }
        }
      }
    }, 50)

    // ---------------------------------------------------------------------
    // Desktop
    // ---------------------------------------------------------------------
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    })
    const url = `${BASE}/posts/${encodeURIComponent(slug)}`
    await cdp.send('Page.navigate', { url })
    const hydrated = await waitFor(
      `document.readyState === 'complete' && !!document.querySelector('[data-post-actions]')`,
      12000,
    )
    check(hydrated, 'desktop: post page loaded with the interactions row')

    const hoverable = await evaluate(`matchMedia('(hover: hover)').matches`)
    const donateVisible = await evaluate(`!!document.querySelector('[data-donate-toggle]')`)
    check(donateVisible, 'desktop: donate button rendered (inline variant)')

    // inline variant class?
    check(
      await evaluate(`!!document.querySelector('.donate-widget--inline .donate-pop--inline')`),
      'desktop: inline widget/popover classes present',
    )

    const btnRect = await rectOf('[data-donate-toggle]')
    await sleep(150)
    let st = await state()
    check(st.hidden === true, 'desktop: popover hidden before interaction')
    check(st.expanded === 'false', 'desktop: aria-expanded=false before interaction')

    if (hoverable) {
      const c = centerOf(btnRect)
      await mouseMove(c.x, c.y)
      await sleep(400)
      st = await state()
      check(st.hidden === true, 'desktop: hover does NOT auto-open the inline popover')
    } else {
      say('SKIP  desktop: hover check (matchMedia(hover) is false in this environment)')
    }

    // Open by click.
    {
      const c = centerOf(btnRect)
      await click(c.x, c.y)
      const opened = await waitFor(
        `!document.querySelector('[data-donate-pop]').hidden`,
        3000,
      )
      check(opened, 'desktop: click opens the popover')
      check(await settlePopover(), 'desktop: entry animation settled')
      st = await state()
      check(st.pos === 'absolute', 'desktop: popover position is absolute (inside the card)', st.pos)
      check(
        st.rect.bottom <= btnRect.top + 2,
        'desktop: popover sits above the button',
        `pop.bottom=${st.rect.bottom.toFixed(1)} btn.top=${btnRect.top.toFixed(1)}`,
      )
      check(
        st.rect.top >= 0 && st.rect.left >= 0 && st.rect.right <= st.viewport.w,
        'desktop: popover fully inside the viewport',
        `rect=${Math.round(st.rect.left)},${Math.round(st.rect.top)}..${Math.round(st.rect.right)},${Math.round(st.rect.bottom)} vp=${st.viewport.w}x${st.viewport.h}`,
      )
      check(st.rect.height > 150, 'desktop: popover has real height', `${st.rect.height.toFixed(1)}px`)
      check(
        st.qr && st.qr.complete && st.qr.naturalWidth > 0 && st.qr.w > 100,
        'desktop: QR image loaded and visible',
        st.qr ? `natural=${st.qr.naturalWidth} css=${st.qr.w}x${st.qr.h}` : 'no img',
      )
      check(st.expanded === 'true', 'desktop: aria-expanded=true while open')
      await shot('desktop-open.png')
    }

    // Close by clicking outside (the views caption sits in the same row).
    {
      const outside = await rectOf('.post-actions__views')
      const c = centerOf(outside)
      await click(c.x, c.y)
      const closed = await waitFor(`document.querySelector('[data-donate-pop]').hidden`, 3000)
      check(closed, 'desktop: click outside closes the popover')
    }

    // Reopen, close with Esc, focus returns to the button.
    {
      const c = centerOf(await rectOf('[data-donate-toggle]'))
      await click(c.x, c.y)
      const opened = await waitFor(`!document.querySelector('[data-donate-pop]').hidden`, 3000)
      check(opened, 'desktop: popover reopens on second click')
      await evaluate(
        `window.__qaKeys = []; window.__qaKeyListener = (e) => window.__qaKeys.push(e.key); document.addEventListener('keydown', window.__qaKeyListener, true);`,
      )
      await pressEscape()
      const closed = await waitFor(`document.querySelector('[data-donate-pop]').hidden`, 3000)
      const keys = await evaluate(`window.__qaKeys`)
      check(
        closed,
        'desktop: Esc closes the popover',
        `keydowns seen by page=[${keys.join(',')}] page=${await pageVisibility()}`,
      )
      await evaluate(`document.removeEventListener('keydown', window.__qaKeyListener, true)`)
      check(
        await evaluate(`document.activeElement === document.querySelector('[data-donate-toggle]')`),
        'desktop: focus returns to the donate button after Esc',
      )
    }

    // Like: count +1 and pressed state (post was picked with likes=0).
    {
      const likeRect = await rectOf('[data-like]')
      const before = await evaluate(
        `Number(document.querySelector('[data-like-count]').textContent.replace(/[^0-9]/g, ''))`,
      )
      const c = centerOf(likeRect)
      await click(c.x, c.y)
      const pressed = await waitFor(
        `document.querySelector('[data-like]').getAttribute('aria-pressed') === 'true'`,
        6000,
      )
      check(pressed, 'desktop: like click -> aria-pressed=true')
      check(
        (await evaluate(`document.querySelector('[data-like-label]').textContent.trim()`)) === '已喜欢',
        'desktop: like label switches to 已喜欢',
      )
      const after = await evaluate(
        `Number(document.querySelector('[data-like-count]').textContent.replace(/[^0-9]/g, ''))`,
      )
      check(
        after === before + 1,
        'desktop: like count increments by 1',
        `${before} -> ${after}`,
      )
      await sleep(300)
      const reactionCalls = apiCalls.filter((c2) => /\/reactions$/.test(c2.url))
      check(
        reactionCalls.some((c2) => c2.method === 'POST' && c2.status === 200),
        'desktop: POST /api/posts/:slug/reactions returned 200',
        reactionCalls.map((c2) => `${c2.method} ${c2.status}`).join(',') || 'no call captured',
      )
    }

    // Views: one POST on first visit, status 204.
    {
      await sleep(400)
      const viewCalls = apiCalls.filter((c2) => /\/views$/.test(c2.url))
      check(
        viewCalls.length === 1 && viewCalls[0].method === 'POST' && viewCalls[0].status === 204,
        'desktop: first visit records one POST /views with 204',
        viewCalls.map((c2) => `${c2.method} ${c2.status}`).join(',') || 'no call captured',
      )
      check(
        (await evaluate(`(() => { try { return sessionStorage.getItem('gascity:viewed:${slug.replace(/'/g, "\\'")}'); } catch { return null; } })()`)) === '1',
        'desktop: sessionStorage marks the post as viewed',
      )
    }

    // ---------------------------------------------------------------------
    // Mobile 390x844
    // ---------------------------------------------------------------------
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    })
    await cdp.send('Page.navigate', { url })
    const mobileReady = await waitFor(
      `document.readyState === 'complete' && !!document.querySelector('[data-donate-toggle]')`,
      12000,
    )
    check(mobileReady, 'mobile: post page loaded at 390px')
    check(
      (await evaluate(`matchMedia('(max-width: 768px)').matches && innerWidth === 390`)),
      'mobile: viewport is 390px wide',
    )

    {
      const btnRectM = await rectOf('[data-donate-toggle]')
      await sleep(150)
      let mst = await state()
      check(mst.hidden === true, 'mobile: popover hidden before tap')

      const c = centerOf(btnRectM)
      await click(c.x, c.y)
      const opened = await waitFor(`!document.querySelector('[data-donate-pop]').hidden`, 3000)
      check(opened, 'mobile: tap opens the drawer')
      check(await settlePopover(), 'mobile: entry animation settled')
      mst = await state()
      check(mst.pos === 'fixed', 'mobile: drawer position is fixed', mst.pos)
      check(
        Math.abs(mst.rect.left) <= 1 && Math.abs(mst.rect.width - 390) <= 1,
        'mobile: drawer spans the viewport width',
        `left=${mst.rect.left} width=${mst.rect.width}`,
      )
      check(
        Math.abs(mst.rect.bottom - mst.viewport.h) <= 1,
        'mobile: drawer hugs the bottom edge',
        `bottom=${mst.rect.bottom} vp.h=${mst.viewport.h} page=${await pageVisibility()}`,
      )
      check(mst.qr && mst.qr.complete && mst.qr.naturalWidth > 0, 'mobile: QR image loaded in the drawer')
      check(mst.maskHidden === false, 'mobile: mask shown with the drawer')
      check(mst.maskDisplay !== 'none', 'mobile: mask is displayed', mst.maskDisplay)
      await shot('mobile-open.png')

      // Tap the mask above the drawer.
      const maskRect = await evaluate(`(() => { const m = document.querySelector('[data-donate-mask]'); const r = m.getBoundingClientRect(); return { top: r.top, left: r.left, width: r.width, height: r.height }; })()`)
      await click(maskRect.left + maskRect.width / 2, Math.max(maskRect.top + 40, 40))
      const closed = await waitFor(`document.querySelector('[data-donate-pop]').hidden`, 3000)
      check(closed, 'mobile: mask tap closes the drawer')
      check(
        await evaluate(`document.querySelector('[data-donate-mask]').hidden`),
        'mobile: mask hides again after close',
      )
    }
  } finally {
    if (cdp) cdp.close()
    chrome.kill('SIGKILL')
    try {
      fs.rmSync(profile, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }

  const summary = failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`
  say(`RESULT  ${BASE} -> ${summary}`)
  fs.writeFileSync(path.join(ARTIFACTS, 'donate-e2e.log'), logLines.join('\n') + '\n')
  say(`INFO  artifacts: ${ARTIFACTS}`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((error) => {
  console.error(`ERROR ${error?.stack ?? error}`)
  try {
    fs.mkdirSync(ARTIFACTS, { recursive: true })
    fs.writeFileSync(path.join(ARTIFACTS, 'donate-e2e.log'), logLines.join('\n') + `\nERROR ${error}\n`)
  } catch {
    /* ignore */
  }
  process.exit(1)
})
