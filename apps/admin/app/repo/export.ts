import { getDb } from '../db.ts'

export interface ExportDump {
  posts: unknown[]
  tags: unknown[]
  post_tags: unknown[]
  comments: unknown[]
}

/** GET /api/export：全量 dump（SPEC §3）。 */
export function exportAll(): ExportDump {
  const db = getDb()
  return {
    posts: db.prepare('SELECT * FROM posts ORDER BY id').all(),
    tags: db.prepare('SELECT * FROM tags ORDER BY id').all(),
    post_tags: db.prepare('SELECT * FROM post_tags ORDER BY post_id, tag_id').all(),
    comments: db.prepare('SELECT * FROM comments ORDER BY id').all(),
  }
}
