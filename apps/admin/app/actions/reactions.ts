import { hashVisitor } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { json, notFound, readJsonObject, validationError } from '../http.ts'
import { addReaction, incrementView, totalViewCount } from '../repo/reactions.ts'
import { getPostBySlug, likeCount, uniqueVisitorCount, viewCount } from '../repo/posts.ts'

function publishedPostOr404(slug: string) {
  const post = getPostBySlug(slug)
  if (!post || post.status !== 'published') throw notFound()
  return post
}

/**
 * 互动计数的统一形状。
 *
 * `views` 是浏览次数（PV），`visitors` 是独立访客（UV）。
 * 两者相近说明每人都只来过一次；差距大说明有回头客。
 */
interface Counts {
  views: number
  visitors: number
  likes: number
}

function countsOf(postId: number): Counts {
  return {
    views: viewCount(postId),
    visitors: uniqueVisitorCount(postId),
    likes: likeCount(postId),
  }
}

/**
 * GET /api/posts/:slug/counts —— 只返回计数，供前端实时刷新。
 *
 * 为什么不复用 `GET /api/posts/:slug`：那个接口会把整篇 `content_md` 一起吐出来
 * （最大的文章 97KB），为了几个数字拉 97KB 不值得。这里只查 COUNT。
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
 * POST /api/posts/:slug/views —— 记一次浏览，返回最新计数。
 *
 * 2026-12-11：加了 visitor_hash，改成在**库里**做 UV 去重，不再依赖前端的
 * sessionStorage（那个按标签页隔离，换标签/清缓存就重算）。
 *   - 同一访客同一天同一篇：count 累加（PV 涨），UV 不变
 *   - 换一天再来：新行，UV 涨
 *
 * 返回 200 + 计数（2026-12-10 起，原为 204），前端上报完直接拿到新值。
 */
export function postView(context: RouteContext): Response {
  const post = publishedPostOr404(context.params.slug ?? '')
  incrementView(post.id, hashVisitor(context.request))
  return json(countsOf(post.id))
}


/**
 * GET /api/site-stats —— 公开的站点级实时数字（供侧栏刷新用）。
 *
 * 目前只有 views：全站文章累计 PV。响应很小，不拖正文。
 */
export function getSiteStats(_context: RouteContext): Response {
  return json({ views: totalViewCount() })
}
