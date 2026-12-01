import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import { requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { uploadDir } from '../db.ts'
import { json, validationError } from '../http.ts'

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

const EXT_ALIASES: Record<string, { ext: string; mime: string }> = {
  png: { ext: 'png', mime: 'image/png' },
  jpg: { ext: 'jpg', mime: 'image/jpeg' },
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  webp: { ext: 'webp', mime: 'image/webp' },
  gif: { ext: 'gif', mime: 'image/gif' },
}

/** POST /api/media（multipart file，png/jpg/webp/gif ≤5MB）。 */
export async function postMedia(context: RouteContext): Promise<Response> {
  requireAuth(context.request)

  const declaredLength = Number(context.request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > MAX_UPLOAD_BYTES + 1024 * 1024) {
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
  if (file.size > MAX_UPLOAD_BYTES) throw validationError({ file: 'too_large' })

  const mime = (file.type || '').toLowerCase()
  let ext = EXT_BY_MIME[mime]
  if (!ext) {
    const originalExt = path.extname(file.name || '').replace('.', '').toLowerCase()
    ext = EXT_ALIASES[originalExt]?.ext
  }
  if (!ext) {
    throw validationError({ file: 'unsupported_type:png|jpg|webp|gif' })
  }

  const name = `${Date.now().toString(36)}-${randomBytes(8).toString('hex')}.${ext}`
  await fs.mkdir(uploadDir, { recursive: true })
  const buffer = Buffer.from(await file.arrayBuffer())
  await fs.writeFile(path.join(uploadDir, name), buffer)

  return json({ url: `/uploads/${name}` })
}

interface MediaItem {
  url: string
  name: string
  size: number
  uploaded_at: string
}

/** GET /api/media（管理端：媒体库列表，便于 /media 页面预览）。 */
export async function getMedia(context: RouteContext): Promise<Response> {
  requireAuth(context.request)

  let entries: import('node:fs').Dirent[] = []
  try {
    entries = await fs.readdir(uploadDir, { withFileTypes: true })
  } catch {
    entries = []
  }

  const items: MediaItem[] = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    if (entry.name.startsWith('.')) continue
    try {
      const stat = await fs.stat(path.join(uploadDir, entry.name))
      items.push({
        url: `/uploads/${encodeURIComponent(entry.name)}`,
        name: entry.name,
        size: stat.size,
        uploaded_at: new Date(stat.mtimeMs).toISOString(),
      })
    } catch {
      // 文件在上传/删除竞争中被移除，忽略
    }
  }

  items.sort((a, b) => (a.uploaded_at < b.uploaded_at ? 1 : -1))
  return json(items)
}
