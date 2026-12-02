import type { Category, CategoryRef, Tag } from '@gascity/shared'
import { UNCATEGORIZED_CATEGORY } from '@gascity/shared'

import { getDb, nowIso } from '../db.ts'

/**
 * 标签与分类的数据层（docs/SPEC.md §7）。
 *
 * 计数口径：GET /api/tags、GET /api/categories 的 `count` 只统计已发布文章；
 * 删除标签时的占用检查统计全部文章（草稿也会被摘除，必须提示）。
 */

export interface TagRow {
  id: number
  slug: string
  name: string
}

export interface CategoryRow {
  id: number
  slug: string
  name: string
  description: string | null
  sort: number
  created_at: string
}

function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`
}

// ---------------------------------------------------------------------------
// 标签
// ---------------------------------------------------------------------------

export interface TagListOptions {
  q?: string | null
  page: number
  limit: number
}

export function listTags(options: TagListOptions): { items: Tag[]; total: number } {
  const db = getDb()
  const where: string[] = []
  const params: Record<string, unknown> = {}

  if (options.q) {
    where.push("(t.name LIKE @q ESCAPE '\\' OR t.slug LIKE @q ESCAPE '\\')")
    params.q = likePattern(options.q)
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''

  const total = (
    db.prepare(`SELECT COUNT(*) AS count FROM tags t ${whereSql}`).get(params) as {
      count: number
    }
  ).count

  const offset = (options.page - 1) * options.limit
  const items = db
    .prepare(
      `SELECT t.id AS id, t.slug AS slug, t.name AS name,
              COUNT(DISTINCT CASE WHEN p.status = 'published' THEN p.id END) AS count
       FROM tags t
       LEFT JOIN post_tags pt ON pt.tag_id = t.id
       LEFT JOIN posts p ON p.id = pt.post_id
       ${whereSql}
       GROUP BY t.id
       ORDER BY t.name COLLATE NOCASE ASC, t.id ASC
       LIMIT @limit OFFSET @offset`,
    )
    .all({ ...params, limit: options.limit, offset }) as Tag[]

  return { items, total }
}

export function getTagRow(id: number): TagRow | undefined {
  return getDb().prepare('SELECT id, slug, name FROM tags WHERE id = ?').get(id) as
    | TagRow
    | undefined
}

/** 已发布文章数（列表展示口径）。 */
export function tagCount(id: number): number {
  return (
    getDb()
      .prepare(
        `SELECT COUNT(DISTINCT p.id) AS count
         FROM post_tags pt
         JOIN posts p ON p.id = pt.post_id AND p.status = 'published'
         WHERE pt.tag_id = ?`,
      )
      .get(id) as { count: number }
  ).count
}

/** 引用该标签的文章数（删除占用检查口径：含草稿）。 */
export function tagUsageCount(id: number): number {
  return (
    getDb()
      .prepare('SELECT COUNT(DISTINCT post_id) AS count FROM post_tags WHERE tag_id = ?')
      .get(id) as { count: number }
  ).count
}

export function getTagById(id: number): Tag | undefined {
  const row = getTagRow(id)
  if (!row) return undefined
  return { ...row, count: tagCount(id) }
}

export function getTagBySlug(slug: string): TagRow | undefined {
  return getDb().prepare('SELECT id, slug, name FROM tags WHERE slug = ?').get(slug) as
    | TagRow
    | undefined
}

export function tagSlugExists(slug: string, excludeId?: number): boolean {
  const row = excludeId
    ? getDb().prepare('SELECT 1 AS one FROM tags WHERE slug = ? AND id <> ?').get(slug, excludeId)
    : getDb().prepare('SELECT 1 AS one FROM tags WHERE slug = ?').get(slug)
  return row !== undefined
}

export function createTag(input: { slug: string; name: string }): Tag {
  const result = getDb()
    .prepare('INSERT INTO tags (slug, name) VALUES (?, ?)')
    .run(input.slug, input.name)
  return { id: Number(result.lastInsertRowid), slug: input.slug, name: input.name, count: 0 }
}

export function updateTag(
  id: number,
  patch: { name?: string; slug?: string },
): Tag | undefined {
  const existing = getTagRow(id)
  if (!existing) return undefined
  getDb()
    .prepare('UPDATE tags SET name = ?, slug = ? WHERE id = ?')
    .run(patch.name ?? existing.name, patch.slug ?? existing.slug, id)
  return getTagById(id)
}

/** 删除标签：先移除所有 post_tags 引用（SPEC §7.2 的 force 语义）。 */
export function deleteTag(id: number): boolean {
  const db = getDb()
  const existing = getTagRow(id)
  if (!existing) return false
  db.transaction(() => {
    db.prepare('DELETE FROM post_tags WHERE tag_id = ?').run(id)
    db.prepare('DELETE FROM tags WHERE id = ?').run(id)
  })()
  return true
}

/**
 * POST /api/tags/merge：把 `from` 标签的文章引用并入 `to`，重复引用去重。
 * 返回被合并（删除）的标签数量；`to` 不存在时返回 0。
 */
export function mergeTags(fromSlugs: string[], toSlug: string): number {
  const db = getDb()
  return db.transaction(() => {
    const target = getTagBySlug(toSlug)
    if (!target) return 0

    const merged = new Set<string>()
    for (const slug of fromSlugs) {
      if (slug === toSlug) continue
      const source = getTagBySlug(slug)
      if (!source) continue

      const postIds = db
        .prepare('SELECT post_id FROM post_tags WHERE tag_id = ?')
        .all(source.id) as Array<{ post_id: number }>
      const insert = db.prepare(
        'INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)',
      )
      for (const row of postIds) insert.run(row.post_id, target.id)

      db.prepare('DELETE FROM post_tags WHERE tag_id = ?').run(source.id)
      db.prepare('DELETE FROM tags WHERE id = ?').run(source.id)
      merged.add(slug)
    }
    return merged.size
  })()
}

// ---------------------------------------------------------------------------
// 分类
// ---------------------------------------------------------------------------

export interface CategoryListOptions {
  q?: string | null
  page: number
  limit: number
}

export function listCategories(options: CategoryListOptions): {
  items: Category[]
  total: number
} {
  const db = getDb()
  const where: string[] = []
  const params: Record<string, unknown> = {}

  if (options.q) {
    where.push(
      "(c.name LIKE @q ESCAPE '\\' OR c.slug LIKE @q ESCAPE '\\' " +
        "OR COALESCE(c.description, '') LIKE @q ESCAPE '\\')",
    )
    params.q = likePattern(options.q)
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''

  const total = (
    db.prepare(`SELECT COUNT(*) AS count FROM categories c ${whereSql}`).get(params) as {
      count: number
    }
  ).count

  const offset = (options.page - 1) * options.limit
  const items = db
    .prepare(
      `SELECT c.id AS id, c.slug AS slug, c.name AS name,
              c.description AS description, c.sort AS sort,
              COUNT(DISTINCT CASE WHEN p.status = 'published' THEN p.id END) AS count
       FROM categories c
       LEFT JOIN posts p ON p.category_id = c.id
       ${whereSql}
       GROUP BY c.id
       ORDER BY c.sort ASC, c.name COLLATE NOCASE ASC, c.id ASC
       LIMIT @limit OFFSET @offset`,
    )
    .all({ ...params, limit: options.limit, offset }) as Category[]

  return { items, total }
}

export function getCategoryRow(id: number): CategoryRow | undefined {
  return getDb()
    .prepare('SELECT id, slug, name, description, sort, created_at FROM categories WHERE id = ?')
    .get(id) as CategoryRow | undefined
}

export function getCategoryRowBySlug(slug: string): CategoryRow | undefined {
  return getDb()
    .prepare('SELECT id, slug, name, description, sort, created_at FROM categories WHERE slug = ?')
    .get(slug) as CategoryRow | undefined
}

export function categoryCount(id: number): number {
  return (
    getDb()
      .prepare(
        `SELECT COUNT(DISTINCT id) AS count FROM posts
         WHERE category_id = ? AND status = 'published'`,
      )
      .get(id) as { count: number }
  ).count
}

export function getCategoryById(id: number): Category | undefined {
  const row = getCategoryRow(id)
  if (!row) return undefined
  const { created_at: _createdAt, ...rest } = row
  return { ...rest, count: categoryCount(id) }
}

export function getCategoryBySlug(slug: string): CategoryRow | undefined {
  return getCategoryRowBySlug(slug)
}

export function categorySlugExists(slug: string, excludeId?: number): boolean {
  const row = excludeId
    ? getDb()
        .prepare('SELECT 1 AS one FROM categories WHERE slug = ? AND id <> ?')
        .get(slug, excludeId)
    : getDb().prepare('SELECT 1 AS one FROM categories WHERE slug = ?').get(slug)
  return row !== undefined
}

export function createCategory(input: {
  slug: string
  name: string
  description: string | null
  sort: number
}): Category {
  const result = getDb()
    .prepare(
      'INSERT INTO categories (slug, name, description, sort, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(input.slug, input.name, input.description, input.sort, nowIso())
  return {
    id: Number(result.lastInsertRowid),
    slug: input.slug,
    name: input.name,
    description: input.description,
    sort: input.sort,
    count: 0,
  }
}

export function updateCategory(
  id: number,
  patch: { name?: string; slug?: string; description?: string | null; sort?: number },
): Category | undefined {
  const existing = getCategoryRow(id)
  if (!existing) return undefined

  getDb()
    .prepare('UPDATE categories SET slug = ?, name = ?, description = ?, sort = ? WHERE id = ?')
    .run(
      patch.slug ?? existing.slug,
      patch.name ?? existing.name,
      patch.description === undefined ? existing.description : patch.description,
      patch.sort ?? existing.sort,
      id,
    )
  return getCategoryById(id)
}

/**
 * 删除分类：文章转移到 `reassignSlug`，缺省/不存在时落到 uncategorized。
 * 保留分类不可删除；返回是否删除成功。
 */
export function deleteCategory(id: number, reassignSlug?: string | null): boolean {
  const db = getDb()
  const existing = getCategoryRow(id)
  if (!existing || existing.slug === UNCATEGORIZED_CATEGORY) return false

  const target =
    (reassignSlug ? getCategoryRowBySlug(reassignSlug) : undefined) ??
    getCategoryRowBySlug(UNCATEGORIZED_CATEGORY)
  if (!target || target.id === id) return false

  db.transaction(() => {
    db.prepare('UPDATE posts SET category_id = ? WHERE category_id = ?').run(target.id, id)
    db.prepare('DELETE FROM categories WHERE id = ?').run(id)
  })()
  return true
}

/** 种子/内部使用：按 slug 幂等创建分类，返回 id。 */
export function ensureCategory(slug: string, name: string, sort = 0): number {
  const db = getDb()
  const existing = getCategoryRowBySlug(slug)
  if (existing) return existing.id
  const result = db
    .prepare(
      'INSERT INTO categories (slug, name, description, sort, created_at) VALUES (?, ?, NULL, ?, ?)',
    )
    .run(slug, name, sort, nowIso())
  return Number(result.lastInsertRowid)
}

export function uncategorizedCategoryId(): number {
  const row = getCategoryRowBySlug(UNCATEGORIZED_CATEGORY)
  if (!row) {
    throw new Error('missing reserved category: uncategorized (run migrations)')
  }
  return row.id
}

// ---------------------------------------------------------------------------
// 文章 -> 分类映射
// ---------------------------------------------------------------------------

export function categoryRefsForPosts(postIds: number[]): Map<number, CategoryRef> {
  const map = new Map<number, CategoryRef>()
  if (postIds.length === 0) return map

  const placeholders = postIds.map(() => '?').join(', ')
  const rows = getDb()
    .prepare(
      `SELECT p.id AS post_id, c.id AS id, c.slug AS slug, c.name AS name
       FROM posts p
       JOIN categories c ON c.id = p.category_id
       WHERE p.id IN (${placeholders})`,
    )
    .all(...postIds) as Array<CategoryRef & { post_id: number }>

  for (const row of rows) {
    map.set(row.post_id, { id: row.id, slug: row.slug, name: row.name })
  }
  return map
}

/** 保留分类的引用形状；文章分类缺失时兜底（迁移后不应发生）。 */
export function uncategorizedRef(): CategoryRef {
  const row = getCategoryRowBySlug(UNCATEGORIZED_CATEGORY)
  if (!row) {
    return { id: 0, slug: UNCATEGORIZED_CATEGORY, name: '未分类' }
  }
  return { id: row.id, slug: row.slug, name: row.name }
}

export function categoryRefForPost(postId: number): CategoryRef {
  return categoryRefsForPosts([postId]).get(postId) ?? uncategorizedRef()
}
