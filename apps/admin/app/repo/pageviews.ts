import { getDb, nowIso } from '../db.ts'
import type { GeoInfo } from './geo.ts'
import { kindGroup, type VisitorKind } from '@gascity/shared'

/**
 * 全站页面访问统计（2026-12-14；2026-12-17 加访客身份与 AI 识别）。
 *
 * 和 `reactions.ts` 里的文章浏览是同一套口径，只是键从 `post_id` 换成 `path`：
 *   - PV = SUM(views)
 *   - UV = COUNT(DISTINCT visitor_hash)
 *
 * 数据来源两张表，查询时 UNION 成同一个 `SRC`：
 *   - pageviews：浏览器 JS 信标（人类 + 会跑 JS 的脚本/爬虫）
 *   - edge_hits：serve.js 边缘命中（不跑 JS 的爬虫/脚本/监控/预览）
 * 人类只在 pageviews 里（edge 侧把 human 直接丢掉，避免双算）。
 * kind 由 shared 的 UA 分类器统一给出。
 */

/** 统计口径日（UTC），与 `views.day` 保持一致。 */
function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * 归一化路径。
 *
 * 必须在这里做，否则同一个页面会因 query/尾斜杠/大小写被拆成多条：
 *   `/tags/ai?page=2`、`/tags/ai/`、`/TAGS/AI` → 都应归到 `/tags/ai`
 */
export function normalizePath(raw: string): string | null {
  if (typeof raw !== 'string') return null
  let path = raw.trim()
  if (path === '') return null

  // 只接受站内路径；带协议的绝对 URL 一律拒绝（前端不会发，防误用）
  if (/^[a-z]+:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname
    } catch {
      return null
    }
  }

  const q = path.search(/[?#]/)
  if (q >= 0) path = path.slice(0, q)

  if (!path.startsWith('/')) path = `/${path}`

  path = path.replace(/\/{2,}/g, '/')
  path = path.toLowerCase()
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)

  if (path.length > 512) return null

  return path === '' ? '/' : path
}

export interface IdentityInfo {
  kind?: VisitorKind | string
  agent?: string | null
  vendor?: string | null
  confidence?: number | null
  evidence?: string | null
  clientId?: string | null
  referrer?: string | null
  source?: 'js' | 'edge' | string
}

export interface PageviewWrite {
  path: string
  visitorHash: string
}

/** 访客档案 upsert（pageviews 与 edge_hits 都会调用）。 */
function touchVisitor(input: {
  visitorHash: string
  kind: string
  agent: string | null
  vendor: string | null
  confidence: number | null
  clientId?: string | null
  referrer?: string | null
  geo?: GeoInfo | null
  client?: { browser: string | null; os: string | null; device: string | null } | null
  at: string
  addPv: number
}): void {
  const db = getDb()
  db.prepare(
    `INSERT INTO visitors
       (visitor_hash, kind, agent, vendor, confidence, client_id, referrer,
        country, country_code, province, city, browser, os, device,
        first_seen, last_seen, pv, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(visitor_hash) DO UPDATE SET
       kind = CASE WHEN visitors.kind = 'unknown' AND excluded.kind <> 'unknown' THEN excluded.kind ELSE visitors.kind END,
       agent = COALESCE(visitors.agent, excluded.agent),
       vendor = COALESCE(visitors.vendor, excluded.vendor),
       confidence = COALESCE(visitors.confidence, excluded.confidence),
       client_id = COALESCE(visitors.client_id, excluded.client_id),
       referrer = COALESCE(visitors.referrer, excluded.referrer),
       country = COALESCE(visitors.country, excluded.country),
       country_code = COALESCE(visitors.country_code, excluded.country_code),
       province = COALESCE(visitors.province, excluded.province),
       city = COALESCE(visitors.city, excluded.city),
       browser = COALESCE(visitors.browser, excluded.browser),
       os = COALESCE(visitors.os, excluded.os),
       device = COALESCE(visitors.device, excluded.device),
       first_seen = MIN(visitors.first_seen, excluded.first_seen),
       last_seen = MAX(visitors.last_seen, excluded.last_seen),
       pv = visitors.pv + excluded.pv,
       updated_at = excluded.updated_at`,
  ).run(
    input.visitorHash,
    input.kind || 'unknown',
    input.agent ?? null,
    input.vendor ?? null,
    input.confidence ?? null,
    input.clientId ?? null,
    input.referrer ?? null,
    input.geo?.country ?? null,
    input.geo?.country_code ?? null,
    input.geo?.province ?? null,
    input.geo?.city ?? null,
    input.client?.browser ?? null,
    input.client?.os ?? null,
    input.client?.device ?? null,
    input.at,
    input.at,
    input.addPv,
    input.at,
  )
}

/**
 * 记一次页面访问（JS 信标）。
 *
 * 同一访客同一天同一路径 → count + 1（PV），UV 靠 UNIQUE 索引天然去重。
 * 地区 / 身份字段只在首次插入时写；重复访问不覆盖，避免同一行来回改。
 */
export function recordPageview(
  path: string,
  visitorHash: string,
  geo?: GeoInfo | null,
  identity?: IdentityInfo | null,
  client?: { browser: string | null; os: string | null; device: string | null } | null,
): void {
  const at = nowIso()
  const day = todayUtc()
  const kind = identity?.kind || 'unknown'
  getDb()
    .prepare(
      `INSERT INTO pageviews
         (path, day, visitor_hash, count, country, country_code, province, city,
          created_at, updated_at, kind, agent, vendor, confidence, evidence, client_id, referrer, source)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (path, day, visitor_hash)
       DO UPDATE SET count = count + 1,
                     updated_at = excluded.updated_at,
                     kind = CASE WHEN pageviews.kind = 'unknown' AND excluded.kind <> 'unknown' THEN excluded.kind ELSE pageviews.kind END,
                     agent = COALESCE(pageviews.agent, excluded.agent),
                     vendor = COALESCE(pageviews.vendor, excluded.vendor),
                     confidence = COALESCE(pageviews.confidence, excluded.confidence),
                     evidence = COALESCE(pageviews.evidence, excluded.evidence),
                     client_id = COALESCE(pageviews.client_id, excluded.client_id),
                     referrer = COALESCE(pageviews.referrer, excluded.referrer)`,
    )
    .run(
      path,
      day,
      visitorHash,
      geo?.country ?? null,
      geo?.country_code ?? null,
      geo?.province ?? null,
      geo?.city ?? null,
      at,
      at,
      kind,
      identity?.agent ?? null,
      identity?.vendor ?? null,
      identity?.confidence ?? null,
      identity?.evidence ?? null,
      identity?.clientId ?? null,
      identity?.referrer ?? null,
      identity?.source ?? 'js',
    )

  touchVisitor({
    visitorHash,
    kind,
    agent: identity?.agent ?? null,
    vendor: identity?.vendor ?? null,
    confidence: identity?.confidence ?? null,
    clientId: identity?.clientId ?? null,
    referrer: identity?.referrer ?? null,
    geo,
    client,
    at,
    addPv: 1,
  })
}

export interface EdgeHitInput {
  path: string
  visitorHash: string
  kind: VisitorKind | string
  agent?: string | null
  vendor?: string | null
  confidence?: number | null
  bytes?: number
  at: string
  geo?: GeoInfo | null
}

/**
 * 记边缘命中（serve.js 上报，已经过分类，且只收非人类）。
 * 同一天/同一路径/同一访客/同 kind/agent 聚合成一行。
 */
export function recordEdgeHits(hits: EdgeHitInput[]): number {
  if (hits.length === 0) return 0
  const db = getDb()
  const upsert = db.prepare(
    `INSERT INTO edge_hits
       (day, path, visitor_hash, kind, agent, vendor, confidence, hits, bytes,
        country, country_code, province, city, first_at, last_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (day, path, visitor_hash, kind, agent) DO UPDATE SET
       hits = edge_hits.hits + 1,
       bytes = edge_hits.bytes + excluded.bytes,
       confidence = COALESCE(edge_hits.confidence, excluded.confidence),
       first_at = MIN(edge_hits.first_at, excluded.first_at),
       last_at = MAX(edge_hits.last_at, excluded.last_at)`,
  )
  const tx = db.transaction((rows: EdgeHitInput[]) => {
    for (const h of rows) {
      const day = h.at.slice(0, 10)
      upsert.run(
        day,
        h.path,
        h.visitorHash,
        h.kind,
        h.agent ?? null,
        h.vendor ?? null,
        h.confidence ?? null,
        Math.max(0, h.bytes ?? 0),
        h.geo?.country ?? null,
        h.geo?.country_code ?? null,
        h.geo?.province ?? null,
        h.geo?.city ?? null,
        h.at,
        h.at,
      )
      touchVisitor({
        visitorHash: h.visitorHash,
        kind: h.kind,
        agent: h.agent ?? null,
        vendor: h.vendor ?? null,
        confidence: h.confidence ?? null,
        geo: h.geo,
        at: h.at,
        addPv: 1,
      })
    }
  })
  tx(hits)
  return hits.length
}

// ---------------------------------------------------------------------------
// 查询辅助
// ---------------------------------------------------------------------------

/** 两张来源表合并成一个逻辑表，后面的统计全部对它做。 */
const SRC = `(
  SELECT path, day, visitor_hash, kind, agent, vendor, count AS views, updated_at AS last_seen, country, province, city, source
    FROM pageviews
  UNION ALL
  SELECT path, day, visitor_hash, kind, agent, vendor, hits AS views, last_at AS last_seen, country, province, city, 'edge' AS source
    FROM edge_hits
)`

function escapeSql(s: string): string {
  return s.replace(/'/g, "''")
}

/** days 为 null = 全部历史；kinds 为 null/空 = 不过滤。 */
function whereClause(days: number | null, kinds?: string[] | null): string {
  const conds: string[] = []
  if (days !== null) {
    const n = Math.max(1, Math.floor(Number(days)))
    conds.push(`day >= date('now', '-${n - 1} days')`)
  }
  if (kinds && kinds.length > 0) {
    conds.push(`kind IN (${kinds.map((k) => `'${escapeSql(k)}'`).join(',')})`)
  }
  return conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : ''
}

export interface PageviewRow {
  path: string
  views: number
  visitors: number
  /** 最近一次被访问的时间。 */
  last_seen: string
  /** 访问构成：人类 / AI / 其它（PV）。 */
  human_views?: number
  ai_views?: number
  other_views?: number
}

/**
 * 按窗口列页面排行。
 *
 * `days` 是回溯天数（含今天）：7 = 近 7 天。传 null 表示全部历史。
 * `kinds` 可选：只看某一类访客（人类 / AI / 爬虫）。
 * 排序用 visitors 降序再 views 降序。
 */
export function listPageviews(
  days: number | null,
  limit = 30,
  offset = 0,
  kinds?: string[] | null,
): PageviewRow[] {
  const db = getDb()
  const where = whereClause(days, kinds)
  return db
    .prepare(
      `SELECT path,
              COALESCE(SUM(views), 0)                       AS views,
              COUNT(DISTINCT visitor_hash)                  AS visitors,
              COALESCE(MAX(last_seen), '')                  AS last_seen,
              COALESCE(SUM(CASE WHEN kind = 'human' THEN views ELSE 0 END), 0) AS human_views,
              COALESCE(SUM(CASE WHEN kind IN ('ai_search','ai_user','ai_training') THEN views ELSE 0 END), 0) AS ai_views
         FROM ${SRC}
         ${where}
        GROUP BY path
        ORDER BY visitors DESC, views DESC, path ASC
        LIMIT ? OFFSET ?`,
    )
    .all(limit, Math.max(0, offset)) as PageviewRow[]
}

export interface SiteTotals {
  /** 总 PV。 */
  views: number
  /** 总 UV（同一访客访问多个页面只算 1 个）。 */
  visitors: number
  /** 有记录的页面数。 */
  pages: number
}

/** 窗口内的全站汇总（可按 kind 过滤）。 */
export function siteTotals(days: number | null, kinds?: string[] | null): SiteTotals {
  const db = getDb()
  const where = whereClause(days, kinds)
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(views), 0)     AS views,
              COUNT(DISTINCT visitor_hash) AS visitors,
              COUNT(DISTINCT path)         AS pages
         FROM ${SRC}
         ${where}`,
    )
    .get() as SiteTotals
  return row
}

export interface KindTotal {
  kind: string
  views: number
  visitors: number
}

/** 按 kind 汇总（KPI / 构成条用）。 */
export function kindTotals(days: number | null): KindTotal[] {
  const where = whereClause(days)
  return getDb()
    .prepare(
      `SELECT kind,
              COALESCE(SUM(views), 0)     AS views,
              COUNT(DISTINCT visitor_hash) AS visitors
         FROM ${SRC}
         ${where}
        GROUP BY kind
        ORDER BY views DESC`,
    )
    .all() as KindTotal[]
}

export interface SeriesPoint {
  day: string
  human: number
  ai: number
  bot: number
  unknown: number
  views: number
  visitors: number
}

/**
 * 按天的时间序列，含访客类型分组（叠加趋势图用）。
 * 没有数据的日期补 0，否则折线会断。
 */
export function dailySeries(days: number): SeriesPoint[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT day, kind, COALESCE(SUM(views), 0) AS views
         FROM ${SRC}
        WHERE day >= date('now', '-${Number(days) - 1} days')
        GROUP BY day, kind`,
    )
    .all() as Array<{ day: string; kind: string; views: number }>

  const visByDay = db
    .prepare(
      `SELECT day, COUNT(DISTINCT visitor_hash) AS visitors
         FROM ${SRC}
        WHERE day >= date('now', '-${Number(days) - 1} days')
        GROUP BY day`,
    )
    .all() as Array<{ day: string; visitors: number }>
  const visMap = new Map(visByDay.map((r) => [r.day, r.visitors]))

  const byDay = new Map<string, { human: number; ai: number; bot: number; unknown: number }>()
  for (const r of rows) {
    const g = kindGroup(r.kind)
    const cur = byDay.get(r.day) ?? { human: 0, ai: 0, bot: 0, unknown: 0 }
    cur[g] += r.views
    byDay.set(r.day, cur)
  }

  const out: SeriesPoint[] = []
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date()
    d.setUTCDate(d.getUTCDate() - i)
    const key = d.toISOString().slice(0, 10)
    const hit = byDay.get(key)
    const human = hit?.human ?? 0
    const ai = hit?.ai ?? 0
    const bot = hit?.bot ?? 0
    const unknown = hit?.unknown ?? 0
    out.push({
      day: key,
      human,
      ai,
      bot,
      unknown,
      views: human + ai + bot + unknown,
      visitors: visMap.get(key) ?? 0,
    })
  }
  return out
}

export interface RegionRow {
  /** 展示标签：省，或国家，或「未知」。 */
  region: string
  country: string | null
  province: string | null
  city: string | null
  views: number
  visitors: number
}

/**
 * 按地区聚合（2026-12-14）。
 * 粒度按省：市级太碎。地区为空的归「未知」，不丢弃。
 */
export function listRegions(
  days: number | null,
  limit = 20,
  offset = 0,
  kinds?: string[] | null,
): RegionRow[] {
  const where = whereClause(days, kinds)
  return getDb()
    .prepare(
      `SELECT
              CASE
                WHEN province IS NOT NULL AND province != '' THEN province
                WHEN country  IS NOT NULL AND country  != '' THEN country
                ELSE '未知'
              END AS region,
              country,
              province,
              CASE WHEN city IS NOT NULL AND city != province THEN city ELSE NULL END AS city,
              COALESCE(SUM(views), 0)      AS views,
              COUNT(DISTINCT visitor_hash) AS visitors
         FROM ${SRC}
         ${where}
        GROUP BY region
        ORDER BY views DESC, visitors DESC
        LIMIT ? OFFSET ?`,
    )
    .all(limit, Math.max(0, offset)) as RegionRow[]
}

/** 地区分组的行数，给分页算总页数用（与 listRegions 的分组口径一致）。 */
export function countRegions(days: number | null, kinds?: string[] | null): number {
  const where = whereClause(days, kinds)
  const row = getDb()
    .prepare(
      `SELECT COUNT(DISTINCT CASE
                WHEN province IS NOT NULL AND province != '' THEN province
                WHEN country  IS NOT NULL AND country  != '' THEN country
                ELSE '未知'
              END) AS n
         FROM ${SRC}
         ${where}`,
    )
    .get() as { n: number } | undefined
  return row?.n ?? 0
}

/** 地区覆盖率：有多少访问带上了地区，用于判断 IP 是否拿到了。 */
export function geoCoverage(
  days: number | null,
  kinds?: string[] | null,
): { total: number; located: number } {
  const where = whereClause(days, kinds)
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(views), 0) AS total,
              COALESCE(SUM(CASE WHEN province IS NOT NULL OR country IS NOT NULL THEN views ELSE 0 END), 0) AS located
         FROM ${SRC}
         ${where}`,
    )
    .get() as { total: number; located: number }
  return row
}

// ---------------------------------------------------------------------------
// 访客身份面板（2026-12-17）
// ---------------------------------------------------------------------------

export interface AgentRow {
  kind: string
  agent: string
  vendor: string | null
  views: number
  visitors: number
  pages: number
  llms_reads: number
  last_seen: string
}

/** 非人类流量按 agent 聚合（AI 抓取面板）。 */
export function listAgents(days: number | null, limit = 50, kinds?: string[] | null): AgentRow[] {
  const conds: string[] = [`kind != 'human'`]
  if (days !== null) {
    const n = Math.max(1, Math.floor(Number(days)))
    conds.push(`day >= date('now', '-${n - 1} days')`)
  }
  if (kinds && kinds.length > 0) {
    conds.push(`kind IN (${kinds.map((k) => `'${escapeSql(k)}'`).join(',')})`)
  }
  const where = `WHERE ${conds.join(' AND ')}`
  return getDb()
    .prepare(
      `SELECT kind,
              COALESCE(agent, '（未识别）') AS agent,
              vendor,
              COALESCE(SUM(views), 0)      AS views,
              COUNT(DISTINCT visitor_hash) AS visitors,
              COUNT(DISTINCT path)         AS pages,
              COALESCE(SUM(CASE WHEN path = '/llms.txt' THEN views ELSE 0 END), 0) AS llms_reads,
              COALESCE(MAX(last_seen), '') AS last_seen
         FROM ${SRC}
         ${where}
        GROUP BY kind, agent, vendor
        ORDER BY views DESC, agent ASC
        LIMIT ?`,
    )
    .all(limit) as AgentRow[]
}

export interface VisitorRow {
  visitor_hash: string
  kind: string
  agent: string | null
  vendor: string | null
  pv: number
  pages: number
  last_seen: string
  first_seen: string | null
  country: string | null
  province: string | null
  city: string | null
  client_id: string | null
  browser: string | null
  os: string | null
  device: string | null
}

/** 访客档案分页（visitor_hash + kind 一行；一个 IP 可能同时出现过人和爬虫）。 */
export function listVisitors(
  days: number | null,
  kinds: string[] | null | undefined,
  limit = 20,
  offset = 0,
): VisitorRow[] {
  const where = whereClause(days, kinds)
  return getDb()
    .prepare(
      `SELECT t.visitor_hash,
              t.kind,
              MAX(t.agent)   AS agent,
              MAX(t.vendor)  AS vendor,
              COALESCE(SUM(t.views), 0)      AS pv,
              COUNT(DISTINCT t.path)         AS pages,
              COALESCE(MAX(t.last_seen), '') AS last_seen,
              MAX(v.first_seen) AS first_seen,
              MAX(v.country)    AS country,
              MAX(v.province)   AS province,
              MAX(v.city)       AS city,
              MAX(v.client_id)  AS client_id,
              MAX(v.browser)    AS browser,
              MAX(v.os)         AS os,
              MAX(v.device)     AS device
         FROM (
           SELECT path, day, visitor_hash, kind, agent, vendor, views, last_seen FROM (
             SELECT path, day, visitor_hash, kind, agent, vendor, count AS views, updated_at AS last_seen FROM pageviews
             UNION ALL
             SELECT path, day, visitor_hash, kind, agent, vendor, hits AS views, last_at AS last_seen FROM edge_hits
           )
           ${where}
         ) t
         LEFT JOIN visitors v ON v.visitor_hash = t.visitor_hash
        GROUP BY t.visitor_hash, t.kind
        ORDER BY last_seen DESC
        LIMIT ? OFFSET ?`,
    )
    .all(limit, Math.max(0, offset)) as VisitorRow[]
}

export function countVisitors(days: number | null, kinds?: string[] | null): number {
  const where = whereClause(days, kinds)
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT 1 FROM ${SRC}
         ${where}
         GROUP BY visitor_hash, kind
       )`,
    )
    .get() as { n: number } | undefined
  return row?.n ?? 0
}

export interface VisitorDetail {
  profile: VisitorRow | null
  totals: { pv: number; pages: number; last_seen: string }
  paths: Array<{ path: string; views: number; last_seen: string }>
}

/** 单个访客的档案 + 访问过的路径（管理端点开查看）。 */
export function getVisitorDetail(visitorHash: string, days: number | null): VisitorDetail {
  const db = getDb()
  const conds = [`visitor_hash = '${escapeSql(visitorHash)}'`]
  if (days !== null) {
    const n = Math.max(1, Math.floor(Number(days)))
    conds.push(`day >= date('now', '-${n - 1} days')`)
  }
  const where = `WHERE ${conds.join(' AND ')}`

  const base = db
    .prepare(
      `SELECT kind,
              MAX(agent)   AS agent,
              MAX(vendor)  AS vendor,
              COALESCE(SUM(views), 0)      AS pv,
              COUNT(DISTINCT path)         AS pages,
              COALESCE(MAX(last_seen), '') AS last_seen
         FROM ${SRC}
         ${where}
        GROUP BY kind
        ORDER BY pv DESC
        LIMIT 1`,
    )
    .get() as
    | {
        kind: string
        agent: string | null
        vendor: string | null
        pv: number
        pages: number
        last_seen: string
      }
    | undefined

  const v = db.prepare(`SELECT * FROM visitors WHERE visitor_hash = ?`).get(visitorHash) as
    | Record<string, unknown>
    | undefined

  const profile: VisitorRow | null = base
    ? {
        visitor_hash: visitorHash,
        kind: base.kind,
        agent: base.agent ?? ((v?.agent as string | null) ?? null),
        vendor: base.vendor ?? ((v?.vendor as string | null) ?? null),
        pv: base.pv,
        pages: base.pages,
        last_seen: base.last_seen,
        first_seen: (v?.first_seen as string | null) ?? null,
        country: (v?.country as string | null) ?? null,
        province: (v?.province as string | null) ?? null,
        city: (v?.city as string | null) ?? null,
        client_id: (v?.client_id as string | null) ?? null,
        browser: (v?.browser as string | null) ?? null,
        os: (v?.os as string | null) ?? null,
        device: (v?.device as string | null) ?? null,
      }
    : null

  const paths = db
    .prepare(
      `SELECT path,
              COALESCE(SUM(views), 0)      AS views,
              COALESCE(MAX(last_seen), '') AS last_seen
         FROM ${SRC}
         ${where}
        GROUP BY path
        ORDER BY views DESC
        LIMIT 100`,
    )
    .all() as Array<{ path: string; views: number; last_seen: string }>

  return {
    profile,
    totals: { pv: base?.pv ?? 0, pages: base?.pages ?? 0, last_seen: base?.last_seen ?? '' },
    paths,
  }
}
