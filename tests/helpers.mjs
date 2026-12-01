/**
 * Shared HTTP helpers for the QA gate (docs/SPEC.md §8).
 *
 * The tests talk to a running admin over HTTP exactly like the blog and the
 * browser do; they never import product code. That keeps the gate honest:
 * it verifies the contract, not the implementation.
 */

export const ADMIN_BASE = (process.env.ADMIN_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, '')
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'admin'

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
  const h = new Headers(headers)
  let payload = body ?? null

  if (json !== undefined) {
    h.set('content-type', 'application/json')
    payload = JSON.stringify(json)
  }
  if (origin) h.set('origin', origin)
  if (useSession && sessionCookie) h.set('cookie', sessionCookie)

  return fetch(`${ADMIN_BASE}${path}`, { method, headers: h, body: payload, redirect: 'manual' })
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
