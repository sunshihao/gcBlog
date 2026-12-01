import type { SiteSettings } from '@gascity/shared'

import { getDb } from '../db.ts'
import { validationError } from '../http.ts'

const RESERVED_PREFIX = '_'

function defaults(): SiteSettings {
  return {
    site_title: process.env.SITE_TITLE ?? 'Gas City Blog',
    site_description:
      process.env.SITE_DESCRIPTION ?? '一个轻量、可交互的个人博客',
    social_links: {},
  }
}

export function getSettings(): SiteSettings {
  const rows = getDb().prepare('SELECT key, value FROM settings').all() as Array<{
    key: string
    value: string
  }>

  const stored: Record<string, unknown> = {}
  for (const row of rows) {
    if (row.key.startsWith(RESERVED_PREFIX)) continue
    try {
      stored[row.key] = JSON.parse(row.value)
    } catch {
      stored[row.key] = row.value
    }
  }

  const base = defaults()
  const merged: SiteSettings = {
    ...base,
    ...stored,
  }
  merged.social_links = {
    ...base.social_links,
    ...(typeof stored.social_links === 'object' && stored.social_links !== null
      ? (stored.social_links as Record<string, string>)
      : {}),
  }
  return merged
}

/** 校验并保存设置（部分更新，返回合并后的完整设置）。 */
export function saveSettings(input: Record<string, unknown>): SiteSettings {
  if (input.site_title !== undefined && typeof input.site_title !== 'string') {
    throw validationError({ site_title: 'expected_string' })
  }
  if (input.site_description !== undefined && typeof input.site_description !== 'string') {
    throw validationError({ site_description: 'expected_string' })
  }
  if (input.social_links !== undefined) {
    const links = input.social_links
    if (typeof links !== 'object' || links === null || Array.isArray(links)) {
      throw validationError({ social_links: 'expected_object' })
    }
    for (const [key, value] of Object.entries(links)) {
      if (typeof value !== 'string') {
        throw validationError({ [`social_links.${key}`]: 'expected_string' })
      }
    }
  }

  const db = getDb()
  const upsert = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  )

  db.transaction(() => {
    for (const [key, value] of Object.entries(input)) {
      if (!key || key.startsWith(RESERVED_PREFIX)) continue
      upsert.run(key, JSON.stringify(value))
    }
  })()

  return getSettings()
}
