import type { CommentStatus } from '@gascity/shared'

import { hashVisitor, requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { ApiError, json, notFound, readJsonObject, validationError } from '../http.ts'
import {
  COMMENT_RATE_LIMIT,
  createComment,
  listApprovedComments,
  listComments,
  recentCommentCount,
  setCommentStatus,
} from '../repo/comments.ts'
import { getPostBySlug } from '../repo/posts.ts'
import { renderCommentBody } from '../richtext.ts'
import {
  emailValue,
  enumValue,
  integerValue,
  rejectUnknownKeys,
  requiredString,
} from '../validate.ts'

const COMMENT_STATUSES = ['pending', 'approved', 'spam'] as const

/** GET /api/posts/:slug/comments（公开：仅已审核）。 */
export function getPostComments(context: RouteContext): Response {
  const post = getPostBySlug(context.params.slug ?? '')
  if (!post || post.status !== 'published') throw notFound()
  return json(listApprovedComments(post.id))
}

/** POST /api/posts/:slug/comments（公开：投稿 -> pending）。 */
export async function postComment(context: RouteContext): Promise<Response> {
  const post = getPostBySlug(context.params.slug ?? '')
  if (!post || post.status !== 'published') throw notFound()

  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['author', 'email', 'body'])

  const author = requiredString(body.author, 'author', 1, 100)
  const email = emailValue(body.email)
  const text = requiredString(body.body, 'body', 1, 5000)
  // 安全边界在写入时：先整体转义 + marked 渲染 + 白名单清洗，再落库。
  const bodyHtml = renderCommentBody(text)
  const ipHash = hashVisitor(context.request)

  if (recentCommentCount(ipHash) >= COMMENT_RATE_LIMIT) {
    throw new ApiError(429, 'rate_limited')
  }

  const created = createComment({ postId: post.id, author, email, body: text, bodyHtml, ipHash })
  return json(created, 201)
}

/** GET /api/comments?status=pending|approved|spam|all（管理端）。 */
export function getAdminComments(context: RouteContext): Response {
  requireAuth(context.request)
  const raw = context.url.searchParams.get('status')
  const status =
    raw === null || raw === ''
      ? 'pending'
      : enumValue(raw, 'status', ['pending', 'approved', 'spam', 'all'] as const)
  return json(listComments(status))
}

/** PATCH /api/comments/:id（管理端审核）。 */
export async function patchComment(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['status'])
  if (!('status' in body)) throw validationError({ status: 'required' })
  const status: CommentStatus = enumValue(body.status, 'status', COMMENT_STATUSES)

  const updated = setCommentStatus(id, status)
  if (!updated) throw notFound()
  return json(updated)
}
