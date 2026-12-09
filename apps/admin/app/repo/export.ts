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
    /** 仅 `?include=media` 时出现。 */
    files?: ExportMediaFile[]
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
  /** 把 uploads 文件以 base64 内联到 `media.files`。 */
  includeMediaFiles?: boolean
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

/** 把已登记且在磁盘上存在的上传文件转成 base64 条目。 */
function inlineMediaFiles(uploadDir: string): ExportMediaFile[] {
  const rows = getDb().prepare('SELECT url, mime FROM media ORDER BY id').all() as Array<{
    url: string
    mime: string
  }>
  const files: ExportMediaFile[] = []
  for (const row of rows) {
    const name = mediaNameFromUrl(row.url)
    if (!name) continue
    const filePath = path.join(uploadDir, name)
    let buffer: Buffer
    try {
      const stat = fs.statSync(filePath)
      if (!stat.isFile()) continue
      buffer = fs.readFileSync(filePath)
    } catch {
      continue // 只在库里、磁盘上已丢失的文件跳过（导出元数据仍保留在 items）
    }
    files.push({
      url: row.url,
      name,
      mime: row.mime || mimeForImageExt(path.extname(name).slice(1).toLowerCase()) || 'application/octet-stream',
      bytes: buffer.length,
      base64: buffer.toString('base64'),
    })
  }
  return files
}

/** GET /api/export：全量 dump（SPEC §10）。 */
export function exportAll(options: ExportOptions = {}): ExportDump {
  const db = getDb()
  const theme = getThemePayload()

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

  if (options.includeMediaFiles) {
    const uploadDir = options.uploadDir
    if (uploadDir) dump.media.files = inlineMediaFiles(uploadDir)
  }

  return dump
}
