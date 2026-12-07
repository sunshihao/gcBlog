import type { AdminComment, CommentStatus, PublicComment } from '@gascity/shared'

import { getDb, nowIso } from '../db.ts'

export const COMMENT_RATE_WINDOW_MS = 10 * 60 * 1000
export const COMMENT_RATE_LIMIT = 3

export function recentCommentCount(ipHash: string): number {
  const since = new Date(Date.now() - COMMENT_RATE_WINDOW_MS).toISOString()
  return (
    getDb()
      .prepare('SELECT COUNT(*) AS count FROM comments WHERE ip_hash = ? AND created_at >= ?')
      .get(ipHash, since) as { count: number }
  ).count
}

export function listApprovedComments(postId: number): PublicComment[] {
  return getDb()
    .prepare(
      `SELECT id, author, body, body_html, created_at
       FROM comments
       WHERE post_id = ? AND status = 'approved'
       ORDER BY created_at ASC, id ASC`,
    )
    .all(postId) as PublicComment[]
}

export interface NewComment {
  postId: number
  author: string
  email: string | null
  body: string
  bodyHtml: string
  ipHash: string
}

export function createComment(input: NewComment): { id: number; status: CommentStatus } {
  const result = getDb()
    .prepare(
      `INSERT INTO comments (post_id, author, email, body, body_html, status, created_at, ip_hash)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .run(input.postId, input.author, input.email, input.body, input.bodyHtml, nowIso(), input.ipHash)
  return { id: Number(result.lastInsertRowid), status: 'pending' }
}

const ADMIN_COMMENT_SELECT = `
  SELECT c.id, c.post_id, p.slug AS post_slug, c.author, c.body, c.body_html, c.status, c.created_at
  FROM comments c
  JOIN posts p ON p.id = c.post_id
`

export function listComments(status: CommentStatus | 'all'): AdminComment[] {
  const db = getDb()
  if (status === 'all') {
    return db
      .prepare(`${ADMIN_COMMENT_SELECT} ORDER BY c.created_at DESC, c.id DESC`)
      .all() as AdminComment[]
  }
  return db
    .prepare(`${ADMIN_COMMENT_SELECT} WHERE c.status = ? ORDER BY c.created_at DESC, c.id DESC`)
    .all(status) as AdminComment[]
}

export function getComment(id: number): AdminComment | undefined {
  return getDb().prepare(`${ADMIN_COMMENT_SELECT} WHERE c.id = ?`).get(id) as
    | AdminComment
    | undefined
}

export function setCommentStatus(id: number, status: CommentStatus): AdminComment | undefined {
  const result = getDb().prepare('UPDATE comments SET status = ? WHERE id = ?').run(status, id)
  if (result.changes === 0) return undefined
  return getComment(id)
}
