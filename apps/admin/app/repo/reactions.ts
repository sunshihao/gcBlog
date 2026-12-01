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

/** 按天累加浏览量（UPSERT）。 */
export function incrementView(postId: number, day = todayUtc()): void {
  getDb()
    .prepare(
      `INSERT INTO views (post_id, day, count) VALUES (?, ?, 1)
       ON CONFLICT (post_id, day) DO UPDATE SET count = count + 1`,
    )
    .run(postId, day)
}
