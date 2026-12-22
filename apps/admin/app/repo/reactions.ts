import type { ReactionKind } from '@gascity/shared'

import { getDb, nowIso } from '../db.ts'
import { likeCount } from './posts.ts'

/** 同一 visitor 对同一文章的同种 reaction 幂等（UNIQUE 约束）。 */
export function addReaction(
  postId: number,
  kind: ReactionKind,
  visitorHash: string,
): { likes: number; reacted: boolean } {
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO reactions (post_id, kind, visitor_hash, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(postId, kind, visitorHash, nowIso())

  return { likes: likeCount(postId), reacted: true }
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * 记一次浏览。
 *
 * 2026-12-11：库里做 UV 去重，不再依赖前端的 sessionStorage。
 *
 * 同一访客同一天对同一篇文章最多一行（`idx_views_unique_visitor`）：
 * - 第一次访问：插入 count=1
 * - 同一天再来：命中唯一键，`count` 加 1（PV 继续涨），但 UV 不涨
 *   —— 因为那一行的 visitor_hash 已经是这个人
 *
 * 求和口径：
 * - **PV（浏览次数）** = `SUM(count)`
 * - **UV（独立访客）** = `COUNT(DISTINCT visitor_hash)`（NULL 行不算）
 *
 * 历史行 visitor_hash 为 NULL（迁移前没有这个概念），只计 PV 不计 UV。
 */
export function incrementView(
  postId: number,
  visitorHash: string,
  day = todayUtc(),
): void {
  getDb()
    .prepare(
      `INSERT INTO views (post_id, day, visitor_hash, count) VALUES (?, ?, ?, 1)
       ON CONFLICT (post_id, day, visitor_hash)
       DO UPDATE SET count = count + 1`,
    )
    .run(postId, day, visitorHash)
}


/**
 * 全站累计文章浏览量（只算已发布文章）。
 *
 * 侧栏资料卡的「浏览」构建期是烘焙值；页面刷新时前端用 /api/site-stats
 * 取这个实时数字覆盖它（2026-12-18）。
 */
export function totalViewCount(): number {
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(v.count), 0) AS total
         FROM views v
         JOIN posts p ON p.id = v.post_id
        WHERE p.status = 'published'`,
    )
    .get() as { total: number }
  return row.total
}
