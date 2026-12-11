import type { RouteContext } from '../context.ts'
import { json } from '../http.ts'
import { listHeatScores, recomputeHeatScores } from '../repo/heat.ts'
import { requireAuth } from '../auth.ts'

/**
 * 热度值接口。
 *
 * GET  /api/heat/recompute  不必；重算用 POST
 * POST /api/heat/recompute  全量重算并写回 heat_scores（需登录）
 * GET  /api/heat            读当前热度排序（公开，供 blog 列表页用）
 */

/** POST /api/heat/recompute —— 重算全部文章热度。 */
export function postHeatRecompute(context: RouteContext): Response {
  requireAuth(context.request)
  const count = recomputeHeatScores()
  return json({
    recomputed: count,
    top: listHeatScores(10).map((row) => ({
      post_id: row.post_id,
      score: row.score,
    })),
  })
}

/**
 * GET /api/heat?limit=10 —— 热度排行。
 *
 * 公开接口：热度本身不是隐私数据，而且 blog 静态构建时需要它
 * 来生成「热门文章」区块。
 */
export function getHeat(context: RouteContext): Response {
  const raw = context.url.searchParams.get('limit')
  const limit = raw === null ? undefined : Math.max(1, Math.min(100, Number(raw) || 10))
  return json({ items: listHeatScores(limit) })
}
