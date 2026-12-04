/**
 * 图片尺寸的 Markdown 表示（编辑器保存与 Halo 导入共用）。
 *
 * Markdown 语法本身没有宽高概念，而 Halo 正文里 100% 的 `<img>` 都带
 * `width`/`height` 或 `style="width:…"`。为了让尺寸在「导入 → 渲染 → 再保存」
 * 的链路里不丢失，带尺寸的图片输出为内联 `<img>`（CommonMark 允许的内联 HTML，
 * marked 原样透传）；无尺寸的图片仍输出标准 `![alt](src)`。
 */
import type TurndownService from 'turndown'

export interface ImageDimensions {
  width: string | null
  height: string | null
}

/** 仅接受像素 / 百分比 / 纯数字，`auto` 与非法值一律丢弃。 */
export function normalizeImageDimension(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed || /^auto$/i.test(trimmed)) return null
  const px = /^(\d+(?:\.\d+)?)px$/i.exec(trimmed)
  if (px) return px[1]
  if (/^\d+(?:\.\d+)?%$/.test(trimmed)) return trimmed
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) return trimmed
  return null
}

/** 从 style 文本里取单个属性值；不依赖浏览器 CSSOM。 */
export function styleProperty(style: string, property: string): string | null {
  const match = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'i').exec(style)
  return match ? match[1].trim() : null
}

interface AttributeNode {
  getAttribute(name: string): string | null
}

/** 优先 width/height 属性，其次 style 里的 width/height。 */
export function imageDimensions(node: AttributeNode): ImageDimensions | null {
  const style = node.getAttribute('style') ?? ''
  const width =
    normalizeImageDimension(node.getAttribute('width')) ??
    normalizeImageDimension(styleProperty(style, 'width'))
  const height =
    normalizeImageDimension(node.getAttribute('height')) ??
    normalizeImageDimension(styleProperty(style, 'height'))
  if (!width && !height) return null
  return { width, height }
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/** 输出内联 `<img>`（保留尺寸），marked 会原样透传到博客端。 */
export function sizedImageHtml(node: AttributeNode): string {
  const dimensions = imageDimensions(node)
  const attributes = [`src="${escapeAttribute(node.getAttribute('src') ?? '')}"`]
  const alt = node.getAttribute('alt')
  if (alt !== null) attributes.push(`alt="${escapeAttribute(alt)}"`)
  const title = node.getAttribute('title')
  if (title) attributes.push(`title="${escapeAttribute(title)}"`)
  if (dimensions?.width) attributes.push(`width="${dimensions.width}"`)
  if (dimensions?.height) attributes.push(`height="${dimensions.height}"`)
  return `<img ${attributes.join(' ')}>`
}

/**
 * 给 turndown 注册「带尺寸图片输出内联 HTML」规则。
 * 规则最后注册，优先级高于 turndown 内置的 image 规则。
 */
export function registerSizedImageRule(service: TurndownService): void {
  service.addRule('sizedImage', {
    filter: (node) => node.nodeName === 'IMG' && imageDimensions(node) !== null,
    replacement: (_content, node) => sizedImageHtml(node),
  })
}
