import { clientIp, hashVisitor, requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { getDb } from '../db.ts'
import { ApiError, json, readJsonObject, validationError } from '../http.ts'
import { rejectUnknownKeys } from '../validate.ts'
import { lookupGeo } from '../repo/geo.ts'
import {
  countRegions,
  dailySeries,
  geoCoverage,
  listPageviews,
  listRegions,
  normalizePath,
  recordPageview,
  siteTotals,
} from '../repo/pageviews.ts'

/**
 * POST /api/pageviews —— 记录一次页面访问。
 *
 * body: { path: string }
 *
 * 公开接口（访客上报），所以要有防滥用措施：
 *   - path 必须归一化后仍在站内（normalizePath 会拒绝绝对 URL / 超长）
 *   - 单 IP 每小时上限，防止脚本刷爆表
 *
 * 返回 204：前端不需要知道结果，失败也不该影响阅读。
 */
const RATE_LIMIT_PER_HOUR = 300

/** 该 IP 最近一小时记了多少次。 */
function recentPageviewCount(visitorHash: string): number {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS n FROM pageviews
        WHERE visitor_hash = ?
          AND updated_at >= datetime('now', '-1 hour')`,
    )
    .get(visitorHash) as { n: number }
  return row.n
}

export async function postPageview(context: RouteContext): Promise<Response> {
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['path'])

  if (typeof body.path !== 'string') {
    throw validationError({ path: 'expected_string' })
  }
  const path = normalizePath(body.path)
  if (!path) throw validationError({ path: 'invalid_path' })

  const visitorHash = hashVisitor(context.request)

  // 限流：超了就静默丢，不报错 —— 访客不该因为统计被拦住
  if (recentPageviewCount(visitorHash) >= RATE_LIMIT_PER_HOUR) {
    return new Response(null, { status: 204 })
  }

  // 地区查询用原始 IP（hash 反推不出来）。
  // clientIp 已经处理过「服务端注入优先、外部伪造无效」。
  const geo = lookupGeo(clientIp(context.request))

  recordPageview(path, visitorHash, geo)
  return new Response(null, { status: 204 })
}

/** 管理端查询窗口：7 / 30 / 90 / all。 */
function windowFromQuery(raw: string | null): number | null {
  if (raw === null || raw === '' || raw === '7') return 7
  if (raw === 'all') return null
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > 365) {
    throw new ApiError(400, 'invalid_window', { hint: 'window 取 1-365 或 all' })
  }
  return n
}

/**
 * GET /api/stats/pages —— 管理端：页面排行 + 汇总 + 趋势。
 *
 * 查询参数：
 *   window  7 | 30 | 90 | all（默认 7）
 *   limit   排行条数（默认 30，上限 200）
 *   series  趋势天数（默认跟随 window，最大 90）
 */
export function getPageStats(context: RouteContext): Response {
  requireAuth(context.request)

  const days = windowFromQuery(context.url.searchParams.get('window'))

  const rawLimit = context.url.searchParams.get('limit')
  const limit = rawLimit === null ? 30 : Math.min(200, Math.max(1, Number(rawLimit) || 30))

  // 页面排行分页（2026-12-15）：原来只有 limit、没有 total，前端写死 limit=100，
  // 超过 100 个页面就被截断且无提示。现在按 page 翻页，总数取自 totals.pages。
  const rawPage = Number(context.url.searchParams.get('page') || 1)
  const page = Number.isFinite(rawPage) ? Math.max(1, Math.floor(rawPage)) : 1
  const rawSeries = context.url.searchParams.get('series')
  const seriesDays = rawSeries === null
    ? Math.min(90, days ?? 30)
    : Math.min(90, Math.max(1, Number(rawSeries) || 7))

  // 地区分布分页（2026-12-15）：原来固定只取 20 条，超出部分被静默丢弃，
  // 占比合计永远到不了 100%，页面上也没有任何提示。现在按页取并把总数带回去。
  const rawRegionPage = Number(context.url.searchParams.get('regionPage') || 1)
  const regionPage = Number.isFinite(rawRegionPage) ? Math.max(1, Math.floor(rawRegionPage)) : 1
  const rawRegionLimit = Number(context.url.searchParams.get('regionLimit') || 20)
  const regionLimit = Number.isFinite(rawRegionLimit)
    ? Math.min(100, Math.max(5, Math.floor(rawRegionLimit)))
    : 20
  const regionsTotal = countRegions(days)
  const totals = siteTotals(days)

  return json({
    window: days === null ? 'all' : days,
    totals,
    pages: listPageviews(days, limit, (page - 1) * limit),
    pagesTotal: totals.pages,
    pagesPage: page,
    pagesLimit: limit,
    regions: listRegions(days, regionLimit, (regionPage - 1) * regionLimit),
    regionsTotal,
    regionsPage: regionPage,
    regionsLimit: regionLimit,
    geo: geoCoverage(days),
    series: dailySeries(seriesDays),
  })
}
