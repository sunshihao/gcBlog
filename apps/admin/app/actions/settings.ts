import fs from 'node:fs'
import path from 'node:path'

import { requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { uploadDir } from '../db.ts'
import { assertResetAllowed } from '../guards.ts'
import { ApiError, json, readJsonObject, validationError } from '../http.ts'
import { exportAll } from '../repo/export.ts'
import { buildArchive } from '../repo/archive.ts'
import { extractArchive, looksZip } from '../repo/archive-read.ts'
import { importAll, previewImport, type ImportMode } from '../repo/import.ts'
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

  // extractArchive 抛的错分两类：归档结构不对（缺 manifest）和 zip 安全问题
  // （路径穿越 / 压缩炸弹）。都必须是 400，不能漏成 500 —— 2026-12-10 实测
  // zip-slip 载荷原本返回 {"error":"internal"}。
  let archive: ReturnType<typeof extractArchive>
  try {
    archive = extractArchive(raw)
  } catch (cause) {
    throw new ApiError(400, 'invalid_archive', {
      message: (cause as Error).message,
      hint: '归档必须是本站导出的 .tar.gz / .tar / 兼容结构的 .zip，且根目录含 manifest.json。',
    })
  }

  let body: Record<string, unknown>
  let archiveFiles: Array<{ name: string; data: Buffer }> = []
  if (archive) {
    body = archive.manifest
    archiveFiles = archive.files
  } else {
    // 明确区分「格式不支持」和「文件坏了」。原先 zip 会掉到 JSON.parse，
    // 报 invalid_json —— 会让人以为导出文件损坏，实际是根本没实现。
    if (looksZip(raw)) {
      throw new ApiError(400, 'unsupported_zip', {
        message: '这个 zip 没能解压。可能已损坏，或里面缺少 manifest.json。',
        hint: '本站导出档是 .tar.gz；若你用其它工具重新打包过 zip，请保留根目录的 manifest.json 与 files/ 结构。',
        accepted: ['application/gzip (.tar.gz)', 'application/x-tar (.tar)', 'application/zip (.zip)', 'application/json'],
      })
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new ApiError(400, 'invalid_json', {
        message: '文件既不是 tar.gz / tar / zip 归档，也不是合法的 JSON。',
        hint: '请确认上传的是本站导出的 archive 文件，或 manifest / inline 档的 .json。',
        accepted: ['application/gzip (.tar.gz)', 'application/x-tar (.tar)', 'application/zip (.zip)', 'application/json'],
      })
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ApiError(400, 'invalid_body')
    }
    body = parsed as Record<string, unknown>
  }

  // mode 也可能放在 query 上：用归档（tar.gz/zip）导入时，manifest.json 里
  // 通常不带 mode，只能靠 URL 指定。2026-12-10 实测：只传 ?confirm=REPLACE_ALL
  // 不带 ?mode=restore 时，mode 会落到默认 merge 而被 confirm 校验拦住。
  const queryMode = context.url.searchParams.get('mode')
  const rawMode = body.mode ?? queryMode ?? 'merge'
  if (rawMode !== 'merge' && rawMode !== 'replace' && rawMode !== 'restore') {
    throw validationError({ mode: 'expected_one_of:merge|replace|restore' })
  }
  const mode = rawMode as ImportMode

  const queryConfirm = context.url.searchParams.get('confirm')

  // restore 是「全库替换」：归档里没有的记录一律删除。它比 replace 更彻底
  // （replace 仍会保留 uncategorized、并可能留下新表的老数据），因此要求
  // 精确口令 `confirm: "REPLACE_ALL"`，只给 `true` 不能触发。
  if (mode === 'restore') {
    const phrase = body.confirm
    const okPhrase = phrase === 'REPLACE_ALL' || queryConfirm === 'REPLACE_ALL'
    if (!okPhrase) {
      throw new ApiError(400, 'confirm_phrase_required', {
        message: '全库替换需要精确确认口令。',
        hint: '把 body.confirm 设为字符串 "REPLACE_ALL"（或 query ?confirm=REPLACE_ALL）。仅传 confirm:true 不够。',
        expected: 'REPLACE_ALL',
      })
    }
  } else {
    const confirmed =
      body.confirm === true || queryConfirm === '1' || queryConfirm?.toLowerCase() === 'true'
    if (!confirmed) throw new ApiError(400, 'confirm_required')
  }

  // restore 与 replace 走同一道环境守卫（ADMIN_ALLOW_RESET=1）
  if (mode === 'replace' || mode === 'restore') {
    assertResetAllowed(`POST /api/import (${mode})`)
  }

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

  // dryRun：完整走一遍「能不能导」的检查（格式、manifest、体积、权限），
  // 但不写库、不落盘，返回将发生的变更计数。没人敢盲点全库替换，
  // 这个开关是 restore 的前置动作。
  const dryRun = ['1', 'true', 'yes'].includes(
    (context.url.searchParams.get('dryRun') ?? '').toLowerCase(),
  )
  if (dryRun) {
    const stats = await previewImport(payload, { mode })
    return json({
      dryRun: true,
      mode,
      willDelete: stats.willDelete,
      willCreate: stats.willCreate,
      willUpdate: stats.willUpdate,
      archiveFiles: archiveFiles.length,
      snapshot: null,
    })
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
