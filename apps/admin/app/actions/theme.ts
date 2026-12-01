import { requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { json, readJsonObject, readOptionalJsonObject, validationError } from '../http.ts'
import { getThemePayload, resetTheme, saveThemeValues } from '../repo/theme.ts'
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

  return json(saveThemeValues(values as Record<string, unknown>))
}

/** POST /api/theme/reset — 管理员；`{group?}`，缺省重置全部。 */
export async function postThemeReset(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const body = await readOptionalJsonObject(context.request)
  rejectUnknownKeys(body, ['group'])

  const group = body.group
  if (group !== undefined && group !== null && (typeof group !== 'string' || group === '')) {
    throw validationError({ group: 'expected_string' })
  }

  return json(resetTheme(typeof group === 'string' ? group : undefined))
}
