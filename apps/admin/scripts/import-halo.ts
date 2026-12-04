/**
 * Halo 2 备份导入（docs/halo-import-plan.md）。
 *
 * 用法（仓库根目录）：
 *   npm run import-halo -w apps/admin -- --data /abs/path/extensions.data [--attachments /abs/path/workdir/attachments] [--dry-run]
 *
 * - `extensions.data` 是 Halo 注册表快照：JSON 数组，每项 `{name, data}`，data 为 base64 资源 JSON。
 * - 正文按 `Post.spec.baseSnapshot` 取基线内容，再应用 `releaseSnapshot` 的 rawPatch
 *   （source = 旧行定位，target = 新行；见 docs/halo-import-plan.md 的实测更正）。
 * - HTML → Markdown：turndown + gfm（表格/删除线），保留代码语言、图片、链接、列表。
 * - 附件复制到 uploads，落 media 表（group_slug=halo），正文/封面里的 /upload/x 改写为 /uploads/y。
 * - 幂等：文章按 slug upsert；分类/标签按 slug 合并；媒体按 original_name + sha256 复用。
 * - `--dry-run` 只解析与统计，不写数据库、不复制文件、不写报告。
 *
 * 退出码：0 成功；1 解析/导入失败；2 参数错误。
 */
import fs from 'node:fs/promises'
import path from 'node:path'

import {
  excerptFrom,
  plainText,
  readingTime,
  slugify,
  UNCATEGORIZED_CATEGORY,
} from '@gascity/shared'
import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

import { getDb, nowIso, repoRoot, uploadDir } from '../app/db.ts'
import {
  imageExtFor,
  imageSize,
  mediaNameFromUrl,
  mediaUrlForName,
  sanitizeFileName,
  sha256Hex,
  uniqueFileName,
} from '../app/media-files.ts'
import { createMedia } from '../app/repo/media.ts'
import { ensureCategory, uncategorizedCategoryId } from '../app/repo/taxonomy.ts'

const HALO_GROUP_SLUG = 'halo'
const HALO_GROUP_NAME = 'Halo 导入'
const SHORT_POST_CHARS = 50
const REPORT_PATH = path.join(repoRoot, 'docs', 'import-halo-report.md')
/** 写入 posts.slug 的字符集（大小写不敏感：既有随机后缀含大写，保留以保证重跑幂等）。 */
const SLUG_RE = /^[a-z0-9-]+$/i

// ---------------------------------------------------------------------------
// extensions.data 结构
// ---------------------------------------------------------------------------

interface HaloMetadata {
  name: string
  creationTimestamp?: string
  annotations?: Record<string, string>
  labels?: Record<string, string>
}

interface HaloPost {
  metadata: HaloMetadata
  spec: {
    title: string
    slug: string
    baseSnapshot?: string
    releaseSnapshot?: string
    headSnapshot?: string
    deleted?: boolean
    publish?: boolean
    publishTime?: string
    visible?: string
    pinned?: boolean
    owner?: string
    cover?: string
    excerpt?: { raw?: string; autoGenerate?: boolean } | null
    categories?: string[] | null
    tags?: string[] | null
  }
  status?: {
    excerpt?: string
    lastModifyTime?: string
    contributors?: string[]
    permalink?: string
  }
}

interface HaloSnapshot {
  metadata: HaloMetadata
  spec: {
    rawType?: string
    rawPatch?: string
    parentSnapshotName?: string
  }
}

interface HaloCategory {
  metadata: HaloMetadata
  spec: {
    displayName: string
    slug: string
    parent?: string
    priority?: number
  }
}

interface HaloTag {
  metadata: HaloMetadata
  spec: {
    displayName: string
    slug: string
  }
}

interface HaloAttachment {
  metadata: HaloMetadata
  spec: {
    displayName: string
    mediaType?: string
    size?: number
  }
  status?: { permalink?: string }
}

interface HaloSinglePage {
  metadata: HaloMetadata
  spec: { title: string; slug: string; deleted?: boolean }
}

interface HaloBundle {
  posts: HaloPost[]
  snapshots: HaloSnapshot[]
  categories: HaloCategory[]
  tags: HaloTag[]
  attachments: HaloAttachment[]
  singlePages: HaloSinglePage[]
  moments: number
  comments: number
}

interface RawEntry {
  name: string
  data: string
}

async function loadBundle(filePath: string): Promise<HaloBundle> {
  const text = await fs.readFile(filePath, 'utf8')
  const entries = JSON.parse(text) as RawEntry[]
  if (!Array.isArray(entries)) throw new Error('extensions.data 不是 JSON 数组')

  const bundle: HaloBundle = {
    posts: [],
    snapshots: [],
    categories: [],
    tags: [],
    attachments: [],
    singlePages: [],
    moments: 0,
    comments: 0,
  }

  for (const entry of entries) {
    const parts = entry.name.split('/')
    const kind = parts[3] ?? ''
    const json = JSON.parse(Buffer.from(entry.data, 'base64').toString('utf8')) as unknown
    switch (kind) {
      case 'posts':
        bundle.posts.push(json as HaloPost)
        break
      case 'snapshots':
        bundle.snapshots.push(json as HaloSnapshot)
        break
      case 'categories':
        bundle.categories.push(json as HaloCategory)
        break
      case 'tags':
        bundle.tags.push(json as HaloTag)
        break
      case 'attachments':
        bundle.attachments.push(json as HaloAttachment)
        break
      case 'singlepages':
        bundle.singlePages.push(json as HaloSinglePage)
        break
      case 'moments':
        bundle.moments += 1
        break
      case 'comments':
        bundle.comments += 1
        break
      default:
        break
    }
  }

  return bundle
}

// ---------------------------------------------------------------------------
// 快照补丁重建
// ---------------------------------------------------------------------------

interface PatchOp {
  type?: string
  source?: { position?: number; lines?: string[] }
  target?: { position?: number; lines?: string[] }
}

interface PatchStats {
  badPatches: number
  badOps: number
  locateFailures: number
  missingBase: number
}

function applyRawPatch(lines: string[], rawPatch: string, stats: PatchStats): string[] {
  let patch: unknown
  try {
    patch = JSON.parse(rawPatch)
  } catch {
    stats.badPatches += 1
    return lines
  }
  if (!Array.isArray(patch)) {
    stats.badPatches += 1
    return lines
  }

  let delta = 0
  for (const entry of patch) {
    const op = entry as PatchOp
    if (op.type !== undefined && op.type !== 'CHANGE') continue
    const source = op.source
    const target = op.target
    if (
      !source ||
      !target ||
      typeof source.position !== 'number' ||
      !Array.isArray(source.lines) ||
      !Array.isArray(target.lines)
    ) {
      stats.badOps += 1
      continue
    }

    // source.position 相对补丁基线（parent 内容）；delta 补偿同补丁内先前行的增删。
    const position = source.position + delta
    const current = lines.slice(position, position + source.lines.length)
    const locates =
      current.length === source.lines.length &&
      current.every((line, index) => line === source.lines![index])
    if (!locates) {
      stats.locateFailures += 1
      continue
    }

    lines.splice(position, source.lines.length, ...target.lines)
    delta += target.lines.length - source.lines.length
  }
  return lines
}

function reconstructHtml(
  post: HaloPost,
  snapshots: Map<string, HaloSnapshot>,
  stats: PatchStats,
): string {
  const baseName = post.spec.baseSnapshot
  const base = baseName ? snapshots.get(baseName) : undefined
  if (!base) {
    stats.missingBase += 1
    return ''
  }

  let lines = (base.spec.rawPatch ?? '').split('\n')
  const release = post.spec.releaseSnapshot
    ? snapshots.get(post.spec.releaseSnapshot)
    : undefined
  const head = post.spec.headSnapshot ? snapshots.get(post.spec.headSnapshot) : undefined
  const target = release ?? head
  if (target && target.metadata.name !== base.metadata.name) {
    lines = applyRawPatch(lines, target.spec.rawPatch ?? '', stats)
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// HTML → Markdown
// ---------------------------------------------------------------------------

function createTurndown(): TurndownService {
  const service = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
  })
  service.use(gfm)
  service.remove(['script', 'style', 'noscript'])
  // 视频/iframe 播放器原样保留为 HTML（marked 直接透传）。
  service.keep(['iframe', 'video', 'audio'])
  return service
}

/** Halo 编辑器把 Tailwind/主题样式内联进 HTML；转换前清洗，避免整段样式进 markdown。 */
const TAG_RE = /<([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g
const SPAN_RE = /<span\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/span>/gi
/** 仅代码块的语言类（turndown 靠它输出 ```lang）与高亮器类保留。 */
const KEEP_CLASS_RE = /^(?:language-[\w+.-]+|highlight-(?:text|source)-[\w+.-]+)$/

/** span 是否带语义：非空 color/font-weight 属性，或 style 里真的声明了 color/font-weight。 */
function spanHasSemantics(attrText: string): boolean {
  const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
  let match: RegExpExecArray | null
  while ((match = attrRe.exec(attrText))) {
    const name = match[1].toLowerCase()
    const value = match[2] ?? match[3] ?? match[4] ?? ''
    if ((name === 'color' || name === 'font-weight') && value.trim() !== '') return true
    if (name === 'style' && /(?:^|;)\s*(?:color|font-weight)\s*:\s*[^;]+/i.test(value)) return true
  }
  return false
}

/** 无语义 span（无 color/font-weight）直接解包；数据里没有嵌套 span。 */
function unwrapNoiseSpans(html: string): string {
  let current = html
  let previous = ''
  while (current !== previous) {
    previous = current
    current = current.replace(SPAN_RE, (whole, attrs: string, inner: string) =>
      spanHasSemantics(attrs) ? whole : inner,
    )
  }
  return current
}

function rewriteAttributes(tagName: string, attrText: string): string {
  const tag = tagName.toLowerCase()
  const kept: string[] = []
  const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
  let match: RegExpExecArray | null
  while ((match = attrRe.exec(attrText))) {
    const name = match[1]
    const value = match[2] ?? match[3] ?? match[4]
    const lower = name.toLowerCase()
    if (lower === 'style' || lower === 'id' || lower === 'colwidth') continue
    if (lower === 'class') {
      if (value && (tag === 'code' || tag === 'pre')) {
        const parts = value.split(/\s+/).filter((part) => KEEP_CLASS_RE.test(part))
        if (parts.length > 0) kept.push(`class="${parts.join(' ')}"`)
      }
      continue
    }
    if (value !== undefined && value === '' && (lower === 'fontsize' || lower === 'color')) continue
    if (value === undefined) kept.push(name)
    else kept.push(`${name}="${value.replace(/"/g, '&quot;')}"`)
  }
  return kept.length > 0 ? `<${tagName} ${kept.join(' ')}>` : `<${tagName}>`
}

/**
 * 转换前清洗：
 * - 去掉 style / id / 空 class 等噪声（class 只保留代码语言）；
 * - 无 color/font-weight 语义的 span 解包；
 * - 表格宽度（colwidth/style）交给博客 CSS 控制，保留 table/colspan/rowspan 结构。
 */
function preprocessHtml(html: string): string {
  return unwrapNoiseSpans(html).replace(TAG_RE, (whole, tagName: string, attrText: string) =>
    rewriteAttributes(tagName, attrText),
  )
}

// ---------------------------------------------------------------------------
// 附件与 /upload → /uploads 映射
// ---------------------------------------------------------------------------

interface AttachmentPlan {
  displayName: string
  relativePath: string
  sourcePath: string
  exists: boolean
  mime: string
  bytes: number
  sha256: string
  width: number | null
  height: number | null
  buffer: Buffer | null
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  mp4: 'video/mp4',
  webm: 'video/webm',
  woff: 'font/woff',
  woff2: 'font/woff2',
  pdf: 'application/pdf',
}

function resolveMime(attachment: HaloAttachment, ext: string): string {
  const declared = attachment.spec.mediaType ?? ''
  if (declared && declared !== 'application/octet-stream') return declared
  return MIME_BY_EXT[ext] ?? declared ?? 'application/octet-stream'
}

async function planAttachments(
  attachments: HaloAttachment[],
  attachmentsDir: string,
): Promise<AttachmentPlan[]> {
  const plans: AttachmentPlan[] = []
  for (const attachment of attachments) {
    const displayName = attachment.spec.displayName
    const relativePath =
      attachment.metadata.annotations?.['storage.halo.run/local-relative-path'] ??
      `upload/${displayName}`
    const sourcePath = path.join(attachmentsDir, relativePath)
    const ext = path.extname(displayName).slice(1).toLowerCase()

    let buffer: Buffer | null = null
    try {
      buffer = await fs.readFile(sourcePath)
    } catch {
      buffer = null
    }

    if (!buffer) {
      plans.push({
        displayName,
        relativePath,
        sourcePath,
        exists: false,
        mime: resolveMime(attachment, ext),
        bytes: attachment.spec.size ?? 0,
        sha256: '',
        width: null,
        height: null,
        buffer: null,
      })
      continue
    }

    const imageExt = imageExtFor(displayName, attachment.spec.mediaType ?? '')
    const size = imageExt ? imageSize(buffer, imageExt) : null
    plans.push({
      displayName,
      relativePath,
      sourcePath,
      exists: true,
      mime: resolveMime(attachment, ext),
      bytes: buffer.length,
      sha256: sha256Hex(buffer),
      width: size?.width ?? null,
      height: size?.height ?? null,
      buffer,
    })
  }
  return plans
}

interface RewriteResult {
  text: string
  rewrites: number
  unresolved: Set<string>
}

const UPLOAD_URL_RE = /(?:https?:\/\/[^\s)"'<>]+)?\/upload\/([^\s)"'<>]+)/g

function rewriteUploadUrls(text: string, urlMap: Map<string, string>): RewriteResult {
  let rewrites = 0
  const unresolved = new Set<string>()
  const replaced = text.replace(UPLOAD_URL_RE, (whole, rawName: string) => {
    let name = rawName
    try {
      name = decodeURIComponent(rawName)
    } catch {
      // 非法百分号编码：按原样查表
    }
    const clean = name.split('?')[0]
    const mapped = urlMap.get(clean)
    if (mapped) {
      rewrites += 1
      return mapped
    }
    unresolved.add(clean)
    return whole
  })
  return { text: replaced, rewrites, unresolved }
}

// ---------------------------------------------------------------------------
// 时间
// ---------------------------------------------------------------------------

/** Halo 时间带纳秒（2025-08-15T14:12:45.927535153Z），截到毫秒再解析。 */
function normalizeTimestamp(input: string | null | undefined): string | null {
  if (!input) return null
  const trimmed = input.replace(/(\.\d{3})\d+/, '$1')
  const date = new Date(trimmed)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

// ---------------------------------------------------------------------------
// 导入统计与报告
// ---------------------------------------------------------------------------

interface PostReportRow {
  slug: string
  title: string
  status: 'published' | 'draft'
  chars: number
  readingMinutes: number
  category: string
  tags: string[]
  images: number
  rewrites: number
  /** 快照重建后的原始 HTML 字节数 */
  htmlBytes: number
  /** 清洗后（进入 turndown 前）的字节数 */
  cleanedBytes: number
  /** 最终 content_md 字节数 */
  mdBytes: number
}

interface ConversionTotals {
  h2Html: number
  h2Md: number
  h3Html: number
  h3Md: number
  imgHtml: number
  imgMd: number
  linkHtml: number
  linkMd: number
}

interface ImportSummary {
  posts_imported: number
  posts_skipped_empty: Array<{ slug: string; title: string; length: number }>
  slug_rewritten: Array<{ from: string; to: string }>
  html_bytes_before: number
  html_bytes_after: number
  categories: number
  tags: number
  media: number
  link_rewrites: number
  attachments_missing: string[]
  unresolved_upload_refs: string[]
  singlepages_skipped: number
  moments_skipped: number
  comments_skipped: number
  dry_run: boolean
  report?: string
}

function countMatches(text: string, pattern: RegExp): number {
  return (text.match(pattern) ?? []).length
}

/** 统计时剔除代码块/行内代码，避免把示例里的 `[x](y)` 当成真实链接。 */
function stripMarkdownCode(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
}

function countMarkdownHeadings(markdown: string, level: 2 | 3): number {
  const withoutCode = stripMarkdownCode(markdown)
  return countMatches(withoutCode, level === 2 ? /^##\s/gm : /^###\s/gm)
}

function countMarkdownLinks(markdown: string): number {
  const withoutCode = stripMarkdownCode(markdown)
  // 排除图片语法 ![alt](src) 里的 [alt](src)。
  return countMatches(withoutCode, /(?<!!)\[[^\]]*\]\(/g) + countMatches(withoutCode, /<a\b/gi)
}

function countMarkdownImages(markdown: string): number {
  const withoutCode = stripMarkdownCode(markdown)
  return countMatches(withoutCode, /!\[[^\]]*\]\(/g) + countMatches(withoutCode, /<img\b/gi)
}

// ---------------------------------------------------------------------------
// slug 规范化
// ---------------------------------------------------------------------------

interface SlugPlan {
  /** 写入 posts.slug 的最终值 */
  slug: string
  /** Halo 备份里的原始 slug */
  original: string
  rewritten: boolean
}

/**
 * `.` → `-`：Remix 路由把点号当格式后缀，`/api/posts/:slug` 会 404。
 * 其余非法字符走 slugify 兜底；大小写保留（既有 slug 的随机后缀含大写，
 * 统一小写会让重跑时新旧 slug 并存、破坏幂等）。写入前再用 SLUG_RE 校验。
 */
function normalizeSlug(rawSlug: string, title: string, index: number): SlugPlan {
  const original = (rawSlug ?? '').trim()
  let slug = original.replace(/\./g, '-')
  if (!SLUG_RE.test(slug)) {
    slug = slugify(slug) || slugify(title) || `halo-${index + 1}`
  }
  return { slug, original: original || slug, rewritten: slug !== original }
}

/** 逐篇规划 slug；同一批内撞车时追加 -2、-3（按 bundle 顺序，重跑稳定）。 */
function planSlugs(posts: HaloPost[]): Map<string, SlugPlan> {
  const plans = new Map<string, SlugPlan>()
  const used = new Set<string>()
  posts.forEach((post, index) => {
    const plan = normalizeSlug(post.spec.slug, post.spec.title, index)
    let slug = plan.slug
    let suffix = 2
    while (used.has(slug)) slug = `${plan.slug}-${suffix++}`
    used.add(slug)
    plans.set(post.metadata.name, {
      slug,
      original: plan.original,
      rewritten: slug !== plan.original,
    })
  })
  return plans
}

function slugRewrites(plans: Map<string, SlugPlan>): Array<{ from: string; to: string }> {
  return [...plans.values()]
    .filter((plan) => plan.rewritten)
    .map((plan) => ({ from: plan.original, to: plan.slug }))
    .sort((a, b) => a.from.localeCompare(b.from))
}

// ---------------------------------------------------------------------------
// 导入主体
// ---------------------------------------------------------------------------

interface ImportOptions {
  dataPath: string
  attachmentsDir: string
  dryRun: boolean
}

interface TaxonomyMaps {
  categoryByHaloName: Map<string, number>
  categoryNameById: Map<number, string>
  tagByHaloName: Map<string, number>
  tagNameById: Map<number, string>
}

function importTaxonomy(bundle: HaloBundle, db: ReturnType<typeof getDb>): TaxonomyMaps {
  const maps: TaxonomyMaps = {
    categoryByHaloName: new Map(),
    categoryNameById: new Map(),
    tagByHaloName: new Map(),
    tagNameById: new Map(),
  }

  bundle.categories.forEach((category, index) => {
    const name = category.spec.displayName?.trim() || category.spec.slug || `halo-${index + 1}`
    const slug =
      category.spec.slug?.trim() ||
      slugify(name) ||
      `halo-${index + 1}`
    const id = ensureCategory(slug, name, category.spec.priority ?? index)
    maps.categoryByHaloName.set(category.metadata.name, id)
    maps.categoryNameById.set(id, name)
  })

  const insertTag = db.prepare('INSERT INTO tags (slug, name) VALUES (?, ?)')
  bundle.tags.forEach((tag, index) => {
    const name = tag.spec.displayName?.trim() || tag.spec.slug || `halo-tag-${index + 1}`
    const slug =
      tag.spec.slug?.trim() ||
      slugify(name) ||
      `halo-tag-${index + 1}`
    const bySlug = db.prepare('SELECT id FROM tags WHERE slug = ?').get(slug) as
      | { id: number }
      | undefined
    const byName =
      bySlug ??
      (db.prepare('SELECT id FROM tags WHERE name = ?').get(name) as
        | { id: number }
        | undefined)
    const id = byName ? byName.id : Number(insertTag.run(slug, name).lastInsertRowid)
    maps.tagByHaloName.set(tag.metadata.name, id)
    maps.tagNameById.set(id, name)
  })

  return maps
}

async function importMedia(
  plans: AttachmentPlan[],
  db: ReturnType<typeof getDb>,
): Promise<{ urlMap: Map<string, string>; imported: number; created: number; reused: number }> {
  const urlMap = new Map<string, string>()
  let imported = 0
  let created = 0
  let reused = 0

  db.prepare(
    'INSERT OR IGNORE INTO media_groups (slug, name, sort, created_at) VALUES (?, ?, 0, ?)',
  ).run(HALO_GROUP_SLUG, HALO_GROUP_NAME, nowIso())

  const selectExisting = db.prepare(
    'SELECT url, original_name, mime, bytes, sha256 FROM media WHERE group_slug = ? AND original_name = ?',
  )

  for (const plan of plans) {
    if (!plan.exists || !plan.buffer) continue

    const rows = selectExisting.all(HALO_GROUP_SLUG, plan.displayName) as Array<{
      url: string
      original_name: string
      mime: string
      bytes: number
      sha256: string | null
    }>
    const existing = rows.find(
      (row) => row.sha256 === plan.sha256 && row.bytes === plan.bytes,
    )

    let url: string
    if (existing) {
      url = existing.url
      const fileName = mediaNameFromUrl(existing.url)
      if (fileName) {
        try {
          await fs.access(path.join(uploadDir, fileName))
        } catch {
          await fs.writeFile(path.join(uploadDir, fileName), plan.buffer)
        }
      }
      reused += 1
    } else {
      const desired = sanitizeFileName(plan.displayName) || 'halo-file'
      const fileName = await uniqueFileName(uploadDir, desired)
      await fs.writeFile(path.join(uploadDir, fileName), plan.buffer)
      const media = createMedia({
        url: mediaUrlForName(fileName),
        original_name: plan.displayName,
        mime: plan.mime,
        bytes: plan.bytes,
        width: plan.width,
        height: plan.height,
        sha256: plan.sha256,
        group_slug: HALO_GROUP_SLUG,
      })
      url = media.url
      created += 1
    }

    urlMap.set(plan.displayName, url)
    const relativeName = path.posix.basename(plan.relativePath)
    if (relativeName !== plan.displayName) urlMap.set(relativeName, url)
    imported += 1
  }

  return { urlMap, imported, created, reused }
}

interface PostImportResult {
  summary: ImportSummary
  rows: PostReportRow[]
  conversion: ConversionTotals
}

function importPosts(
  bundle: HaloBundle,
  snapshots: Map<string, HaloSnapshot>,
  maps: TaxonomyMaps,
  urlMap: Map<string, string>,
  db: ReturnType<typeof getDb>,
  patchStats: PatchStats,
): PostImportResult {
  const turndown = createTurndown()
  const uncategorized = uncategorizedCategoryId()
  const alive = bundle.posts.filter((post) => !post.spec.deleted)
  const slugPlans = planSlugs(alive)
  const rows: PostReportRow[] = []
  const skippedEmpty: ImportSummary['posts_skipped_empty'] = []
  const unresolvedRefs = new Set<string>()
  let linkRewrites = 0
  let htmlBytesBefore = 0
  let htmlBytesAfter = 0
  const conversion: ConversionTotals = {
    h2Html: 0,
    h2Md: 0,
    h3Html: 0,
    h3Md: 0,
    imgHtml: 0,
    imgMd: 0,
    linkHtml: 0,
    linkMd: 0,
  }

  const upsert = db.prepare(
    `INSERT INTO posts
       (slug, title, excerpt, content_md, cover_url, status, featured, author,
        published_at, created_at, updated_at, reading_minutes, category_id)
     VALUES
       (@slug, @title, @excerpt, @content_md, @cover_url, @status, @featured, @author,
        @published_at, @created_at, @updated_at, @reading_minutes, @category_id)
     ON CONFLICT(slug) DO UPDATE SET
       title = excluded.title,
       excerpt = excluded.excerpt,
       content_md = excluded.content_md,
       cover_url = excluded.cover_url,
       status = excluded.status,
       featured = excluded.featured,
       author = excluded.author,
       published_at = COALESCE(excluded.published_at, posts.published_at),
       updated_at = excluded.updated_at,
       reading_minutes = excluded.reading_minutes,
       category_id = excluded.category_id`,
  )
  const findBySlug = db.prepare('SELECT id FROM posts WHERE slug = ?')
  const clearTags = db.prepare('DELETE FROM post_tags WHERE post_id = ?')
  const insertTagLink = db.prepare(
    'INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)',
  )

  const run = db.transaction(() => {
    for (const post of alive) {
      const html = reconstructHtml(post, snapshots, patchStats)
      const cleanedHtml = preprocessHtml(html)
      const markdown = turndown.turndown(cleanedHtml)
      const rewritten = rewriteUploadUrls(markdown, urlMap)
      htmlBytesBefore += html.length
      htmlBytesAfter += cleanedHtml.length
      for (const ref of rewritten.unresolved) unresolvedRefs.add(ref)
      linkRewrites += rewritten.rewrites

      const slugPlan = slugPlans.get(post.metadata.name)!
      const contentMd = rewritten.text
      const text = plainText(contentMd)
      const short = text.length < SHORT_POST_CHARS
      if (short) {
        skippedEmpty.push({
          slug: slugPlan.slug,
          title: post.spec.title,
          length: text.length,
        })
      }

      const published = post.spec.visible === 'PUBLIC'
      // 原站即短文（<50 字）不直接发布，落草稿待人工补全，避免空页上线。
      const status: 'published' | 'draft' = published && !short ? 'published' : 'draft'
      const publishedAt = status === 'published' ? normalizeTimestamp(post.spec.publishTime) : null
      const createdAt =
        normalizeTimestamp(post.metadata.creationTimestamp) ??
        normalizeTimestamp(post.status?.lastModifyTime) ??
        nowIso()
      const updatedAt =
        normalizeTimestamp(post.status?.lastModifyTime) ??
        normalizeTimestamp(post.metadata.creationTimestamp) ??
        nowIso()

      const categoryRefs = post.spec.categories ?? []
      const categoryId =
        maps.categoryByHaloName.get(categoryRefs[0] ?? '') ?? uncategorized

      const tagIds: number[] = []
      for (const ref of post.spec.tags ?? []) {
        const id = maps.tagByHaloName.get(ref)
        if (id !== undefined && !tagIds.includes(id)) tagIds.push(id)
      }

      const excerpt =
        post.spec.excerpt?.raw?.trim() ||
        post.status?.excerpt?.trim() ||
        excerptFrom(contentMd) ||
        null

      let coverUrl = post.spec.cover?.trim() || null
      if (coverUrl) {
        const cover = rewriteUploadUrls(coverUrl, urlMap)
        linkRewrites += cover.rewrites
        coverUrl = cover.text || null
      }

      upsert.run({
        slug: slugPlan.slug,
        title: post.spec.title,
        excerpt,
        content_md: contentMd,
        cover_url: coverUrl,
        status,
        featured: post.spec.pinned ? 1 : 0,
        author: post.spec.owner ?? post.status?.contributors?.[0] ?? null,
        published_at: publishedAt,
        created_at: createdAt,
        updated_at: updatedAt,
        reading_minutes: readingTime(contentMd),
        category_id: categoryId,
      })
      const row = findBySlug.get(slugPlan.slug) as { id: number }
      clearTags.run(row.id)
      for (const tagId of tagIds) insertTagLink.run(row.id, tagId)

      conversion.h2Html += countMatches(html, /<h2\b/gi)
      conversion.h2Md += countMarkdownHeadings(contentMd, 2)
      conversion.h3Html += countMatches(html, /<h3\b/gi)
      conversion.h3Md += countMarkdownHeadings(contentMd, 3)
      conversion.imgHtml += countMatches(html, /<img\b/gi)
      conversion.imgMd += countMarkdownImages(contentMd)
      conversion.linkHtml += countMatches(html, /<a\b/gi)
      conversion.linkMd += countMarkdownLinks(contentMd)

      rows.push({
        slug: slugPlan.slug,
        title: post.spec.title,
        status,
        chars: text.length,
        readingMinutes: readingTime(contentMd),
        category:
          maps.categoryNameById.get(categoryId) ??
          (categoryId === uncategorized ? '未分类' : UNCATEGORIZED_CATEGORY),
        tags: tagIds.map((id) => maps.tagNameById.get(id) ?? String(id)),
        images: countMatches(contentMd, /!\[[^\]]*\]\(/g) + countMatches(contentMd, /<img\b/gi),
        rewrites: rewritten.rewrites,
        htmlBytes: html.length,
        cleanedBytes: cleanedHtml.length,
        mdBytes: contentMd.length,
      })
    }
  })
  run()

  rows.sort((a, b) => a.slug.localeCompare(b.slug))

  const summary: ImportSummary = {
    posts_imported: alive.length,
    posts_skipped_empty: skippedEmpty,
    slug_rewritten: slugRewrites(slugPlans),
    html_bytes_before: htmlBytesBefore,
    html_bytes_after: htmlBytesAfter,
    categories: bundle.categories.length,
    tags: bundle.tags.length,
    media: urlMap.size,
    link_rewrites: linkRewrites,
    attachments_missing: [],
    unresolved_upload_refs: [...unresolvedRefs].sort(),
    singlepages_skipped: bundle.singlePages.filter((page) => !page.spec.deleted).length,
    moments_skipped: bundle.moments,
    comments_skipped: bundle.comments,
    dry_run: false,
  }

  return { summary, rows, conversion }
}

// ---------------------------------------------------------------------------
// 统计（dry-run 与报告共用）
// ---------------------------------------------------------------------------

interface Analysis {
  bundle: HaloBundle
  plans: AttachmentPlan[]
  previewUrlMap: Map<string, string>
  preview: {
    posts: number
    short: Array<{ slug: string; title: string; length: number }>
    slugRewrites: Array<{ from: string; to: string }>
    htmlBytesBefore: number
    htmlBytesAfter: number
    rewrites: number
    unresolved: string[]
    conversion: ConversionTotals
  }
}

function analyze(
  bundle: HaloBundle,
  plans: AttachmentPlan[],
  urlMap: Map<string, string>,
  patchStats: PatchStats,
): Analysis {
  const turndown = createTurndown()
  const alive = bundle.posts.filter((post) => !post.spec.deleted)
  const snapshots = new Map(bundle.snapshots.map((snapshot) => [snapshot.metadata.name, snapshot]))
  const slugPlans = planSlugs(alive)
  const short: Analysis['preview']['short'] = []
  const unresolved = new Set<string>()
  let rewrites = 0
  let htmlBytesBefore = 0
  let htmlBytesAfter = 0
  const conversion: ConversionTotals = {
    h2Html: 0,
    h2Md: 0,
    h3Html: 0,
    h3Md: 0,
    imgHtml: 0,
    imgMd: 0,
    linkHtml: 0,
    linkMd: 0,
  }

  for (const post of alive) {
    const html = reconstructHtml(post, snapshots, patchStats)
    const cleanedHtml = preprocessHtml(html)
    htmlBytesBefore += html.length
    htmlBytesAfter += cleanedHtml.length
    const markdown = turndown.turndown(cleanedHtml)
    const rewritten = rewriteUploadUrls(markdown, urlMap)
    rewrites += rewritten.rewrites
    for (const ref of rewritten.unresolved) unresolved.add(ref)

    const text = plainText(rewritten.text)
    if (text.length < SHORT_POST_CHARS) {
      const slugPlan = slugPlans.get(post.metadata.name)!
      short.push({ slug: slugPlan.slug, title: post.spec.title, length: text.length })
    }

    conversion.h2Html += countMatches(html, /<h2\b/gi)
    conversion.h2Md += countMarkdownHeadings(rewritten.text, 2)
    conversion.h3Html += countMatches(html, /<h3\b/gi)
    conversion.h3Md += countMarkdownHeadings(rewritten.text, 3)
    conversion.imgHtml += countMatches(html, /<img\b/gi)
    conversion.imgMd += countMarkdownImages(rewritten.text)
    conversion.linkHtml += countMatches(html, /<a\b/gi)
    conversion.linkMd += countMarkdownLinks(rewritten.text)
  }

  return {
    bundle,
    plans,
    previewUrlMap: urlMap,
    preview: {
      posts: alive.length,
      short,
      slugRewrites: slugRewrites(slugPlans),
      htmlBytesBefore,
      htmlBytesAfter,
      rewrites,
      unresolved: [...unresolved].sort(),
      conversion,
    },
  }
}

/** dry-run：用当前 uploads 目录模拟目标文件名，得到可预估的 /uploads 映射。 */
async function previewUrlMap(plans: AttachmentPlan[]): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  for (const plan of plans) {
    if (!plan.exists) continue
    const desired = sanitizeFileName(plan.displayName) || 'halo-file'
    map.set(plan.displayName, mediaUrlForName(desired))
  }
  return map
}

// ---------------------------------------------------------------------------
// 报告
// ---------------------------------------------------------------------------

function formatPercent(html: number, md: number): string {
  if (html === 0) return md === 0 ? '0%' : '—'
  return `${(((md - html) / html) * 100).toFixed(1)}%`
}

function renderReport(
  options: ImportOptions,
  summary: ImportSummary,
  rows: PostReportRow[],
  conversion: ConversionTotals,
  patchStats: PatchStats,
  plans: AttachmentPlan[],
): string {
  const generatedAt = nowIso()
  const missing = plans.filter((plan) => !plan.exists)
  const lines: string[] = []
  lines.push('# Halo 备份导入报告', '')
  lines.push(`- 生成时间：${generatedAt}`)
  lines.push(`- 数据源：\`${options.dataPath}\``)
  lines.push(`- 附件目录：\`${options.attachmentsDir}\``)
  lines.push('', '## 摘要', '', '```json', JSON.stringify(summary, null, 2), '```', '')
  const mdBytes = rows.reduce((sum, row) => sum + row.mdBytes, 0)
  const savedRatio =
    summary.html_bytes_before > 0 ? 1 - summary.html_bytes_after / summary.html_bytes_before : 0
  lines.push('## HTML 清洗', '')
  lines.push(
    `- 清洗前 HTML：${summary.html_bytes_before} bytes → 清洗后：${summary.html_bytes_after} bytes（降幅 ${(savedRatio * 100).toFixed(1)}%）；content_md 合计 ${mdBytes} bytes。`,
  )
  lines.push(
    '- 去掉 style/id/空 class 与无语义 span（保留 color/font-weight 语义）；表格宽度改由博客端 CSS 控制（移除 style/colwidth，保留 table/colspan/rowspan）。',
  )
  lines.push('')
  lines.push('## 文章', '')
  lines.push(
    '| slug | 标题 | 状态 | 正文字数 | 阅读分钟 | 分类 | 标签 | 图片 | 链接改写 | 原 HTML | 清洗后 | MD |',
  )
  lines.push('|---|---|---|---:|---:|---|---|---:|---:|---:|---:|---:|')
  for (const row of rows) {
    lines.push(
      `| ${row.slug} | ${row.title.replace(/\|/g, '\\|')} | ${row.status} | ${row.chars} | ${row.readingMinutes} | ${row.category} | ${row.tags.join('、') || '—'} | ${row.images} | ${row.rewrites} | ${row.htmlBytes} | ${row.cleanedBytes} | ${row.mdBytes} |`,
    )
  }
  lines.push('')
  lines.push('## slug 规范化（`.` → `-`，其余非法字符按 slugify 兜底）', '')
  lines.push('| 原 slug | 导入 slug |')
  lines.push('|---|---|')
  if (summary.slug_rewritten.length === 0) lines.push('| — | 无（全部合法） |')
  else {
    for (const item of summary.slug_rewritten) {
      lines.push(`| ${item.from} | ${item.to} |`)
    }
  }
  lines.push('')
  lines.push('## 空正文/短文（正文 <50 字，导入为 draft，原站即短文）', '')
  lines.push('| slug | 标题 | 正文字数 | 状态 | 备注 |')
  lines.push('|---|---|---:|---|---|')
  if (summary.posts_skipped_empty.length === 0) lines.push('| — | 无 | 0 | — | — |')
  else {
    for (const item of summary.posts_skipped_empty) {
      lines.push(
        `| ${item.slug} | ${item.title.replace(/\|/g, '\\|')} | ${item.length} | draft | 原站即短文 |`,
      )
    }
  }
  lines.push('')
  lines.push('## 附件', '')
  lines.push(
    `- 备份中附件记录：${plans.length} 条；可用文件：${plans.length - missing.length} 个；缺失：${missing.length} 个。`,
  )
  if (missing.length > 0) {
    lines.push('', '| 文件 | 备份路径 | 记录大小（bytes） |')
    lines.push('|---|---|---:|')
    for (const plan of missing) {
      lines.push(
        `| ${plan.displayName.replace(/\|/g, '\\|')} | \`${plan.relativePath}\` | ${plan.bytes || '未知'} |`,
      )
    }
  }
  if (summary.unresolved_upload_refs.length > 0) {
    lines.push('', '正文中未能映射的 /upload 引用（保持原样）：')
    for (const ref of summary.unresolved_upload_refs) lines.push(`- \`${ref}\``)
  }
  lines.push('')
  lines.push('## 转换抽检（原 HTML vs Markdown）', '')
  lines.push('| 元素 | HTML | Markdown | 偏差 |')
  lines.push('|---|---:|---:|---:|')
  lines.push(`| h2 | ${conversion.h2Html} | ${conversion.h2Md} | ${formatPercent(conversion.h2Html, conversion.h2Md)} |`)
  lines.push(`| h3 | ${conversion.h3Html} | ${conversion.h3Md} | ${formatPercent(conversion.h3Html, conversion.h3Md)} |`)
  lines.push(`| img | ${conversion.imgHtml} | ${conversion.imgMd} | ${formatPercent(conversion.imgHtml, conversion.imgMd)} |`)
  lines.push(`| a | ${conversion.linkHtml} | ${conversion.linkMd} | ${formatPercent(conversion.linkHtml, conversion.linkMd)} |`)
  lines.push('')
  lines.push('## 快照补丁容错', '')
  lines.push(
    `- 非 JSON rawPatch：${patchStats.badPatches}；无效操作：${patchStats.badOps}；定位失败：${patchStats.locateFailures}；缺失 baseSnapshot：${patchStats.missingBase}`,
  )
  lines.push('')
  lines.push('## 未导入内容', '')
  lines.push(`- 自定义页面（singlepages）：${summary.singlepages_skipped} 个（当前数据模型没有 pages 表）`)
  lines.push(`- 瞬间（moments）：${summary.moments_skipped} 条`)
  lines.push(`- 评论（comments）：${summary.comments_skipped} 条`)
  lines.push('')
  lines.push('> 快照补丁方向以实测为准：`source` 为旧行（定位），`target` 为新行（替换）；')
  lines.push('> 正文 = baseSnapshot 内容 + releaseSnapshot 补丁。详见 docs/halo-import-plan.md。')
  lines.push('')
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function usage(): string {
  return [
    'Usage: npm run import-halo -w apps/admin -- --data <extensions.data> [--attachments <dir>] [--dry-run]',
    '',
    '  --data <path>         Halo 备份的 extensions.data（必填）',
    '  --attachments <dir>   附件根目录（默认：<data 所在目录>/workdir/attachments）',
    '  --dry-run             只解析与统计，不写数据库、不复制文件、不写报告',
    '  --help, -h            显示帮助',
  ].join('\n')
}

function parseArgs(argv: string[]): ImportOptions | null {
  let dataPath: string | null = null
  let attachmentsDir: string | null = null
  let dryRun = false

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--data') {
      dataPath = argv[index + 1] ?? null
      index += 1
    } else if (arg.startsWith('--data=')) {
      dataPath = arg.slice('--data='.length)
    } else if (arg === '--attachments') {
      attachmentsDir = argv[index + 1] ?? null
      index += 1
    } else if (arg.startsWith('--attachments=')) {
      attachmentsDir = arg.slice('--attachments='.length)
    } else if (arg === '--dry-run') {
      dryRun = true
    } else if (arg === '--help' || arg === '-h') {
      console.log(usage())
      process.exit(0)
    } else {
      console.error(`[import-halo] unknown argument: ${arg}\n${usage()}`)
      process.exit(2)
    }
  }

  if (!dataPath) {
    console.error(`[import-halo] --data is required\n${usage()}`)
    process.exit(2)
  }

  const resolvedData = path.resolve(dataPath)
  const resolvedAttachments = attachmentsDir
    ? path.resolve(attachmentsDir)
    : path.join(path.dirname(resolvedData), 'workdir', 'attachments')

  return { dataPath: resolvedData, attachmentsDir: resolvedAttachments, dryRun }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  if (!options) return

  const patchStats: PatchStats = {
    badPatches: 0,
    badOps: 0,
    locateFailures: 0,
    missingBase: 0,
  }

  const bundle = await loadBundle(options.dataPath)
  const plans = await planAttachments(bundle.attachments, options.attachmentsDir)
  const missing = plans.filter((plan) => !plan.exists).map((plan) => plan.displayName)

  if (options.dryRun) {
    const previewMap = await previewUrlMap(plans)
    const analysis = analyze(bundle, plans, previewMap, patchStats)
    const summary: ImportSummary = {
      posts_imported: analysis.preview.posts,
      posts_skipped_empty: analysis.preview.short,
      slug_rewritten: analysis.preview.slugRewrites,
      html_bytes_before: analysis.preview.htmlBytesBefore,
      html_bytes_after: analysis.preview.htmlBytesAfter,
      categories: bundle.categories.length,
      tags: bundle.tags.length,
      media: plans.filter((plan) => plan.exists).length,
      link_rewrites: analysis.preview.rewrites,
      attachments_missing: missing,
      unresolved_upload_refs: analysis.preview.unresolved,
      singlepages_skipped: bundle.singlePages.filter((page) => !page.spec.deleted).length,
      moments_skipped: bundle.moments,
      comments_skipped: bundle.comments,
      dry_run: true,
    }
    console.log('[import-halo] dry-run：未写数据库、未复制文件')
    console.log(
      `[import-halo] 文章 ${summary.posts_imported}（短文转草稿 ${summary.posts_skipped_empty.length}）；` +
        `slug 改写 ${summary.slug_rewritten.length}；` +
        `分类 ${summary.categories}；标签 ${summary.tags}；附件 ${summary.media}/${plans.length}；` +
        `链接改写 ${summary.link_rewrites}；缺失附件 ${missing.length}`,
    )
    if (summary.slug_rewritten.length > 0) {
      console.log(
        '[import-halo] slug 改写：' +
          summary.slug_rewritten.map((item) => `${item.from} → ${item.to}`).join('；'),
      )
    }
    if (summary.html_bytes_before > 0) {
      const saved = 1 - summary.html_bytes_after / summary.html_bytes_before
      console.log(
        `[import-halo] HTML 清洗：${summary.html_bytes_before} → ${summary.html_bytes_after} bytes（${(saved * 100).toFixed(1)}%）`,
      )
    }
    if (missing.length > 0) console.log(`[import-halo] 缺失附件：${missing.join('、')}`)
    console.log(JSON.stringify(summary))
    return
  }

  const db = getDb()
  const summary: ImportSummary = {
    posts_imported: 0,
    posts_skipped_empty: [],
    slug_rewritten: [],
    html_bytes_before: 0,
    html_bytes_after: 0,
    categories: 0,
    tags: 0,
    media: 0,
    link_rewrites: 0,
    attachments_missing: missing,
    unresolved_upload_refs: [],
    singlepages_skipped: bundle.singlePages.filter((page) => !page.spec.deleted).length,
    moments_skipped: bundle.moments,
    comments_skipped: bundle.comments,
    dry_run: false,
    report: path.relative(repoRoot, REPORT_PATH),
  }

  const maps = importTaxonomy(bundle, db)
  const media = await importMedia(plans, db)
  const imported = importPosts(bundle, new Map(bundle.snapshots.map((s) => [s.metadata.name, s])), maps, media.urlMap, db, patchStats)

  summary.posts_imported = imported.summary.posts_imported
  summary.posts_skipped_empty = imported.summary.posts_skipped_empty
  summary.slug_rewritten = imported.summary.slug_rewritten
  summary.html_bytes_before = imported.summary.html_bytes_before
  summary.html_bytes_after = imported.summary.html_bytes_after
  summary.categories = imported.summary.categories
  summary.tags = imported.summary.tags
  summary.media = media.imported
  summary.link_rewrites = imported.summary.link_rewrites
  summary.unresolved_upload_refs = imported.summary.unresolved_upload_refs

  const report = renderReport(options, summary, imported.rows, imported.conversion, patchStats, plans)
  await fs.writeFile(REPORT_PATH, report, 'utf8')

  const savedRatio =
    summary.html_bytes_before > 0 ? 1 - summary.html_bytes_after / summary.html_bytes_before : 0
  console.log(
    `[import-halo] 完成：文章 ${summary.posts_imported}（短文转草稿 ${summary.posts_skipped_empty.length}）；` +
      `slug 改写 ${summary.slug_rewritten.length}；` +
      `HTML 清洗 ${summary.html_bytes_before} → ${summary.html_bytes_after} bytes（${(savedRatio * 100).toFixed(1)}%）；` +
      `分类 ${summary.categories}；标签 ${summary.tags}；媒体 ${summary.media}（新建 ${media.created}，复用 ${media.reused}）；` +
      `链接改写 ${summary.link_rewrites}；缺失附件 ${missing.length}`,
  )
  console.log(`[import-halo] 报告：${summary.report}`)
  console.log(JSON.stringify(summary))
}

main().catch((error) => {
  console.error('[import-halo] 导入失败：', error)
  process.exit(1)
})
