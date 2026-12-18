import {
  classifyUserAgent,
  classifyVisitor,
  describeClient,
  kindsForGroup,
  type VisitorKind,
} from '@gascity/shared'
import { clientIp, hashVisitor, hashVisitorIp, requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { getDb } from '../db.ts'
import { ApiError, json, readJsonObject, validationError } from '../http.ts'
import { rejectUnknownKeys } from '../validate.ts'
import { lookupGeo } from '../repo/geo.ts'
import {
  countRegions,
  countVisitors,
  dailySeries,
  geoCoverage,
  getVisitorDetail,
  kindTotals,
  listAgents,
  listPageviews,
  listRegions,
  listVisitors,
  normalizePath,
  recordEdgeHits,
  recordPageview,
  siteTotals,
  type EdgeHitInput,
} from '../repo/pageviews.ts'

/**
 * POST /api/pageviews —— 记录一次页面访问（浏览器 JS 信标）。
 *
 * body: { path: string, cid?: string, ref?: string, wd?: 0|1 }
 *
 * 公开接口（访客上报），所以要有防滥用措施：
 *   - path 必须归一化后仍在站内（normalizePath 会拒绝绝对 URL / 超长）
 *   - 单 IP 每小时上限，防止脚本刷爆表
 *
 * 身份（人类 / AI / 爬虫）在这里由 UA + 请求头 + wd 信号一起判。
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

function cleanClientId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!/^[A-Za-z0-9_.-]{8,64}$/.test(s)) return null
  return s
}

function cleanReferrer(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s) return null
  return s.slice(0, 300)
}

export async function postPageview(context: RouteContext): Promise<Response> {
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['path', 'cid', 'ref', 'wd'])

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
  const ip = clientIp(context.request)
  const geo = lookupGeo(ip)

  const headers = context.request.headers
  const ua = headers.get('user-agent') || ''
  const wd = body.wd === 1 || body.wd === true
  const cls = classifyVisitor(ua, {
    webdriver: wd,
    secFetchMode: headers.get('sec-fetch-mode'),
    secChUa: headers.get('sec-ch-ua'),
    acceptLanguage: headers.get('accept-language'),
  })
  const client = describeClient(ua)

  recordPageview(
    path,
    visitorHash,
    geo,
    {
      kind: cls.kind,
      agent: cls.agent,
      vendor: cls.vendor,
      confidence: cls.confidence,
      evidence: cls.evidence,
      clientId: cleanClientId(body.cid),
      referrer: cleanReferrer(body.ref),
      source: 'js',
    },
    client,
  )
  return new Response(null, { status: 204 })
}

// ---------------------------------------------------------------------------
// 边缘命中上报（serve.js → admin）
// ---------------------------------------------------------------------------

/** 内部接口鉴权：优先共享 token；没配 token 时只允许本机回环（开发环境）。 */
function requireInternal(context: RouteContext): void {
  const expected = process.env.GC_INTERNAL_TOKEN
  if (expected) {
    const got = context.request.headers.get('x-internal-token') ?? ''
    if (got !== expected) throw new ApiError(401, 'unauthorized', { hint: 'x-internal-token' })
    return
  }
  const ip = clientIp(context.request)
  if (ip !== '127.0.0.1' && ip !== '::1' && ip !== '::ffff:127.0.0.1') {
    throw new ApiError(403, 'internal_only')
  }
}

const MAX_HITS_PER_BATCH = 1000

/**
 * POST /api/internal/hits —— serve.js 批量上报边缘命中。
 *
 * body: { hits: [{ path, ua, ip, ref?, bytes?, t }] }
 * 只有本机 / 带内部 token 才能调。admin 侧负责：分类、hash IP、查 geo，
 * 并且**只保存非人类流量**（人类有 JS 信标，避免双算）。
 */
export async function postInternalHits(context: RouteContext): Promise<Response> {
  requireInternal(context)
  const body = await readJsonObject(context.request)
  const rawHits = body.hits
  if (!Array.isArray(rawHits)) throw validationError({ hits: 'expected_array' })
  if (rawHits.length > MAX_HITS_PER_BATCH) {
    throw new ApiError(413, 'too_many_hits', { hint: `单批最多 ${MAX_HITS_PER_BATCH} 条` })
  }

  const accepted: EdgeHitInput[] = []
  const now = Date.now()
  for (const raw of rawHits) {
    if (!raw || typeof raw !== 'object') continue
    const h = raw as Record<string, unknown>
    if (typeof h.path !== 'string') continue
    const path = normalizePath(h.path)
    if (!path) continue

    const ua = typeof h.ua === 'string' ? h.ua.slice(0, 512) : ''
    const cls = classifyUserAgent(ua)
    // 人类走 JS 信标；这里只收非人类（AI / 爬虫 / 脚本 / 监控 / 预览 / 未识别）
    if (cls.kind === 'human') continue

    const ip = typeof h.ip === 'string' && h.ip.trim() ? h.ip.trim().slice(0, 64) : '0.0.0.0'
    const ts = typeof h.t === 'number' && Number.isFinite(h.t) ? h.t : now
    const at = new Date(ts).toISOString()
    const bytes = typeof h.bytes === 'number' && Number.isFinite(h.bytes) ? Math.round(h.bytes) : 0

    accepted.push({
      path,
      visitorHash: hashVisitorIp(ip),
      kind: cls.kind as VisitorKind,
      agent: cls.agent,
      vendor: cls.vendor,
      confidence: cls.confidence,
      bytes,
      at,
      geo: lookupGeo(ip),
    })
  }

  const stored = recordEdgeHits(accepted)
  return json({ accepted: stored, skipped: rawHits.length - stored })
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

/** 访客类型筛选：all | human | ai | bot | unknown → 具体 kind 列表。 */
function kindsFromQuery(raw: string | null): string[] | null {
  if (raw === null || raw === '' || raw === 'all') return null
  const kinds = kindsForGroup(raw)
  if (!kinds) {
    throw new ApiError(400, 'invalid_kind', { hint: 'kind 取 all | human | ai | bot | unknown' })
  }
  return kinds
}

function intParam(url: URL, name: string, fallback: number, min: number, max: number): number {
  const raw = url.searchParams.get(name)
  if (raw === null) return fallback
  const n = Math.floor(Number(raw))
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/**
 * GET /api/stats/pages —— 管理端：页面排行 + 汇总 + 趋势 + 访客身份面板。
 *
 * 查询参数：
 *   window   7 | 30 | 90 | all（默认 7）
 *   kind     all | human | ai | bot | unknown（默认 all）
 *   limit    排行条数（默认 30，上限 200）
 *   page     排行页码
 *   series   趋势天数（默认跟随 window，最大 90）
 *   regionPage / regionLimit（5-100）
 *   visitorPage / visitorLimit（5-100）
 */
export function getPageStats(context: RouteContext): Response {
  requireAuth(context.request)

  const url = context.url
  const days = windowFromQuery(url.searchParams.get('window'))
  const kindGroup = url.searchParams.get('kind') || 'all'
  const kinds = kindsFromQuery(kindGroup)

  const limit = intParam(url, 'limit', 30, 1, 200)
  const page = intParam(url, 'page', 1, 1, 100000)
  const rawSeries = url.searchParams.get('series')
  const seriesDays =
    rawSeries === null
      ? Math.min(90, days ?? 30)
      : Math.min(90, Math.max(1, Math.floor(Number(rawSeries)) || 7))

  const regionPage = intParam(url, 'regionPage', 1, 1, 100000)
  const regionLimit = intParam(url, 'regionLimit', 20, 5, 100)
  const visitorPage = intParam(url, 'visitorPage', 1, 1, 100000)
  const visitorLimit = intParam(url, 'visitorLimit', 15, 5, 100)

  const regionsTotal = countRegions(days, kinds)
  const totals = siteTotals(days, kinds)
  const visitorsTotal = countVisitors(days, kinds)

  return json({
    window: days === null ? 'all' : days,
    kind: kindGroup,
    totals,
    kindTotals: kindTotals(days),
    agents: listAgents(days, 50, kinds),
    pages: listPageviews(days, limit, (page - 1) * limit, kinds),
    pagesTotal: totals.pages,
    pagesPage: page,
    pagesLimit: limit,
    regions: listRegions(days, regionLimit, (regionPage - 1) * regionLimit, kinds),
    regionsTotal,
    regionsPage: regionPage,
    regionsLimit: regionLimit,
    geo: geoCoverage(days, kinds),
    series: dailySeries(seriesDays),
    visitors: listVisitors(days, kinds, visitorLimit, (visitorPage - 1) * visitorLimit),
    visitorsTotal,
    visitorsPage: visitorPage,
    visitorsLimit: visitorLimit,
  })
}

/** GET /api/stats/visitors/:hash —— 单个访客的档案 + 访问路径。 */
export function getVisitorStats(context: RouteContext): Response {
  requireAuth(context.request)
  const hash = (context.params.hash ?? '').trim()
  if (!/^[a-f0-9]{16,128}$/i.test(hash)) throw validationError({ hash: 'invalid_hash' })
  const days = windowFromQuery(context.url.searchParams.get('window'))
  const detail = getVisitorDetail(hash, days)
  if (!detail.profile) throw new ApiError(404, 'visitor_not_found')
  return json({ window: days === null ? 'all' : days, ...detail })
}
