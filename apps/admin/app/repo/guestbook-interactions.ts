import type { GuestbookReply, PublicGuestbookEntry } from '@gascity/shared'

import { getDb, nowIso } from '../db.ts'

/**
 * 留言的点赞 / 点踩 / 单层回复（2026-12-11）。
 *
 * 设计要点：
 * - **投票**用 `guestbook_votes.value` 存 ±1，一个 visitor_hash 一条记录。
 *   改票就是 UPDATE，撤回就是 DELETE（value 归零时）。
 * - **回复只有一层**：`guestbook_replies.entry_id` 指向留言本身，
 *   `reply_to_id` 只用来显示「回复 @某某」，不参与树形嵌套。
 *   这样前端永远只渲染「留言 → 平铺回复列表」，不需要递归。
 */

export interface VoteResult {
  likes: number
  dislikes: number
  my_vote: number
}

/** 聚合一条留言的票数。 */
export function voteCounts(entryId: number): { likes: number; dislikes: number } {
  const row = getDb()
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN value = 1  THEN 1 ELSE 0 END), 0) AS likes,
         COALESCE(SUM(CASE WHEN value = -1 THEN 1 ELSE 0 END), 0) AS dislikes
       FROM guestbook_votes WHERE entry_id = ?`,
    )
    .get(entryId) as { likes: number; dislikes: number }
  return { likes: row.likes, dislikes: row.dislikes }
}

/** 某个访客对一条留言投的票（0 表示没投）。 */
export function myVote(entryId: number, visitorHash: string): number {
  const row = getDb()
    .prepare('SELECT value FROM guestbook_votes WHERE entry_id = ? AND visitor_hash = ?')
    .get(entryId, visitorHash) as { value: number } | undefined
  return row?.value ?? 0
}

/**
 * 投票。`value` 传 0 表示撤回。
 *
 * 同一 visitor 对同一留言只有一条记录（UNIQUE），所以这里用 UPSERT：
 * - value = ±1 → 插入或改票
 * - value = 0  → 删除该记录
 */
export function castVote(
  entryId: number,
  visitorHash: string,
  value: -1 | 0 | 1,
): VoteResult {
  const db = getDb()
  if (value === 0) {
    db.prepare('DELETE FROM guestbook_votes WHERE entry_id = ? AND visitor_hash = ?').run(
      entryId,
      visitorHash,
    )
  } else {
    db.prepare(
      `INSERT INTO guestbook_votes (entry_id, value, visitor_hash, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (entry_id, visitor_hash)
       DO UPDATE SET value = excluded.value, created_at = excluded.created_at`,
    ).run(entryId, value, visitorHash, nowIso())
  }
  return { ...voteCounts(entryId), my_vote: value }
}

/* ---------------------------------------------------------------- 回复投票
   2026-12-11：回复也能点赞/点踩。表结构照抄 guestbook_votes，
   只是外键换成 reply_id。语义完全一致（改票覆盖、0 撤回）。 */

/** 单条回复的票数。 */
function replyVoteCounts(replyId: number): { likes: number; dislikes: number } {
  const row = getDb()
    .prepare(
      `SELECT SUM(CASE WHEN value = 1  THEN 1 ELSE 0 END) AS likes,
              SUM(CASE WHEN value = -1 THEN 1 ELSE 0 END) AS dislikes
         FROM guestbook_reply_votes
        WHERE reply_id = ?`,
    )
    .get(replyId) as { likes: number | null; dislikes: number | null } | undefined
  return { likes: row?.likes ?? 0, dislikes: row?.dislikes ?? 0 }
}

/** 当前访客对某条回复投的票（0 = 没投）。 */
export function myReplyVote(replyId: number, visitorHash: string): number {
  const row = getDb()
    .prepare('SELECT value FROM guestbook_reply_votes WHERE reply_id = ? AND visitor_hash = ?')
    .get(replyId, visitorHash) as { value: number } | undefined
  return row?.value ?? 0
}

/**
 * 对回复投票。`value` 传 0 表示撤回。
 * 与留言投票同样的 UPSERT / DELETE 语义。
 */
export function castReplyVote(
  replyId: number,
  visitorHash: string,
  value: -1 | 0 | 1,
): { likes: number; dislikes: number; my_vote: number } {
  const db = getDb()
  if (value === 0) {
    db.prepare(
      'DELETE FROM guestbook_reply_votes WHERE reply_id = ? AND visitor_hash = ?',
    ).run(replyId, visitorHash)
  } else {
    db.prepare(
      `INSERT INTO guestbook_reply_votes (reply_id, value, visitor_hash, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (reply_id, visitor_hash)
       DO UPDATE SET value = excluded.value, created_at = excluded.created_at`,
    ).run(replyId, value, visitorHash, nowIso())
  }
  return { ...replyVoteCounts(replyId), my_vote: value }
}

/** 读一条留言下的全部已审核回复（单层，时间正序）。 */
export function listReplies(entryId: number): GuestbookReply[] {
  const rows = getDb()
    .prepare(
      `SELECT id, reply_to_id, reply_to_author, author, body, body_html, created_at, is_owner
         FROM guestbook_replies
        WHERE entry_id = ? AND status = 'approved'
        ORDER BY created_at ASC, id ASC`,
    )
    .all(entryId) as Array<{
    id: number
    reply_to_id: number | null
    reply_to_author: string | null
    author: string
    body: string
    body_html: string
    created_at: string
    is_owner: number
  }>
  return rows.map((row) => ({ ...row, is_owner: row.is_owner === 1 }))
}

export interface NewReply {
  entryId: number
  replyToId: number | null
  replyToAuthor: string | null
  author: string
  email: string | null
  body: string
  bodyHtml: string
  ipHash: string | null
  isOwner: boolean
}

/**
 * 新建回复。默认 pending（和留言一样要审核）。
 *
 * `replyToId` 若指向一条**属于别的留言**的回复，直接置空 ——
 * 单层结构下跨留言引用没有意义，静默降级比报错友好。
 */
export function createReply(input: NewReply): { id: number } {
  const db = getDb()

  let replyToId = input.replyToId
  let replyToAuthor = input.replyToAuthor
  if (replyToId !== null) {
    const target = db
      .prepare('SELECT entry_id, author FROM guestbook_replies WHERE id = ?')
      .get(replyToId) as { entry_id: number; author: string } | undefined
    if (!target || target.entry_id !== input.entryId) {
      replyToId = null
      // 保留作者名（可能是前端传来的），但没有合法 target 就不显示「回复 @」
      replyToAuthor = null
    } else {
      replyToAuthor = target.author
    }
  }

  const row = db
    .prepare(
      `INSERT INTO guestbook_replies
         (entry_id, reply_to_id, reply_to_author, author, email, body, body_html,
          status, created_at, ip_hash, is_owner)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    )
    .run(
      input.entryId,
      replyToId,
      replyToAuthor,
      input.author,
      input.email,
      input.body,
      input.bodyHtml,
      nowIso(),
      input.ipHash,
      input.isOwner ? 1 : 0,
    )
  return { id: Number(row.lastInsertRowid) }
}

/** 审核回复（approved / spam）。 */
export function moderateReply(id: number, status: 'approved' | 'spam'): boolean {
  const info = getDb()
    .prepare('UPDATE guestbook_replies SET status = ? WHERE id = ?')
    .run(status, id)
  return info.changes > 0
}

export function deleteReply(id: number): boolean {
  return getDb().prepare('DELETE FROM guestbook_replies WHERE id = ?').run(id).changes > 0
}

/**
 * 给一批留言补上票数与回复（列表渲染用）。
 *
 * 避免 N+1：一次查完所有 entry 的票数，一次查完所有回复。
 */
export function attachInteractions(
  entries: PublicGuestbookEntry[],
): PublicGuestbookEntry[] {
  if (entries.length === 0) return entries
  const db = getDb()
  const ids = entries.map((e) => e.id)
  const placeholders = ids.map(() => '?').join(',')

  const voteRows = db
    .prepare(
      `SELECT entry_id,
              SUM(CASE WHEN value = 1  THEN 1 ELSE 0 END) AS likes,
              SUM(CASE WHEN value = -1 THEN 1 ELSE 0 END) AS dislikes
         FROM guestbook_votes
        WHERE entry_id IN (${placeholders})
        GROUP BY entry_id`,
    )
    .all(...ids) as Array<{ entry_id: number; likes: number; dislikes: number }>
  const votes = new Map(voteRows.map((r) => [r.entry_id, r]))

  const replyRows = db
    .prepare(
      `SELECT entry_id, id, reply_to_id, reply_to_author, author, body, body_html,
              created_at, is_owner
         FROM guestbook_replies
        WHERE entry_id IN (${placeholders}) AND status = 'approved'
        ORDER BY created_at ASC, id ASC`,
    )
    .all(...ids) as Array<{
    entry_id: number
    id: number
    reply_to_id: number | null
    reply_to_author: string | null
    author: string
    body: string
    body_html: string
    created_at: string
    is_owner: number
  }>
  // 回复票数：一次查完这批回复的所有票，别在循环里逐条查（N+1）
  const replyIds = replyRows.map((r) => r.id)
  const replyVoteMap = new Map<number, { likes: number; dislikes: number }>()
  if (replyIds.length > 0) {
    const ph = replyIds.map(() => '?').join(',')
    const rows = db
      .prepare(
        `SELECT reply_id,
                SUM(CASE WHEN value = 1  THEN 1 ELSE 0 END) AS likes,
                SUM(CASE WHEN value = -1 THEN 1 ELSE 0 END) AS dislikes
           FROM guestbook_reply_votes
          WHERE reply_id IN (${ph})
          GROUP BY reply_id`,
      )
      .all(...replyIds) as Array<{ reply_id: number; likes: number; dislikes: number }>
    for (const r of rows) replyVoteMap.set(r.reply_id, { likes: r.likes, dislikes: r.dislikes })
  }

  const replies = new Map<number, GuestbookReply[]>()
  for (const row of replyRows) {
    const list = replies.get(row.entry_id) ?? []
    list.push({
      id: row.id,
      reply_to_id: row.reply_to_id,
      reply_to_author: row.reply_to_author,
      author: row.author,
      body: row.body,
      body_html: row.body_html,
      created_at: row.created_at,
      is_owner: row.is_owner === 1,
      likes: replyVoteMap.get(row.id)?.likes ?? 0,
      dislikes: replyVoteMap.get(row.id)?.dislikes ?? 0,
      my_vote: 0, // 由调用方按访客身份填
    })
    replies.set(row.entry_id, list)
  }

  return entries.map((entry) => {
    const v = votes.get(entry.id)
    return {
      ...entry,
      likes: v?.likes ?? 0,
      dislikes: v?.dislikes ?? 0,
      my_vote: 0, // 由调用方按 visitor 填（列表接口不带身份）
      replies: replies.get(entry.id) ?? [],
    }
  })
}

/**
 * 管理端用：给一批留言挂上**全部状态**的回复（含 pending / spam）。
 *
 * 和 `attachInteractions` 的区别：那个只取 approved（公开页面用），
 * 这个要把待审的也拿出来，否则管理端没法审核。
 */
export function attachAllReplies<
  T extends { id: number },
>(entries: T[]): Array<T & { all_replies: GuestbookReply[] }> {
  if (entries.length === 0) return entries.map((e) => ({ ...e, all_replies: [] }))
  const ids = entries.map((e) => e.id)
  const placeholders = ids.map(() => '?').join(',')
  const rows = getDb()
    .prepare(
      `SELECT entry_id, id, reply_to_id, reply_to_author, author, body, body_html,
              created_at, is_owner, status
         FROM guestbook_replies
        WHERE entry_id IN (${placeholders})
        ORDER BY created_at ASC, id ASC`,
    )
    .all(...ids) as Array<{
    entry_id: number
    id: number
    reply_to_id: number | null
    reply_to_author: string | null
    author: string
    body: string
    body_html: string
    created_at: string
    is_owner: number
    status: string
  }>

  const map = new Map<number, GuestbookReply[]>()
  for (const row of rows) {
    const list = map.get(row.entry_id) ?? []
    list.push({
      id: row.id,
      reply_to_id: row.reply_to_id,
      reply_to_author: row.reply_to_author,
      author: row.author,
      body: row.body,
      body_html: row.body_html,
      created_at: row.created_at,
      is_owner: row.is_owner === 1,
      status: row.status as 'pending' | 'approved' | 'spam',
    })
    map.set(row.entry_id, list)
  }
  return entries.map((entry) => ({ ...entry, all_replies: map.get(entry.id) ?? [] }))
}
