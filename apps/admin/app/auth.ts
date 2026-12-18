import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { adminRoot } from './db.ts'
import { unauthorized } from './http.ts'

const COOKIE_NAME = 'sid'
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const SESSION_TTL_SECONDS = Math.floor(SESSION_TTL_MS / 1000)

/** sid -> 过期时间（毫秒）。进程内存储，重启后需要重新登录。 */
const sessions = new Map<string, number>()

export function adminPassword(): string {
  return process.env.ADMIN_PASSWORD ?? 'admin'
}

function safeEqual(a: string, b: string): boolean {
  const left = createHash('sha256').update(a, 'utf8').digest()
  const right = createHash('sha256').update(b, 'utf8').digest()
  return timingSafeEqual(left, right)
}

/** 校验口令；成功返回新的 session id，失败返回 null。 */
export function loginWithPassword(password: unknown): string | null {
  if (typeof password !== 'string' || password.length === 0) return null
  if (!safeEqual(password, adminPassword())) return null

  const sid = randomBytes(32).toString('hex')
  sessions.set(sid, Date.now() + SESSION_TTL_MS)
  return sid
}

export function parseCookieHeader(header: string | null): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (!header) return cookies
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index === -1) continue
    const key = part.slice(0, index).trim()
    if (!key) continue
    cookies[key] = decodeURIComponent(part.slice(index + 1).trim())
  }
  return cookies
}

export function sessionId(request: Request): string | null {
  return parseCookieHeader(request.headers.get('cookie'))[COOKIE_NAME] ?? null
}

export function isAuthenticated(request: Request): boolean {
  const sid = sessionId(request)
  if (!sid) return false
  const expiresAt = sessions.get(sid)
  if (!expiresAt) return false
  if (expiresAt <= Date.now()) {
    sessions.delete(sid)
    return false
  }
  return true
}

export function requireAuth(request: Request): void {
  if (!isAuthenticated(request)) throw unauthorized()
}

export function destroySession(request: Request): void {
  const sid = sessionId(request)
  if (sid) sessions.delete(sid)
}

/** Set-Cookie：HttpOnly; SameSite=Lax; Path=/（SPEC §3）。 */
export function sessionCookie(sid: string): string {
  return `${COOKIE_NAME}=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SECONDS}`
}

export function clearedSessionCookie(): string {
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
}

// ---------------------------------------------------------------------------
// 访客 / IP 哈希：sha256(ip + 每站随机 salt)，不存原始 IP（SPEC §2）
// ---------------------------------------------------------------------------

const saltPath = path.join(adminRoot, 'data', 'visitor-salt')
let cachedSalt: string | null = null

function visitorSalt(): string {
  if (cachedSalt) return cachedSalt
  try {
    const existing = fs.readFileSync(saltPath, 'utf8').trim()
    if (existing.length >= 32) {
      cachedSalt = existing
      return existing
    }
  } catch {
    // 首次运行：下面生成
  }
  fs.mkdirSync(path.dirname(saltPath), { recursive: true })
  const salt = randomBytes(32).toString('hex')
  fs.writeFileSync(saltPath, salt, { mode: 0o600 })
  cachedSalt = salt
  return salt
}

/** 请求方 IP：node-fetch-server 注入的 x-gc-client-ip 优先。 */
export function clientIp(request: Request): string {
  return (
    request.headers.get('x-gc-client-ip')?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    '127.0.0.1'
  )
}

export function hashVisitor(request: Request): string {
  return hashVisitorIp(clientIp(request))
}

/** 按给定 IP 算同一个访客哈希（边缘命中上报用，IP 来自 serve.js 透传）。 */
export function hashVisitorIp(ip: string): string {
  return createHash('sha256')
    .update(`${ip}:${visitorSalt()}`, 'utf8')
    .digest('hex')
}
