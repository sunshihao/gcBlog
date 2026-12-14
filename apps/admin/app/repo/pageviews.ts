import { getDb, nowIso } from '../db.ts'

/**
 * 全站页面访问统计（2026-12-14）。
 *
 * 和 `reactions.ts` 里的文章浏览是同一套口径，只是键从 `post_id` 换成 `path`：
 *   - PV = SUM(count)
 *   - UV = COUNT(DISTINCT visitor_hash)
 *
 * 为什么单独一张表而不是给 `views` 加个 `path` 列：
 *   `views` 的 `post_id` 有外键约束（删文章级联清理），而 pageviews 记的是
 *   静态站路径，没有对应的实体表，混在一起会让外键语义变模糊。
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
 *
 * 规则：
 *   - 丢掉 query 与 hash
 *   - 去掉末尾斜杠（根路径 `/` 保留）
 *   - 全小写（slug 本身就是小写，大写只可能是手输）
 *   - 折叠重复斜杠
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

  // 去掉 query / hash
  const q = path.search(/[?#]/)
  if (q >= 0) path = path.slice(0, q)

  if (!path.startsWith('/')) path = `/${path}`

  // 折叠重复斜杠 + 去尾斜杠（根保留）
  path = path.replace(/\/{2,}/g, '/')
  path = path.toLowerCase()
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)

  // 长度上限，防止恶意超长路径撑爆表
  if (path.length > 512) return null

  return path === '' ? '/' : path
}

export interface PageviewWrite {
  path: string
  visitorHash: string
}

/**
 * 记一次页面访问。
 *
 * 同 `incrementView`：同一访客同一天同一路径 → count + 1（PV），
 * UV 靠 UNIQUE 索引天然去重。
 */
export function recordPageview(path: string, visitorHash: string): void {
  const at = nowIso()
  const day = todayUtc()
  getDb()
    .prepare(
      `INSERT INTO pageviews (path, day, visitor_hash, count, created_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT (path, day, visitor_hash)
       DO UPDATE SET count = count + 1, updated_at = excluded.updated_at`,
    )
    .run(path, day, visitorHash, at, at)
}

export interface PageviewRow {
  path: string
  views: number
  visitors: number
  /** 最近一次被访问的时间。 */
  last_seen: string
}

/**
 * 按窗口列页面排行。
 *
 * `days` 是回溯天数（含今天）：7 = 近 7 天。传 null 表示全部历史。
 *
 * 排序用 visitors 降序再 views 降序 —— 一个人刷 100 次不该压过 50 个人
 * 各看一次，后者的「访问」意义更强。
 */
export function listPageviews(days: number | null, limit = 30): PageviewRow[] {
  const db = getDb()
  const where = days === null ? '' : `WHERE day >= date('now', '-${Number(days) - 1} days')`
  return db
    .prepare(
      `SELECT path,
              COALESCE(SUM(count), 0)                    AS views,
              COUNT(DISTINCT visitor_hash)               AS visitors,
              COALESCE(MAX(updated_at), '')              AS last_seen
         FROM pageviews
         ${where}
        GROUP BY path
        ORDER BY visitors DESC, views DESC
        LIMIT ?`,
    )
    .all(limit) as PageviewRow[]
}

export interface SiteTotals {
  /** 总 PV。 */
  views: number
  /** 总 UV（同一访客访问多个页面只算 1 个）。 */
  visitors: number
  /** 有记录的页面数。 */
  pages: number
}

/** 窗口内的全站汇总。 */
export function siteTotals(days: number | null): SiteTotals {
  const db = getDb()
  const where = days === null ? '' : `WHERE day >= date('now', '-${Number(days) - 1} days')`
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(count), 0)                    AS views,
              COUNT(DISTINCT visitor_hash)               AS visitors,
              COUNT(DISTINCT path)                       AS pages
         FROM pageviews
         ${where}`,
    )
    .get() as SiteTotals
  return row
}

/**
 * 按天的时间序列，用于管理端画趋势。
 *
 * `days` 同样含今天。没有数据的日期补 0，否则折线会断。
 */
export function dailySeries(days: number): Array<{ day: string; views: number; visitors: number }> {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT day,
              COALESCE(SUM(count), 0)      AS views,
              COUNT(DISTINCT visitor_hash) AS visitors
         FROM pageviews
        WHERE day >= date('now', '-${Number(days) - 1} days')
        GROUP BY day`,
    )
    .all() as Array<{ day: string; views: number; visitors: number }>

  const map = new Map(rows.map((r) => [r.day, r]))
  const out: Array<{ day: string; views: number; visitors: number }> = []
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date()
    d.setUTCDate(d.getUTCDate() - i)
    const key = d.toISOString().slice(0, 10)
    const hit = map.get(key)
    out.push({ day: key, views: hit?.views ?? 0, visitors: hit?.visitors ?? 0 })
  }
  return out
}
