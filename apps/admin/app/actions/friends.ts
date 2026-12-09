import { requireAuth } from '../auth.ts'
import type { RouteContext } from '../context.ts'
import { json, notFound, readJsonObject, validationError } from '../http.ts'
import {
  createFriendLink,
  deleteFriendLink,
  listFriendLinks,
  updateFriendLink,
  getFriendLinkById,
  type FriendLinkInput,
  type FriendLinkPatch,
} from '../repo/friends.ts'
import { booleanValue, integerValue, requiredString, stringValue } from '../validate.ts'

/**
 * 友链接口（bead blog-1tnx）。
 *
 * 读公开、写需登录——与 tags / categories 一致，未登录写返回 401（不是 403）。
 */

const ALLOWED_KEYS = ['name', 'url', 'avatar', 'description', 'sort', 'visible'] as const

/** 只允许 http(s) 或站内绝对路径；挡掉 javascript:/data: 这类注入载体。 */
function assertLinkUrl(value: string, field: 'url' | 'avatar'): string {
  const trimmed = value.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed
  throw validationError({ [field]: 'invalid_url' })
}

function readName(body: Record<string, unknown>, partial: boolean): string | undefined {
  if (partial && !('name' in body)) return undefined
  return requiredString(body.name, 'name', 1, 60).trim()
}

function readUrl(body: Record<string, unknown>, partial: boolean): string | undefined {
  if (partial && !('url' in body)) return undefined
  const raw = requiredString(body.url, 'url', 1, 500)
  return assertLinkUrl(raw, 'url')
}

function readAvatar(body: Record<string, unknown>, partial: boolean): string | undefined {
  if (partial && !('avatar' in body)) return undefined
  const raw = stringValue(body.avatar, { name: 'avatar', max: 500 })
  if (raw === null) return ''
  const trimmed = raw.trim()
  if (!trimmed) return ''
  return assertLinkUrl(trimmed, 'avatar')
}

function readDescription(body: Record<string, unknown>, partial: boolean): string | undefined {
  if (partial && !('description' in body)) return undefined
  return stringValue(body.description, { name: 'description', max: 200 })?.trim() ?? ''
}

function readSort(body: Record<string, unknown>, partial: boolean): number | undefined {
  if (partial && !('sort' in body)) return undefined
  if (body.sort === undefined || body.sort === null) return 0
  return integerValue(body.sort, 'sort', -9999, 9999)
}

function readVisible(body: Record<string, unknown>, partial: boolean): boolean | undefined {
  if (partial && !('visible' in body)) return undefined
  if (body.visible === undefined) return true
  return booleanValue(body.visible, { name: 'visible' })
}

/** GET /api/friend-links[?all=1] → {items:[...]}。`all=1` 需登录。 */
export function getFriendLinks(context: RouteContext): Response {
  const all = ['1', 'true', 'yes'].includes((context.url.searchParams.get('all') ?? '').toLowerCase())
  if (all) requireAuth(context.request)
  return json({ items: listFriendLinks({ includeHidden: all }) })
}

/** POST /api/friend-links → 201 {item}。 */
export async function postFriendLink(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const body = await readJsonObject(context.request)
  const input: FriendLinkInput = {
    name: readName(body, false) as string,
    url: readUrl(body, false) as string,
    avatar: readAvatar(body, false),
    description: readDescription(body, false),
    sort: readSort(body, false),
    visible: readVisible(body, false),
  }
  return json({ item: createFriendLink(input) }, 201)
}

/** PATCH /api/friend-links/:id → 200 {item}。 */
export async function patchFriendLink(context: RouteContext): Promise<Response> {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  if (!getFriendLinkById(id)) throw notFound()

  const body = await readJsonObject(context.request)
  const patch: FriendLinkPatch = {}
  const name = readName(body, true)
  if (name !== undefined) patch.name = name
  const url = readUrl(body, true)
  if (url !== undefined) patch.url = url
  const avatar = readAvatar(body, true)
  if (avatar !== undefined) patch.avatar = avatar
  const description = readDescription(body, true)
  if (description !== undefined) patch.description = description
  const sort = readSort(body, true)
  if (sort !== undefined) patch.sort = sort
  const visible = readVisible(body, true)
  if (visible !== undefined) patch.visible = visible

  if (Object.keys(patch).length === 0) throw validationError({ body: 'empty' })
  const updated = updateFriendLink(id, patch)
  if (!updated) throw notFound()
  return json({ item: updated })
}

/** DELETE /api/friend-links/:id → 204。 */
export function deleteFriendLinkAction(context: RouteContext): Response {
  requireAuth(context.request)
  const id = integerValue(context.params.id, 'id', 1, Number.MAX_SAFE_INTEGER)
  if (!deleteFriendLink(id)) throw notFound()
  return new Response(null, { status: 204 })
}

/** 导出的键名集合，供导入侧复用（避免两处漂移）。 */
export const FRIEND_LINK_KEYS = ALLOWED_KEYS
