import type { CategoryRef, Post, PostStatus, PostSummary } from '@gascity/shared'
import { readingTime, slugify } from '@gascity/shared'

import { getDb, nowIso } from '../db.ts'
import { categoryRefForPost, categoryRefsForPosts, uncategorizedCategoryId } from './taxonomy.ts'

export interface PostRow {
  id: number
  slug: string
  title: string
  excerpt: string | null
  content_md: string
  cover_url: string | null
  status: PostStatus
  featured: number
  /** 精选置顶（v1.10）：1 = 列表最前。 */
  pinned: number
  author: string | null
  published_at: string | null
  created_at: string
  updated_at: string
  reading_minutes: number
  category_id: number | null
  /** NULL=跟随全局，0=关闭，1=开启（SPEC §6.7.2）。 */
  donate_enabled: number | null
}

export interface ListOptions {
  status: 'all' | 'draft' | 'published'
  tag?: string | null
  category?: string | null
  q?: string | null
  /** true 时只返回置顶文章（GET /api/posts?pinned=1，v1.10）。 */
  pinnedOnly?: boolean
  page: number
  limit: number
}

const ORDER_BY =
  'ORDER BY p.pinned DESC, COALESCE(p.published_at, p.updated_at) DESC, p.id DESC'
const TAG_ORDER = 'ORDER BY t.name COLLATE NOCASE'

export function listPosts(options: ListOptions): { rows: PostRow[]; total: number } {
  const db = getDb()
  const where: string[] = []
  const params: Record<string, unknown> = {}

  if (options.status !== 'all') {
    where.push('p.status = @status')
    params.status = options.status
  }
  if (options.tag) {
    where.push(
      'EXISTS (SELECT 1 FROM post_tags pt JOIN tags t ON t.id = pt.tag_id WHERE pt.post_id = p.id AND t.slug = @tag)',
    )
    params.tag = options.tag
  }
  if (options.category) {
    where.push(
      'EXISTS (SELECT 1 FROM categories c WHERE c.id = p.category_id AND c.slug = @category)',
    )
    params.category = options.category
  }
  if (options.q) {
    where.push(
      "(p.title LIKE @q OR COALESCE(p.excerpt, '') LIKE @q OR p.content_md LIKE @q)",
    )
    params.q = `%${options.q}%`
  }
  if (options.pinnedOnly) {
    where.push('p.pinned = 1')
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
  const total = (
    db.prepare(`SELECT COUNT(*) AS count FROM posts p ${whereSql}`).get(params) as {
      count: number
    }
  ).count

  const offset = (options.page - 1) * options.limit
  const rows = db
    .prepare(
      `SELECT p.* FROM posts p ${whereSql} ${ORDER_BY} LIMIT @limit OFFSET @offset`,
    )
    .all({ ...params, limit: options.limit, offset }) as PostRow[]

  return { rows, total }
}

export function getPostBySlug(slug: string): PostRow | undefined {
  return getDb().prepare('SELECT * FROM posts WHERE slug = ?').get(slug) as PostRow | undefined
}

export function getPostById(id: number): PostRow | undefined {
  return getDb().prepare('SELECT * FROM posts WHERE id = ?').get(id) as PostRow | undefined
}

export function slugExists(slug: string, excludeId?: number): boolean {
  const row = excludeId
    ? getDb().prepare('SELECT id FROM posts WHERE slug = ? AND id <> ?').get(slug, excludeId)
    : getDb().prepare('SELECT id FROM posts WHERE slug = ?').get(slug)
  return row !== undefined
}

/** 为一批文章取标签 slug（保持标签名排序）。 */
export function tagsForPosts(postIds: number[]): Map<number, string[]> {
  const map = new Map<number, string[]>()
  if (postIds.length === 0) return map
  const placeholders = postIds.map(() => '?').join(', ')
  const rows = getDb()
    .prepare(
      `SELECT pt.post_id AS post_id, t.slug AS slug
       FROM post_tags pt
       JOIN tags t ON t.id = pt.tag_id
       WHERE pt.post_id IN (${placeholders})
       ${TAG_ORDER}`,
    )
    .all(...postIds) as Array<{ post_id: number; slug: string }>
  for (const row of rows) {
    const list = map.get(row.post_id) ?? []
    list.push(row.slug)
    map.set(row.post_id, list)
  }
  return map
}

export function tagsForPost(postId: number): string[] {
  return tagsForPosts([postId]).get(postId) ?? []
}

/**
 * 管理端/公开 API 在共享 `PostSummary` 上附加 `pinned`（v1.10）。
 * `packages/shared` 的类型由其他 worker 维护，这里用局部交叉类型避免跨目录冲突；
 * 运行时字段与 SPEC 一致，Astro 端可直接读取 JSON。
 */
export type PostSummaryWithPinned = PostSummary & { pinned: boolean }
export type PostWithPinned = Post & { pinned: boolean }

export function toSummary(
  row: PostRow,
  tags: string[],
  category: CategoryRef,
): PostSummaryWithPinned {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    excerpt: row.excerpt,
    published_at: row.published_at,
    reading_minutes: row.reading_minutes,
    tags,
    category,
    cover_url: row.cover_url,
    featured: row.featured === 1,
    pinned: row.pinned === 1,
  }
}

/**
 * 批量取一批文章的累计浏览量（PV）。
 *
 * 2026-12-11：列表页原来为了显示「N 阅读」对**每篇**调一次
 * `GET /api/posts/:slug`，那个接口会把整篇 `content_md` 一起吐出来
 * （最大的 97KB），37 篇就是几十次满正文传输。
 *
 * 这里一条 GROUP BY 拿到全部计数，摘要接口顺手带上，
 * 博客构建时不用再逐篇拉正文。
 *
 * 返回 Map<post_id, views>；没有浏览记录的文章不在 map 里（调用方 ?? 0）。
 */
export function viewCountsForPosts(postIds: number[]): Map<number, number> {
  const out = new Map<number, number>()
  if (postIds.length === 0) return out
  const placeholders = postIds.map(() => '?').join(',')
  const rows = getDb()
    .prepare(
      `SELECT post_id, COALESCE(SUM(count), 0) AS views
         FROM views
        WHERE post_id IN (${placeholders})
        GROUP BY post_id`,
    )
    .all(...postIds) as Array<{ post_id: number; views: number }>
  for (const row of rows) out.set(row.post_id, row.views)
  return out
}

export function likeCount(postId: number): number {
  return (
    getDb()
      .prepare("SELECT COUNT(*) AS count FROM reactions WHERE post_id = ? AND kind = 'like'")
      .get(postId) as { count: number }
  ).count
}

export function viewCount(postId: number): number {
  return (
    getDb()
      .prepare('SELECT COALESCE(SUM(count), 0) AS count FROM views WHERE post_id = ?')
      .get(postId) as { count: number }
  ).count
}

/**
 * 独立访客数（UV）。
 *
 * 按 (post_id, day, visitor_hash) 去重 —— 同一个人在不同天访问算多次，
 * 这是「日活累加」口径，不是「一辈子一次」。
 *
 * 迁移前的历史行 visitor_hash 为 NULL，SQLite 的 COUNT(DISTINCT) 会忽略 NULL，
 * 所以它们只计 PV 不计 UV。这是有意的：那些数据没有访客信息。
 */
export function uniqueVisitorCount(postId: number): number {
  return (
    getDb()
      .prepare(
        `SELECT COUNT(DISTINCT visitor_hash) AS count
           FROM views
          WHERE post_id = ? AND visitor_hash IS NOT NULL`,
      )
      .get(postId) as { count: number }
  ).count
}

export function toPost(row: PostRow): PostWithPinned {
  return {
    ...toSummary(row, tagsForPost(row.id), categoryRefForPost(row.id)),
    content_md: row.content_md,
    author: row.author,
    status: row.status,
    updated_at: row.updated_at,
    likes: likeCount(row.id),
    views: viewCount(row.id),
    visitors: uniqueVisitorCount(row.id),
    donate_enabled: row.donate_enabled === null ? null : row.donate_enabled === 1,
  }
}

export interface PostInput {
  title: string
  slug: string
  excerpt: string | null
  content_md: string
  cover_url: string | null
  status: PostStatus
  featured: boolean
  /** v1.10：置顶到列表最前。 */
  pinned: boolean
  author: string | null
  tags: string[]
  category_id: number
  /** 赞赏三态：null=跟随全局，true/false=文章级覆盖。 */
  donate_enabled: boolean | null
}

export function ensureTag(raw: string): number {
  const db = getDb()
  const name = raw.trim()
  const slug = slugify(name) || 'tag'

  const bySlug = db.prepare('SELECT id FROM tags WHERE slug = ?').get(slug) as
    | { id: number }
    | undefined
  if (bySlug) return bySlug.id

  const byName = db.prepare('SELECT id FROM tags WHERE name = ?').get(name) as
    | { id: number }
    | undefined
  if (byName) return byName.id

  const result = db.prepare('INSERT INTO tags (slug, name) VALUES (?, ?)').run(slug, name)
  return Number(result.lastInsertRowid)
}

export function setPostTags(postId: number, tagNames: string[]): void {
  const db = getDb()
  db.transaction(() => {
    db.prepare('DELETE FROM post_tags WHERE post_id = ?').run(postId)
    const seen = new Set<number>()
    for (const name of tagNames) {
      const trimmed = name.trim()
      if (!trimmed) continue
      const tagId = ensureTag(trimmed)
      if (seen.has(tagId)) continue
      seen.add(tagId)
      db.prepare('INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)').run(
        postId,
        tagId,
      )
    }
  })()
}

/** 赞赏三态布尔 ↔ SQLite INTEGER（NULL / 0 / 1）。 */
function donateFlag(value: boolean | null): number | null {
  return value === null ? null : value ? 1 : 0
}

export function createPost(input: PostInput): PostRow {
  const db = getDb()
  const now = nowIso()
  const publishedAt = input.status === 'published' ? now : null
  const reading = readingTime(input.content_md)

  const result = db
    .prepare(
      `INSERT INTO posts
        (slug, title, excerpt, content_md, cover_url, status, featured, pinned, author,
         published_at, created_at, updated_at, reading_minutes, category_id, donate_enabled)
       VALUES
        (@slug, @title, @excerpt, @content_md, @cover_url, @status, @featured, @pinned, @author,
         @published_at, @created_at, @updated_at, @reading_minutes, @category_id, @donate_enabled)`,
    )
    .run({
      slug: input.slug,
      title: input.title,
      excerpt: input.excerpt,
      content_md: input.content_md,
      cover_url: input.cover_url,
      status: input.status,
      featured: input.featured ? 1 : 0,
      pinned: input.pinned ? 1 : 0,
      author: input.author,
      published_at: publishedAt,
      created_at: now,
      updated_at: now,
      reading_minutes: reading,
      category_id: input.category_id,
      donate_enabled: donateFlag(input.donate_enabled),
    })

  const id = Number(result.lastInsertRowid)
  setPostTags(id, input.tags)
  return getPostById(id)!
}

export type PostPatch = Partial<PostInput>

export function updatePost(id: number, patch: PostPatch): PostRow | undefined {
  const existing = getPostById(id)
  if (!existing) return undefined

  const merged: PostInput = {
    title: patch.title ?? existing.title,
    slug: patch.slug ?? existing.slug,
    excerpt: patch.excerpt === undefined ? existing.excerpt : patch.excerpt,
    content_md: patch.content_md ?? existing.content_md,
    cover_url: patch.cover_url === undefined ? existing.cover_url : patch.cover_url,
    status: patch.status ?? existing.status,
    featured: patch.featured === undefined ? existing.featured === 1 : patch.featured,
    pinned: patch.pinned === undefined ? existing.pinned === 1 : patch.pinned,
    author: patch.author === undefined ? existing.author : patch.author,
    tags: patch.tags ?? [],
    category_id: patch.category_id ?? existing.category_id ?? uncategorizedCategoryId(),
    donate_enabled:
      patch.donate_enabled === undefined
        ? existing.donate_enabled === null
          ? null
          : existing.donate_enabled === 1
        : patch.donate_enabled,
  }

  const now = nowIso()
  const publishedAt =
    merged.status === 'published' ? (existing.published_at ?? now) : existing.published_at
  const reading = readingTime(merged.content_md)

  const db = getDb()
  db.transaction(() => {
    db.prepare(
      `UPDATE posts SET
         slug = @slug,
         title = @title,
         excerpt = @excerpt,
         content_md = @content_md,
         cover_url = @cover_url,
         status = @status,
         featured = @featured,
         pinned = @pinned,
         author = @author,
         published_at = @published_at,
         updated_at = @updated_at,
         reading_minutes = @reading_minutes,
         category_id = @category_id,
         donate_enabled = @donate_enabled
       WHERE id = @id`,
    ).run({
      id,
      slug: merged.slug,
      title: merged.title,
      excerpt: merged.excerpt,
      content_md: merged.content_md,
      cover_url: merged.cover_url,
      status: merged.status,
      featured: merged.featured ? 1 : 0,
      pinned: merged.pinned ? 1 : 0,
      author: merged.author,
      published_at: publishedAt,
      updated_at: now,
      reading_minutes: reading,
      category_id: merged.category_id,
      donate_enabled: donateFlag(merged.donate_enabled),
    })
    if (patch.tags !== undefined) {
      setPostTags(id, patch.tags)
    }
  })()

  return getPostById(id)
}

/** 删除文章，并连带 post_tags / comments / reactions / views（SPEC §3）。 */
export function deletePost(id: number): boolean {
  const db = getDb()
  const existing = getPostById(id)
  if (!existing) return false

  db.transaction(() => {
    db.prepare('DELETE FROM post_tags WHERE post_id = ?').run(id)
    db.prepare('DELETE FROM comments WHERE post_id = ?').run(id)
    db.prepare('DELETE FROM reactions WHERE post_id = ?').run(id)
    db.prepare('DELETE FROM views WHERE post_id = ?').run(id)
    db.prepare('DELETE FROM posts WHERE id = ?').run(id)
  })()
  return true
}
