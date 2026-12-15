import type { GuestbookStatus } from '@gascity/shared'

import { hashVisitor, requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { getDb } from '../db.ts'
import { ApiError, json, notFound, readJsonObject, validationError } from '../http.ts'
import {
  GUESTBOOK_RATE_LIMIT,
  createGuestbookEntry,
  deleteGuestbookEntry,
  listAdminGuestbook,
  listPublicGuestbook,
  recentGuestbookCount,
  updateGuestbookEntry,
  type GuestbookPatch,
} from '../repo/guestbook.ts'
import {
  attachAllReplies,
  attachInteractions,
  castReplyVote,
  castVote,
  createReply,
  deleteReply,
  moderateReply,
  myReplyVote,
  myVote,
} from '../repo/guestbook-interactions.ts'
import { renderCommentBody } from '../richtext.ts'
import {
  emailValue,
  enumValue,
  integerValue,
  rejectUnknownKeys,
  requiredString,
  stringValue,
} from '../validate.ts'

const GUESTBOOK_STATUSES = ['pending', 'approved', 'spam'] as const
const DEFAULT_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 100

function queryInt(url: URL, name: string, fallback: number, min: number, max: number): number {
  const raw = url.searchParams.get(name)
  if (raw === null || raw === '') return fallback
  return integerValue(raw, name, min, max)
}

/** 蜜罐字段：缺省/空串视为正常访客；任何非空值直接 400（SPEC §8.2）。 */
function honeypotFilled(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim() !== ''
  return true
}

/**
 * GET /api/guestbook?page=1&limit=20（公开：仅 approved，不回 email）
 * GET /api/guestbook?status=pending|approved|spam|all（管理员：含 email）
 */
export function getGuestbook(context: RouteContext): Response {
  const rawStatus = context.url.searchParams.get('status')
  const page = queryInt(context.url, 'page', 1, 1, 1_000_000)
  const limit = queryInt(context.url, 'limit', DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE)

  if (rawStatus === null) {
    const { items, total } = listPublicGuestbook(page, limit)
    // 补上点赞/点踩/回复（2026-12-11）。attachInteractions 内部批量查，
    // 不会 N+1。my_vote 在这里按 visitor_hash 填，让前端知道自己的票。
    const withMeta = attachInteractions(items)
    const visitorHash = hashVisitor(context.request)
    const enriched = withMeta.map((entry) => ({
      ...entry,
      my_vote: myVote(entry.id, visitorHash),
      // 回复也可能有票（2026-12-11），逐条按访客填 my_vote。
      // 回复数量本身很小（单条留言下通常几条），这里不做批量优化。
      replies: entry.replies.map((r) => ({
        ...r,
        my_vote: myReplyVote(r.id, visitorHash),
      })),
    }))
    // 回复总数（2026-12-15）：标题原来只显示「共 N 条留言」，但那只是
    // 顶层留言数 —— 下面明明挂着 3 条回复，数字看起来像漏统计。
    // 多一条 COUNT 换一个说得清的数字。
    const replyTotal = (
      getDb()
        .prepare("SELECT COUNT(*) AS n FROM guestbook_replies WHERE status = 'approved'")
        .get() as { n: number }
    ).n
    return json({ items: enriched, total, page, limit, reply_total: replyTotal })
  }

  requireAuth(context.request)
  const status: GuestbookStatus | 'all' =
    rawStatus === ''
      ? 'pending'
      : enumValue(rawStatus, 'status', [...GUESTBOOK_STATUSES, 'all'] as const)
  const { items, total } = listAdminGuestbook(status, page, limit)
  // 管理端要看到待审回复，否则没法审核（2026-12-11）
  // 另外回报「待审回复总数」：回复挂在已通过的留言下，按留言状态筛选时会漏掉它们，
  // 前端据此给一句提示，不然用户以为没东西可审。
  const pendingReplies = (
    getDb()
      .prepare("SELECT COUNT(*) AS n FROM guestbook_replies WHERE status = 'pending'")
      .get() as { n: number }
  ).n
  return json({ items: attachAllReplies(items), total, page, limit, pending_replies: pendingReplies })
}

/** POST /api/guestbook（公开：投稿 -> pending）。 */
export async function postGuestbook(context: RouteContext): Promise<Response> {
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['author', 'email', 'body', 'website'])

  if (honeypotFilled(body.website)) {
    throw validationError({ website: 'spam' })
  }

  const author = requiredString(body.author, 'author', 1, 30)
  const email = emailValue(body.email)
  const text = requiredString(body.body, 'body', 2, 2000)
  // 与文章评论同一套 Markdown 安全边界（blog-sp0）。
  const bodyHtml = renderCommentBody(text)
  const ipHash = hashVisitor(context.request)

  if (recentGuestbookCount(ipHash) >= GUESTBOOK_RATE_LIMIT) {
    throw new ApiError(429, 'rate_limited')
  }

  const created = createGuestbookEntry({ author, email, body: text, bodyHtml, ipHash })
  return json(created, 201)
}

/** PATCH /api/guestbook/:id（管理端：审核状态与回复）。 */
export async function patchGuestbook(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['status', 'reply_body'])
  if (Object.keys(body).length === 0) throw validationError({ body: 'empty' })

  const patch: GuestbookPatch = {}
  if ('status' in body) {
    patch.status = enumValue(body.status, 'status', GUESTBOOK_STATUSES)
  }
  if ('reply_body' in body) {
    patch.reply_body = stringValue(body.reply_body, { name: 'reply_body', max: 2000 })
  }

  const updated = updateGuestbookEntry(id, patch)
  if (!updated) throw notFound()
  return json(updated)
}

/** DELETE /api/guestbook/:id（管理端）。 */
export function deleteGuestbook(context: RouteContext): Response {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  if (!deleteGuestbookEntry(id)) throw notFound()
  return new Response(null, { status: 204 })
}

/* ------------------------------------------------------------------
   点赞 / 点踩 / 单层回复（2026-12-11）
   ------------------------------------------------------------------ */

/** 确认留言存在且已审核（投票和回复只对公开可见的留言有意义）。 */
function approvedEntryOr404(id: number) {
  const row = getDb()
    .prepare("SELECT id FROM guestbook WHERE id = ? AND status = 'approved'")
    .get(id) as { id: number } | undefined
  if (!row) throw notFound()
  return row
}

/** 留言板回复的频率上限（每 IP 每小时）。 */
const REPLY_RATE_LIMIT = 10

/**
 * POST /api/guestbook/:id/vote —— body {value: 1 | -1 | 0}
 *
 * 同一访客对同一条留言只保留一票（改票就是覆盖，0 是撤回）。
 * 不需要登录 —— 留言板本来就是匿名的，投票也按 visitor_hash 认人。
 */
export async function postGuestbookVote(context: RouteContext): Promise<Response> {
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  approvedEntryOr404(id)

  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['value'])
  const raw = body.value
  if (raw !== 1 && raw !== -1 && raw !== 0) {
    throw validationError({ value: 'expected_one_of:1,-1,0' })
  }

  const result = castVote(id, hashVisitor(context.request), raw as -1 | 0 | 1)
  return json(result)
}

/**
 * POST /api/guestbook/:id/replies —— body {author, email?, body, reply_to_id?}
 *
 * 新回复默认 pending，要审核。**只有一层**：reply_to_id 指向另一条回复时，
 * 只记录被回复者用于显示「回复 @某某」，回复本身仍挂在这条留言下。
 */
export async function postGuestbookReply(context: RouteContext): Promise<Response> {
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  approvedEntryOr404(id)

  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['author', 'email', 'body', 'reply_to_id', 'website'])

  if (honeypotFilled(body.website)) {
    throw validationError({ website: 'spam' })
  }

  const author = requiredString(body.author, 'author', 1, 30)
  const email = emailValue(body.email)
  const text = requiredString(body.body, 'body', 2, 2000)
  const bodyHtml = renderCommentBody(text)
  const ipHash = hashVisitor(context.request)

  if (recentGuestbookCount(ipHash) >= REPLY_RATE_LIMIT) {
    throw new ApiError(429, 'rate_limited')
  }

  const replyToId =
    body.reply_to_id === undefined || body.reply_to_id === null
      ? null
      : integerValue(body.reply_to_id, 'reply_to_id', 1, Number.MAX_SAFE_INTEGER)

  const created = createReply({
    entryId: id,
    replyToId,
    replyToAuthor: null,
    author,
    email,
    body: text,
    bodyHtml,
    ipHash,
    isOwner: false,
  })
  return json({ id: created.id, status: 'pending' }, 201)
}

/**
 * POST /api/guestbook/replies/:id/vote —— body {value: 1 | -1 | 0}
 *
 * 回复也能点赞/点踩（2026-12-11）。语义和留言投票完全一致：
 * 0 = 撤回，改票即覆盖，同一访客一条回复只有一票。
 *
 * 只允许对**已审核**的回复投票 —— 待审/垃圾内容不该有公开互动。
 */
export async function postGuestbookReplyVote(context: RouteContext): Promise<Response> {
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)

  const row = getDb()
    .prepare('SELECT status FROM guestbook_replies WHERE id = ?')
    .get(id) as { status: string } | undefined
  if (!row || row.status !== 'approved') throw notFound()

  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['value'])
  const raw = body.value
  if (raw !== 1 && raw !== -1 && raw !== 0) {
    throw validationError({ value: 'expected_one_of:1,-1,0' })
  }

  return json(castReplyVote(id, hashVisitor(context.request), raw as -1 | 0 | 1))
}

/** PATCH /api/guestbook/replies/:id —— 审核（管理端）。 */
export async function patchGuestbookReply(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['status'])
  const status = enumValue(body.status, 'status', ['approved', 'spam'] as const)
  if (!moderateReply(id, status)) throw notFound()
  return new Response(null, { status: 204 })
}

/** DELETE /api/guestbook/replies/:id（管理端）。 */
export function deleteGuestbookReply(context: RouteContext): Response {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  if (!deleteReply(id)) throw notFound()
  return new Response(null, { status: 204 })
}
