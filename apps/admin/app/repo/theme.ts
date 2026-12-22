import fs from 'node:fs'
import path from 'node:path'

import { dbPath, getDb, nowIso } from '../db.ts'
import { validationError } from '../http.ts'
import { preOpSnapshot } from '../snapshots.ts'
import {
  THEME_FIELDS,
  THEME_FIELD_BY_KEY,
  THEME_GROUPS,
  themeDefaults,
  validateThemeValue,
  type ThemeField,
  type ThemeValue,
} from '../theme/schema.ts'
import {
  sidebarWidgetStatuses,
  sidebarWidgetWarnings,
  type SidebarWidgetId,
  type SidebarWidgetStatus,
} from './widget-status.ts'

/**
 * 主题配置读写（SPEC §6）。
 *
 * - `theme_config` 只存被改过的键；GET 时在 `themeDefaults()` 上合并。
 * - `version` 为 revision 计数（首次为 1，每次成功保存/重置 +1），
 *   存放在 `settings` 的保留键 `_theme_version`（settings API 会忽略 `_` 前缀）。
 */

const THEME_VERSION_SETTING = '_theme_version'
const INITIAL_VERSION = 1

export interface ThemePayload {
  version: number
  values: Record<string, ThemeValue>
  updated_at: string | null
  /** 侧栏部件是否「有东西可展示」，供管理端渲染状态点（blog-z4u）。 */
  widget_status: Record<SidebarWidgetId, SidebarWidgetStatus>
}

export interface SaveThemeResult {
  updated: number
  /** 保存后仍会被前台跳过的显式侧栏部件；没有问题时省略该字段。 */
  warnings?: string[]
}

interface ThemeRow {
  key: string
  value: string
  updated_at: string
}

function readThemeVersion(): number {
  const row = getDb()
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get(THEME_VERSION_SETTING) as { value: string } | undefined
  if (!row) return INITIAL_VERSION
  try {
    const parsed = JSON.parse(row.value) as unknown
    return typeof parsed === 'number' && Number.isInteger(parsed) && parsed > 0
      ? parsed
      : INITIAL_VERSION
  } catch {
    return INITIAL_VERSION
  }
}

function bumpThemeVersion(): void {
  const next = readThemeVersion() + 1
  getDb()
    .prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    )
    .run(THEME_VERSION_SETTING, JSON.stringify(next))
}

/** 读取 `theme_config` 并在 schema 默认值上合并（不含 widget_status）。 */
function mergedTheme(): { values: Record<string, ThemeValue>; updatedAt: string | null } {
  const rows = getDb()
    .prepare('SELECT key, value, updated_at FROM theme_config')
    .all() as ThemeRow[]

  const values = themeDefaults()
  let updatedAt: string | null = null

  for (const row of rows) {
    const field = THEME_FIELD_BY_KEY.get(row.key)
    if (!field) continue
    if (updatedAt === null || row.updated_at > updatedAt) updatedAt = row.updated_at
    try {
      const result = validateThemeValue(field, JSON.parse(row.value) as unknown)
      if (result.ok) values[row.key] = result.value
    } catch {
      // 损坏或过期的行回退到默认值
    }
  }

  return { values, updatedAt }
}

/** GET /api/theme：合并默认值后的完整配置 + 侧栏部件状态。 */
function mediaUrlVariants(url: string): Set<string> {
  const variants = new Set<string>([url])
  try {
    const decoded = decodeURIComponent(url)
    variants.add(decoded)
    variants.add(encodeURI(decoded))
  } catch {
    // 非法编码：只按原样比较
  }
  return variants
}

export interface ThemeMediaReference {
  key: string
  label: string
  group: string
}

function themeMediaFieldsMatching(url: string): ThemeField[] {
  const variants = mediaUrlVariants(url)
  const rows = getDb()
    .prepare('SELECT key, value FROM theme_config')
    .all() as Array<{ key: string; value: string }>
  const matched: ThemeField[] = []
  for (const row of rows) {
    const field = THEME_FIELD_BY_KEY.get(row.key)
    if (!field) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(row.value)
    } catch {
      continue
    }
    if (typeof parsed === 'string' && variants.has(parsed)) matched.push(field)
  }
  return matched
}

/**
 * 哪些主题设置字段引用了这个媒体 URL（2026-12-22）。
 * 主题与文章一样保存的是 URL 字符串，媒体库删除/改名不会自动改主题配置；
 * 删除媒体时用这个检查给出 in_use，避免把主题里的封面/Logo/头像变成 404。
 */
export function themeUsingMedia(url: string): ThemeMediaReference[] {
  return themeMediaFieldsMatching(url).map((field) => ({
    key: field.key,
    label: field.label,
    group:
      THEME_GROUPS.find((group) => group.fields.some((item) => item.key === field.key))
        ?.label ?? '',
  }))
}

/** 强制删除被主题引用的媒体后，把这些主题字段恢复默认（清空引用）并 bump 版本。 */
export function removeThemeMediaReferences(url: string): ThemeMediaReference[] {
  const fields = themeMediaFieldsMatching(url)
  if (fields.length === 0) return []
  const db = getDb()
  const remove = db.prepare('DELETE FROM theme_config WHERE key = ?')
  db.transaction(() => {
    for (const field of fields) remove.run(field.key)
    bumpThemeVersion()
  })()
  return fields.map((field) => ({
    key: field.key,
    label: field.label,
    group:
      THEME_GROUPS.find((group) => group.fields.some((item) => item.key === field.key))
        ?.label ?? '',
  }))
}

export function getThemePayload(): ThemePayload {
  const { values, updatedAt } = mergedTheme()
  return {
    version: readThemeVersion(),
    values,
    updated_at: updatedAt,
    widget_status: sidebarWidgetStatuses(values),
  }
}

function sameValue(a: ThemeValue, b: ThemeValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * 跨字段提示（SPEC §6.9.7）：cursor_preset=custom 但没有光标图时只保存并给出
 * warning，不阻断保存——前台会自动回退系统指针。
 */
function cursorWarnings(values: Record<string, ThemeValue>): string[] {
  if (values.cursor_preset !== 'custom') return []
  if (String(values.cursor_image ?? '').trim() !== '') return []
  return ['「鼠标样式」选择了「自定义上传」，但没有上传光标图；前台会回退系统指针']
}

/**
 * 对比度提示（SPEC §6.10）：主、副图案透明度同时 > 70 时图案层叠得较密，
 * 暗色主题下可能压低正文对比度；只提醒不阻断。
 */
function textureWarnings(values: Record<string, ThemeValue>): string[] {
  const main = Number(values.bg_pattern_opacity)
  const sub = Number(values.bg_pattern_sub_opacity)
  if (!(main > 70 && sub > 70)) return []
  return [
    '「背景质感」的主、副图案透明度都超过 70%，暗色主题下图案可能压低正文对比度（建议主图案 ≤ 70% 或关闭副图案）',
  ]
}

/** 保存结果：有部件会被前台跳过 / 有配置会被前台回退时附带 `warnings`。 */
function saveResult(updated: number, values: Record<string, ThemeValue>): SaveThemeResult {
  const warnings = [
    ...sidebarWidgetWarnings(values),
    ...cursorWarnings(values),
    ...textureWarnings(values),
  ]
  return warnings.length > 0 ? { updated, warnings } : { updated }
}

/**
 * PUT /api/theme：部分更新。
 * 未知键、类型/枚举/范围不符 -> 400 {error:"validation",details}。
 * 值等于默认值的键会被删除（库里只存被改过的键）。
 */
export function saveThemeValues(input: Record<string, unknown>): SaveThemeResult {
  const errors: Record<string, string> = {}
  const accepted: Array<{ field: ThemeField; value: ThemeValue }> = []

  for (const [key, value] of Object.entries(input)) {
    const field = THEME_FIELD_BY_KEY.get(key)
    if (!field) {
      errors[key] = 'unknown_key'
      continue
    }
    const result = validateThemeValue(field, value)
    if (result.ok) accepted.push({ field, value: result.value })
    else errors[key] = result.error
  }

  if (Object.keys(errors).length > 0) throw validationError(errors)
  if (accepted.length === 0) return saveResult(0, mergedTheme().values)

  const nextValues = mergedTheme().values
  for (const { field, value } of accepted) nextValues[field.key] = value

  const db = getDb()
  const timestamp = nowIso()
  const upsert = db.prepare(
    `INSERT INTO theme_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
  const remove = db.prepare('DELETE FROM theme_config WHERE key = ?')

  db.transaction(() => {
    for (const { field, value } of accepted) {
      if (sameValue(value, field.default)) remove.run(field.key)
      else upsert.run(field.key, JSON.stringify(value), timestamp)
    }
    bumpThemeVersion()
  })()

  return saveResult(accepted.length, nextValues)
}

const BACKUP_PREFIX = 'theme-backup-'
const BACKUP_KEEP = 10

/**
 * reset 前把当前 `theme_config` 全量导出到数据库同目录的
 * `theme-backup-<ISO>.json`，只保留最近 10 份，返回备份路径。
 * 即使表为空也写一份（便于审计「何时重置过」）。
 */
function writeThemeBackup(): string {
  const rows = getDb()
    .prepare('SELECT key, value, updated_at FROM theme_config ORDER BY key')
    .all() as ThemeRow[]

  const exportedAt = nowIso()
  const payload = {
    exported_at: exportedAt,
    version: readThemeVersion(),
    rows: rows.map((row) => {
      let value: unknown = row.value
      try {
        value = JSON.parse(row.value) as unknown
      } catch {
        // 损坏的行按原始字符串保留
      }
      return { key: row.key, value, updated_at: row.updated_at }
    }),
  }

  const dir = path.dirname(dbPath)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(
    dir,
    `${BACKUP_PREFIX}${exportedAt.replace(/[:.]/g, '-')}.json`,
  )
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')

  // 文件名含 ISO 时间戳，字典序即时间序；超出 10 份的旧备份直接删除。
  const backups = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith(BACKUP_PREFIX) && name.endsWith('.json'))
    .sort()
  for (const name of backups.slice(0, Math.max(0, backups.length - BACKUP_KEEP))) {
    try {
      fs.unlinkSync(path.join(dir, name))
    } catch {
      // 清理旧备份失败不影响本次重置
    }
  }

  return file
}

/**
 * POST /api/theme/reset：`group` 缺省重置全部；未知组 400。
 * 重置前先对整库生成 `pre-theme-reset-<ts>.db` 快照（保留 5 份），
 * 再把当前 `theme_config` 导出为 `theme-backup-<ISO>.json`。
 * 返回实际删除的行数与主题 JSON 备份路径。
 */
export async function resetTheme(group?: string): Promise<{ reset: number; backup: string }> {
  const db = getDb()
  let keys: string[] | null = null

  if (group !== undefined) {
    const definition = THEME_GROUPS.find((item) => item.id === group)
    if (!definition) throw validationError({ group: 'unknown' })
    keys = definition.fields.map((field) => field.key)
  }

  const snapshot = await preOpSnapshot('theme-reset')
  if (snapshot) {
    console.log(`[admin] theme reset 快照：${snapshot.file}（${snapshot.bytes} bytes）`)
  }

  const backup = writeThemeBackup()

  let reset = 0
  db.transaction(() => {
    if (keys === null) {
      reset = db.prepare('DELETE FROM theme_config').run().changes
    } else {
      const remove = db.prepare('DELETE FROM theme_config WHERE key = ?')
      for (const key of keys) reset += remove.run(key).changes
    }
    bumpThemeVersion()
  })()

  return { reset, backup }
}

/** 供测试/脚本使用：schema 中的全部键（与 `themeDefaults()` 的键一致）。 */
export const THEME_KEY_COUNT = THEME_FIELDS.length
