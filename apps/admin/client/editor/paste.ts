/**
 * 粘贴清洗：把浏览器 / Word / 网页复制来的富文本收敛成「结构标签 + 少量安全属性」，
 * 丢掉字体、颜色、mso-* 样式与脚本。保留下来的结构（标题、列表、表格、链接、图片）
 * 会由 Turndown 转成 Markdown。
 */

const DROP_WITH_CONTENT = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'IFRAME',
  'FRAME',
  'FRAMESET',
  'OBJECT',
  'EMBED',
  'APPLET',
  'FORM',
  'INPUT',
  'BUTTON',
  'SELECT',
  'OPTION',
  'TEXTAREA',
  'LINK',
  'META',
  'TITLE',
  'BASE',
  'SVG',
  'MATH',
  'CANVAS',
  'AUDIO',
  'VIDEO',
  'SOURCE',
  'TRACK',
  'DIALOG',
])

const BLOCK_SELECTOR = 'p,div,h1,h2,h3,h4,h5,h6,ul,ol,li,blockquote,pre,table,hr,section,article'

const SAFE_HREF = /^(?:https?:|mailto:|tel:|\/|#|\.{1,2}\/)/i
/**
 * 图片 src 白名单：外链、本站 /uploads/、相对路径。
 * **不放行 data:image/**（bead blog-ffh8）：粘贴链路会先把内联 base64 转存成
 * /uploads/ 文件，走到这里的 data: 只可能是转存失败——宁可丢图，也不让 base64 撑爆正文。
 */
const SAFE_SRC = /^(?:https?:|\/|\.{1,2}\/)/i

function safeUrl(value: string | null | undefined, pattern: RegExp): string | null {
  if (!value) return null
  const url = value.trim()
  if (!url) return null
  if (/^(?:javascript|vbscript|data):/i.test(url)) return null
  return pattern.test(url) ? url : null
}

function make(
  doc: Document,
  tag: string,
  children: Node[],
  attrs?: Record<string, string | null>,
): HTMLElement {
  const element = doc.createElement(tag)
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value) element.setAttribute(key, value)
  }
  element.append(...children)
  return element
}

function fragment(doc: Document, children: Node[]): DocumentFragment {
  const result = doc.createDocumentFragment()
  result.append(...children)
  return result
}

function convertChildren(parent: Node, doc: Document): Node[] {
  const result: Node[] = []
  for (const child of Array.from(parent.childNodes)) {
    const converted = convertNode(child, doc)
    if (converted) result.push(converted)
  }
  return result
}

function convertNode(node: Node, doc: Document): Node | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return doc.createTextNode(node.nodeValue ?? '')
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null

  const element = node as HTMLElement
  const tag = element.tagName.toUpperCase()
  if (DROP_WITH_CONTENT.has(tag)) return null

  const children = convertChildren(element, doc)

  switch (tag) {
    case 'STRONG':
    case 'B':
      return make(doc, 'strong', children)
    case 'EM':
    case 'I':
      return make(doc, 'em', children)
    case 'DEL':
    case 'S':
    case 'STRIKE':
      return make(doc, 'del', children)
    case 'CODE':
      return make(doc, 'code', children)
    case 'PRE':
      return make(doc, 'pre', children)
    case 'H1':
    case 'H2':
    case 'H3':
    case 'H4':
    case 'H5':
    case 'H6':
    case 'LI':
    case 'BLOCKQUOTE':
    case 'TABLE':
    case 'THEAD':
    case 'TBODY':
    case 'TFOOT':
    case 'TR':
      return make(doc, tag.toLowerCase(), children)
    case 'P':
      return make(doc, 'p', children)
    case 'DIV':
      return element.querySelector(BLOCK_SELECTOR)
        ? fragment(doc, children)
        : make(doc, 'p', children)
    case 'SECTION':
    case 'ARTICLE':
    case 'HEADER':
    case 'FOOTER':
    case 'ASIDE':
    case 'MAIN':
    case 'FIGURE':
    case 'FIGCAPTION':
      return fragment(doc, children)
    case 'UL':
      return make(doc, 'ul', children)
    case 'OL':
      return make(doc, 'ol', children, { start: element.getAttribute('start') })
    case 'TH':
    case 'TD':
      return make(doc, tag.toLowerCase(), children, {
        colspan: element.getAttribute('colspan'),
        rowspan: element.getAttribute('rowspan'),
        align: element.getAttribute('align'),
      })
    case 'HR':
      return make(doc, 'hr', [])
    case 'BR':
      return make(doc, 'br', [])
    case 'A': {
      const href = safeUrl(element.getAttribute('href'), SAFE_HREF)
      if (!href) return fragment(doc, children)
      return make(doc, 'a', children, { href, title: element.getAttribute('title') })
    }
    case 'IMG': {
      const src = safeUrl(element.getAttribute('src'), SAFE_SRC)
      if (!src) return null
      return make(doc, 'img', [], {
        src,
        alt: element.getAttribute('alt') ?? '',
        title: element.getAttribute('title'),
      })
    }
    case 'SPAN':
    case 'FONT': {
      const style = element.style
      const bold = /bold|[6-9]00/i.test(style.fontWeight)
      const italic = style.fontStyle === 'italic' || style.fontStyle === 'oblique'
      const strike = /line-through/i.test(style.textDecoration || style.textDecorationLine)

      let current: Node = fragment(doc, children)
      if (strike) current = make(doc, 'del', [current])
      if (italic) current = make(doc, 'em', [current])
      if (bold) current = make(doc, 'strong', [current])
      return current
    }
    default:
      // 未知标签（Word 的 o:p、v:shape 等）：去壳保内容。
      return fragment(doc, children)
  }
}

export function sanitizePastedHtml(html: string): string {
  if (!html.trim()) return ''
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  const output = parsed.createElement('div')
  output.append(...convertChildren(parsed.body, parsed))
  if (!output.textContent?.trim() && !output.querySelector('img,hr,table')) return ''
  return output.innerHTML
}
