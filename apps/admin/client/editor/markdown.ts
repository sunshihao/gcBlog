/**
 * Markdown ⇄ 富文本 HTML 的转换层。
 *
 * - Markdown → HTML：与博客端共用 `MARKED_OPTIONS`，保证管理端所见即博客端所得。
 * - HTML → Markdown：Turndown + GFM（表格 / 删除线），只输出标准 Markdown。
 *
 * 本模块不触碰 `window`/`document`，因此浏览器与管理端的往返校验脚本
 * （`scripts/check-editor.ts`）共用同一份实现。
 */
import { MARKED_OPTIONS } from '@gascity/shared'
import { marked } from 'marked'
import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

import { registerSizedImageRule } from './image-size.ts'

export function markdownToHtml(markdown: string): string {
  if (!markdown.trim()) return ''
  return marked.parse(markdown, { ...MARKED_OPTIONS, async: false }) as string
}

function createTurndownService(): TurndownService {
  const service = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
  })

  service.use(gfm)

  // 表格单元格内不能有换行/空行，否则 GFM 表格会被拆散：浏览器在
  // contenteditable 里常把单元格内容包进 <p>/<div>，序列化时压平成单行。
  service.addRule('flatTableCell', {
    filter: ['th', 'td'],
    replacement(content, node) {
      const index = Array.prototype.indexOf.call(node.parentNode?.childNodes ?? [], node)
      const prefix = index === 0 ? '| ' : ' '
      const flat = content.replace(/\s*\n+\s*/g, ' ').replace(/\s+/g, ' ').trim()
      return `${prefix}${flat} |`
    },
  })

  // Halo 导入的图片带 width/height，保存时保留为内联 <img>，避免尺寸丢失。
  registerSizedImageRule(service)

  // 不同浏览器/剪贴板对删除线的标签不统一，统一收敛成 GFM 的 ~~。
  service.addRule('strikethrough', {
    filter(node) {
      return node.nodeName === 'DEL' || node.nodeName === 'S' || node.nodeName === 'STRIKE'
    },
    replacement(content) {
      return content ? `~~${content}~~` : ''
    },
  })

  // 编辑器里可能残留空的 <p><br></p>（浏览器回车产生），不要变成无意义文本。
  service.addRule('skip-empty-blocks', {
    filter(node) {
      if (node.nodeName === 'P' || node.nodeName === 'DIV') {
        const text = (node.textContent ?? '').replace(/[\s\u00a0\u200b]/g, '')
        return text === '' && !node.querySelector('img,hr,table,pre')
      }
      return false
    },
    replacement() {
      return ''
    },
  })

  return service
}

const turndown = createTurndownService()

/** 富文本 HTML → Markdown。空编辑器返回空字符串。 */
export function htmlToMarkdown(html: string): string {
  if (!html.trim()) return ''
  return turndown.turndown(html).replace(/\u00a0/g, ' ').trim()
}
