import { timingSafeEqual } from 'node:crypto'

import { excerptFrom, slugify, UNCATEGORIZED_CATEGORY } from '@gascity/shared'

import { isAuthenticated, requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { ApiError, json, notFound, readJsonObject, validationError } from '../http.ts'
import {
  createPost,
  deletePost,
  getPostById,
  getPostBySlug,
  listPosts,
  slugExists,
  tagsForPosts,
  toPost,
  toSummary,
  viewCountsForPosts,
  updatePost,
  type PostInput,
  type PostRow,
} from '../repo/posts.ts'
import { recomputeHeatScores } from '../repo/heat.ts'
import {
  categoryRefsForPosts,
  getCategoryBySlug,
  uncategorizedRef,
} from '../repo/taxonomy.ts'
import {
  booleanValue,
  enumValue,
  integerValue,
  rejectUnknownKeys,
  requiredString,
  stringValue,
} from '../validate.ts'

const POST_STATUSES = ['draft', 'published'] as const
const ADMIN_POST_FIELDS = [
  'title',
  'slug',
  'excerpt',
  'content_md',
  'cover_url',
  'tags',
  'category',
  'status',
  'featured',
  'pinned',
  'author',
  'donate_enabled',
] as const

function queryInt(url: URL, name: string, fallback: number, min: number, max: number): number {
  const raw = url.searchParams.get(name)
  if (raw === null || raw === '') return fallback
  return integerValue(raw, name, min, max)
}

/** 文章 body 里的 `category` 是分类 slug；缺省归未分类，未知分类 400。 */
function resolveCategoryId(value: unknown): number {
  const raw = stringValue(value, { name: 'category', max: 100 }) ?? UNCATEGORIZED_CATEGORY
  const category = getCategoryBySlug(raw) ?? getCategoryBySlug(slugify(raw))
  if (!category) throw validationError({ category: 'unknown' })
  return category.id
}

/** GET /api/posts（公开只看 published；登录后可用 status=all|draft）。 */
export function getPosts(context: RouteContext): Response {
  const authed = isAuthenticated(context.request)
  const rawStatus = context.url.searchParams.get('status')

  let status: 'all' | 'draft' | 'published' = 'published'
  if (rawStatus !== null && rawStatus !== '') {
    status = enumValue(rawStatus, 'status', ['all', 'draft', 'published'] as const)
  }
  if (!authed && status !== 'published') {
    throw new ApiError(401, 'unauthorized')
  }

  const page = queryInt(context.url, 'page', 1, 1, 1_000_000)
  const limit = queryInt(context.url, 'limit', 10, 1, 100)
  const tag = context.url.searchParams.get('tag') || null
  const category = context.url.searchParams.get('category') || null
  const q = context.url.searchParams.get('q') || null

  // v1.10：?pinned=1 只取置顶文章（支持 1/0/true/false）。
  const rawPinned = context.url.searchParams.get('pinned')
  const pinnedOnly =
    rawPinned === null || rawPinned === ''
      ? false
      : booleanValue(rawPinned, { name: 'pinned', defaultValue: false })

  const { rows, total } = listPosts({ status, tag, category, q, pinnedOnly, page, limit })
  const tags = tagsForPosts(rows.map((row) => row.id))
  const categories = categoryRefsForPosts(rows.map((row) => row.id))
  // 公开列表带上累计浏览量，博客构建时就不用逐篇拉整篇正文了（2026-12-11）。
  // 管理端不需要这个数字（列表不展示），省一次聚合。
  const viewCounts = authed ? null : viewCountsForPosts(rows.map((row) => row.id))
  return json({
    items: rows.map((row) => {
      const summary = toSummary(
        row,
        tags.get(row.id) ?? [],
        categories.get(row.id) ?? uncategorizedRef(),
      )
      // 管理端列表额外带 status / updated_at，便于筛选视图展示；公开响应保持 PostSummary 形状。
      if (authed) return { ...summary, status: row.status, updated_at: row.updated_at }
      return { ...summary, views: viewCounts?.get(row.id) ?? 0 }
    }),
    total,
    page,
    limit,
  })
}

/**
 * 完整正文的构建期令牌校验。
 *
 * 公网匿名请求不能拿 `content_md`：否则爬虫可以顺着 sitemap 里的 slug
 * 直接遍历 JSON API，绕过 HTML 页面限速与 robots。
 * - 管理端登录态（authed）正常访问；
 * - 博客构建端带 `x-gc-build-token: $GC_BUILD_TOKEN`；
 * - 未配置令牌时，只放行不经过 serve.js 的本机直连构建（代理请求会带
 *   `x-gc-proxied: 1`，因此公网 8090/8091 仍然拿不到全文）。
 */
function hasBuildAccess(request: Request): boolean {
  const expected = (process.env.GC_BUILD_TOKEN ?? process.env.BLOG_API_TOKEN ?? '').trim()
  if (expected) {
    const got = (request.headers.get('x-gc-build-token') ?? '').trim()
    const a = Buffer.from(got)
    const b = Buffer.from(expected)
    return a.length === b.length && a.length > 0 && timingSafeEqual(a, b)
  }
  return request.headers.get('x-gc-proxied') !== '1'
}

/** GET /api/posts/:slug（:slug 为纯数字且已登录时按 id 查，便于管理端编辑器）。 */
export function getPost(context: RouteContext): Response {
  const param = context.params.slug ?? ''
  const authed = isAuthenticated(context.request)
  if (!authed && !hasBuildAccess(context.request)) {
    throw new ApiError(403, 'full_content_forbidden', {
      hint: '完整正文仅对管理端登录态或构建期 x-gc-build-token 开放',
    })
  }
  const row =
    authed && /^\d+$/.test(param)
      ? getPostById(Number(param))
      : getPostBySlug(param)

  if (!row) throw notFound()
  // 构建令牌只能取已发布文章，不能借机读草稿。
  if (row.status !== 'published' && !authed) throw notFound()
  return json(toPost(row))
}

/** POST /api/posts（管理端）。 */
export async function postPosts(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ADMIN_POST_FIELDS)

  const title = requiredString(body.title, 'title', 1, 200)
  const contentMd = requiredString(body.content_md, 'content_md', 1, 1_000_000)
  const status = enumValue(body.status, 'status', POST_STATUSES)

  const explicitSlug = stringValue(body.slug, { name: 'slug', max: 200 })
  const slug = explicitSlug ? slugify(explicitSlug) : uniqueSlug(slugify(title) || 'post')
  if (!slug) throw validationError({ slug: 'invalid' })
  if (explicitSlug && slugExists(slug)) throw validationError({ slug: 'taken' })

  const input: PostInput = {
    title,
    slug,
    excerpt: normalizeExcerpt(body.excerpt, contentMd),
    content_md: contentMd,
    cover_url: stringValue(body.cover_url, { name: 'cover_url', max: 500 }),
    status,
    featured: booleanValue(body.featured, { name: 'featured', defaultValue: false }),
    pinned: booleanValue(body.pinned, { name: 'pinned', defaultValue: false }),
    author: stringValue(body.author, { name: 'author', max: 100 }),
    tags: normalizeTags(body.tags),
    category_id: resolveCategoryId(body.category),
    donate_enabled: triStateBoolean(body.donate_enabled, 'donate_enabled'),
  }

  const row = createPost(input)
  // 新文章可能立刻进热门榜（尤其带初始浏览量的导入数据），
  // 重算是几毫秒的全表统计，直接在请求里做，不搞异步任务。
  recomputeHeatScores()
  return json(toPost(row), 201)
}

function uniqueSlug(base: string): string {
  let candidate = base
  let suffix = 2
  while (slugExists(candidate)) {
    candidate = `${base}-${suffix}`
    suffix += 1
  }
  return candidate
}

function normalizeExcerpt(value: unknown, contentMd: string): string | null {
  if (value === undefined || value === null || value === '') {
    return excerptFrom(contentMd, 160)
  }
  if (typeof value !== 'string') throw validationError({ excerpt: 'expected_string' })
  const trimmed = value.trim()
  if (!trimmed) return excerptFrom(contentMd, 160)
  if (trimmed.length > 500) throw validationError({ excerpt: 'too_long' })
  return trimmed
}

/** 赞赏三态（SPEC §6.7.2）：true / false / null（null 或省略 = 跟随全局）。 */
function triStateBoolean(value: unknown, name: string): boolean | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value
  throw validationError({ [name]: 'expected_boolean_or_null' })
}

function normalizeTags(value: unknown): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw validationError({ tags: 'expected_array' })
  if (value.length > 20) throw validationError({ tags: 'too_many' })

  const tags: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') throw validationError({ tags: 'expected_string' })
    const trimmed = entry.trim()
    if (!trimmed) continue
    if (trimmed.length > 50) throw validationError({ tags: 'too_long' })
    tags.push(trimmed)
  }
  return tags
}

/** PATCH /api/posts/:id（管理端，部分更新）。 */
export async function patchPost(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ADMIN_POST_FIELDS)
  if (Object.keys(body).length === 0) throw validationError({ body: 'empty' })

  const existing = getPostById(id)
  if (!existing) throw notFound()

  const patch: Partial<PostInput> = {}

  if ('title' in body) patch.title = requiredString(body.title, 'title', 1, 200)
  if ('content_md' in body) {
    patch.content_md = requiredString(body.content_md, 'content_md', 1, 1_000_000)
  }
  if ('status' in body) patch.status = enumValue(body.status, 'status', POST_STATUSES)
  if ('featured' in body) {
    patch.featured = booleanValue(body.featured, { name: 'featured' })
  }
  if ('pinned' in body) {
    patch.pinned = booleanValue(body.pinned, { name: 'pinned' })
  }
  if ('author' in body) {
    patch.author = stringValue(body.author, { name: 'author', max: 100 })
  }
  if ('cover_url' in body) {
    patch.cover_url = stringValue(body.cover_url, { name: 'cover_url', max: 500 })
  }
  if ('tags' in body) patch.tags = normalizeTags(body.tags)
  if ('category' in body) patch.category_id = resolveCategoryId(body.category)
  if ('donate_enabled' in body) {
    patch.donate_enabled = triStateBoolean(body.donate_enabled, 'donate_enabled')
  }

  if ('excerpt' in body) {
    const content = patch.content_md ?? existing.content_md
    patch.excerpt = normalizeExcerpt(body.excerpt, content)
  }

  if ('slug' in body) {
    const explicit = requiredString(body.slug, 'slug', 1, 200)
    const nextSlug = slugify(explicit)
    if (!nextSlug) throw validationError({ slug: 'invalid' })
    if (nextSlug !== existing.slug && slugExists(nextSlug, id)) {
      throw validationError({ slug: 'taken' })
    }
    patch.slug = nextSlug
  }

  const row = updatePost(id, patch)
  if (!row) throw notFound()
  // 状态/时间/标题变更都会影响热度排序，跟着重算
  recomputeHeatScores()
  return json(toPost(row))
}

/** DELETE /api/posts/:id（管理端，连带 post_tags/comments/reactions/views）。 */
export function deletePostAction(context: RouteContext): Response {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  if (!deletePost(id)) throw notFound()
  // 删掉的文章要从热度榜里消失
  recomputeHeatScores()
  return new Response(null, { status: 204 })
}

/**
 * 兼容内部使用：按 slug 找已发布文章。
 * 未找到或不是 published 时抛出 404。
 */
export function requirePublishedPost(slug: string): PostRow {
  const row = getPostBySlug(slug)
  if (!row || row.status !== 'published') throw notFound()
  return row
}
