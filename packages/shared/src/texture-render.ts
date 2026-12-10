/**
 * 「背景质感」·图片纹样渲染（SPEC §6.10，bead 见 docs/texture-v2.md）。
 *
 * 与 `texture-cn.ts` 的 18 种线稿纹样并列，这一组是从矢量图稿转出的整幅 path，
 * 视觉上更接近「图片」而非「线稿」，因此在管理端单独占一个分区。
 *
 * 两种纹样在使用上完全一样（都是返回一段 SVG 源码交给 CSS 做 `background-image`），
 * 差别只在渲染细节：
 * - 线稿纹样：单层 stroke，颜色参数直接进模板；
 * - 图片纹样：整幅 path 一次性填色，靠 `fill` 而不是 `stroke`。
 *
 * 瓦片尺寸与间距：设计稿里 path 画布是 `iw × ih`，瓦片是 `tw × th`，所以缩放系数
 * `scale = iw / tw`；`density` 控制平铺松紧（0 最密、100 最疏），映射到
 * `spacing = 2.4 - density/100 * 1.65`（与参考实现一致）。
 */

import { TEXTURE_IMAGE_PATTERNS, type TextureImagePattern } from './texture-image.ts'

const SVG_NS = "xmlns='http://www.w3.org/2000/svg'"

const n = (value: number): string => Number(value.toFixed(2)).toString()

export type TextureImagePatternId =
  | 'yunlei'
  | 'tangcao'
  | 'fengniao'
  | 'xiangyun'
  | 'rendong'
  | 'huandai'
  | 'ruyi-img'
  | 'fangsheng-img'
  | 'taotie'

/**
 * 图片纹样 id → 参考实现里的中文键。
 * 中文名作为数据表的键（原文件就是这么组织的），这里只做一层薄映射。
 */
const IMAGE_KEY_BY_ID: Record<TextureImagePatternId, string> = {
  yunlei: '云雷纹',
  tangcao: '唐草纹',
  fengniao: '凤鸟纹',
  xiangyun: '祥云纹',
  rendong: '忍冬纹',
  huandai: '环带纹',
  'ruyi-img': '如意纹(图)',
  'fangsheng-img': '方胜纹(图)',
  taotie: '饕餮纹',
}

export const TEXTURE_IMAGE_PATTERN_OPTIONS: TextureImagePatternId[] = [
  'yunlei',
  'tangcao',
  'fengniao',
  'xiangyun',
  'rendong',
  'huandai',
  'ruyi-img',
  'fangsheng-img',
  'taotie',
]

export const TEXTURE_IMAGE_PATTERN_LABELS: Record<TextureImagePatternId, string> = {
  yunlei: '云雷纹',
  tangcao: '唐草纹',
  fengniao: '凤鸟纹',
  xiangyun: '祥云纹',
  rendong: '忍冬纹',
  huandai: '环带纹',
  'ruyi-img': '如意纹（图）',
  'fangsheng-img': '方胜纹（图）',
  taotie: '饕餮纹',
}

export const TEXTURE_IMAGE_PATTERN_NOTES: Record<TextureImagePatternId, string> = {
  yunlei: '云与雷的螺旋组合，商周青铜器最常见的底纹',
  tangcao: '藤蔓卷曲连绵，唐代金银器与织锦的主流纹样',
  fengniao: '凤鸟展翅，寓意高贵吉祥',
  xiangyun: '祥云层叠，寓意如意顺遂',
  rendong: '忍冬藤蔓，寓意越冬不死、生生不息',
  huandai: '波曲带状，西周青铜器「环带纹」',
  'ruyi-img': '如意云头的繁复变体',
  'fangsheng-img': '方胜的繁复变体',
  taotie: '兽面纹，商周青铜礼器核心纹样',
}

/** 判断一个 id 是否为图片纹样。 */
export function isImagePattern(pattern: string): pattern is TextureImagePatternId {
  return pattern in IMAGE_KEY_BY_ID
}

function definitionFor(pattern: TextureImagePatternId): TextureImagePattern | null {
  const key = IMAGE_KEY_BY_ID[pattern]
  return TEXTURE_IMAGE_PATTERNS[key] ?? null
}

export interface ImageTileOptions {
  /** 平铺松紧，0 = 最密、100 = 最疏。缺省 55（参考实现的默认值）。 */
  density?: number
  /** `交错` 时瓦片翻倍并把副本错半格放进去。 */
  stagger?: boolean
}

/**
 * 生成图片纹样的 SVG 源码。
 *
 * 返回的 SVG 宽高就是平铺单元格尺寸（已含 `density` 与 `stagger` 的影响），
 * 调用方直接把 `density`/`stagger` 之外的缩放交给 CSS `background-size`。
 */
export function textureImagePatternSvg(
  pattern: string,
  lineColor: string,
  options: ImageTileOptions = {},
): string {
  if (!isImagePattern(pattern)) return ''
  const definition = definitionFor(pattern)
  if (!definition) return ''

  const density = Math.min(100, Math.max(0, options.density ?? 55))
  const spacing = 2.4 - (density / 100) * 1.65
  const cellW = Math.round(definition.iw * spacing)
  const cellH = Math.round(definition.ih * spacing)
  const stagger = options.stagger === true
  const width = stagger ? cellW * 2 : cellW
  const height = stagger ? cellH * 2 : cellH

  const scale = (definition.iw / definition.tw).toFixed(5)
  const padX = (cellW - definition.iw) / 2
  const padY = (cellH - definition.ih) / 2
  const place = (x: number, y: number): string =>
    `<use href='#m' transform='translate(${n(x)} ${n(y)}) scale(${scale})'/>`

  const body =
    `<defs><path id='m' d='${definition.d}' fill-rule='evenodd'/></defs>` +
    `<g fill='${lineColor || '#e9d8a6'}'>` +
    place(padX, padY) +
    (stagger ? place(cellW + padX, cellH + padY) : '') +
    `</g>`

  return `<svg ${SVG_NS} width='${width}' height='${height}'>${body}</svg>`
}

/** 图片纹样在给定密度下的单元格尺寸（供 CSS `background-size` 用）。 */
export function textureImageTileSize(
  pattern: string,
  options: ImageTileOptions = {},
): { width: number; height: number } | null {
  if (!isImagePattern(pattern)) return null
  const definition = definitionFor(pattern)
  if (!definition) return null
  const density = Math.min(100, Math.max(0, options.density ?? 55))
  const spacing = 2.4 - (density / 100) * 1.65
  const cellW = Math.round(definition.iw * spacing)
  const cellH = Math.round(definition.ih * spacing)
  const stagger = options.stagger === true
  return { width: stagger ? cellW * 2 : cellW, height: stagger ? cellH * 2 : cellH }
}
