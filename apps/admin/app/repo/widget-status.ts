import { getDb } from '../db.ts'
import { splitListItem, type ThemeValue } from '../theme/schema.ts'

/**
 * 侧栏部件内容自检（blog-z4u）。
 *
 * 博客端只为「有内容」的部件占用侧栏位置：notice 无文案、music 未开启或
 * 没填 ID、分类/标签/文章为空时，该部件会被跳过；若某一侧所有部件都被
 * 跳过，整列不渲染，看起来像「侧栏方向设置没生效」。这里把同一套口径
 * 搬到管理端：
 * - `GET /api/theme` 的 `widget_status` 给每行部件一个状态点；
 * - `PUT /api/theme` 的 `warnings` 在保存后明确告知哪些部件不会显示。
 *
 * 判定与 apps/blog/src/components/Sidebar.astro 的 `widgetHasContent` 对齐：
 * 分类来自已发布文章的归类，标签来自标签表，recent/random 需要已发布文章。
 */

export type SidebarWidgetId =
  | 'profile'
  | 'categories'
  | 'tags'
  | 'recent'
  | 'random'
  | 'notice'
  | 'notice-nav'
  | 'music'

export interface SidebarWidgetStatus {
  hasContent: boolean
  /** 缺内容的具体原因；有内容时为 null。 */
  reason: string | null
}

const WIDGET_LABELS: Record<SidebarWidgetId, string> = {
  profile: '作者资料',
  categories: '分类',
  tags: '标签',
  recent: '最近文章',
  random: '随机文章',
  notice: '公告',
  'notice-nav': '公告+导航',
  music: '网易云音乐',
}

const SIDE_LABELS: Record<string, string> = {
  left: '左栏',
  right: '右栏',
}

interface WidgetCounts {
  /** 有已发布文章的分类数（博客端分类部件由已发布文章推导）。 */
  categories: number
  /** 标签表总数（博客端标签部件直接展示标签表）。 */
  tags: number
  publishedPosts: number
}

function readCounts(): WidgetCounts {
  const db = getDb()
  const categories = (
    db
      .prepare(
        `SELECT COUNT(DISTINCT category_id) AS count
         FROM posts
         WHERE status = 'published' AND category_id IS NOT NULL`,
      )
      .get() as { count: number }
  ).count
  const tags = (db.prepare('SELECT COUNT(*) AS count FROM tags').get() as { count: number }).count
  const publishedPosts = (
    db.prepare("SELECT COUNT(*) AS count FROM posts WHERE status = 'published'").get() as {
      count: number
    }
  ).count
  return { categories, tags, publishedPosts }
}

function musicReason(values: Record<string, ThemeValue>): string | null {
  const enabled = values.music_enabled === true
  const idEmpty = String(values.music_id ?? '').trim() === ''
  if (!enabled && idEmpty) {
    return '音乐部件未开启（sidebar.music_enabled=false）且「网易云歌曲/歌单 ID」(sidebar.music_id) 为空'
  }
  if (!enabled) return '音乐部件未开启（sidebar.music_enabled=false）'
  if (idEmpty) return '「网易云歌曲/歌单 ID」(sidebar.music_id) 为空'
  return null
}

/** 每个部件 id 的 `{hasContent, reason}`，供 GET /api/theme 与行内状态点使用。 */
export function sidebarWidgetStatuses(
  values: Record<string, ThemeValue>,
): Record<SidebarWidgetId, SidebarWidgetStatus> {
  const counts = readCounts()
  const noticeEmpty = String(values.index_notice ?? '').trim() === ''
  const musicProblem = musicReason(values)

  const categoriesReason =
    counts.publishedPosts === 0
      ? '还没有可展示的分类（暂无已发布文章）'
      : counts.categories === 0
        ? '还没有可展示的分类'
        : null

  return {
    profile: { hasContent: true, reason: null },
    categories: { hasContent: counts.categories > 0, reason: categoriesReason },
    tags: {
      hasContent: counts.tags > 0,
      reason: counts.tags > 0 ? null : '还没有任何标签',
    },
    recent: {
      hasContent: counts.publishedPosts > 0,
      reason: counts.publishedPosts > 0 ? null : '还没有已发布的文章',
    },
    random: {
      hasContent: counts.publishedPosts > 0,
      reason: counts.publishedPosts > 0 ? null : '还没有已发布的文章',
    },
    notice: {
      hasContent: !noticeEmpty,
      reason: noticeEmpty ? '「公告内容」(basic.index_notice) 为空' : null,
    },
    // 公告 + 站点导航（blog-dix）：导航项始终存在，公告为空时也只渲染导航，
    // 因此该部件总是有内容。
    'notice-nav': { hasContent: true, reason: null },
    music: {
      hasContent: musicProblem === null,
      reason: musicProblem,
    },
  }
}

/**
 * 保存后提示：只针对 `sidebar_widgets` 里显式指定了 `@left` / `@right`
 * 却没有内容的部件（无后缀部件的默认停靠语义不在此提醒）。
 */
export function sidebarWidgetWarnings(values: Record<string, ThemeValue>): string[] {
  const raw = values.sidebar_widgets
  if (!Array.isArray(raw)) return []

  const statuses = sidebarWidgetStatuses(values)
  const warnings: string[] = []

  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const { id, side } = splitListItem(entry)
    if (side !== 'left' && side !== 'right') continue
    const widgetId = id as SidebarWidgetId
    const status = statuses[widgetId]
    if (!status || status.hasContent) continue
    warnings.push(
      `${WIDGET_LABELS[widgetId]}部件已放在${SIDE_LABELS[side]}，但${status.reason ?? '缺少配置'}，前台不会显示该部件`,
    )
  }

  return warnings
}
