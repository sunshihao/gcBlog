/**
 * Shared HTTP helpers for the QA gate (docs/SPEC.md §8).
 *
 * The tests talk to a running admin over HTTP exactly like the blog and the
 * browser do; they never import product code. That keeps the gate honest:
 * it verifies the contract, not the implementation.
 *
 * SAFETY (bead blog-5lp, 2026-12-08 incident): `ADMIN_BASE` has **no default**.
 * These suites write and delete data; they once ran against the live admin on
 * :3000 and wiped the owner's theme config. So:
 *   - without `ADMIN_BASE_URL` every request throws with a hint — nothing is
 *     ever sent to an implicit default;
 *   - pointing at port 3000 (the live admin's default port, docs/DEPLOY.md §1)
 *     without an explicit `ALLOW_LIVE_DB=1` exits the process at import time,
 *     before any HTTP request.
 * QA scripts that deliberately use a scratch DB on the default port
 * (scripts/qa/gate.sh) pass `ALLOW_LIVE_DB=1` themselves.
 */

const UNSET_HINT =
  'ADMIN_BASE_URL 未设置：请显式指向测试实例，例如 ' +
  'ADMIN_BASE_URL=http://127.0.0.1:3311（禁止默认打 127.0.0.1:3000）'

export const ADMIN_BASE = (process.env.ADMIN_BASE_URL ?? '').replace(/\/+$/, '')
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'admin'

/** ADMIN_BASE, or throw with the configuration hint when unset. */
export function adminBase() {
  if (!ADMIN_BASE) throw new Error(UNSET_HINT)
  return ADMIN_BASE
}

/**
 * Refuse to run contract tests against the live admin port (3000) unless the
 * caller explicitly opted in with ALLOW_LIVE_DB=1. Exits the process; there is
 * no safe way to continue. With ADMIN_BASE_URL unset it also exits — the
 * suites must never fall back to an implicit target.
 */
export function assertSafeAdminBase(base = ADMIN_BASE) {
  if (!base) {
    console.error(`[tests] ${UNSET_HINT}`)
    process.exit(1)
  }
  let url
  try {
    url = new URL(base)
  } catch {
    // 非法 URL 留给请求路径报错；这里只拦截已知危险目标。
    return base
  }
  if (url.port === '3000' && process.env.ALLOW_LIVE_DB !== '1') {
    console.error(
      `[tests] 拒绝执行：ADMIN_BASE_URL 指向 ${base}，而 3000 是 live admin 的默认端口。\n` +
        '[tests] 契约测试会写入/删除数据。请用独立端口 + *.test.db 的临时实例\n' +
        '[tests] （模板：bash scripts/qa/theme-e2e.sh / scripts/qa/gate.sh）。\n' +
        '[tests] 若确认目标就是你的 scratch 实例，显式设置 ALLOW_LIVE_DB=1 再跑。',
    )
    process.exit(1)
  }
  return base
}

// Import-time guard: any suite that pulls in these helpers fails fast when
// unset or pointed at the live port — before a single HTTP request.
assertSafeAdminBase()

let sessionCookie = ''

export function currentCookie() {
  return sessionCookie
}

export function clearSession() {
  sessionCookie = ''
}

/**
 * fetch() against the admin with a small cookie jar for the `sid` session.
 * `useSession: true` sends the cookie captured by login().
 */
export async function request(path, options = {}) {
  const { method = 'GET', json, body, headers = {}, origin, useSession = false } = options
  const base = adminBase()
  const h = new Headers(headers)
  let payload = body ?? null

  if (json !== undefined) {
    h.set('content-type', 'application/json')
    payload = JSON.stringify(json)
  }
  if (origin) h.set('origin', origin)
  if (useSession && sessionCookie) h.set('cookie', sessionCookie)

  return fetch(`${base}${path}`, { method, headers: h, body: payload, redirect: 'manual' })
}

/** Same as request() but parses the body: JSON when possible, raw text otherwise. */
export async function jsonRequest(path, options = {}) {
  const res = await request(path, options)
  const text = await res.text()
  let data = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  return { res, data, text }
}

/** Log in and remember the sid cookie. Returns the Set-Cookie headers for inspection. */
export async function login(password = ADMIN_PASSWORD) {
  const res = await request('/api/auth/login', { method: 'POST', json: { password } })
  const setCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie') ?? '']

  const sidCookie = setCookies
    .map((entry) => entry.split(';')[0].trim())
    .find((entry) => entry.startsWith('sid='))

  if (res.status === 204 && sidCookie && sidCookie !== 'sid=') {
    sessionCookie = sidCookie
  }
  return { res, setCookies, sidCookie }
}

export function assertErrorBody(assert, data, code) {
  assert.ok(
    data && typeof data === 'object' && !Array.isArray(data),
    `expected an error object, got: ${JSON.stringify(data)}`,
  )
  assert.equal(data.error, code)
}
