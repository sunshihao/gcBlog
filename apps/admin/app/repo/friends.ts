import { getDb, nowIso } from '../db.ts'

/**
 * 友链数据层（bead blog-1tnx）。
 *
 * 只有一条硬规则：**公开列表只返回 visible=1**，排序 `sort ASC, id ASC`。
 * 管理端要看到隐藏项时传 `includeHidden`。
 */

export interface FriendLinkRow {
  id: number
  name: string
  url: string
  avatar: string
  description: string
  sort: number
  visible: number
  created_at: string
}

/** 对外的 JSON 形状：`visible` 转成布尔。 */
export interface FriendLink {
  id: number
  name: string
  url: string
  avatar: string
  description: string
  sort: number
  visible: boolean
  created_at: string
}

export interface FriendLinkInput {
  name: string
  url: string
  avatar?: string | undefined
  description?: string | undefined
  sort?: number | undefined
  visible?: boolean | undefined
}

export type FriendLinkPatch = Partial<FriendLinkInput>

export function toFriendLink(row: FriendLinkRow): FriendLink {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    avatar: row.avatar,
    description: row.description,
    sort: row.sort,
    visible: row.visible === 1,
    created_at: row.created_at,
  }
}

export function listFriendLinks(options: { includeHidden?: boolean } = {}): FriendLink[] {
  const where = options.includeHidden ? '' : 'WHERE visible = 1'
  const rows = getDb()
    .prepare(`SELECT * FROM friend_links ${where} ORDER BY sort ASC, id ASC`)
    .all() as FriendLinkRow[]
  return rows.map(toFriendLink)
}

export function getFriendLinkById(id: number): FriendLink | null {
  const row = getDb().prepare('SELECT * FROM friend_links WHERE id = ?').get(id) as
    | FriendLinkRow
    | undefined
  return row ? toFriendLink(row) : null
}

export function createFriendLink(input: FriendLinkInput): FriendLink {
  const info = getDb()
    .prepare(
      `INSERT INTO friend_links (name, url, avatar, description, sort, visible, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.name,
      input.url,
      input.avatar ?? '',
      input.description ?? '',
      input.sort ?? 0,
      input.visible === false ? 0 : 1,
      nowIso(),
    )
  const created = getFriendLinkById(Number(info.lastInsertRowid))
  if (!created) throw new Error('friend_links: insert did not return a row')
  return created
}

export function updateFriendLink(id: number, patch: FriendLinkPatch): FriendLink | null {
  const sets: string[] = []
  const values: unknown[] = []
  if (patch.name !== undefined) {
    sets.push('name = ?')
    values.push(patch.name)
  }
  if (patch.url !== undefined) {
    sets.push('url = ?')
    values.push(patch.url)
  }
  if (patch.avatar !== undefined) {
    sets.push('avatar = ?')
    values.push(patch.avatar)
  }
  if (patch.description !== undefined) {
    sets.push('description = ?')
    values.push(patch.description)
  }
  if (patch.sort !== undefined) {
    sets.push('sort = ?')
    values.push(patch.sort)
  }
  if (patch.visible !== undefined) {
    sets.push('visible = ?')
    values.push(patch.visible ? 1 : 0)
  }
  if (sets.length === 0) return getFriendLinkById(id)
  values.push(id)
  getDb()
    .prepare(`UPDATE friend_links SET ${sets.join(', ')} WHERE id = ?`)
    .run(...values)
  return getFriendLinkById(id)
}

export function deleteFriendLink(id: number): boolean {
  return getDb().prepare('DELETE FROM friend_links WHERE id = ?').run(id).changes > 0
}
