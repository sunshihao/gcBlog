import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import { slugify, UNCATEGORIZED_GROUP } from '@gascity/shared'

import { requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { uploadDir } from '../db.ts'
import { ApiError, json, notFound, readJsonObject, validationError } from '../http.ts'
import {
  mediaExtFor,
  mediaKindOf,
  mimeForExt,
  supportedExtList,
  imageSize,
  mediaNameFromUrl,
  mediaUrlForName,
  mimeForImageExt,
  sanitizeFileName,
  sha256Hex,
  uniqueFileName,
} from '../media-files.ts'
import {
  createGroup,
  createMedia,
  deleteGroup,
  deleteMediaRow,
  getGroup,
  getMediaById,
  getMediaBySha256,
  groupExists,
  listGroups,
  listMedia,
  postsUsingMedia,
  postsUsingMediaBatch,
  toMedia,
  updateGroup,
  updateMedia,
  type MediaPatch,
} from '../repo/media.ts'
import {
  removeThemeMediaReferences,
  themeUsingMedia,
} from '../repo/theme.ts'
import { requestRebuild } from './rebuild.ts'
import {
  integerValue,
  rejectUnknownKeys,
  requiredString,
  stringValue,
} from '../validate.ts'

/** 按类型分别限流（2026-12-15）：
 *  图片还是 5MB；视频需要更大的空间；文档居中。
 *  不设一个统一上限：给视频 100MB 会顺带把图片也放开到 100MB，
 *  而图片是会被浏览器直接解码渲染的，放宽没有好处。 */
const MAX_UPLOAD_BYTES = {
  image: 5 * 1024 * 1024,
  video: 100 * 1024 * 1024,
  document: 20 * 1024 * 1024,
} as const
/** 请求体上限：取最大的那一档，真正的按类型判断在下面。 */
const MAX_BODY_BYTES = MAX_UPLOAD_BYTES.video + 1024 * 1024
const DEFAULT_PAGE_SIZE = 48
const MAX_PAGE_SIZE = 200

function queryInt(url: URL, name: string, fallback: number, min: number, max: number): number {
  const raw = url.searchParams.get(name)
  if (raw === null || raw === '') return fallback
  return integerValue(raw, name, min, max)
}

/** 路由参数可能被百分号编码，也可能已解码；两种都尝试。 */
function resolveGroupParam(raw: string): string {
  if (groupExists(raw)) return raw
  try {
    const decoded = decodeURIComponent(raw)
    if (decoded !== raw && groupExists(decoded)) return decoded
  } catch {
    // 保持原样
  }
  return raw
}

/**
 * POST /api/media（multipart `file` + 可选 `group`）
 * png/jpg/jpeg/webp/gif/ico/svg ≤5MB → `{url}`（保留旧返回形状）。
 */
export async function postMedia(context: RouteContext): Promise<Response> {
  requireAuth(context.request)

  const declaredLength = Number(context.request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    throw validationError({ file: 'too_large' })
  }

  let form: FormData
  try {
    form = await context.request.formData()
  } catch {
    throw validationError({ file: 'invalid_multipart' })
  }

  const entry = form.get('file')
  if (entry === null || typeof entry === 'string') {
    throw validationError({ file: 'required' })
  }

  const file = entry as File
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw validationError({ file: 'required' })
  }
  if (file.size <= 0) throw validationError({ file: 'empty' })

  const ext = mediaExtFor(file.name || '', file.type || '')
  if (!ext) {
    throw validationError({ file: `unsupported_type:${supportedExtList()}` })
  }

  const kind = mediaKindOf(ext)
  if (!kind) throw validationError({ file: `unsupported_type:${supportedExtList()}` })
  if (file.size > MAX_UPLOAD_BYTES[kind]) throw validationError({ file: 'too_large' })

  let group = UNCATEGORIZED_GROUP
  const rawGroup = form.get('group')
  if (typeof rawGroup === 'string' && rawGroup.trim()) {
    group = rawGroup.trim()
    if (!groupExists(group)) throw validationError({ group: 'unknown' })
  }

  const buffer = Buffer.from(await file.arrayBuffer())
  const mime = mimeForExt(ext) ?? file.type ?? 'application/octet-stream'
  const sha256 = sha256Hex(buffer)

  // 去重（bead blog-ffh8）：同一字节内容的图片已在库里时直接复用，不再落盘。
  // 重复粘贴同一张截图、或页面里同一张图出现两次，媒体库只多一条记录。
  const existing = getMediaBySha256(sha256)
  if (existing) {
    return json({ url: existing.url })
  }

  // ico/svg 按 SPEC 存原样、不改名；视频/文档也保留可读原名
  //（下载下来是 `a3f9-2b1c.pdf` 根本认不出是什么）；
  // 其余图片用内容随机的安全文件名。
  let fileName: string
  if (ext === 'ico' || ext === 'svg' || kind === 'video' || kind === 'document') {
    let desired = sanitizeFileName(file.name || `image.${ext}`)
    const nameExt = path.extname(desired).replace('.', '').toLowerCase()
    if (nameExt !== ext) desired = `${desired}.${ext}`
    fileName = await uniqueFileName(uploadDir, desired)
  } else {
    const storedExt = ext === 'jpeg' ? 'jpg' : ext
    fileName = `${Date.now().toString(36)}-${randomBytes(8).toString('hex')}.${storedExt}`
  }

  await fs.mkdir(uploadDir, { recursive: true })
  const filePath = path.join(uploadDir, fileName)
  await fs.writeFile(filePath, buffer)

  // 只有图片有宽高；对视频/文档调探测没有意义，还会白读一遍字节
  const size = kind === 'image' ? imageSize(buffer, ext) : null
  try {
    createMedia({
      url: mediaUrlForName(fileName),
      original_name: file.name || fileName,
      mime,
      bytes: buffer.length,
      width: size?.width ?? null,
      height: size?.height ?? null,
      sha256,
      group_slug: group,
    })
  } catch (error) {
    await fs.unlink(filePath).catch(() => undefined)
    throw error
  }

  // 视频上传后触发一次重建：可能是给已有封面补传 `#2k` / `#4k` 版本，
  // 构建期需要重新扫描 uploads 才会输出新的 data-src-2k/4k。
  // 重建是单飞的异步任务，失败不影响上传结果（测试环境没有仓库根时忽略）。
  if (kind === 'video') {
    try {
      requestRebuild()
    } catch {
      // 重建不可用（如单测被人为禁用仓库根）时不影响上传
    }
  }

  return json({ url: mediaUrlForName(fileName) })
}

/** GET /api/media?group=&q=&page=&limit= → {items,total,page,limit}（管理端）。 */
export function getMedia(context: RouteContext): Response {
  requireAuth(context.request)

  const group = context.url.searchParams.get('group') || null
  const q = context.url.searchParams.get('q') || null
  // 类型筛选（2026-12-15）：可选，非法值按「全部」处理而不是报错 ——
  // 这是浏览用的筛选器，拼错一个词不该让整页 400。
  const rawKind = context.url.searchParams.get('kind')
  const kind =
    rawKind === 'image' || rawKind === 'video' || rawKind === 'document' ? rawKind : null
  const page = queryInt(context.url, 'page', 1, 1, 1_000_000)
  const limit = queryInt(context.url, 'limit', DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE)

  const { rows, total } = listMedia({ group, q, kind, page, limit })
  return json({ items: rows.map(toMedia), total, page, limit })
}

/** PATCH /api/media/:id — {group?,caption?,alt?,original_name?} → 200 Media。 */
export async function patchMedia(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['group', 'caption', 'alt', 'original_name'])
  if (Object.keys(body).length === 0) throw validationError({ body: 'empty' })

  const existing = getMediaById(id)
  if (!existing) throw notFound()

  const patch: MediaPatch = {}
  if ('group' in body) {
    const group = requiredString(body.group, 'group', 1, 100)
    if (!groupExists(group)) throw validationError({ group: 'unknown' })
    patch.group_slug = group
  }
  if ('caption' in body) {
    patch.caption = stringValue(body.caption, { name: 'caption', max: 1000 })
  }
  if ('alt' in body) {
    patch.alt = stringValue(body.alt, { name: 'alt', max: 1000 })
  }
  if ('original_name' in body) {
    patch.original_name = requiredString(body.original_name, 'original_name', 1, 200)
  }

  const row = updateMedia(id, patch)
  if (!row) throw notFound()
  return json(toMedia(row))
}

/**
 * DELETE /api/media/:id — 204；被文章引用时 409 {error:"in_use"}，
 * `?force=1` 时强制执行并删除磁盘文件。
 */
export async function deleteMediaAction(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  const row = getMediaById(id)
  if (!row) throw notFound()

  const force = ['1', 'true', 'yes'].includes(
    (context.url.searchParams.get('force') ?? '').toLowerCase(),
  )
  const references = postsUsingMedia(row.url)
  const themeReferences = themeUsingMedia(row.url)
  if ((references.length > 0 || themeReferences.length > 0) && !force) {
    throw new ApiError(409, 'in_use', { posts: references, theme: themeReferences })
  }

  const fileName = mediaNameFromUrl(row.url)
  if (fileName) {
    try {
      await fs.unlink(path.join(uploadDir, fileName))
    } catch {
      // 文件已不存在：仍删除数据库记录
    }
  }
  deleteMediaRow(id)
  // 强制删除被主题引用的媒体时清掉主题里的引用并触发前台重建，
  // 否则主题配置会留着指向已删除文件的 URL（403/404）。
  if (themeReferences.length > 0) {
    removeThemeMediaReferences(row.url)
    requestRebuild()
  }
  return new Response(null, { status: 204 })
}

// ---------------------------------------------------------------------------
// 分组
// ---------------------------------------------------------------------------

/** GET /api/media/groups → [{slug,name,count,sort}]（含 uncategorized）。 */
export function getMediaGroups(context: RouteContext): Response {
  requireAuth(context.request)
  return json(listGroups())
}

/**
 * GET /api/media/references?urls=<url>&urls=<url>…
 * → `{ [url]: [{id,slug,title}] }`（bead blog-ffh8 3.5：媒体库「引用它的文章」）。
 * 单次最多 200 个 URL，避免整页 48 张图 × 全表 LIKE 的放大查询。
 */
export function getMediaReferences(context: RouteContext): Response {
  requireAuth(context.request)
  const urls = context.url.searchParams.getAll('urls').flatMap((value) => value.split(','))
  const unique = [...new Set(urls.map((value) => value.trim()).filter(Boolean))]
  if (unique.length > 200) throw validationError({ urls: 'too_many' })
  return json(postsUsingMediaBatch(unique))
}

/** POST /api/media/groups — {slug,name?,sort?} → 201。 */
export async function postMediaGroup(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['slug', 'name', 'sort'])

  const rawSlug = requiredString(body.slug, 'slug', 1, 100)
  const slug = slugify(rawSlug)
  if (!slug) throw validationError({ slug: 'invalid' })
  if (slug === UNCATEGORIZED_GROUP) throw validationError({ slug: 'reserved' })
  if (groupExists(slug)) throw validationError({ slug: 'taken' })

  const name = stringValue(body.name, { name: 'name', max: 100 }) ?? rawSlug
  const sort =
    body.sort === undefined || body.sort === null
      ? 0
      : integerValue(body.sort, 'sort', -1_000_000, 1_000_000)

  return json(createGroup({ slug, name, sort }), 201)
}

/** PATCH /api/media/groups/:slug — {name?,sort?} → 200；uncategorized 不可改。 */
export async function patchMediaGroup(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const slug = resolveGroupParam(context.params.slug ?? '')
  if (slug === UNCATEGORIZED_GROUP) throw validationError({ slug: 'reserved' })

  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['name', 'sort'])
  if (Object.keys(body).length === 0) throw validationError({ body: 'empty' })
  if (!getGroup(slug)) throw notFound()

  const patch: { name?: string; sort?: number } = {}
  if ('name' in body) patch.name = requiredString(body.name, 'name', 1, 100)
  if ('sort' in body) patch.sort = integerValue(body.sort, 'sort', -1_000_000, 1_000_000)

  const group = updateGroup(slug, patch)
  if (!group) throw notFound()
  return json(group)
}

/** DELETE /api/media/groups/:slug — 204；组内媒体回落到 uncategorized。 */
export function deleteMediaGroup(context: RouteContext): Response {
  requireAuth(context.request)
  const slug = resolveGroupParam(context.params.slug ?? '')
  if (slug === UNCATEGORIZED_GROUP) throw validationError({ slug: 'reserved' })
  if (!deleteGroup(slug)) throw notFound()
  return new Response(null, { status: 204 })
}
