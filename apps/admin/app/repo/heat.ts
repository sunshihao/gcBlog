import { getDb, nowIso } from '../db.ts'

/**
 * 热度值（heat）—— 把「浏览量 + 点赞 + 评论」按时间衰减加权成一个数，
 * 用来排序「热门文章」，让新内容有机会冒出来，而不是老文章永远霸榜。
 *
 * ## 算法
 *
 * 借鉴 Hacker News / Reddit 的时间衰减思路，但按本站数据形态调整：
 *
 *     heat = (log10(PV7) * 3 + log10(PV30) * 1.5 + likes * 2 + comments * 3)
 *            / (ageDays + 2) ^ 1.5
 *
 * 各项含义：
 * - **log10 压缩**：热门文章 PV 可能几百，新文章只有几次；直接加权会让
 *   头部文章永远第一。取对数后 1000 次浏览 ≈ 10 倍于 10 次，而不是 100 倍。
 * - **PV7 / PV30 双窗口**：近 7 天的浏览权重 3，近 30 天权重 1.5。
 *   这样「最近被持续关注」比「三年前爆过一次」更值钱。
 * - **点赞 ×2、评论 ×3**：主动行为比被动浏览更有价值。评论最高，因为
 *   成本最大。
 * - **(ageDays + 2)^-1.5**：衰减项。`+2` 避免新文章 age=0 时除零放大。
 *   指数 1.5 让衰减比线性更快 —— 一周后基本退出前列。
 *
 * ## 为什么存快照而不是实时算
 *
 * 列表页每次渲染都跑一遍「SUM + COUNT + 时间衰减」，文章多了会明显变慢，
 * 而且热度不需要秒级精度。写进 `heat_scores` 表，前端一次 JOIN 就拿到排序。
 * 重算触发：admin 保存文章时、或手动调 `/api/heat/recompute`。
 */

/** 热度公式的参数，集中放这里方便调。 */
export const HEAT_WEIGHTS = {
  /** 近 7 天浏览量权重 */
  pv7: 3,
  /** 近 30 天浏览量权重 */
  pv30: 1.5,
  /** 点赞权重 */
  like: 2,
  /** 评论权重（成本最高，给最多） */
  comment: 3,
  /** 衰减指数：越大，老文章掉得越快 */
  decay: 1.5,
  /** 衰减偏移，避免 age=0 时除零 */
  offset: 2,
} as const

interface RawStats {
  post_id: number
  pv_7d: number
  pv_30d: number
  pv_total: number
  likes: number
  comments: number
  /** 发布到现在的天数（未发布的用最后一次更新）。 */
  age_days: number
}

/**
 * 计算单篇热度。导出是为了让测试直接验证公式，不用碰数据库。
 */
export function computeHeat(stats: RawStats): number {
  const w = HEAT_WEIGHTS
  // log10(0) 是 -Infinity，用 1 + x 避免；浏览 0 次时贡献 0
  const pv7 = stats.pv_7d > 0 ? Math.log10(1 + stats.pv_7d) : 0
  const pv30 = stats.pv_30d > 0 ? Math.log10(1 + stats.pv_30d) : 0

  const raw = pv7 * w.pv7 + pv30 * w.pv30 + stats.likes * w.like + stats.comments * w.comment
  const gravity = Math.pow(stats.age_days + w.offset, w.decay)
  // 保留 4 位小数，避免浮点尾巴让「相同热度」判断失效
  return Math.round((raw / gravity) * 10000) / 10000
}

/**
 * 重算全部文章的热度并写入 `heat_scores`。
 *
 * 全量重算（而不是增量）：文章量级在几百，一次几毫秒，
 * 增量维护会引入「漏算」的隐患，不值。
 *
 * 返回写入了多少行。
 */
export function recomputeHeatScores(): number {
  const db = getDb()
  const today = new Date().toISOString().slice(0, 10)

  // 一次性把三张表的统计拉出来，避免 N+1
  const rows = db
    .prepare(
      `
      SELECT
        p.id AS post_id,
        COALESCE(SUM(CASE WHEN v.day >= date(?, '-7 days')  THEN v.count END), 0) AS pv_7d,
        COALESCE(SUM(CASE WHEN v.day >= date(?, '-30 days') THEN v.count END), 0) AS pv_30d,
        COALESCE(SUM(v.count), 0) AS pv_total,
        (SELECT COUNT(*) FROM reactions r WHERE r.post_id = p.id AND r.kind = 'like') AS likes,
        (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id AND c.status = 'approved') AS comments,
        CAST(
          julianday(?) - julianday(COALESCE(p.published_at, p.updated_at, p.created_at))
          AS INTEGER
        ) AS age_days
      FROM posts p
      LEFT JOIN views v ON v.post_id = p.id
      WHERE p.status = 'published'
      GROUP BY p.id
    `,
    )
    .all(today, today, today) as RawStats[]

  const insert = db.prepare(
    `INSERT INTO heat_scores
       (post_id, score, views_7d, views_30d, views_total, likes, comments, computed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (post_id) DO UPDATE SET
       score = excluded.score,
       views_7d = excluded.views_7d,
       views_30d = excluded.views_30d,
       views_total = excluded.views_total,
       likes = excluded.likes,
       comments = excluded.comments,
       computed_at = excluded.computed_at`,
  )

  const at = nowIso()
  db.transaction(() => {
    // 已删除/转为草稿的文章，热度也要清掉
    db.prepare(
      "DELETE FROM heat_scores WHERE post_id NOT IN (SELECT id FROM posts WHERE status = 'published')",
    ).run()
    for (const row of rows) {
      const score = computeHeat({
        ...row,
        // 未来时间的文章（预发布）age 会是负数，钳到 0
        age_days: Math.max(0, row.age_days),
      })
      insert.run(
        row.post_id,
        score,
        row.pv_7d,
        row.pv_30d,
        row.pv_total,
        row.likes,
        row.comments,
        at,
      )
    }
  })()

  return rows.length
}

export interface HeatRow {
  post_id: number
  score: number
  views_7d: number
  views_30d: number
  views_total: number
  likes: number
  comments: number
  computed_at: string
}

/** 读热度表（按分数降序）。`limit` 省略表示全部。 */
export function listHeatScores(limit?: number): HeatRow[] {
  // 2026-12-18：排序仍按 heat_scores 快照（score 只在重算时变），但返回的
  // views_total / likes / comments 换成实时聚合值 —— 侧栏「热门文章」在页面
  // 刷新时靠这个接口刷新「N 次浏览」，不能拿上次重算时的旧数字。
  const sql = `SELECT h.post_id,
                      h.score,
                      h.views_7d,
                      h.views_30d,
                      COALESCE((SELECT SUM(v.count) FROM views v WHERE v.post_id = h.post_id), 0) AS views_total,
                      (SELECT COUNT(*) FROM reactions r WHERE r.post_id = h.post_id AND r.kind = 'like') AS likes,
                      (SELECT COUNT(*) FROM comments c WHERE c.post_id = h.post_id AND c.status = 'approved') AS comments,
                      h.computed_at
                 FROM heat_scores h
                ORDER BY h.score DESC${limit === undefined ? '' : ' LIMIT ?'}`
  const stmt = getDb().prepare(sql)
  return (limit === undefined ? stmt.all() : stmt.all(limit)) as HeatRow[]
}
