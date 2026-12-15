import { requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { assertResetAllowed } from '../guards.ts'
import { ApiError, json, readJsonObject, readOptionalJsonObject, validationError } from '../http.ts'
import { getThemePayload, resetTheme, saveThemeValues } from '../repo/theme.ts'
import { requestRebuild } from './rebuild.ts'
import { themeSchemaGroups } from '../theme/schema.ts'
import { rejectUnknownKeys } from '../validate.ts'

/** GET /api/theme — 公开；返回合并默认值后的配置（SPEC §6.2）。 */
export function getTheme(_context: RouteContext): Response {
  return json(getThemePayload())
}

/** GET /api/theme/schema — 管理员；分组与字段元数据。 */
export function getThemeSchema(context: RouteContext): Response {
  requireAuth(context.request)
  return json({ groups: themeSchemaGroups() })
}

/** PUT /api/theme — 管理员；`{values:{k:v}}` → `{updated:n}`。 */
export async function putTheme(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const body = await readJsonObject(context.request)
  rejectUnknownKeys(body, ['values'])
  if (!('values' in body)) throw validationError({ values: 'required' })

  const values = body.values
  if (values === null || typeof values !== 'object' || Array.isArray(values)) {
    throw validationError({ values: 'expected_object' })
  }

  const result = saveThemeValues(values as Record<string, unknown>)

  // 主题是**构建期**生效的：静态页里烘焙的是构建那一刻的值。
  // 以前保存完不重建，用户改完回前台发现没反应，以为没生效（踩过）。
  // 这里保存成功就直接踢一次后台重建；已经跑着就复用，不排队。
  const rebuild = requestRebuild()

  return json({ ...result, rebuild })
}

/**
 * POST /api/theme/reset — 管理员；`{group?, confirm:true}`，缺省重置全部。
 * 破坏性操作：必须显式确认（body `confirm:true` 或 query `?confirm=1`），
 * 否则 400 `{error:"confirm_required"}`；重置前自动备份当前配置。
 *
 * 环境守卫（bead blog-5lp）：未设置 `ADMIN_ALLOW_RESET=1`（且非 production）时
 * 一律 403 `{error:"reset_disabled"}`，让误指向 live 库的测试无法清空主题配置。
 */
export async function postThemeReset(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  assertResetAllowed('POST /api/theme/reset')
  const body = await readOptionalJsonObject(context.request)
  rejectUnknownKeys(body, ['group', 'confirm'])

  if ('confirm' in body && typeof body.confirm !== 'boolean') {
    throw validationError({ confirm: 'expected_boolean' })
  }
  const queryConfirm = context.url.searchParams.get('confirm')
  const confirmed =
    body.confirm === true || queryConfirm === '1' || queryConfirm?.toLowerCase() === 'true'
  if (!confirmed) throw new ApiError(400, 'confirm_required')

  const group = body.group
  if (group !== undefined && group !== null && (typeof group !== 'string' || group === '')) {
    throw validationError({ group: 'expected_string' })
  }

  return json(await resetTheme(typeof group === 'string' ? group : undefined))
}
