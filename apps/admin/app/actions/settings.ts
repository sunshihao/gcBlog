import fs from 'node:fs'
import path from 'node:path'

import { requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { uploadDir } from '../db.ts'
import { assertResetAllowed } from '../guards.ts'
import { ApiError, json, readJsonObject, validationError } from '../http.ts'
import { exportAll } from '../repo/export.ts'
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

/** GET /api/export（管理端，全量 dump；`?include=media` 内联上传文件）。 */
export function getExport(context: RouteContext): Response {
  requireAuth(context.request)
  // `?include=media`（也接受 1/true/yes）时把 uploads 文件以 base64 内联。
  const includeMedia = ['1', 'true', 'yes', 'media'].includes(
    (context.url.searchParams.get('include') ?? '').toLowerCase(),
  )
  return json(exportAll({ includeMediaFiles: includeMedia, uploadDir }))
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
  const body = await readJsonObject(context.request)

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
  )

  // `mode` / `confirm` 只是信封字段，落库前剥掉，避免被当成数据。
  const { mode: _mode, confirm: _confirm, ...payload } = body

  const result = await importAll(payload, {
    mode,
    includeMediaFiles: includeMedia,
    writeMediaFile(name, buffer) {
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
    },
  })

  return json(result)
}
