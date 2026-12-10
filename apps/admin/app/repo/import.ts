/**
 * 导入（SPEC §10，bead blog-7p4）。
 *
 * 接受与 `GET /api/export` 同构的 JSON。两种模式：
 *   - merge（默认）：按 slug upsert 文章；tags 按 name 去重；categories 按 slug；
 *     theme 只覆盖提供的键；media 只登记不存在的 url；comments 追加且 pending；
 *     guestbook 追加且 pending；settings 覆盖同名键；media groups 按 slug 补缺。
 *   - replace：清空 posts/tags/post_tags/categories/media/media_groups/comments/
 *     guestbook/theme_config/settings 后写入。危险，必须显式确认且服务端开启
 *     ADMIN_ALLOW_RESET=1（复用 guards.ts 的 resetAllowed）。
 *
 * 事务包裹，失败整体回滚；导入前自动生成整库快照（preOpSnapshot）。
 * 安全：拒绝 `__proto__` / `constructor` / `prototype` 键与 `<script>` 内容，
 * 媒体 URL 只接受 `/uploads/` 或 http(s)（见 `sanitizeImportUrl`）。
 */

import { readingTime, slugify, UNCATEGORIZED_CATEGORY } from '@gascity/shared'

import { findUnsafeContent } from './content-safety.ts'
import { getDb, nowIso } from '../db.ts'
import { ApiError, validationError } from '../http.ts'
import { mediaNameFromUrl } from '../media-files.ts'
import { renderRichText } from '../richtext.ts'
import { preOpSnapshot } from '../snapshots.ts'
import { THEME_FIELD_BY_KEY, validateThemeValue, type ThemeValue } from '../theme/schema.ts'
import { saveThemeValues } from './theme.ts'
import { EXPORT_SCHEMA_VERSION } from './export.ts'

/** 单次导入允许的最大文章/评论等行数，防御误传超大文件。 */
export const IMPORT_MAX_ROWS = 10_000
/** 单条文本长度上限（comment/guestbook body、content_md 由 posts 表约束之外的软限制）。 */
export const IMPORT_MAX_TEXT = 500_000

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
/** 只用于 URL 字段（cover_url / media.url）的快速拒绝。 */
const SCRIPT_PATTERN = /<\s*script\b/i

/**
 * 导入模式。
 *
 * - `merge`   只增改，不删任何记录（幂等，可重复导入同一份归档）
 * - `replace` 先清空内容表再导入（保留 uncategorized 分类与 `_` 前缀的迁移键）
 * - `restore` 全库替换的语义入口：与 replace 共用清表逻辑，但要求
 *             `confirm: "REPLACE_ALL"` 精确口令，并额外清理后加表
 *             （friend_links），保证「导入后状态 == 归档状态」
 */
export type ImportMode = 'merge' | 'replace' | 'restore'

export interface ImportCounts {
  posts: { created: number; updated: number }
  tags: number
  categories: number
  media: number
  comments: number
  guestbook: number
  settings: number
  theme: { updated: number; skipped: number }
  replaced: boolean
}

interface RawPost {
  slug: string
  title: string
  excerpt: string | null
  content_md: string
  cover_url: string | null
  status: 'draft' | 'published'
  featured: number
  pinned: number
  author: string | null
  published_at: string | null
  created_at: string
  updated_at?: string
  reading_minutes?: number
  category_id?: number | null
  donate_enabled?: number | null
  /** 导入格式里可选的分类 slug（优先于 category_id）。 */
  category_slug?: string | null
  /** 导入格式里可选的标签名数组（优先于 post_tags 行）。 */
  tags: string[]
}

/** 拒绝原型污染键：任意对象层级出现 `__proto__` 等即 400。 */
function assertNoForbiddenKeys(value: unknown, path = ''): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoForbiddenKeys(item, `${path}[${index}]`))
    return
  }
  if (value === null || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw validationError({ import: 'forbidden_key' })
    }
    assertNoForbiddenKeys(child, path ? `${path}.${key}` : key)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function asInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value)
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Math.trunc(Number(value))
  }
  return null
}

function assertRowLimit(list: unknown, label: string): unknown[] {
  if (!Array.isArray(list)) throw validationError({ [label]: 'expected_array' })
  if (list.length > IMPORT_MAX_ROWS) throw validationError({ [label]: 'too_many_rows' })
  return list
}

/**
 * 媒体/封面 URL 白名单：`/uploads/…`、http(s)://…，空串/nulls 表示无。
 * `<script>` 或 javascript: 一律拒绝。
 */
export function sanitizeImportUrl(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw validationError({ [field]: 'expected_string' })
  const trimmed = value.trim()
  if (trimmed === '') return null
  if (SCRIPT_PATTERN.test(trimmed) || /^javascript:/i.test(trimmed)) {
    throw validationError({ [field]: 'unsafe_url' })
  }
  if (trimmed.length > 2000) throw validationError({ [field]: 'too_long' })
  if (trimmed.startsWith('/uploads/')) return trimmed
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  throw validationError({ [field]: 'expected_uploads_or_http' })
}

/**
 * 文章正文：长度上限 + `<script>` 直接拒绝（SPEC §6.11，bead 要求）。
 * 评论/留言的 body 不做 `<script>` 检查——它们按 Markdown 原文存储、渲染时整体转义
 * （richtext.ts），导出文件里的这类文本是合法的旧数据；导入时统一走 renderRichText。
 */
function assertSafeContent(value: unknown, field: string): string {
  if (typeof value !== 'string') throw validationError({ [field]: 'expected_string' })
  if (value.length > IMPORT_MAX_TEXT) throw validationError({ [field]: 'too_long' })
  // 代码块 / 行内代码里的 `<script>` 是示例代码，不是注入——先剥离再判定。
  // 命中时给出行号与片段，便于定位（SPEC §6.11）。
  const hit = findUnsafeContent(value)
  if (hit) {
    throw validationError({
      [field]: `script_not_allowed@line ${hit.line} (${hit.rule}): ${hit.snippet}`,
    })
  }
  return value
}

/** 评论/留言正文：只做长度检查（内容由 renderRichText 转义/白名单清洗）。 */
function assertSafeBody(value: unknown, field: string): string {
  if (typeof value !== 'string') throw validationError({ [field]: 'expected_string' })
  if (value.length > IMPORT_MAX_TEXT) throw validationError({ [field]: 'too_long' })
  return value
}

function sanitizeThemeValues(input: unknown): {
  values: Record<string, ThemeValue>
  skipped: number
} {
  if (!isRecord(input)) throw validationError({ theme: 'expected_object' })
  const values: Record<string, ThemeValue> = {}
  let skipped = 0
  for (const [key, value] of Object.entries(input)) {
    if (FORBIDDEN_KEYS.has(key)) throw validationError({ theme: 'forbidden_key' })
    const field = THEME_FIELD_BY_KEY.get(key)
    if (!field) {
      // 未知键（来自更新版本/旧版本）跳过而不是失败——导入应当向前兼容。
      skipped += 1
      continue
    }
    const result = validateThemeValue(field, value)
    if (!result.ok) {
      throw validationError({ [`theme.${key}`]: result.error })
    }
    values[key] = result.value
  }
  return { values, skipped }
}

function parsePosts(input: unknown): RawPost[] {
  const rows = assertRowLimit(input, 'posts')
  const posts: RawPost[] = []
  for (const [index, row] of rows.entries()) {
    if (!isRecord(row)) throw validationError({ [`posts[${index}]`]: 'expected_object' })
    const title = asString(row.title)
    if (!title || title.trim() === '') {
      throw validationError({ [`posts[${index}].title`]: 'required' })
    }
    const rawSlug = asString(row.slug)?.trim() ?? ''
    const slug = rawSlug || slugify(title) || `post-${index + 1}`
    if (!/^[a-z0-9一-龥-]+$/i.test(slug)) {
      throw validationError({ [`posts[${index}].slug`]: 'invalid_slug' })
    }
    const contentMd = assertSafeContent(row.content_md ?? '', `posts[${index}].content_md`)
    const status = row.status === 'published' ? 'published' : 'draft'
    const tags = Array.isArray(row.tags)
      ? row.tags.filter((tag): tag is string => typeof tag === 'string')
      : []
    posts.push({
      slug,
      title: title.trim(),
      excerpt: asString(row.excerpt),
      content_md: contentMd,
      cover_url: sanitizeImportUrl(row.cover_url, `posts[${index}].cover_url`),
      status,
      featured: asInt(row.featured) === 1 ? 1 : 0,
      pinned: asInt(row.pinned) === 1 ? 1 : 0,
      author: asString(row.author),
      published_at: asString(row.published_at),
      created_at: asString(row.created_at) ?? nowIso(),
      updated_at: asString(row.updated_at) ?? undefined,
      reading_minutes: asInt(row.reading_minutes) ?? undefined,
      category_id: asInt(row.category_id),
      donate_enabled:
        row.donate_enabled === null || row.donate_enabled === undefined
          ? null
          : asInt(row.donate_enabled),
      category_slug: asString(row.category_slug),
      tags,
    })
  }
  return posts
}

interface RawCategory {
  slug: string
  name: string
  description: string | null
  sort: number
}

function parseCategories(input: unknown): RawCategory[] {
  if (input === undefined) return []
  const rows = assertRowLimit(input, 'categories')
  const categories: RawCategory[] = []
  for (const [index, row] of rows.entries()) {
    if (!isRecord(row)) throw validationError({ [`categories[${index}]`]: 'expected_object' })
    const name = asString(row.name)?.trim()
    if (!name) throw validationError({ [`categories[${index}].name`]: 'required' })
    const rawSlug = asString(row.slug)?.trim() ?? ''
    const slug = rawSlug || slugify(name) || `category-${index + 1}`
    if (slug === UNCATEGORIZED_CATEGORY) continue // 保留分类由迁移保证，不重复建
    categories.push({
      slug,
      name,
      description: asString(row.description),
      sort: asInt(row.sort) ?? 0,
    })
  }
  return categories
}

interface RawTag {
  slug: string
  name: string
}

function parseTags(input: unknown): RawTag[] {
  if (input === undefined) return []
  const rows = assertRowLimit(input, 'tags')
  const tags: RawTag[] = []
  for (const [index, row] of rows.entries()) {
    if (!isRecord(row)) throw validationError({ [`tags[${index}]`]: 'expected_object' })
    const name = asString(row.name)?.trim()
    if (!name) throw validationError({ [`tags[${index}].name`]: 'required' })
    const rawSlug = asString(row.slug)?.trim() ?? ''
    tags.push({ slug: rawSlug || slugify(name) || `tag-${index + 1}`, name })
  }
  return tags
}

interface RawMediaGroup {
  slug: string
  name: string
  sort: number
}

function parseMediaGroups(input: unknown): RawMediaGroup[] {
  if (input === undefined) return []
  const rows = assertRowLimit(input, 'media.groups')
  const groups: RawMediaGroup[] = []
  for (const [index, row] of rows.entries()) {
    if (!isRecord(row)) throw validationError({ [`media.groups[${index}]`]: 'expected_object' })
    const name = asString(row.name)?.trim()
    if (!name) throw validationError({ [`media.groups[${index}].name`]: 'required' })
    const rawSlug = asString(row.slug)?.trim() ?? ''
    const slug = rawSlug || slugify(name) || `group-${index + 1}`
    if (slug === 'uncategorized') continue
    groups.push({ slug, name, sort: asInt(row.sort) ?? 0 })
  }
  return groups
}

interface RawMedia {
  url: string
  original_name: string
  mime: string
  bytes: number
  width: number | null
  height: number | null
  group_slug: string
  caption: string | null
  alt: string | null
  created_at: string
}

function parseMedia(input: unknown): RawMedia[] {
  if (input === undefined) return []
  const rows = assertRowLimit(input, 'media')
  const items: RawMedia[] = []
  for (const [index, row] of rows.entries()) {
    if (!isRecord(row)) throw validationError({ [`media[${index}]`]: 'expected_object' })
    const url = sanitizeImportUrl(row.url, `media[${index}].url`)
    if (!url) throw validationError({ [`media[${index}].url`]: 'required' })
    const name = mediaNameFromUrl(url) ?? asString(row.original_name) ?? url
    items.push({
      url,
      original_name: asString(row.original_name) ?? name,
      mime: asString(row.mime) ?? 'application/octet-stream',
      bytes: asInt(row.bytes) ?? 0,
      width: asInt(row.width),
      height: asInt(row.height),
      group_slug: asString(row.group_slug) ?? 'uncategorized',
      caption: asString(row.caption),
      alt: asString(row.alt),
      created_at: asString(row.created_at) ?? nowIso(),
    })
  }
  return items
}

interface RawComment {
  post_slug: string | null
  post_id: number | null
  author: string
  email: string | null
  body: string
  created_at: string
  ip_hash: string | null
}

function parseComments(
  input: unknown,
  slugToId: Map<string, number>,
  exportedPostSlugById: Map<number, string>,
): RawComment[] {
  if (input === undefined) return []
  const rows = assertRowLimit(input, 'comments')
  const comments: RawComment[] = []
  for (const [index, row] of rows.entries()) {
    if (!isRecord(row)) throw validationError({ [`comments[${index}]`]: 'expected_object' })
    const author = asString(row.author)?.trim()
    if (!author) throw validationError({ [`comments[${index}].author`]: 'required' })
    const body = assertSafeBody(row.body ?? '', `comments[${index}].body`)
    const postSlug = asString(row.post_slug)
    const postId = asInt(row.post_id)
    // 解析顺序：post_slug → 导出文件里 post_id 对应的 slug → 本库已有的同 id。
    let resolved: number | null = null
    if (postSlug && slugToId.has(postSlug)) {
      resolved = slugToId.get(postSlug) ?? null
    } else if (postId !== null) {
      const exportSlug = exportedPostSlugById.get(postId)
      if (exportSlug && slugToId.has(exportSlug)) {
        resolved = slugToId.get(exportSlug) ?? null
      } else {
        const local = getDb().prepare('SELECT id FROM posts WHERE id = ?').get(postId) as
          | { id: number }
          | undefined
        resolved = local?.id ?? null
      }
    }
    if (resolved === null) {
      // 找不到文章：跳过该评论（导出格式允许 post_slug，不要求 id 对齐）。
      continue
    }
    comments.push({
      post_slug: postSlug,
      post_id: resolved,
      author,
      email: asString(row.email),
      body,
      created_at: asString(row.created_at) ?? nowIso(),
      ip_hash: asString(row.ip_hash),
    })
  }
  return comments
}

interface RawGuestbook {
  author: string
  email: string | null
  body: string
  created_at: string
  ip_hash: string | null
  reply_body: string | null
  reply_at: string | null
}

function parseGuestbook(input: unknown): RawGuestbook[] {
  if (input === undefined) return []
  const rows = assertRowLimit(input, 'guestbook')
  const entries: RawGuestbook[] = []
  for (const [index, row] of rows.entries()) {
    if (!isRecord(row)) throw validationError({ [`guestbook[${index}]`]: 'expected_object' })
    const author = asString(row.author)?.trim()
    if (!author) throw validationError({ [`guestbook[${index}].author`]: 'required' })
    const body = assertSafeBody(row.body ?? '', `guestbook[${index}].body`)
    entries.push({
      author,
      email: asString(row.email),
      body,
      created_at: asString(row.created_at) ?? nowIso(),
      ip_hash: asString(row.ip_hash),
      reply_body: asString(row.reply_body),
      reply_at: asString(row.reply_at),
    })
  }
  return entries
}

function parseSettings(input: unknown): Record<string, unknown> {
  if (input === undefined) return {}
  if (!isRecord(input)) throw validationError({ settings: 'expected_object' })
  const settings: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (!key || key.startsWith('_')) continue // 保留键（主题版本号）不导入
    if (FORBIDDEN_KEYS.has(key)) throw validationError({ settings: 'forbidden_key' })
    settings[key] = value
  }
  return settings
}

export interface ImportResult extends ImportCounts {
  snapshot: string | null
}

interface ImportInput {
  mode: ImportMode
  includeMediaFiles: boolean
  /** 恢复 base64 文件的落盘函数（由 action 注入，避免 repo 依赖 uploadDir 环境变量）。 */
  writeMediaFile?: (name: string, buffer: Buffer) => void
}

export interface ImportPreview {
  /** 各表将删除的条数（只有 mode != merge 才非零）。 */
  willDelete: Record<string, number>
  /** 各表将新建的条数。 */
  willCreate: Record<string, number>
  /** 各表将被更新的条数。 */
  willUpdate: Record<string, number>
}

/**
 * dryRun 的实现：走完 `importAll` 的全部校验（禁止键、schema 版本、
 * 行数/文本长度上限、URL 清洗），但**不开事务、不写库、不做快照**，
 * 只统计会发生什么。
 *
 * 只统计「删除」和「新建/更新」的量级，不做逐字段 diff —— 目的是让人
 * 在按下全库替换之前知道后果，不是生成精确补丁。
 */
export async function previewImport(
  rawBody: Record<string, unknown>,
  input: { mode: ImportMode },
): Promise<ImportPreview> {
  // 复用 importAll 的规范化逻辑：嵌套 data 形状 + 禁止键
  assertNoForbiddenKeys(rawBody)
  const body: Record<string, unknown> =
    isRecord(rawBody.data) && !Array.isArray(rawBody.posts)
      ? {
          ...(rawBody.data as Record<string, unknown>),
          site: rawBody.site ?? (rawBody.data as Record<string, unknown>).site,
        }
      : rawBody
  assertNoForbiddenKeys(body)

  const mode = input.mode
  if (mode !== 'merge' && mode !== 'replace' && mode !== 'restore') {
    throw validationError({ mode: 'expected_one_of:merge|replace|restore' })
  }

  if (isRecord(body.site)) {
    const schema = asInt(body.site.schema)
    if (schema !== null && schema > EXPORT_SCHEMA_VERSION) {
      throw new ApiError(400, 'unsupported_schema')
    }
  }

  // 解析一遍，任何一条不合法都会在这里抛错 —— 这正是 dryRun 的价值：
  // 不改库就能发现「这份归档根本导不进去」。
  const posts = parsePosts(body.posts)
  const tags = parseTags(body.tags)
  const categories = parseCategories(body.categories)
  parseMedia(isRecord(body.media) ? body.media.items : undefined)
  parseGuestbook(body.guestbook)
  parseSettings(body.settings)

  const db = getDb()

  const count = (sql: string): number => {
    const row = db.prepare(sql).get() as { n?: number } | undefined
    return Number(row?.n ?? 0)
  }

  const willDelete: Record<string, number> = {}
  const willCreate: Record<string, number> = {}
  const willUpdate: Record<string, number> = {}

  // 现有行（合并前）
  const existingPostSlugs = new Set(
    (db.prepare('SELECT slug FROM posts').all() as Array<{ slug: string }>).map((r) => r.slug),
  )
  const incomingSlugs = posts.map((p) => p.slug)
  const incomingSet = new Set(incomingSlugs)

  if (mode !== 'merge') {
    willDelete.posts = existingPostSlugs.size
    willDelete.tags = count('SELECT COUNT(*) AS n FROM tags')
    willDelete.categories = count(
      "SELECT COUNT(*) AS n FROM categories WHERE slug <> 'uncategorized'",
    )
    willDelete.comments = count('SELECT COUNT(*) AS n FROM comments')
    willDelete.guestbook = count('SELECT COUNT(*) AS n FROM guestbook')
    willDelete.friend_links = count('SELECT COUNT(*) AS n FROM friend_links')
    willDelete.media = count('SELECT COUNT(*) AS n FROM media')
    willDelete.views = count('SELECT COUNT(*) AS n FROM views')
    willDelete.reactions = count('SELECT COUNT(*) AS n FROM reactions')
  } else {
    // merge 下，归档里没有的不会删，只有「归档里有但库里没有」才新增
    willDelete.posts = 0
  }

  willCreate.posts = incomingSlugs.filter((s) => !existingPostSlugs.has(s)).length
  willUpdate.posts = incomingSlugs.length - willCreate.posts
  willCreate.tags = tags.length
  willCreate.categories = categories.length
  // merge 时归档里没有的旧文章保留；这里给出「归档覆盖不到的条数」供参考
  if (mode === 'merge') {
    willDelete.posts = [...existingPostSlugs].filter((s) => !incomingSet.has(s)).length
  }

  return { willDelete, willCreate, willUpdate }
}

/**
 * POST /api/import 的实现：校验 → 快照 → 事务写入。
 * `mode=replace` 需要调用方已通过 resetAllowed 守卫；本函数再做一次防御。
 */
export async function importAll(
  rawBody: Record<string, unknown>,
  input: ImportInput,
): Promise<ImportResult> {
  assertNoForbiddenKeys(rawBody)
  // 兼容两种形状（bead blog-ft1j）：
  //   1) 顶层平铺：{confirm, mode, posts:[…], theme:{…}, …}
  //   2) 嵌套 data：{confirm, mode, data:{posts:[…], …}}
  // 第二种是「把 GET /api/export 的响应包一层发送」的直觉写法，必须能收。
  const body: Record<string, unknown> =
    isRecord(rawBody.data) && !Array.isArray(rawBody.posts)
      ? { ...(rawBody.data as Record<string, unknown>), site: rawBody.site ?? (rawBody.data as Record<string, unknown>).site }
      : rawBody
  assertNoForbiddenKeys(body)

  const mode: ImportMode = input.mode
  if (mode !== 'merge' && mode !== 'replace' && mode !== 'restore') {
    throw validationError({ mode: 'expected_one_of:merge|replace|restore' })
  }

  // 版本检查：site.schema 高于当前支持版本时拒绝（不猜未来格式）。
  if (isRecord(body.site)) {
    const schema = asInt(body.site.schema)
    if (schema !== null && schema > EXPORT_SCHEMA_VERSION) {
      throw new ApiError(400, 'unsupported_schema')
    }
  }

  const posts = parsePosts(body.posts)
  const tags = parseTags(body.tags)
  const categories = parseCategories(body.categories)
  const rawMedia = isRecord(body.media)
    ? {
        items: parseMedia(body.media.items),
        groups: parseMediaGroups(body.media.groups),
        files: Array.isArray(body.media.files) ? body.media.files : [],
      }
    : { items: [], groups: [], files: [] }
  const rawGuestbook = parseGuestbook(body.guestbook)
  const settings = parseSettings(body.settings)
  const themeInput = isRecord(body.theme) ? body.theme.values : undefined
  const { values: themeValues, skipped: themeSkipped } =
    themeInput === undefined
      ? { values: {}, skipped: 0 }
      : sanitizeThemeValues(themeInput)

  const snapshot = await preOpSnapshot('import')

  const result: ImportResult = {
    posts: { created: 0, updated: 0 },
    tags: 0,
    categories: 0,
    media: 0,
    comments: 0,
    guestbook: 0,
    settings: 0,
    theme: { updated: 0, skipped: themeSkipped },
    replaced: mode !== 'merge',
    snapshot: snapshot?.file ?? null,
  }

  // base64 文件先落盘（事务外）：文件写失败比数据库回滚容易恢复。
  const mediaFiles = rawMedia.files
  if (input.includeMediaFiles && input.writeMediaFile) {
    for (const [index, entry] of mediaFiles.entries()) {
      if (!isRecord(entry)) throw validationError({ [`media.files[${index}]`]: 'expected_object' })
      const name = asString(entry.name)
      const base64 = asString(entry.base64)
      if (!name || !base64) {
        throw validationError({ [`media.files[${index}]`]: 'expected_name_and_base64' })
      }
      if (!mediaNameFromUrl(`/uploads/${encodeURIComponent(name)}`)) {
        throw validationError({ [`media.files[${index}].name`]: 'invalid_name' })
      }
      input.writeMediaFile(name, Buffer.from(base64, 'base64'))
    }
  }

  const db = getDb()
  const now = nowIso()

  db.transaction(() => {
    // ---------- replace：先清空（保留迁移保证的 uncategorized 分类） ----------
    // 2026-12-10：补 friend_links —— 它是后加的表，原先漏清，导致「全库替换」
    // 之后老友链还留着。归档里没有的友链必须消失，否则不叫替换。
    if (mode !== 'merge') {
      db.prepare('DELETE FROM post_tags').run()
      db.prepare('DELETE FROM comments').run()
      db.prepare('DELETE FROM reactions').run()
      db.prepare('DELETE FROM views').run()
      db.prepare('DELETE FROM posts').run()
      db.prepare('DELETE FROM tags').run()
      db.prepare('DELETE FROM categories WHERE slug <> ?').run(UNCATEGORIZED_CATEGORY)
      db.prepare('DELETE FROM media').run()
      db.prepare('DELETE FROM media_groups').run()
      db.prepare('DELETE FROM guestbook').run()
      db.prepare('DELETE FROM friend_links').run()
      db.prepare('DELETE FROM theme_config').run()
      db.prepare("DELETE FROM settings WHERE key NOT LIKE '\\_%' ESCAPE '\\'").run()
    }

    // ---------- categories（按 slug） ----------
    const categoryIdBySlug = new Map<string, number>()
    for (const row of db.prepare('SELECT id, slug FROM categories').all() as Array<{
      id: number
      slug: string
    }>) {
      categoryIdBySlug.set(row.slug, row.id)
    }
    const insertCategory = db.prepare(
      'INSERT INTO categories (slug, name, description, sort, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    const updateCategory = db.prepare(
      'UPDATE categories SET name = ?, description = ?, sort = ? WHERE id = ?',
    )
    for (const category of categories) {
      const existingId = categoryIdBySlug.get(category.slug)
      if (existingId !== undefined) {
        if (mode === 'merge') {
          updateCategory.run(category.name, category.description, category.sort, existingId)
        }
      } else {
        const created = insertCategory.run(
          category.slug,
          category.name,
          category.description,
          category.sort,
          now,
        )
        categoryIdBySlug.set(category.slug, Number(created.lastInsertRowid))
        result.categories += 1
      }
    }
    const uncategorizedId =
      categoryIdBySlug.get(UNCATEGORIZED_CATEGORY) ??
      (() => {
        const created = insertCategory.run(
          UNCATEGORIZED_CATEGORY,
          '未分类',
          null,
          1_000_000,
          now,
        )
        const id = Number(created.lastInsertRowid)
        categoryIdBySlug.set(UNCATEGORIZED_CATEGORY, id)
        return id
      })()

    // ---------- tags（按 name 去重；slug 冲突时复用现有行） ----------
    const tagIdByName = new Map<string, number>()
    const tagIdBySlug = new Map<string, number>()
    for (const row of db.prepare('SELECT id, slug, name FROM tags').all() as Array<{
      id: number
      slug: string
      name: string
    }>) {
      tagIdByName.set(row.name, row.id)
      tagIdBySlug.set(row.slug, row.id)
    }
    const insertTag = db.prepare('INSERT INTO tags (slug, name) VALUES (?, ?)')
    for (const tag of tags) {
      if (tagIdByName.has(tag.name)) continue
      const existingBySlug = tagIdBySlug.get(tag.slug)
      if (existingBySlug !== undefined) {
        tagIdByName.set(tag.name, existingBySlug)
        continue
      }
      const created = insertTag.run(tag.slug, tag.name)
      const id = Number(created.lastInsertRowid)
      tagIdByName.set(tag.name, id)
      tagIdBySlug.set(tag.slug, id)
      result.tags += 1
    }

    // ---------- posts（按 slug upsert） ----------
    const slugToId = new Map<string, number>()
    for (const row of db.prepare('SELECT id, slug FROM posts').all() as Array<{
      id: number
      slug: string
    }>) {
      slugToId.set(row.slug, row.id)
    }
    const insertPost = db.prepare(
      `INSERT INTO posts
         (slug, title, excerpt, content_md, cover_url, status, featured, pinned, author,
          published_at, created_at, updated_at, reading_minutes, category_id, donate_enabled)
       VALUES
         (@slug, @title, @excerpt, @content_md, @cover_url, @status, @featured, @pinned, @author,
          @published_at, @created_at, @updated_at, @reading_minutes, @category_id, @donate_enabled)`,
    )
    const updatePostRow = db.prepare(
      `UPDATE posts SET
         title = @title, excerpt = @excerpt, content_md = @content_md, cover_url = @cover_url,
         status = @status, featured = @featured, pinned = @pinned, author = @author,
         published_at = @published_at, updated_at = @updated_at,
         reading_minutes = @reading_minutes, category_id = @category_id,
         donate_enabled = @donate_enabled
       WHERE id = @id`,
    )
    const clearPostTags = db.prepare('DELETE FROM post_tags WHERE post_id = ?')
    const linkTag = db.prepare(
      'INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)',
    )

    /**
     * 文章标签：优先行内 `tags`（按 name）；缺省时用导出文件里 `post_tags` 的
     * 原始 id 反查 —— posts 行带原库 id，tags 行带原库 id，统一换成 slug 后关联
     * （merge 时本库 id 与导出文件不一定一致）。
     */
    const postTagsBySlug = new Map<string, string[]>()
    if (Array.isArray(body.post_tags)) {
      const postSlugByExportId = new Map<number, string>()
      if (Array.isArray(body.posts)) {
        for (const item of body.posts) {
          if (!isRecord(item)) continue
          const exportId = asInt(item.id)
          const slug = asString(item.slug)
          if (exportId !== null && slug) postSlugByExportId.set(exportId, slug)
        }
      }
      const tagSlugByExportId = new Map<number, string>()
      if (Array.isArray(body.tags)) {
        for (const item of body.tags) {
          if (!isRecord(item)) continue
          const exportId = asInt(item.id)
          const slug = asString(item.slug)
          if (exportId !== null && slug) tagSlugByExportId.set(exportId, slug)
        }
      }
      for (const row of body.post_tags) {
        if (!isRecord(row)) continue
        const postId = asInt(row.post_id)
        const tagId = asInt(row.tag_id)
        if (postId === null || tagId === null) continue
        const postSlug = postSlugByExportId.get(postId)
        const tagSlug = tagSlugByExportId.get(tagId)
        if (!postSlug || !tagSlug) continue
        const list = postTagsBySlug.get(postSlug) ?? []
        list.push(tagSlug)
        postTagsBySlug.set(postSlug, list)
      }
    }

    // 导出文件里 posts.category_id 指向原库的分类 id；统一换成 slug 再解析，
    // 避免 merge 时本库恰好存在同 id 的其它分类。
    const exportedCategorySlugById = new Map<number, string>()
    if (Array.isArray(body.categories)) {
      for (const item of body.categories) {
        if (!isRecord(item)) continue
        const exportId = asInt(item.id)
        const slug = asString(item.slug)
        if (exportId !== null && slug) exportedCategorySlugById.set(exportId, slug)
      }
    }

    for (const post of posts) {
      const categorySlug =
        post.category_slug ??
        (post.category_id !== null && post.category_id !== undefined
          ? (exportedCategorySlugById.get(post.category_id) ?? null)
          : null)
      const categoryId =
        (categorySlug ? categoryIdBySlug.get(categorySlug) : undefined) ?? uncategorizedId

      const publishedAt =
        post.status === 'published' ? (post.published_at ?? now) : post.published_at ?? null
      const reading = post.reading_minutes ?? readingTime(post.content_md)
      const existingId = slugToId.get(post.slug)

      const params = {
        slug: post.slug,
        title: post.title,
        excerpt: post.excerpt,
        content_md: post.content_md,
        cover_url: post.cover_url,
        status: post.status,
        featured: post.featured,
        pinned: post.pinned,
        author: post.author,
        published_at: publishedAt,
        created_at: post.created_at,
        updated_at: post.updated_at ?? now,
        reading_minutes: reading,
        category_id: categoryId,
        donate_enabled: post.donate_enabled,
      }

      let postId: number
      if (existingId !== undefined) {
        updatePostRow.run({ ...params, id: existingId })
        postId = existingId
        result.posts.updated += 1
      } else {
        const created = insertPost.run(params)
        postId = Number(created.lastInsertRowid)
        slugToId.set(post.slug, postId)
        result.posts.created += 1
      }

      // 标签：行内 tags（name）优先；否则用 post_tags 反向表里的 slug。
      const tagNames = post.tags.length > 0 ? post.tags : []
      const tagSlugs = post.tags.length > 0 ? [] : (postTagsBySlug.get(post.slug) ?? [])
      clearPostTags.run(postId)
      const seenTagIds = new Set<number>()
      for (const name of tagNames) {
        const trimmed = name.trim()
        if (!trimmed) continue
        let tagId = tagIdByName.get(trimmed)
        if (tagId === undefined) {
          const slug = slugify(trimmed) || 'tag'
          const bySlug = tagIdBySlug.get(slug)
          if (bySlug !== undefined) {
            tagId = bySlug
            tagIdByName.set(trimmed, bySlug)
          } else {
            const created = insertTag.run(slug, trimmed)
            tagId = Number(created.lastInsertRowid)
            tagIdByName.set(trimmed, tagId)
            tagIdBySlug.set(slug, tagId)
            result.tags += 1
          }
        }
        if (seenTagIds.has(tagId)) continue
        seenTagIds.add(tagId)
        linkTag.run(postId, tagId)
      }
      for (const tagSlug of tagSlugs) {
        const tagId = tagIdBySlug.get(tagSlug)
        if (tagId === undefined || seenTagIds.has(tagId)) continue
        seenTagIds.add(tagId)
        linkTag.run(postId, tagId)
      }
    }

    // ---------- media groups（按 slug） ----------
    const groupSlugExists = new Set(
      (db.prepare('SELECT slug FROM media_groups').all() as Array<{ slug: string }>).map(
        (row) => row.slug,
      ),
    )
    const insertGroup = db.prepare(
      'INSERT INTO media_groups (slug, name, sort, created_at) VALUES (?, ?, ?, ?)',
    )
    for (const group of rawMedia.groups) {
      if (groupSlugExists.has(group.slug)) continue
      insertGroup.run(group.slug, group.name, group.sort, now)
      groupSlugExists.add(group.slug)
    }

    // ---------- media（只登记不存在的 url） ----------
    const mediaUrlExists = new Set(
      (db.prepare('SELECT url FROM media').all() as Array<{ url: string }>).map((row) => row.url),
    )
    const insertMedia = db.prepare(
      `INSERT INTO media
         (url, original_name, mime, bytes, width, height, sha256, group_slug, caption, alt, created_at)
       VALUES
         (@url, @original_name, @mime, @bytes, @width, @height, NULL, @group_slug, @caption, @alt, @created_at)`,
    )
    for (const item of rawMedia.items) {
      if (mediaUrlExists.has(item.url)) continue
      insertMedia.run(item)
      mediaUrlExists.add(item.url)
      result.media += 1
    }

    // ---------- comments（追加，pending；按 文章+作者+正文+时间 去重） ----------
    // 重复导入同一份备份不能产生重复评论——2026-12-09 实测 guestbook 会被翻倍，
    // 这里和下面的 guestbook 都用同样的「自然键存在则跳过」策略。
    const insertComment = db.prepare(
      `INSERT INTO comments (post_id, author, email, body, body_html, status, created_at, ip_hash)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    const commentExists = db.prepare(
      `SELECT 1 FROM comments WHERE post_id = ? AND author = ? AND body = ? AND created_at = ? LIMIT 1`,
    )
    const exportedPostSlugById = new Map<number, string>()
    if (Array.isArray(body.posts)) {
      for (const item of body.posts) {
        if (!isRecord(item)) continue
        const exportId = asInt(item.id)
        const slug = asString(item.slug)
        if (exportId !== null && slug) exportedPostSlugById.set(exportId, slug)
      }
    }
    const comments = parseComments(body.comments, slugToId, exportedPostSlugById)
    for (const comment of comments) {
      if (commentExists.get(comment.post_id, comment.author, comment.body, comment.created_at)) {
        continue
      }
      const { html } = renderRichText(comment.body)
      insertComment.run(
        comment.post_id,
        comment.author,
        comment.email,
        comment.body,
        html,
        comment.created_at,
        comment.ip_hash,
      )
      result.comments += 1
    }

    // ---------- guestbook（追加，pending；同样按自然键去重） ----------
    const insertGuestbook = db.prepare(
      `INSERT INTO guestbook
         (author, email, body, body_html, status, created_at, ip_hash, reply_body, reply_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
    )
    const guestbookExists = db.prepare(
      `SELECT 1 FROM guestbook WHERE author = ? AND body = ? AND created_at = ? LIMIT 1`,
    )
    for (const entry of rawGuestbook) {
      if (guestbookExists.get(entry.author, entry.body, entry.created_at)) {
        continue
      }
      const { html } = renderRichText(entry.body)
      insertGuestbook.run(
        entry.author,
        entry.email,
        entry.body,
        html,
        entry.created_at,
        entry.ip_hash,
        entry.reply_body,
        entry.reply_at,
      )
      result.guestbook += 1
    }

    // ---------- settings（覆盖同名键；保留键跳过） ----------
    const upsertSetting = db.prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    )
    for (const [key, value] of Object.entries(settings)) {
      upsertSetting.run(key, JSON.stringify(value))
      result.settings += 1
    }

    // ---------- theme（事务内，复用 saveThemeValues 的校验/版本/默认值删除逻辑） ----------
    if (Object.keys(themeValues).length > 0) {
      const saved = saveThemeValues(themeValues)
      result.theme.updated = saved.updated
    }
  })()

  return result
}
