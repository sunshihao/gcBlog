/**
 * @gascity/shared — blog 的共享类型与纯函数。
 *
 * 约束：零运行时依赖；所有导出都必须能在浏览器与 Node 中直接使用。
 * 数据形状以 docs/SPEC.md §2 / §3 为准。
 */

export * from './texture.ts'
export * from './ua.ts'
export * from './texture-cn.ts'
export * from './texture-render.ts'

export type PostStatus = 'draft' | 'published'
export type CommentStatus = 'pending' | 'approved' | 'spam'
export type ReactionKind = 'like'

/** 文章所属分类的最小形状（SPEC §7.2）。 */
export interface CategoryRef {
  id: number
  slug: string
  name: string
}

/** 列表里的文章摘要（SPEC §3 / §7.2）。 */
export interface PostSummary {
  id: number
  slug: string
  title: string
  excerpt: string | null
  published_at: string | null
  reading_minutes: number
  tags: string[]
  category: CategoryRef
  cover_url: string | null
  featured: boolean
  /**
   * 累计浏览量（PV）。
   *
   * 2026-12-11：公开列表接口直接带上，博客构建时不用再为显示
   * 「N 阅读」逐篇拉整篇正文。单个文章接口的 `views` 走的是
   * Post 上的那个字段，语义相同。
   */
  views?: number
}

/** 单篇文章（SPEC §3）。 */
export interface Post extends PostSummary {
  content_md: string
  author: string | null
  status: PostStatus
  updated_at: string
  likes: number
  /** 浏览次数（PV，SUM(count)）。 */
  views: number
  /**
   * 独立访客数（UV，按 visitor_hash 去重）。
   *
   * 2026-12-11 新增。口径是「日活累加」：同一个人在不同天访问算多次。
   * 迁移前的历史数据没有 visitor_hash，只计 PV 不计 UV，所以 UV 会小于 PV。
   * 可选是为了兼容旧数据与旧调用方。
   */
  visitors?: number
  /** 赞赏开关三态（SPEC §6.7.2）：null = 跟随主题全局设置，true/false = 文章级覆盖。 */
  donate_enabled: boolean | null
}

/** 公开评论（SPEC §3；body_html 为清洗后的安全 HTML，v1.9 起）。 */
export interface PublicComment {
  id: number
  author: string
  body: string
  body_html: string
  created_at: string
}

/** 留言板状态（SPEC §8；取值与评论相同）。 */
export type GuestbookStatus = 'pending' | 'approved' | 'spam'

/** 公开留言（SPEC §8.2：仅 approved，不回 email）。 */
/** 留言回复（单层，2026-12-11）。 */
export interface GuestbookReply {
  id: number
  /** 被引用的回复 id（只用于展示「回复 @某某」，不嵌套）。 */
  reply_to_id: number | null
  reply_to_author: string | null
  author: string
  body: string
  body_html: string
  created_at: string
  /** 站长回复（视觉高亮）。 */
  is_owner: boolean
  /** 审核状态。公开列表只会拿到 approved；管理端看全部。 */
  status?: GuestbookStatus
  /** 点赞数（2026-12-11：回复也能点赞）。 */
  likes?: number
  /** 点踩数。 */
  dislikes?: number
  /** 当前访客对这一条的投票：1 / -1 / 0（未投）。 */
  my_vote?: number
}

export interface PublicGuestbookEntry {
  id: number
  author: string
  body: string
  body_html: string
  created_at: string
  /** 旧版「站长一对一回复」，保留兼容；新回复走 replies。 */
  reply_body: string | null
  reply_at: string | null
  /** 点赞数（2026-12-11）。 */
  likes: number
  /** 点踩数。 */
  dislikes: number
  /** 当前访客投的票：1 赞 / -1 踩 / 0 未投。仅登录态或按 visitor_hash 判断。 */
  my_vote: number
  /** 回复列表（单层，按时间正序）。 */
  replies: GuestbookReply[]
}

/** 管理端留言（SPEC §8.2：含 email / status / ip_hash）。 */
export interface AdminGuestbookEntry extends PublicGuestbookEntry {
  email: string | null
  status: GuestbookStatus
  ip_hash: string | null
  /** 待审/已审回复（管理端看全部状态，2026-12-11）。 */
  all_replies?: GuestbookReply[]
}

/** 管理端评论（SPEC §3）。 */
export interface AdminComment {
  id: number
  post_id: number
  post_slug: string
  author: string
  body: string
  body_html: string
  status: CommentStatus
  created_at: string
}

/** 标签（SPEC §7.2；count 只统计已发布文章）。 */
export interface Tag {
  id: number
  slug: string
  name: string
  count: number
}

/** 分类（SPEC §7.2；count 只统计已发布文章）。 */
export interface Category {
  id: number
  slug: string
  name: string
  description: string | null
  sort: number
  count: number
}

/** 保留分类：不可删、不可改 slug，删除分类时文章默认落到它。 */
export const UNCATEGORIZED_CATEGORY = 'uncategorized'

/** 媒体库条目（SPEC §3）。`group_slug` 缺省为 `uncategorized`。 */
export interface Media {
  id: number
  url: string
  original_name: string
  mime: string
  bytes: number
  width: number | null
  height: number | null
  group_slug: string
  caption: string | null
  alt: string | null
  created_at: string
}

/** 媒体分组（SPEC §3）。 */
export interface MediaGroup {
  slug: string
  name: string
  count: number
  sort: number
}

/** 保留分组：不可删、不可改名。 */
export const UNCATEGORIZED_GROUP = 'uncategorized'

export interface Paginated<T> {
  items: T[]
  total: number
  page: number
  limit: number
}

export interface SiteSettings {
  site_title: string
  site_description: string
  social_links: Record<string, string>
  [key: string]: unknown
}

/** marked 的统一配置：管理端预览与博客端渲染必须一致（SPEC §4）。 */
export const MARKED_OPTIONS = {
  gfm: true,
  breaks: true,
} as const

/**
 * 将标题转为 URL slug。保留 Unicode 字母/数字（中文 slug 可用），
 * 空白与标点折叠为单个 `-`。
 */
export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
}

/** 粗略的阅读时长：CJK 字符按字计，拉丁文本按词计，约 200 单位/分钟，最少 1 分钟。 */
export function readingTime(contentMd: string): number {
  const withoutCode = contentMd
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~\-]/g, ' ')

  const cjk = withoutCode.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g)
  const latinWords = withoutCode
    .replace(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g, ' ')
    .match(/[A-Za-z0-9][A-Za-z0-9'’-]*/g)

  const units = (cjk?.length ?? 0) + (latinWords?.length ?? 0)
  return Math.max(1, Math.ceil(units / 200))
}

/** 去掉 markdown 语法后的纯文本，用于自动摘要。 */
export function plainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^[>\s]*[#*\-+]+\s*/gm, '')
    .replace(/[*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 自动截取摘要（按字符），保留完整的句子感。 */
export function excerptFrom(markdown: string, maxLength = 160): string {
  const text = plainText(markdown)
  if (text.length <= maxLength) return text
  const clipped = text.slice(0, maxLength)
  const lastSpace = Math.max(clipped.lastIndexOf(' '), clipped.lastIndexOf('。'), clipped.lastIndexOf('，'))
  return (lastSpace > maxLength * 0.6 ? clipped.slice(0, lastSpace) : clipped).trim() + '…'
}

/** 稳定的 YYYY-MM-DD（UTC）格式，用于列表/文章页展示。 */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 中文友好的日期展示（UTC 基准，避免构建机时区影响）。 */
export function formatDateZh(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getUTCFullYear()} 年 ${date.getUTCMonth() + 1} 月 ${date.getUTCDate()} 日`
}
