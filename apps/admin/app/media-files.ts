/**
 * 媒体文件工具：扩展名/MIME、图片尺寸探测、sha256、URL 与文件名转换。
 *
 * 纯 Node 实现，不依赖数据库或框架；actions、import 脚本与 db 回填共用。
 * 支持的图片类型以 SPEC §4.1 为准：png jpg jpeg webp gif ico svg。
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

export function isImageExt(ext: string): ext is ImageExt {
  return (ALLOWED_IMAGE_EXTS as readonly string[]).includes(ext)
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
  const base = path.basename(input || '').replace(URL_UNSAFE, '-').replace(/^\.+/, '')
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
