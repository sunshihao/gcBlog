import {
  clearedSessionCookie,
  destroySession,
  isAuthenticated,
  loginWithPassword,
  sessionCookie,
} from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { errorResponse, json, tryReadJsonObject } from '../http.ts'

/** POST /api/auth/login — {password} -> 204 + Set-Cookie sid（HttpOnly; SameSite=Lax; Path=/）。 */
export async function postLogin(context: RouteContext): Promise<Response> {
  const body = await tryReadJsonObject(context.request)
  const sid = body ? loginWithPassword(body.password) : null
  if (!sid) return errorResponse(401, 'unauthorized')

  return new Response(null, {
    status: 204,
    headers: { 'Set-Cookie': sessionCookie(sid) },
  })
}

/** POST /api/auth/logout -> 204。 */
export function postLogout(context: RouteContext): Response {
  destroySession(context.request)
  return new Response(null, {
    status: 204,
    headers: { 'Set-Cookie': clearedSessionCookie() },
  })
}

/** GET /api/auth/me -> {authenticated:boolean}。 */
export function getMe(context: RouteContext): Response {
  return json({ authenticated: isAuthenticated(context.request) })
}
