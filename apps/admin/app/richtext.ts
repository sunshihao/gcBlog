/**
 * 评论/留言的 Markdown 渲染与白名单清洗（blog-sp0）。
 *
 * 安全策略：先把原文里的 `&` 和 `<` 转义——用户无法注入任何标签或实体——
 * 再交给 marked 渲染。`>` 保留，因为它是引用块语法；没有 `<` 就构不成标签。
 * 渲染结果只保留白名单标签与 http(s) 链接，不引入外部 sanitizer。
 */
import { MARKED_OPTIONS } from '@gascity/shared'
import { marked } from 'marked'

import { ApiError } from './http.ts'

/** 单条评论/留言最多允许的链接数。 */
export const MAX_COMMENT_LINKS = 3
/** 清洗后 HTML 的最大长度（字符）。 */
export const MAX_RICH_HTML_LENGTH = 20_000

const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'strong',
  'em',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'a',
])

/** 只转义会引入标签/实体歧义的字符；保留 `>` 以支持引用块语法。 */
function escapeForMarkdown(input: string): string {
  return input.replace(/&/g, '&amp;').replace(/</g, '&lt;')
}

export interface RichTextResult {
  html: string
  /** marked 渲染出的链接数（含随后被丢弃的非 http(s) 链接）。 */
  linkCount: number
}

/** 渲染并清洗 Markdown；不做长度/链接数限制（供回填等内部场景使用）。 */
export function renderRichText(markdown: string): RichTextResult {
  const rendered = marked.parse(escapeForMarkdown(markdown), MARKED_OPTIONS) as string
  const linkCount = (rendered.match(/<a\s/gi) ?? []).length
  return { html: sanitizeHtml(rendered), linkCount }
}

/** 评论/留言写入用的统一入口：链接或 HTML 超限直接 400。 */
export function renderCommentBody(markdown: string): string {
  const { html, linkCount } = renderRichText(markdown)
  if (linkCount > MAX_COMMENT_LINKS) {
    throw new ApiError(400, 'too_many_links')
  }
  if (html.length > MAX_RICH_HTML_LENGTH) {
    throw new ApiError(400, 'html_too_long')
  }
  return html
}

/**
 * 匹配一个标签。输入先经过整体转义，用户文本里的 `<` 都以 `&lt;` 存在，
 * 所以这里遇到的 `<...>` 只可能是 marked 生成的标签。
 */
const TAG_PATTERN = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g

function extractHref(attributes: string): string | null {
  const match = attributes.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
  if (!match) return null
  return match[1] ?? match[2] ?? null
}

function sanitizeHtml(input: string): string {
  let output = ''
  let cursor = 0
  let anchorOpen = false
  let droppingAnchor = false

  for (const match of input.matchAll(TAG_PATTERN)) {
    output += input.slice(cursor, match.index)
    cursor = (match.index ?? 0) + match[0].length

    const closing = match[1] === '/'
    const name = match[2].toLowerCase()

    if (name === 'a') {
      if (closing) {
        if (droppingAnchor) {
          droppingAnchor = false
        } else if (anchorOpen) {
          output += '</a>'
          anchorOpen = false
        }
        continue
      }
      if (anchorOpen) continue // marked 不会生成嵌套链接；防御性丢弃内层
      const href = extractHref(match[3])?.trim() ?? ''
      if (/^https?:\/\//i.test(href)) {
        // href 已由 marked 做过属性转义（引号、&、< 均不可原样出现）。
        output += `<a href="${href}" rel="nofollow ugc noopener noreferrer" target="_blank">`
        anchorOpen = true
      } else {
        droppingAnchor = true // 非 http(s)：退化为纯文本
      }
      continue
    }

    if (!ALLOWED_TAGS.has(name)) continue // 丢弃标签本身，保留内部文本
    output += name === 'br' ? '<br>' : closing ? `</${name}>` : `<${name}>`
  }

  output += input.slice(cursor)
  return output.trim()
}
