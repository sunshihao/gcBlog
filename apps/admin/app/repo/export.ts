import fs from 'node:fs'
import path from 'node:path'

import { getDb } from '../db.ts'
import { mediaNameFromUrl, mimeForImageExt } from '../media-files.ts'
import { getThemePayload } from './theme.ts'

/**
 * 全量导出（SPEC §10，bead blog-7p4）。
 *
 * `posts` / `tags` / `post_tags` / `comments` 保持 v1 的 `SELECT *` 形状不变
 * （现有测试与前端依赖）；在其上增加主题、分类、媒体（含分组）、留言板、
 * 站点设置与站点元信息，供「备份与恢复」整站迁移。
 *
 * `?include=media` 时把 uploads 文件以 base64 内联到 `media.files`（体积大，
 * 默认只导元数据；文件恢复推荐 rsync，见 docs/admin/README.md）。
 */

/** 导出格式版本；导入端拒绝更高版本。 */
export const EXPORT_SCHEMA_VERSION = 1
/** 写入 `site.software` 的软件标识。 */
export const EXPORT_SOFTWARE = 'gascity-blog@0.1.0'

export interface ExportMediaFile {
  url: string
  name: string
  mime: string
  bytes: number
  base64: string
}

/** 没进 `files` 的条目，说明原因，导入端据此提示「文件需另行同步」。 */
export interface ExportMediaOmitted {
  url: string
  name: string
  mime: string
  bytes: number
  sha256: string | null
  reason: 'too_large' | 'not_included' | 'name_too_long' | 'missing_on_disk'
}

/**
 * 三档导出（bead blog-1tnx）：
 * - `manifest`：只有元数据，文件靠 rsync（最小，推荐换机）
 * - `inline`：≤2 MiB 的文件 base64 内联（纯图片站够用）
 * - `archive`：tar.gz，manifest.json + files/（自带文件，能装视频）
 */
export type ExportMode = 'manifest' | 'inline' | 'archive'

/** inline 档内联上限：2 MiB。超过的进 `omitted`。 */
export const INLINE_LIMIT_BYTES = 2 * 1024 * 1024

export interface ExportDump {
  posts: unknown[]
  tags: unknown[]
  post_tags: unknown[]
  comments: unknown[]
  theme: { version: number; values: Record<string, unknown> }
  categories: unknown[]
  media: {
    items: unknown[]
    groups: unknown[]
    /** 仅 `inline` 时出现（≤ INLINE_LIMIT_BYTES 的文件）。 */
    files?: ExportMediaFile[]
    /** 没有内联的文件及原因；`manifest` 档列出全部。 */
    omitted?: ExportMediaOmitted[]
    mode?: ExportMode
    limit_bytes?: number
  }
  guestbook: unknown[]
  settings: Record<string, unknown>
  site: {
    schema: number
    exported_at: string
    software: string
  }
}

export interface ExportOptions {
  /** 把 uploads 文件以 base64 内联到 `media.files`（等价于 `mode:'inline'`，保留兼容）。 */
  includeMediaFiles?: boolean
  /** 三档模式；缺省按 `includeMediaFiles` 推断。 */
  mode?: ExportMode
  /** 上传目录（缺省取 db.ts 的 uploadDir）。 */
  uploadDir?: string
}

/** 站点设置：只导出非保留键（`_` 前缀，如主题版本号），解析 JSON 值。 */
function exportSettings(): Record<string, unknown> {
  const rows = getDb().prepare('SELECT key, value FROM settings ORDER BY key').all() as Array<{
    key: string
    value: string
  }>
  const settings: Record<string, unknown> = {}
  for (const row of rows) {
    if (row.key.startsWith('_')) continue
    try {
      settings[row.key] = JSON.parse(row.value)
    } catch {
      settings[row.key] = row.value
    }
  }
  return settings
}

/** 把已登记且在磁盘上存在的上传文件转成 base64 条目（仅 ≤ limit 的）。 */
function inlineMediaFiles(
  uploadDir: string,
  limit: number,
  omitted: ExportMediaOmitted[],
): ExportMediaFile[] {
  const rows = getDb()
    .prepare('SELECT url, mime, bytes, sha256 FROM media ORDER BY id')
    .all() as Array<{ url: string; mime: string; bytes: number; sha256: string | null }>
  const files: ExportMediaFile[] = []
  for (const row of rows) {
    const name = mediaNameFromUrl(row.url)
    if (!name) continue
    const mime =
      row.mime ||
      mimeForImageExt(path.extname(name).slice(1).toLowerCase()) ||
      'application/octet-stream'
    const filePath = path.join(uploadDir, name)
    let buffer: Buffer
    try {
      const stat = fs.statSync(filePath)
      if (!stat.isFile()) continue
      if (stat.size > limit) {
        omitted.push({
          url: row.url,
          name,
          mime,
          bytes: stat.size,
          sha256: row.sha256,
          reason: 'too_large',
        })
        continue
      }
      buffer = fs.readFileSync(filePath)
    } catch {
      // 只在库里、磁盘上已丢失的文件跳过（元数据仍保留在 items）
      continue
    }
    files.push({ url: row.url, name, mime, bytes: buffer.length, base64: buffer.toString('base64') })
  }
  return files
}

/** 磁盘上的文件清单（archive 档用；不读内容，只要路径与大小）。 */
export interface ExportFileEntry {
  url: string
  name: string
  mime: string
  bytes: number
  sha256: string | null
  path: string
}

/** 列出所有「库里登记 + 磁盘存在」的文件，供 archive 档打包。 */
export function listMediaFileEntries(
  uploadDir: string,
  omitted: ExportMediaOmitted[] = [],
): ExportFileEntry[] {
  const rows = getDb()
    .prepare('SELECT url, mime, sha256 FROM media ORDER BY id')
    .all() as Array<{ url: string; mime: string; sha256: string | null }>
  const entries: ExportFileEntry[] = []
  for (const row of rows) {
    const name = mediaNameFromUrl(row.url)
    if (!name) continue
    const mime =
      row.mime ||
      mimeForImageExt(path.extname(name).slice(1).toLowerCase()) ||
      'application/octet-stream'
    const filePath = path.join(uploadDir, name)
    let size: number
    try {
      const stat = fs.statSync(filePath)
      if (!stat.isFile()) continue
      size = stat.size
    } catch {
      omitted.push({
        url: row.url,
        name,
        mime,
        bytes: 0,
        sha256: row.sha256,
        reason: 'missing_on_disk',
      })
      continue
    }
    entries.push({ url: row.url, name, mime, bytes: size, sha256: row.sha256, path: filePath })
  }
  return entries
}

/** GET /api/export：全量 dump（SPEC §10）。 */
export function exportAll(options: ExportOptions = {}): ExportDump {
  const db = getDb()
  const theme = getThemePayload()
  const mode: ExportMode = options.mode ?? (options.includeMediaFiles ? 'inline' : 'manifest')
  const uploadDir = options.uploadDir

  const dump: ExportDump = {
    posts: db.prepare('SELECT * FROM posts ORDER BY id').all(),
    tags: db.prepare('SELECT * FROM tags ORDER BY id').all(),
    post_tags: db.prepare('SELECT * FROM post_tags ORDER BY post_id, tag_id').all(),
    comments: db.prepare('SELECT * FROM comments ORDER BY id').all(),
    theme: { version: theme.version, values: { ...theme.values } },
    categories: db.prepare('SELECT * FROM categories ORDER BY id').all(),
    media: {
      items: db.prepare('SELECT * FROM media ORDER BY id').all(),
      groups: db.prepare('SELECT * FROM media_groups ORDER BY id').all(),
    },
    guestbook: db.prepare('SELECT * FROM guestbook ORDER BY id').all(),
    settings: exportSettings(),
    site: {
      schema: EXPORT_SCHEMA_VERSION,
      exported_at: new Date().toISOString(),
      software: EXPORT_SOFTWARE,
    },
  }

  const omitted: ExportMediaOmitted[] = []
  dump.media.files = []

  if (mode === 'inline' && uploadDir) {
    dump.media.files = inlineMediaFiles(uploadDir, INLINE_LIMIT_BYTES, omitted)
    dump.media.limit_bytes = INLINE_LIMIT_BYTES
  } else if (uploadDir) {
    // manifest / archive：不内联，但把「有哪些文件」如实列进 omitted 以便核对
    const entries = listMediaFileEntries(uploadDir, omitted)
    for (const entry of entries) {
      omitted.push({
        url: entry.url,
        name: entry.name,
        mime: entry.mime,
        bytes: entry.bytes,
        sha256: entry.sha256,
        reason: 'not_included',
      })
    }
  }

  dump.media.omitted = omitted
  dump.media.mode = mode
  return dump
}
