import { hashVisitor } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { json, notFound, readJsonObject, validationError } from '../http.ts'
import { addReaction, incrementView } from '../repo/reactions.ts'
import { getPostBySlug, likeCount, viewCount } from '../repo/posts.ts'

function publishedPostOr404(slug: string) {
  const post = getPostBySlug(slug)
  if (!post || post.status !== 'published') throw notFound()
  return post
}

/** 互动计数的统一形状。 */
interface Counts {
  views: number
  likes: number
}

function countsOf(postId: number): Counts {
  return { views: viewCount(postId), likes: likeCount(postId) }
}

/**
 * GET /api/posts/:slug/counts —— 只返回两个数字，供前端实时刷新。
 *
 * 为什么不复用 `GET /api/posts/:slug`：那个接口会把整篇 `content_md` 一起吐出来
 * （最大的文章 97KB），为了两个数字拉 97KB 不值得。这里只查两个 COUNT。
 *
 * 2026-12-10：静态站的数字是构建期烘焙的，发文后不重建就永远不动。
 * 前端在页面加载和上报浏览后调这个接口覆盖 DOM 里的数字。
 */
export function getPostCounts(context: RouteContext): Response {
  const post = publishedPostOr404(context.params.slug ?? '')
  return json(countsOf(post.id))
}

/** POST /api/posts/:slug/reactions — body {kind:"like"}，同一 visitor 幂等。 */
export async function postReaction(context: RouteContext): Promise<Response> {
  const post = publishedPostOr404(context.params.slug ?? '')
  const body = await readJsonObject(context.request)
  if (body.kind !== 'like') {
    throw validationError({ kind: 'expected_one_of:like' })
  }
  const result = addReaction(post.id, 'like', hashVisitor(context.request))
  return json(result)
}

/**
 * POST /api/posts/:slug/views —— 按天累加。
 *
 * 2026-12-10 起改为 **200 + 最新计数**（原来是 204 无 body）。
 * 前端上报完就能直接拿到新数字更新 DOM，不用再发一次 GET。
 * 仍然保留：文章不存在/未发布 → 404。
 */
export function postView(context: RouteContext): Response {
  const post = publishedPostOr404(context.params.slug ?? '')
  incrementView(post.id)
  return json(countsOf(post.id))
}
