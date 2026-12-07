import type {
  AdminGuestbookEntry,
  GuestbookStatus,
  PublicGuestbookEntry,
} from '@gascity/shared'

import { getDb, nowIso } from '../db.ts'

/** 与文章评论相同的限流口径：同一 IP 10 分钟内最多 3 条（SPEC §8.2）。 */
export const GUESTBOOK_RATE_WINDOW_MS = 10 * 60 * 1000
export const GUESTBOOK_RATE_LIMIT = 3

export function recentGuestbookCount(ipHash: string): number {
  const since = new Date(Date.now() - GUESTBOOK_RATE_WINDOW_MS).toISOString()
  return (
    getDb()
      .prepare('SELECT COUNT(*) AS count FROM guestbook WHERE ip_hash = ? AND created_at >= ?')
      .get(ipHash, since) as { count: number }
  ).count
}

const ADMIN_SELECT = `
  SELECT id, author, email, body, body_html, status, created_at, ip_hash, reply_body, reply_at
  FROM guestbook
`
const PUBLIC_SELECT = `
  SELECT id, author, body, body_html, created_at, reply_body, reply_at
  FROM guestbook
`

/** 公开列表：仅 approved，created_at DESC（SPEC §8.2）。 */
export function listPublicGuestbook(
  page: number,
  limit: number,
): { items: PublicGuestbookEntry[]; total: number } {
  const db = getDb()
  const total = (
    db.prepare("SELECT COUNT(*) AS count FROM guestbook WHERE status = 'approved'").get() as {
      count: number
    }
  ).count
  const items = db
    .prepare(
      `${PUBLIC_SELECT}
       WHERE status = 'approved'
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(limit, (page - 1) * limit) as PublicGuestbookEntry[]
  return { items, total }
}

/** 管理端列表：任意状态（含 email），分页同公开（SPEC §8.2）。 */
export function listAdminGuestbook(
  status: GuestbookStatus | 'all',
  page: number,
  limit: number,
): { items: AdminGuestbookEntry[]; total: number } {
  const db = getDb()
  const where = status === 'all' ? '' : 'WHERE status = @status'
  const params = status === 'all' ? {} : { status }
  const total = (
    db.prepare(`SELECT COUNT(*) AS count FROM guestbook ${where}`).get(params) as {
      count: number
    }
  ).count
  const items = db
    .prepare(
      `${ADMIN_SELECT} ${where}
       ORDER BY created_at DESC, id DESC
       LIMIT @limit OFFSET @offset`,
    )
    .all({ ...params, limit, offset: (page - 1) * limit }) as AdminGuestbookEntry[]
  return { items, total }
}

export function getGuestbookEntry(id: number): AdminGuestbookEntry | undefined {
  return getDb().prepare(`${ADMIN_SELECT} WHERE id = ?`).get(id) as
    | AdminGuestbookEntry
    | undefined
}

export interface NewGuestbookEntry {
  author: string
  email: string | null
  body: string
  bodyHtml: string
  ipHash: string
}

export function createGuestbookEntry(input: NewGuestbookEntry): {
  id: number
  status: GuestbookStatus
} {
  const result = getDb()
    .prepare(
      `INSERT INTO guestbook (author, email, body, body_html, status, created_at, ip_hash)
       VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .run(input.author, input.email, input.body, input.bodyHtml, nowIso(), input.ipHash)
  return { id: Number(result.lastInsertRowid), status: 'pending' }
}

export interface GuestbookPatch {
  status?: GuestbookStatus
  reply_body?: string | null
}

/**
 * 部分更新：`reply_body` 非空时写 `reply_at`；显式清空回复时同时清掉 `reply_at`。
 * 未传的字段保持原值。
 */
export function updateGuestbookEntry(
  id: number,
  patch: GuestbookPatch,
): AdminGuestbookEntry | undefined {
  const existing = getGuestbookEntry(id)
  if (!existing) return undefined

  const status = patch.status ?? existing.status
  let replyBody = existing.reply_body
  let replyAt = existing.reply_at
  if (patch.reply_body !== undefined) {
    replyBody = patch.reply_body
    replyAt = replyBody ? nowIso() : null
  }

  getDb()
    .prepare(
      'UPDATE guestbook SET status = ?, reply_body = ?, reply_at = ? WHERE id = ?',
    )
    .run(status, replyBody, replyAt, id)
  return getGuestbookEntry(id)
}

export function deleteGuestbookEntry(id: number): boolean {
  const result = getDb().prepare('DELETE FROM guestbook WHERE id = ?').run(id)
  return result.changes > 0
}
