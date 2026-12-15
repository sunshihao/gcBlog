import type { Media, MediaGroup } from '@gascity/shared'
import { UNCATEGORIZED_GROUP } from '@gascity/shared'

import { getDb, nowIso } from '../db.ts'

export interface MediaRow {
  id: number
  url: string
  original_name: string
  mime: string
  bytes: number
  width: number | null
  height: number | null
  sha256: string | null
  group_slug: string
  caption: string | null
  alt: string | null
  created_at: string
}

/** GET /api/media 的 `Media` 形状（SPEC §3，不含内部 sha256）。 */
export function toMedia(row: MediaRow): Media {
  return {
    id: row.id,
    url: row.url,
    original_name: row.original_name,
    mime: row.mime,
    bytes: row.bytes,
    width: row.width,
    height: row.height,
    group_slug: row.group_slug,
    caption: row.caption,
    alt: row.alt,
    created_at: row.created_at,
  }
}

/** 转义 LIKE 模式里的通配符。 */
function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`
}

/**
 * 未分组计数：`uncategorized` 本身 + 指向已删除分组的历史行，
 * 保证 `GET /api/media/groups` 的 count 之和等于媒体总数。
 */
const ORPHAN_GROUP_SQL =
  `(m.group_slug = '${UNCATEGORIZED_GROUP}' OR NOT EXISTS ` +
  '(SELECT 1 FROM media_groups g WHERE g.slug = m.group_slug))'

export interface MediaListOptions {
  group?: string | null
  q?: string | null
  /** 按类型筛（2026-12-15）：image / video / document；null = 全部。 */
  kind?: 'image' | 'video' | 'document' | null
  page: number
  limit: number
}

/**
 * 按类型筛的 SQL 片段。
 *
 * 用 mime 前缀判断而不是扩展名：mime 是上传时根据扩展名规范化后写入的，
 * 但历史数据的扩展名大小写、`.jpeg`/`.jpg` 写法不统一，mime 更稳。
 * document 没有统一前缀，用「不是 image/ 也不是 video/」反推。
 */
function kindWhere(kind: 'image' | 'video' | 'document'): string {
  if (kind === 'image') return "m.mime LIKE 'image/%'"
  if (kind === 'video') return "m.mime LIKE 'video/%'"
  return "(m.mime NOT LIKE 'image/%' AND m.mime NOT LIKE 'video/%')"
}

export function listMedia(options: MediaListOptions): { rows: MediaRow[]; total: number } {
  const db = getDb()
  const where: string[] = []
  const params: Record<string, unknown> = {}

  if (options.group) {
    if (options.group === UNCATEGORIZED_GROUP) {
      where.push(ORPHAN_GROUP_SQL)
    } else {
      where.push('m.group_slug = @group')
      params.group = options.group
    }
  }
  if (options.kind) {
    where.push(kindWhere(options.kind))
  }
  if (options.q) {
    where.push(
      "(m.original_name LIKE @q ESCAPE '\\' OR COALESCE(m.caption, '') LIKE @q ESCAPE '\\' " +
        "OR COALESCE(m.alt, '') LIKE @q ESCAPE '\\' OR m.url LIKE @q ESCAPE '\\')",
    )
    params.q = likePattern(options.q)
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
  const total = (
    db.prepare(`SELECT COUNT(*) AS count FROM media m ${whereSql}`).get(params) as {
      count: number
    }
  ).count

  const offset = (options.page - 1) * options.limit
  const rows = db
    .prepare(
      `SELECT m.* FROM media m ${whereSql}
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT @limit OFFSET @offset`,
    )
    .all({ ...params, limit: options.limit, offset }) as MediaRow[]

  return { rows, total }
}

export function getMediaById(id: number): MediaRow | undefined {
  return getDb().prepare('SELECT * FROM media WHERE id = ?').get(id) as MediaRow | undefined
}

/**
 * 按 sha256 查已入库媒体（上传去重，bead blog-ffh8）：同一字节内容的图片
 * 只入库一次，重复上传/粘贴直接复用已有 URL。
 */
export function getMediaBySha256(sha256: string): MediaRow | undefined {
  return getDb()
    .prepare('SELECT * FROM media WHERE sha256 = ? ORDER BY id ASC LIMIT 1')
    .get(sha256) as MediaRow | undefined
}

export interface MediaInput {
  url: string
  original_name: string
  mime: string
  bytes: number
  width: number | null
  height: number | null
  sha256: string | null
  group_slug?: string
  caption?: string | null
  alt?: string | null
}

export function createMedia(input: MediaInput): MediaRow {
  const result = getDb()
    .prepare(
      `INSERT INTO media
         (url, original_name, mime, bytes, width, height, sha256, group_slug, caption, alt, created_at)
       VALUES
         (@url, @original_name, @mime, @bytes, @width, @height, @sha256, @group_slug, @caption, @alt, @created_at)`,
    )
    .run({
      url: input.url,
      original_name: input.original_name,
      mime: input.mime,
      bytes: input.bytes,
      width: input.width,
      height: input.height,
      sha256: input.sha256,
      group_slug: input.group_slug ?? UNCATEGORIZED_GROUP,
      caption: input.caption ?? null,
      alt: input.alt ?? null,
      created_at: nowIso(),
    })
  return getMediaById(Number(result.lastInsertRowid))!
}

export type MediaPatch = Partial<Pick<MediaRow, 'group_slug' | 'caption' | 'alt' | 'original_name'>>

export function updateMedia(id: number, patch: MediaPatch): MediaRow | undefined {
  const existing = getMediaById(id)
  if (!existing) return undefined

  getDb()
    .prepare(
      `UPDATE media SET
         group_slug = @group_slug,
         caption = @caption,
         alt = @alt,
         original_name = @original_name
       WHERE id = @id`,
    )
    .run({
      id,
      group_slug: patch.group_slug ?? existing.group_slug,
      caption: patch.caption === undefined ? existing.caption : patch.caption,
      alt: patch.alt === undefined ? existing.alt : patch.alt,
      original_name: patch.original_name ?? existing.original_name,
    })

  return getMediaById(id)
}

export function deleteMediaRow(id: number): boolean {
  return getDb().prepare('DELETE FROM media WHERE id = ?').run(id).changes > 0
}

/** 已入库的 sha256 集合（导入脚本去重用）。 */
export function mediaSha256Set(): Set<string> {
  const rows = getDb()
    .prepare('SELECT sha256 FROM media WHERE sha256 IS NOT NULL')
    .all() as Array<{ sha256: string }>
  return new Set(rows.map((row) => row.sha256))
}

// ---------------------------------------------------------------------------
// 分组
// ---------------------------------------------------------------------------

export function listGroups(): MediaGroup[] {
  const db = getDb()
  const groups = db
    .prepare(
      `SELECT g.slug AS slug, g.name AS name, g.sort AS sort, COUNT(m.id) AS count
       FROM media_groups g
       LEFT JOIN media m ON m.group_slug = g.slug
       GROUP BY g.id
       ORDER BY g.sort ASC, g.name COLLATE NOCASE ASC`,
    )
    .all() as MediaGroup[]

  const uncategorized = (
    db.prepare(`SELECT COUNT(*) AS count FROM media m WHERE ${ORPHAN_GROUP_SQL}`).get() as {
      count: number
    }
  ).count

  groups.push({
    slug: UNCATEGORIZED_GROUP,
    name: '未分组',
    count: uncategorized,
    sort: 1_000_000,
  })
  return groups
}

export function groupExists(slug: string): boolean {
  if (slug === UNCATEGORIZED_GROUP) return true
  return getDb().prepare('SELECT 1 AS one FROM media_groups WHERE slug = ?').get(slug) !== undefined
}

export function getGroup(slug: string): MediaGroup | undefined {
  if (slug === UNCATEGORIZED_GROUP) {
    return listGroups().find((group) => group.slug === UNCATEGORIZED_GROUP)
  }
  const row = getDb()
    .prepare(
      `SELECT g.slug AS slug, g.name AS name, g.sort AS sort, COUNT(m.id) AS count
       FROM media_groups g
       LEFT JOIN media m ON m.group_slug = g.slug
       WHERE g.slug = ?
       GROUP BY g.id`,
    )
    .get(slug) as MediaGroup | undefined
  return row
}

export interface GroupInput {
  slug: string
  name: string
  sort: number
}

export function createGroup(input: GroupInput): MediaGroup {
  getDb()
    .prepare('INSERT INTO media_groups (slug, name, sort, created_at) VALUES (?, ?, ?, ?)')
    .run(input.slug, input.name, input.sort, nowIso())
  return { slug: input.slug, name: input.name, sort: input.sort, count: 0 }
}

export function updateGroup(
  slug: string,
  patch: { name?: string; sort?: number },
): MediaGroup | undefined {
  const existing = getGroup(slug)
  if (!existing || slug === UNCATEGORIZED_GROUP) return undefined

  getDb()
    .prepare('UPDATE media_groups SET name = ?, sort = ? WHERE slug = ?')
    .run(patch.name ?? existing.name, patch.sort ?? existing.sort, slug)
  return getGroup(slug)
}

/** 删除分组：组内媒体回落到 uncategorized，不删文件（SPEC §3）。 */
export function deleteGroup(slug: string): boolean {
  if (slug === UNCATEGORIZED_GROUP) return false
  const db = getDb()
  const existing = getGroup(slug)
  if (!existing) return false

  db.transaction(() => {
    db.prepare('UPDATE media SET group_slug = ? WHERE group_slug = ?').run(
      UNCATEGORIZED_GROUP,
      slug,
    )
    db.prepare('DELETE FROM media_groups WHERE slug = ?').run(slug)
  })()
  return true
}

/** 导入脚本用：分组不存在时创建（幂等）。 */
export function ensureGroup(slug: string, name: string): void {
  if (slug === UNCATEGORIZED_GROUP) return
  getDb()
    .prepare(
      'INSERT OR IGNORE INTO media_groups (slug, name, sort, created_at) VALUES (?, ?, 0, ?)',
    )
    .run(slug, name, nowIso())
}

// ---------------------------------------------------------------------------
// 引用检查（删除媒体时返回 409 in_use）
// ---------------------------------------------------------------------------

export interface MediaReference {
  id: number
  slug: string
  title: string
}

/** 返回 cover_url 或 content_md 中引用了该媒体 URL 的文章。 */
export function postsUsingMedia(url: string): MediaReference[] {
  const variants = new Set<string>([url])
  try {
    const decoded = decodeURIComponent(url)
    if (decoded !== url) variants.add(decoded)
  } catch {
    // 非法编码：只查原样
  }

  const db = getDb()
  const statement = db.prepare(
    `SELECT id, slug, title FROM posts
     WHERE cover_url = @url OR content_md LIKE @like ESCAPE '\\'`,
  )

  const found = new Map<number, MediaReference>()
  for (const variant of variants) {
    const rows = statement.all({
      url: variant,
      like: likePattern(variant),
    }) as MediaReference[]
    for (const row of rows) found.set(row.id, row)
  }
  return [...found.values()]
}

/**
 * 批量引用查询（管理端 `/media` 的「引用它的文章」计数）：
 * 每个请求 URL 都有键，未被引用时为空数组。
 */
export function postsUsingMediaBatch(urls: string[]): Record<string, MediaReference[]> {
  const result: Record<string, MediaReference[]> = {}
  for (const url of urls) {
    result[url] = postsUsingMedia(url)
  }
  return result
}
