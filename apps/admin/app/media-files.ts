/**
 * 媒体文件工具：扩展名/MIME、图片尺寸探测、sha256、URL 与文件名转换。
 *
 * 纯 Node 实现，不依赖数据库或框架；actions、import 脚本与 db 回填共用。
 *
 * 2026-12-15：从「只收图片」扩展到图片 / 视频 / 文档三类。
 * 图片沿用 SPEC §4.1 那七种；视频与文档按常见需要挑，不做无限扩张 ——
 * 每多一种格式就多一份「浏览器能不能放、服务器会不会当脚本执行」的心智负担。
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

export const ALLOWED_IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'svg'] as const
export type ImageExt = (typeof ALLOWED_IMAGE_EXTS)[number]

const MIME_BY_EXT: Record<ImageExt, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
}

const EXT_BY_MIME: Record<string, ImageExt> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/ico': 'ico',
  'image/svg+xml': 'svg',
}

/** 视频：只收浏览器原生能播的容器，避免「上传了但打不开」。 */
export const ALLOWED_VIDEO_EXTS = ['mp4', 'webm', 'ogv', 'mov'] as const
/** 文档：办公三件套 + 纯文本类。 */
export const ALLOWED_DOC_EXTS = [
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'txt',
  'md',
  'csv',
  'zip',
] as const

export type VideoExt = (typeof ALLOWED_VIDEO_EXTS)[number]
export type DocExt = (typeof ALLOWED_DOC_EXTS)[number]
export type MediaKind = 'image' | 'video' | 'document'
export type MediaExt = ImageExt | VideoExt | DocExt

/** 视频/文档的 MIME。图片的仍在 MIME_BY_EXT 里。 */
const MIME_BY_MEDIA_EXT: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mov: 'video/quicktime',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  zip: 'application/zip',
}

/** MIME → 规范扩展名（浏览器有时给的 MIME 很怪，补一层兜底）。 */
const EXT_BY_MEDIA_MIME: Record<string, MediaExt> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/ogg': 'ogv',
  'video/quicktime': 'mov',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/x-markdown': 'md',
  'text/csv': 'csv',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
}

export function isImageExt(ext: string): ext is ImageExt {
  return (ALLOWED_IMAGE_EXTS as readonly string[]).includes(ext)
}

export function isVideoExt(ext: string): ext is VideoExt {
  return (ALLOWED_VIDEO_EXTS as readonly string[]).includes(ext)
}

export function isDocExt(ext: string): ext is DocExt {
  return (ALLOWED_DOC_EXTS as readonly string[]).includes(ext)
}

/** 归类；不认识的扩展名返回 null。 */
export function mediaKindOf(ext: string): MediaKind | null {
  if (isImageExt(ext)) return 'image'
  if (isVideoExt(ext)) return 'video'
  if (isDocExt(ext)) return 'document'
  return null
}

/** 任意受支持扩展名的 MIME。 */
export function mimeForExt(ext: string): string | null {
  const lower = ext.toLowerCase()
  if (isImageExt(lower)) return MIME_BY_EXT[lower]
  return MIME_BY_MEDIA_EXT[lower] ?? null
}

/**
 * 从文件名或 MIME 推断受支持的扩展名（图片/视频/文档通用）。
 *
 * 先看文件名：浏览器给的 `file.type` 在 .md / .mov 这类上并不可靠，
 * 文件名才是用户真实的意图。文件名认不出再退回 MIME。
 */
export function mediaExtFor(fileName: string, mime: string): MediaExt | null {
  const fromName = path.extname(fileName || '').replace('.', '').toLowerCase()
  if (mediaKindOf(fromName)) return fromName as MediaExt
  const fromMime = EXT_BY_MEDIA_MIME[(mime || '').toLowerCase()]
  if (fromMime) return fromMime
  return EXT_BY_MIME[(mime || '').toLowerCase()] ?? null
}

/** 所有受支持扩展名，用于给用户看的提示和报错。 */
export function supportedExtList(): string {
  return [...ALLOWED_IMAGE_EXTS, ...ALLOWED_VIDEO_EXTS, ...ALLOWED_DOC_EXTS].join('|')
}

export function mimeForImageExt(ext: string): string | null {
  return isImageExt(ext) ? MIME_BY_EXT[ext] : null
}

/** 从文件名或 MIME 推断规范扩展名；不支持时返回 null。 */
export function imageExtFor(fileName: string, mime: string): ImageExt | null {
  const fromName = path.extname(fileName || '').replace('.', '').toLowerCase()
  if (isImageExt(fromName)) return fromName
  return EXT_BY_MIME[(mime || '').toLowerCase()] ?? null
}

export function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

/** 媒体 URL 统一使用百分号编码的文件名，例如 `/uploads/cover%202024.png`。 */
export function mediaUrlForName(fileName: string): string {
  return `/uploads/${encodeURIComponent(fileName)}`
}

/** 从 `/uploads/<file>` 还原文件名；不是媒体 URL 时返回 null。 */
export function mediaNameFromUrl(url: string): string | null {
  const prefix = '/uploads/'
  if (typeof url !== 'string' || !url.startsWith(prefix)) return null
  const raw = url.slice(prefix.length)
  if (!raw || raw.includes('/') || raw.includes('\\')) return null
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

const URL_UNSAFE = /[\u0000-\u001f\u007f/\\:*?"<>|]/g

/** 清洗上传文件名：去掉路径与控制字符，保留 Unicode 字符。 */
export function sanitizeFileName(input: string): string {
  const base = path
    .basename(input || '')
    .replace(URL_UNSAFE, '-')
    // 连续点折叠成一个（2026-12-15）：AI 出图工具常生成
    // `...tone....mp4` 这种名字，多个点既难看也容易撞上
    // 路径校验的边界情况
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+/, '')
  const trimmed = base.replace(/[. ]+$/g, '').trim()
  if (!trimmed) return 'file'
  if (trimmed.length <= 150) return trimmed
  const ext = path.extname(trimmed)
  return trimmed.slice(0, Math.max(1, 150 - ext.length)) + ext
}

/** 在目标目录里找一个不冲突的文件名（`name-2.ext`、`name-3.ext`…）。 */
export async function uniqueFileName(dir: string, desired: string): Promise<string> {
  const ext = path.extname(desired)
  const base = path.basename(desired, ext)
  let candidate = desired
  let suffix = 2
  for (;;) {
    try {
      await fs.access(path.join(dir, candidate))
      candidate = `${base}-${suffix}${ext}`
      suffix += 1
    } catch {
      return candidate
    }
  }
}

export function isHiddenFileName(name: string): boolean {
  return name.startsWith('.')
}

// ---------------------------------------------------------------------------
// 图片尺寸探测（无第三方依赖）
// ---------------------------------------------------------------------------

export interface ImageSize {
  width: number
  height: number
}

export function imageSize(buffer: Buffer, extHint?: string): ImageSize | null {
  try {
    const byMagic = detectByMagic(buffer)
    if (byMagic) return byMagic
    if (extHint === 'svg' || buffer.subarray(0, 512).toString('utf8').includes('<svg')) {
      return svgSize(buffer)
    }
  } catch {
    // 损坏或不完整的文件：尺寸未知即可
  }
  return null
}

function detectByMagic(buf: Buffer): ImageSize | null {
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return validSize(buf.readUInt32BE(16), buf.readUInt32BE(20))
  }
  if (
    buf.length >= 10 &&
    (buf.subarray(0, 6).toString('ascii') === 'GIF87a' ||
      buf.subarray(0, 6).toString('ascii') === 'GIF89a')
  ) {
    return validSize(buf.readUInt16LE(6), buf.readUInt16LE(8))
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) return jpegSize(buf)
  if (buf.length >= 30 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return webpSize(buf)
  }
  if (buf.length >= 8 && buf.readUInt16LE(2) === 1) {
    const width = buf[6] === 0 ? 256 : buf[6]
    const height = buf[7] === 0 ? 256 : buf[7]
    return validSize(width, height)
  }
  return null
}

function validSize(width: number, height: number): ImageSize | null {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null
  if (width <= 0 || height <= 0 || width > 100_000 || height > 100_000) return null
  return { width, height }
}

function jpegSize(buf: Buffer): ImageSize | null {
  let offset = 2
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1
      continue
    }
    let marker = buf[offset + 1]
    while (marker === 0xff && offset + 2 < buf.length) {
      offset += 1
      marker = buf[offset + 1]
    }
    if (marker === 0xd8 || marker === 0xd9) {
      offset += 2
      continue
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (offset + 9 >= buf.length) return null
      return validSize(buf.readUInt16BE(offset + 7), buf.readUInt16BE(offset + 5))
    }
    const length = buf.readUInt16BE(offset + 2)
    if (length < 2) return null
    offset += 2 + length
  }
  return null
}

function webpSize(buf: Buffer): ImageSize | null {
  const chunk = buf.subarray(12, 16).toString('ascii')
  if (chunk === 'VP8X' && buf.length >= 30) {
    return validSize(1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3))
  }
  if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
    const bits = buf.readUInt32LE(21)
    return validSize(1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff))
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    return validSize(buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff)
  }
  return null
}

function svgSize(buf: Buffer): ImageSize | null {
  const text = buf.toString('utf8', 0, Math.min(buf.length, 64 * 1024))
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0]
  if (!tag) return null

  const attr = (name: string): number | null => {
    const match = new RegExp(`${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tag)
    if (!match) return null
    const value = Number.parseFloat(match[1])
    return Number.isFinite(value) && value > 0 ? value : null
  }

  const width = attr('width')
  const height = attr('height')
  if (width && height) return validSize(Math.round(width), Math.round(height))

  const viewBox = /viewBox\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number)
    if (parts.length === 4 && parts.every(Number.isFinite)) {
      return validSize(Math.round(parts[2]), Math.round(parts[3]))
    }
  }
  return null
}
