import { slugify, UNCATEGORIZED_CATEGORY } from '@gascity/shared'

import { requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { ApiError, json, notFound, readJsonObject, validationError } from '../http.ts'
import {
  categorySlugExists,
  createCategory,
  createTag,
  deleteCategory,
  deleteTag,
  getCategoryById,
  getCategoryBySlug,
  getTagById,
  getTagBySlug,
  listCategories,
  listTags,
  mergeTags,
  tagSlugExists,
  tagUsageCount,
  updateCategory,
  updateTag,
} from '../repo/taxonomy.ts'
import {
  integerValue,
  rejectUnknownKeys,
  requiredString,
  stringValue,
} from '../validate.ts'

const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 200

function queryInt(url: URL, name: string, fallback: number, min: number, max: number): number {
  const raw = url.searchParams.get(name)
  if (raw === null || raw === '') return fallback
  return integerValue(raw, name, min, max)
}

function isTrueFlag(value: string | null): boolean {
  return ['1', 'true', 'yes'].includes((value ?? '').toLowerCase())
}

// ---------------------------------------------------------------------------
// 标签（SPEC §7.2）
// ---------------------------------------------------------------------------

/** GET /api/tags?q=&page=&limit= → {items:[{id,slug,name,count}],total,page,limit}。 */
export function getTags(context: RouteContext): Response {
  const q = context.url.searchParams.get('q') || null
  const page = queryInt(context.url, 'page', 1, 1, 1_000_000)
  const limit = queryInt(context.url, 'limit', DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE)
  const { items, total } = listTags({ q, page, limit })
  return json({ items, total, page, limit })
}

/** POST /api/tags — {name,slug?} → 201 Tag；slug 冲突 409。 */
export async function postTag(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['name', 'slug'])

  const name = requiredString(body.name, 'name', 1, 100)
  const explicitSlug = stringValue(body.slug, { name: 'slug', max: 100 })
  const slug = explicitSlug ? slugify(explicitSlug) : slugify(name)
  if (!slug) throw validationError({ slug: 'invalid' })
  if (tagSlugExists(slug)) throw new ApiError(409, 'conflict', { slug: 'taken' })

  return json(createTag({ slug, name }), 201)
}

/** PATCH /api/tags/:id — {name?,slug?} → 200 Tag。 */
export async function patchTag(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  const existing = getTagById(id)
  if (!existing) throw notFound()

  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['name', 'slug'])
  if (Object.keys(body).length === 0) throw validationError({ body: 'empty' })

  const patch: { name?: string; slug?: string } = {}
  if ('name' in body) patch.name = requiredString(body.name, 'name', 1, 100)
  if ('slug' in body) {
    const nextSlug = slugify(requiredString(body.slug, 'slug', 1, 100))
    if (!nextSlug) throw validationError({ slug: 'invalid' })
    if (nextSlug !== existing.slug && tagSlugExists(nextSlug, id)) {
      throw new ApiError(409, 'conflict', { slug: 'taken' })
    }
    patch.slug = nextSlug
  }

  const updated = updateTag(id, patch)
  if (!updated) throw notFound()
  return json(updated)
}

/**
 * DELETE /api/tags/:id — 204；被文章使用返回 409 {error:"in_use",count}，
 * `?force=1` 从所有文章上摘除该标签后删除。
 */
export function deleteTagAction(context: RouteContext): Response {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  if (!getTagById(id)) throw notFound()

  const count = tagUsageCount(id)
  if (count > 0 && !isTrueFlag(context.url.searchParams.get('force'))) {
    return json({ error: 'in_use', count }, 409)
  }

  deleteTag(id)
  return new Response(null, { status: 204 })
}

/** POST /api/tags/merge — {from:[slug],to:slug} → {merged:n}，重复引用去重。 */
export async function postTagMerge(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['from', 'to'])

  const to = requiredString(body.to, 'to', 1, 100)
  if (!getTagBySlug(to)) throw validationError({ to: 'unknown' })

  if (!Array.isArray(body.from)) throw validationError({ from: 'expected_array' })
  if (body.from.length === 0) throw validationError({ from: 'empty' })
  if (body.from.length > 50) throw validationError({ from: 'too_many' })

  const from: string[] = []
  for (const entry of body.from) {
    if (typeof entry !== 'string') throw validationError({ from: 'expected_string' })
    const slug = entry.trim()
    if (!slug || slug === to) continue
    if (!getTagBySlug(slug)) throw validationError({ from: `unknown:${slug}` })
    if (!from.includes(slug)) from.push(slug)
  }

  return json({ merged: mergeTags(from, to) })
}

// ---------------------------------------------------------------------------
// 分类（SPEC §7.2）
// ---------------------------------------------------------------------------

/** GET /api/categories?q=&page=&limit= → {items:[Category],total,page,limit}。 */
export function getCategories(context: RouteContext): Response {
  const q = context.url.searchParams.get('q') || null
  const page = queryInt(context.url, 'page', 1, 1, 1_000_000)
  const limit = queryInt(context.url, 'limit', DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE)
  const { items, total } = listCategories({ q, page, limit })
  return json({ items, total, page, limit })
}

/** POST /api/categories — {name,slug?,description?,sort?} → 201 Category。 */
export async function postCategory(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['name', 'slug', 'description', 'sort'])

  const name = requiredString(body.name, 'name', 1, 100)
  const explicitSlug = stringValue(body.slug, { name: 'slug', max: 100 })
  const slug = explicitSlug ? slugify(explicitSlug) : slugify(name)
  if (!slug) throw validationError({ slug: 'invalid' })
  if (slug === UNCATEGORIZED_CATEGORY) throw new ApiError(409, 'conflict', { slug: 'reserved' })
  if (categorySlugExists(slug)) throw new ApiError(409, 'conflict', { slug: 'taken' })

  const description = stringValue(body.description, { name: 'description', max: 500 })
  const sort =
    body.sort === undefined || body.sort === null
      ? 0
      : integerValue(body.sort, 'sort', -1_000_000, 1_000_000)

  return json(createCategory({ slug, name, description, sort }), 201)
}

/** PATCH /api/categories/:id — {name?,slug?,description?,sort?} → 200 Category。 */
export async function patchCategory(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  const existing = getCategoryById(id)
  if (!existing) throw notFound()

  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['name', 'slug', 'description', 'sort'])
  if (Object.keys(body).length === 0) throw validationError({ body: 'empty' })

  const patch: { name?: string; slug?: string; description?: string | null; sort?: number } = {}

  if ('name' in body) patch.name = requiredString(body.name, 'name', 1, 100)
  if ('slug' in body) {
    const nextSlug = slugify(requiredString(body.slug, 'slug', 1, 100))
    if (!nextSlug) throw validationError({ slug: 'invalid' })
    if (existing.slug === UNCATEGORIZED_CATEGORY && nextSlug !== existing.slug) {
      throw validationError({ slug: 'reserved' })
    }
    if (nextSlug !== existing.slug && categorySlugExists(nextSlug, id)) {
      throw new ApiError(409, 'conflict', { slug: 'taken' })
    }
    patch.slug = nextSlug
  }
  if ('description' in body) {
    patch.description = stringValue(body.description, { name: 'description', max: 500 })
  }
  if ('sort' in body) patch.sort = integerValue(body.sort, 'sort', -1_000_000, 1_000_000)

  const updated = updateCategory(id, patch)
  if (!updated) throw notFound()
  return json(updated)
}

/**
 * DELETE /api/categories/:id?reassign=<slug> — 204；文章转入 `reassign`，
 * 缺省落到 uncategorized；保留分类不可删（400）。
 */
export function deleteCategoryAction(context: RouteContext): Response {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  const existing = getCategoryById(id)
  if (!existing) throw notFound()
  if (existing.slug === UNCATEGORIZED_CATEGORY) {
    throw validationError({ category: 'reserved' })
  }

  const reassign = context.url.searchParams.get('reassign')?.trim() || null
  if (reassign) {
    const target = getCategoryBySlug(reassign)
    if (!target) throw validationError({ reassign: 'unknown' })
    if (target.id === id) throw validationError({ reassign: 'self' })
  }

  if (!deleteCategory(id, reassign)) throw notFound()
  return new Response(null, { status: 204 })
}
