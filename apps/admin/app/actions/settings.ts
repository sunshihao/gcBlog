import fs from 'node:fs'
import path from 'node:path'

import { requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { uploadDir } from '../db.ts'
import { assertResetAllowed } from '../guards.ts'
import { ApiError, json, readJsonObject, validationError } from '../http.ts'
import { exportAll } from '../repo/export.ts'
import { buildArchive } from '../repo/archive.ts'
import { extractArchive } from '../repo/archive-read.ts'
import { importAll, type ImportMode } from '../repo/import.ts'
import { getSettings, saveSettings } from '../repo/settings.ts'

/** GET /api/settings（管理端）。 */
export function getSiteSettings(context: RouteContext): Response {
  requireAuth(context.request)
  return json(getSettings())
}

/** PUT /api/settings（管理端，部分更新）。 */
export async function putSiteSettings(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const body = await readJsonObject(context.request)
  return json(saveSettings(body))
}

/**
 * GET /api/export（管理端，全量 dump）。
 *
 * `?mode=manifest|inline|archive`（bead blog-1tnx）：
 * - `manifest`（默认）：只有元数据，文件靠 rsync
 * - `inline`：≤2 MiB 的文件 base64 内联（`?include=media` 是它的旧别名）
 * - `archive`：tar.gz（manifest.json + files/）
 */
export function getExport(context: RouteContext): Response {
  requireAuth(context.request)
  const rawMode = (context.url.searchParams.get('mode') ?? '').toLowerCase()
  // 旧参数保留：`?include=media` 等价 `mode=inline`。
  const includeMedia = ['1', 'true', 'yes', 'media'].includes(
    (context.url.searchParams.get('include') ?? '').toLowerCase(),
  )

  if (rawMode && !['manifest', 'inline', 'archive'].includes(rawMode)) {
    throw validationError({ mode: 'expected_one_of:manifest|inline|archive' })
  }
  const mode = (rawMode || (includeMedia ? 'inline' : 'manifest')) as
    | 'manifest'
    | 'inline'
    | 'archive'

  if (mode === 'archive') {
    const { buffer } = buildArchive(uploadDir)
    const stamp = new Date()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\..*$/, '')
      .replace('T', '-')
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'content-type': 'application/gzip',
        'content-disposition': `attachment; filename="blog-export-${stamp}.tar.gz"`,
        'content-length': String(buffer.length),
        'cache-control': 'no-store',
      },
    })
  }

  return json(exportAll({ mode, uploadDir }))
}

/**
 * POST /api/import（管理端，SPEC §10，bead blog-7p4）。
 *
 * - 必须显式确认：body `{confirm:true}` 或 query `?confirm=1`，否则 400 confirm_required。
 * - 模式：`merge`（默认）或 `replace`；replace 还要服务端开启 ADMIN_ALLOW_RESET=1，
 *   否则 403 reset_disabled（复用 theme reset 的守卫）。
 * - 导入前自动整库快照（preOpSnapshot('import')），事务内写入，失败整体回滚。
 * - 响应为各类计数 `{posts:{created,updated}, tags, categories, media, comments,
 *   guestbook, settings, theme:{updated,skipped}, replaced, snapshot}`。
 */
export async function postImport(context: RouteContext): Promise<Response> {
  requireAuth(context.request)

  // 请求体可能是 JSON，也可能是 tar.gz（archive 档导出的产物）。
  // 先读字节再分派，避免 readJsonObject 把二进制流吃掉。
  const raw = Buffer.from(await context.request.arrayBuffer())
  const archive = extractArchive(raw)

  let body: Record<string, unknown>
  let archiveFiles: Array<{ name: string; data: Buffer }> = []
  if (archive) {
    body = archive.manifest
    archiveFiles = archive.files
  } else {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new ApiError(400, 'invalid_json')
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ApiError(400, 'invalid_body')
    }
    body = parsed as Record<string, unknown>
  }

  const queryConfirm = context.url.searchParams.get('confirm')
  const confirmed =
    body.confirm === true || queryConfirm === '1' || queryConfirm?.toLowerCase() === 'true'
  if (!confirmed) throw new ApiError(400, 'confirm_required')

  const rawMode = body.mode ?? 'merge'
  if (rawMode !== 'merge' && rawMode !== 'replace') {
    throw validationError({ mode: 'expected_one_of:merge|replace' })
  }
  const mode = rawMode as ImportMode

  if (mode === 'replace') assertResetAllowed('POST /api/import (replace)')

  const includeMedia = ['1', 'true', 'yes', 'media'].includes(
    (context.url.searchParams.get('include') ?? '').toLowerCase(),
  ) || archiveFiles.length > 0

  // `mode` / `confirm` 只是信封字段，落库前剥掉，避免被当成数据。
  const { mode: _mode, confirm: _confirm, ...payload } = body

  const writeMediaFile = (name: string, buffer: Buffer): void => {
    // 只接受清洗后的纯文件名：防路径穿越。
    const safe = path.basename(name)
    if (safe !== name || safe.startsWith('.')) {
      throw validationError({ 'media.files': 'invalid_name' })
    }
    fs.mkdirSync(uploadDir, { recursive: true })
    const target = path.join(uploadDir, safe)
    // 已存在且内容相同就跳过；只读文件（历史遗留 444）先补写权限，
    // 否则导入会因 EACCES 整体失败——2026-12-09 实测踩到。
    if (fs.existsSync(target)) {
      const existing = fs.readFileSync(target)
      if (existing.length === buffer.length && existing.equals(buffer)) return
      try {
        fs.chmodSync(target, 0o644)
      } catch {
        // 权限补不上就让下面的 write 报出真实原因
      }
    }
    fs.writeFileSync(target, buffer)
  }

  // archive 档：先把 files/ 落盘，再走元数据导入，这样导入结束图片就能访问。
  let archiveWritten = 0
  for (const file of archiveFiles) {
    writeMediaFile(file.name, file.data)
    archiveWritten += 1
  }

  const result = await importAll(payload, {
    mode,
    includeMediaFiles: includeMedia,
    writeMediaFile,
  })

  return json(
    archiveWritten > 0
      ? { ...result, archive: { files_written: archiveWritten } }
      : result,
  )
}
