import { requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { json, readJsonObject } from '../http.ts'
import { exportAll } from '../repo/export.ts'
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

/** GET /api/export（管理端，全量 dump）。 */
export function getExport(context: RouteContext): Response {
  requireAuth(context.request)
  return json(exportAll())
}
