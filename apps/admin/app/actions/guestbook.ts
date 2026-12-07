import type { GuestbookStatus } from '@gascity/shared'

import { hashVisitor, requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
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
    return json({ items, total, page, limit })
  }

  requireAuth(context.request)
  const status: GuestbookStatus | 'all' =
    rawStatus === ''
      ? 'pending'
      : enumValue(rawStatus, 'status', [...GUESTBOOK_STATUSES, 'all'] as const)
  const { items, total } = listAdminGuestbook(status, page, limit)
  return json({ items, total, page, limit })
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
