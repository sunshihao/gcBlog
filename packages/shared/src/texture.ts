/**
 * 「背景质感」——无缝平铺图案与 CSS 生成（SPEC §6.10，bead blog-lex）。
 *
 * 图案几何直接移植自用户提供的演示页 `docs/reference/texture-background.html`
 * （8 种无缝图案 + 纸张颗粒 + 暗角）。管理端实时预览与博客端构建产物都从这里
 * 取同一份图案定义与同一套 CSS 变量名（`--tex-*`），保证「所调即所得」。
 *
 * 纯函数、零运行时依赖：浏览器（管理端 bundle）与 Node（构建脚本）都能直接用。
 */

import {
  TEXTURE_CN_PATTERNS,
  TEXTURE_CN_PATTERN_OPTIONS,
  textureCnPatternSvg,
  textureCnTileSize,
  type TextureCnPatternId,
} from './texture-cn.ts'
import {
  isImagePattern,
  TEXTURE_IMAGE_PATTERN_OPTIONS,
  textureImagePatternSvg,
  textureImageTileSize,
  type TextureImagePatternId,
} from './texture-render.ts'

export type TexturePatternId =
  | 'none'
  | 'floral'
  | 'daisy'
  | 'badge'
  | 'deco'
  | 'argyle'
  | 'star'
  | 'chevron'
  | 'sunburst'

export type TextureScope = 'home' | 'post' | 'archive' | 'page' | 'site' | 'body' | 'hero'

/** 主/副图案的可选值（`none` 排第一，即「无」）。 */
export const TEXTURE_PATTERN_OPTIONS: TexturePatternId[] = [
  'none',
  'floral',
  'daisy',
  'badge',
  'deco',
  'argyle',
  'star',
  'chevron',
  'sunburst',
]

export const TEXTURE_PATTERN_LABELS: Record<TexturePatternId, string> = {
  none: '无',
  floral: '复古花卉',
  daisy: '小碎花',
  badge: '复古徽章',
  deco: '装饰艺术',
  argyle: '菱格',
  star: '星芒',
  chevron: '山形纹',
  sunburst: '日芒',
}

/** `bg_texture_scope` 的可选值；顺序即管理端 chip 的展示顺序。 */
export const TEXTURE_SCOPE_OPTIONS: TextureScope[] = [
  'home',
  'post',
  'archive',
  'page',
  'site',
  'body',
  'hero',
]

export const TEXTURE_SCOPE_LABELS: Record<TextureScope, string> = {
  home: '首页',
  post: '文章详情',
  archive: '归档/分类/标签',
  page: '独立页',
  site: '全站',
  body: '仅 body 背景',
  hero: '仅首页 hero',
}

/**
 * 生效范围归一化（SPEC §6.10）：含 `site` 时忽略其它选项；
 * `body` 与 `hero` 互斥，同时出现时保留 `hero`。
 * 其余值保持调用方顺序并去重。
 */
export function normalizeTextureScope(items: readonly string[]): string[] {
  const unique: string[] = []
  for (const item of items) {
    if (!unique.includes(item)) unique.push(item)
  }
  if (unique.includes('site')) return ['site']
  if (unique.includes('body') && unique.includes('hero')) {
    return unique.filter((item) => item !== 'body')
  }
  return unique
}

/* ------------------------------------------------------------------ */
/* 图案几何（与参考页一致：边缘元素在对边复制，保证平铺无接缝）        */
/* ------------------------------------------------------------------ */

const SVG_NS = "xmlns='http://www.w3.org/2000/svg'"

function svg(w: number, h: number, body: string): string {
  return `<svg ${SVG_NS} width='${w}' height='${h}'>${body}</svg>`
}

/** `fill='none' stroke=…` 的公共描边属性。 */
function st(color: string, opacity: number, width: number): string {
  return `fill='none' stroke='${color}' stroke-opacity='${opacity}' stroke-width='${width}'`
}

function use(id: string, x: number, y: number, scale = 1, rotate = 0): string {
  return `<use href='#${id}' transform='translate(${x} ${y}) rotate(${rotate}) scale(${scale})'/>`
}

function polar(cx: number, cy: number, r: number, angle: number): [number, number] {
  return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)]
}

function join(parts: string[]): string {
  return parts.join('')
}

const PETALS = [0, 1, 2, 3, 4]
  .map((i) => `<ellipse cx='0' cy='-11' rx='5.5' ry='10' transform='rotate(${i * 72})'/>`)
  .join('')

/** 花卉图案共用的 `<defs>`：五瓣花 + 叶片。 */
function flowerDefs(color: string): string {
  return (
    `<defs><g id='f' ${st(color, 0.55, 1.1)}>${PETALS}` +
    `<circle r='3.6' fill='${color}' fill-opacity='.5'/>` +
    `<circle r='7' stroke-dasharray='1 2'/></g>` +
    `<path id='l' d='M4 0C10-7 20-7 26 0C20 7 10 7 4 0Z' ` +
    `fill='${color}' fill-opacity='.14' stroke='${color}' stroke-opacity='.4' stroke-width='.9'/></defs>`
  )
}

interface TexturePattern {
  width: number
  height: number
  svg: (lineColor: string) => string
}

const PATTERNS: Record<Exclude<TexturePatternId, 'none'>, TexturePattern> = {
  floral: {
    width: 120,
    height: 120,
    svg: (color) =>
      svg(
        120,
        120,
        flowerDefs(color) +
          use('f', 60, 60, 1.15) +
          join([45, 135, 225, 315].map((rotate) => use('l', 60, 60, 1.7, rotate))) +
          join(
            (
              [
                [0, 0, 45],
                [120, 0, 135],
                [0, 120, -45],
                [120, 120, 225],
              ] as const
            ).map(([x, y, rotate]) => use('f', x, y, 1.15) + use('l', x, y, 1.7, rotate)),
          ) +
          join(
            (
              [
                [60, 0],
                [60, 120],
                [0, 60],
                [120, 60],
              ] as const
            ).map(([x, y]) => use('f', x, y, 0.45)),
          ),
      ),
  },
  daisy: {
    width: 64,
    height: 64,
    svg: (color) =>
      svg(
        64,
        64,
        flowerDefs(color) +
          use('f', 16, 16, 0.55) +
          use('f', 48, 48, 0.55) +
          use('f', 48, 16, 0.3) +
          use('f', 16, 48, 0.3) +
          join(
            (
              [
                [16, 16, 45],
                [16, 16, 135],
                [48, 48, 225],
                [48, 48, 315],
              ] as const
            ).map(([x, y, rotate]) => use('l', x, y, 0.8, rotate)),
          ),
      ),
  },
  badge: {
    width: 140,
    height: 140,
    svg: (color) => {
      const dots = join(
        [...Array(16)].map((_, i) => {
          const [x, y] = polar(70, 70, 29, (i * Math.PI) / 8)
          return `<circle cx='${x.toFixed(1)}' cy='${y.toFixed(1)}' r='1.1'/>`
        }),
      )
      return svg(
        140,
        140,
        `<defs><path id='d' d='M0-7L4 0 0 7-4 0Z'/></defs>` +
          `<g fill='${color}' fill-opacity='.5'>${dots}` +
          join(
            (
              [
                [0, 0],
                [140, 0],
                [0, 140],
                [140, 140],
              ] as const
            ).map(([x, y]) => `<use href='#d' x='${x}' y='${y}'/>`),
          ) +
          join(
            (
              [
                [70, 0],
                [70, 140],
                [0, 70],
                [140, 70],
              ] as const
            ).map(([x, y]) => `<circle cx='${x}' cy='${y}' r='2'/>`),
          ) +
          `</g><g ${st(color, 0.5, 1.2)}>` +
          `<circle cx='70' cy='70' r='36'/><circle cx='70' cy='70' r='33.5' stroke-width='.6'/>` +
          `<circle cx='70' cy='70' r='22'/>` +
          `<polygon fill='${color}' fill-opacity='.3' points='70,52 74.2,64.2 87.1,64.4 76.9,72.2 80.6,84.6 70,77.2 59.4,84.6 63.1,72.2 52.9,64.4 65.8,64.2'/></g>`,
      )
    },
  },
  deco: {
    width: 40,
    height: 40,
    svg: (color) =>
      svg(
        40,
        40,
        `<g ${st(color, 0.42, 1)}>` +
          join(
            (
              [
                [0, 0],
                [40, 0],
                [0, 40],
                [40, 40],
                [20, 20],
              ] as const
            ).map(([x, y]) =>
              join([14, 10, 6, 2].map((r) => `<circle cx='${x}' cy='${y}' r='${r}'/>`)),
            ),
          ) +
          `</g>`,
      ),
  },
  argyle: {
    width: 40,
    height: 40,
    svg: (color) =>
      svg(
        40,
        40,
        `<g ${st(color, 0.5, 1)}><path d='M20 0L40 20 20 40 0 20Z'/>` +
          `<path d='M20 9L31 20 20 31 9 20Z' stroke-opacity='.28'/></g>` +
          `<g fill='${color}' fill-opacity='.5'><circle cx='20' cy='20' r='1.6'/>` +
          join(
            (
              [
                [0, 0],
                [40, 0],
                [0, 40],
                [40, 40],
              ] as const
            ).map(([x, y]) => `<circle cx='${x}' cy='${y}' r='2'/>`),
          ) +
          `</g>`,
      ),
  },
  star: {
    width: 60,
    height: 60,
    svg: (color) =>
      svg(
        60,
        60,
        `<defs><g id='s' ${st(color, 0.5, 1)}>` +
          `<rect x='-11' y='-11' width='22' height='22'/>` +
          `<rect x='-11' y='-11' width='22' height='22' transform='rotate(45)'/>` +
          `<circle r='3' fill='${color}' fill-opacity='.45'/></g></defs>` +
          join(
            (
              [
                [30, 30],
                [0, 0],
                [60, 0],
                [0, 60],
                [60, 60],
              ] as const
            ).map(([x, y]) => use('s', x, y)),
          ) +
          `<g fill='${color}' fill-opacity='.45'>` +
          join(
            (
              [
                [30, 0],
                [30, 60],
                [0, 30],
                [60, 30],
              ] as const
            ).map(([x, y]) => `<circle cx='${x}' cy='${y}' r='1.6'/>`),
          ) +
          `</g>`,
      ),
  },
  chevron: {
    width: 40,
    height: 10,
    svg: (color) =>
      svg(
        40,
        10,
        `<g ${st(color, 0.5, 1.2)} stroke-linejoin='round'>` +
          `<path d='M0 12L20 2L40 12M0 2L20-8L40 2'/></g>` +
          `<g transform='translate(0 5)' ${st(color, 0.22, 0.8)}>` +
          `<path d='M0 12L20 2L40 12M0 2L20-8L40 2'/></g>`,
      ),
  },
  sunburst: {
    width: 60,
    height: 60,
    svg: (color) => {
      const sun = (x: number, y: number): string =>
        `<g transform='translate(${x} ${y})' ${st(color, 0.5, 1)}>` +
        `<circle r='5'/><circle r='2' fill='${color}' fill-opacity='.45'/>` +
        join(
          [...Array(16)].map((_, i) => {
            const angle = (i * Math.PI) / 8
            const radius = i % 2 ? 12 : 16
            const [x1, y1] = polar(0, 0, 8, angle)
            const [x2, y2] = polar(0, 0, radius, angle)
            return `<path d='M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}'/>`
          }),
        ) +
        `</g>`
      return svg(
        60,
        60,
        join(
          (
            [
              [30, 30],
              [0, 0],
              [60, 0],
              [0, 60],
              [60, 60],
            ] as const
          ).map(([x, y]) => sun(x, y)),
        ),
      )
    },
  },
}

/** 图案的原始平铺尺寸（px，scale=100 时）。`none` 返回 null。 */
/** 按 `bg_pattern_scale`（50–200）放大/缩小瓦片尺寸。 */
function applyScale(
  base: { width: number; height: number },
  scale: number,
): { width: number; height: number } {
  const factor = Math.min(400, Math.max(25, scale)) / 100
  return {
    width: Math.round(base.width * factor),
    height: Math.round(base.height * factor),
  }
}

export function textureTileSize(
  pattern: string,
  scale = 100,
  tileOptions?: { density?: number; stagger?: boolean },
): { width: number; height: number } | null {
  if (pattern === 'none') return null
  // 图片纹样（整幅 path）与线稿纹样走各自的尺寸表。
  if (isImagePattern(pattern)) {
    const base = textureImageTileSize(pattern, tileOptions)
    if (!base) return null
    return applyScale(base, scale)
  }
  if (pattern in TEXTURE_CN_PATTERNS) return textureCnTileSize(pattern, scale)
  const definition = PATTERNS[pattern as Exclude<TexturePatternId, 'none'>]
  if (!definition) return null
  return applyScale({ width: definition.width, height: definition.height }, scale)
}

/** 把 SVG 字符串编码成 CSS `url("data:image/svg+xml,…")`。 */
export function textureSvgUrl(svgSource: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svgSource.replace(/\s+/g, ' ').trim())}")`
}

/**
 * 图案的 data-URI。`opacity` 缺省 1（参考页的「图案层单独 ::before + opacity
 * 变量」策略下，SVG 本身保持不透明；管理端预览需要单层合成时才把透明度烘进 SVG）。
 * `none` 返回空串。
 */
export function texturePatternUrl(
  pattern: string,
  lineColor: string,
  opacity = 1,
  tileOptions?: { density?: number; stagger?: boolean },
): string {
  if (pattern === 'none') return ''
  // 优先级：图片纹样 → 中国传统纹样 → 经典图案。
  const source = isImagePattern(pattern)
    ? textureImagePatternSvg(pattern, lineColor || '#e9d8a6', tileOptions)
    : pattern in TEXTURE_CN_PATTERNS
      ? textureCnPatternSvg(pattern, lineColor || '#e9d8a6')
      : PATTERNS[pattern as Exclude<TexturePatternId, 'none'>]?.svg(lineColor || '#e9d8a6') ?? ''
  if (!source) return ''
  if (opacity >= 1) return textureSvgUrl(source)
  const clamped = Math.max(0, opacity)
  const stamped = source.replace('<svg ', `<svg opacity='${clamped.toFixed(2)}' `)
  return textureSvgUrl(stamped)
}

/** 纸张颗粒层的 data-URI；`grain` 为 0–100。 */
export function textureGrainUrl(grain: number): string {
  const intensity = Math.min(100, Math.max(0, grain)) / 100
  const source =
    `<svg ${SVG_NS} width='220' height='220' opacity='${intensity.toFixed(2)}'>` +
    `<filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='3' stitchTiles='stitch'/>` +
    `<feColorMatrix values='0 0 0 0 .1 0 0 0 0 .08 0 0 0 0 .05 0 0 0 .45 0'/></filter>` +
    `<rect width='100%' height='100%' filter='url(#n)'/></svg>`
  return textureSvgUrl(source)
}

/** 暗角层（radial-gradient），`vignette` 为 0–100；返回 null 表示不输出该层。 */
export function textureVignetteLayer(vignette: number): string | null {
  if (!(vignette > 0)) return null
  const v = Math.min(100, Math.max(0, vignette)) / 100
  return (
    `radial-gradient(ellipse at 50% 35%,rgba(255,240,200,${(0.14 * v).toFixed(2)}),` +
    `rgba(0,0,0,${(0.7 * v).toFixed(2)}) 100%)`
  )
}

/* ------------------------------------------------------------------ */
/* 从 theme 值到 CSS                                                   */
/* ------------------------------------------------------------------ */

export interface TextureSettings {
  enabled: boolean
  scope: string[]
  /** 经典图案 id、中国传统纹样 id 或图片纹样 id，`none` 表示关闭。 */
  pattern: string
  patternSub: string
  patternOpacity: number
  patternSubOpacity: number
  grain: number
  vignette: number
  scale: number
  color: string
  lineColor: string
  colorDark: string
  lineColorDark: string
  fixed: boolean
  themeAware: boolean
  /** 图片纹样专用：平铺疏密，0 最密 / 100 最疏。 */
  density: number
  /** 叠加副本强度：0 关；1–50 只横向错半格；51–100 再加纵向。 */
  offset: number
  /** 页面内生效区域（与 `scope` 的页面级筛选是两套，可叠加）。 */
  region: TextureRegion
  /** 区域范围（%），配合 mask 使用。 */
  regionRange: number
  /** 边缘过渡宽度（%）。 */
  regionFade: number
  /** 「边框层」区域的层数（1–6）。 */
  regionLayers: number
  /** 平铺排列：`grid` 方格 / `stagger` 交错。 */
  layout: TextureLayout
}

/** 页面内生效区域。 */
export type TextureRegion =
  | 'all'
  | 'edge'
  | 'border'
  | 'center'
  | 'top'
  | 'bottom'
  | 'left'
  | 'right'
  | 'corners'
  | 'diagonal'
  | 'band'

export const TEXTURE_REGION_OPTIONS: TextureRegion[] = [
  'all',
  'edge',
  'border',
  'center',
  'top',
  'bottom',
  'left',
  'right',
  'corners',
  'diagonal',
  'band',
]

export const TEXTURE_REGION_LABELS: Record<TextureRegion, string> = {
  all: '全屏',
  edge: '仅边缘',
  border: '边框层',
  center: '仅中心',
  top: '上半',
  bottom: '下半',
  left: '左半',
  right: '右半',
  corners: '四角',
  diagonal: '对角带',
  band: '横带',
}

export type TextureLayout = 'grid' | 'stagger'

export const TEXTURE_LAYOUT_OPTIONS: TextureLayout[] = ['grid', 'stagger']

export const TEXTURE_LAYOUT_LABELS: Record<TextureLayout, string> = {
  grid: '方格',
  stagger: '交错',
}

function asRegion(value: unknown, fallback: TextureRegion): TextureRegion {
  if (typeof value === 'string' && (TEXTURE_REGION_OPTIONS as string[]).includes(value)) {
    return value as TextureRegion
  }
  return fallback
}

function asLayout(value: unknown, fallback: TextureLayout): TextureLayout {
  if (typeof value === 'string' && (TEXTURE_LAYOUT_OPTIONS as string[]).includes(value)) {
    return value as TextureLayout
  }
  return fallback
}

function asNumber(value: unknown, fallback: number): number {
  const numeric = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(numeric) ? numeric : fallback
}

function asPattern(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  // 经典 8 种 + 中国传统纹样 18 种 + 图片纹样 9 种都合法。
  if ((TEXTURE_PATTERN_OPTIONS as string[]).includes(value)) return value
  if ((TEXTURE_CN_PATTERN_OPTIONS as string[]).includes(value)) return value
  if (TEXTURE_IMAGE_PATTERN_OPTIONS.includes(value as TextureImagePatternId)) return value
  return fallback
}

/** 把 `GET /api/theme` 的 `values` 解析成带默认值的质感设置。 */
export function textureSettingsFromValues(values: Record<string, unknown>): TextureSettings {
  return {
    enabled: values.bg_texture_enabled === true,
    scope: normalizeTextureScope(
      Array.isArray(values.bg_texture_scope)
        ? values.bg_texture_scope.filter((item): item is string => typeof item === 'string')
        : ['home', 'post'],
    ),
    pattern: asPattern(values.bg_pattern, 'none'),
    patternSub: asPattern(values.bg_pattern_sub, 'none'),
    patternOpacity: asNumber(values.bg_pattern_opacity, 100),
    patternSubOpacity: asNumber(values.bg_pattern_sub_opacity, 45),
    grain: asNumber(values.bg_grain, 60),
    vignette: asNumber(values.bg_vignette, 50),
    scale: asNumber(values.bg_pattern_scale, 100),
    color: typeof values.bg_color === 'string' && values.bg_color ? values.bg_color : '#1f3b31',
    lineColor:
      typeof values.bg_line_color === 'string' && values.bg_line_color
        ? values.bg_line_color
        : '#e9d8a6',
    colorDark:
      typeof values.bg_color_dark === 'string' && values.bg_color_dark
        ? values.bg_color_dark
        : '#1c1b1a',
    lineColorDark:
      typeof values.bg_line_color_dark === 'string' && values.bg_line_color_dark
        ? values.bg_line_color_dark
        : '#f4efe3',
    fixed: values.bg_texture_fixed !== false,
    themeAware: values.bg_texture_theme_aware !== false,
    density: asNumber(values.bg_pattern_density, 55),
    offset: asNumber(values.bg_pattern_offset, 0),
    region: asRegion(values.bg_texture_region, 'all'),
    regionRange: asNumber(values.bg_region_range, 50),
    regionFade: asNumber(values.bg_region_fade, 25),
    regionLayers: asNumber(values.bg_region_layers, 1),
    layout: asLayout(values.bg_pattern_layout, 'stagger'),
  }
}

export type TextureColorMode = 'light' | 'dark'

/**
 * 生成 `--tex-*` CSS 变量（SPEC §6.10）。管理端预览直接把这些变量挂到预览框上，
 * 博客端在 `<body>`/`<html>` 上使用同名变量，两边布局与配色完全一致：
 *
 *   --tex-bg / --tex-line           底色、线色
 *   --tex-pattern / --tex-pattern-sub   图案 data-URI（不透明，透明度走单独的变量）
 *   --tex-size / --tex-size-sub     平铺尺寸（`Wpx Hpx`）
 *   --tex-opacity / --tex-opacity-sub   图案层透明度（0–1）
 *   --tex-grain / --tex-vignette    颗粒、暗角层的透明度（0–1）
 *   --tex-layers / --tex-sizes / --tex-positions / --tex-repeats
 *       合成好的 background-* 列表（管理端预览用；博客端可用伪元素分层）
 */
export function textureCssVariables(
  settings: TextureSettings,
  mode: TextureColorMode = 'light',
): Record<string, string> {
  const dark = mode === 'dark' && settings.themeAware
  const background = dark ? settings.colorDark : settings.color
  const line = dark ? settings.lineColorDark : settings.lineColor

  const mainOpacity = Math.min(100, Math.max(0, settings.patternOpacity)) / 100
  const subOpacity = Math.min(100, Math.max(0, settings.patternSubOpacity)) / 100
  const grain = Math.min(100, Math.max(0, settings.grain)) / 100
  const vignette = Math.min(100, Math.max(0, settings.vignette))

  const tileOptions = { density: settings.density, stagger: settings.layout === 'stagger' }
  const mainUrl = texturePatternUrl(settings.pattern, line, 1, tileOptions)
  const subUrl = texturePatternUrl(settings.patternSub, line, 1, tileOptions)
  const mainSize = textureTileSize(settings.pattern, settings.scale, tileOptions)
  const subTile = textureTileSize(settings.patternSub, settings.scale, tileOptions)
  const subSize = subTile
    ? { width: Math.round(subTile.width * 1.8), height: Math.round(subTile.height * 1.8) }
    : null

  const mask = textureRegionMask(settings.region, {
    range: settings.regionRange,
    fade: settings.regionFade,
    layers: settings.regionLayers,
    frameW: mainSize?.width,
    frameH: mainSize?.height,
    // 原页 `unit`：图片纹样且「方格」排列时按整格算，其余按半格。
    unit: isImagePattern(settings.pattern) && settings.layout === 'grid' ? 1 : 0.5,
  })

  const layers: string[] = []
  const sizes: string[] = []
  const positions: string[] = []
  const repeats: string[] = []

  if (grain > 0) {
    layers.push(textureGrainUrl(settings.grain))
    sizes.push('220px 220px')
    positions.push('0 0')
    repeats.push('repeat')
  }
  const vignetteLayer = textureVignetteLayer(vignette)
  if (vignetteLayer) {
    layers.push(vignetteLayer)
    sizes.push('cover')
    positions.push('0 0')
    repeats.push('no-repeat')
  }
  if (settings.pattern !== 'none' && mainOpacity > 0 && mainUrl && mainSize) {
    layers.push(mainUrl)
    sizes.push(`${mainSize.width}px ${mainSize.height}px`)
    positions.push('0 0')
    repeats.push('repeat')

    // 叠加副本（bg_pattern_offset）：半格错位再压一层。
    // ::before 只有单一 --tex-opacity，所以要区分强度只能把透明度烘进各层 SVG。
    // 1–50 只做横向错位；51–100 再补一层纵向错位。
    const offset = Math.min(100, Math.max(0, settings.offset))
    if (offset > 0) {
      const horizontalAlpha = Math.min(1, offset / 50) * mainOpacity
      if (horizontalAlpha > 0) {
        layers.push(texturePatternUrl(settings.pattern, line, horizontalAlpha, tileOptions))
        sizes.push(`${mainSize.width}px ${mainSize.height}px`)
        positions.push(`${(mainSize.width / 2).toFixed(2)}px 0`)
        repeats.push('repeat')
      }
      if (offset > 50) {
        const verticalAlpha = ((offset - 50) / 50) * mainOpacity
        if (verticalAlpha > 0) {
          layers.push(texturePatternUrl(settings.pattern, line, verticalAlpha, tileOptions))
          sizes.push(`${mainSize.width}px ${mainSize.height}px`)
          positions.push(`0 ${(mainSize.height / 2).toFixed(2)}px`)
          repeats.push('repeat')
        }
      }
    }
  }
  if (settings.patternSub !== 'none' && subOpacity > 0 && subUrl && subSize) {
    layers.push(subUrl)
    sizes.push(`${subSize.width}px ${subSize.height}px`)
    positions.push('23px 17px')
    repeats.push('repeat')
  }

  return {
    '--tex-bg': background,
    '--tex-line': line,
    '--tex-pattern': mainUrl || 'none',
    '--tex-pattern-sub': subUrl || 'none',
    '--tex-size': mainSize ? `${mainSize.width}px ${mainSize.height}px` : 'auto',
    '--tex-size-sub': subSize ? `${subSize.width}px ${subSize.height}px` : 'auto',
    '--tex-opacity': mainOpacity.toFixed(2),
    '--tex-opacity-sub': subOpacity.toFixed(2),
    '--tex-grain': grain.toFixed(2),
    '--tex-vignette': (vignette / 100).toFixed(2),
    '--tex-layers': layers.length > 0 ? layers.join(', ') : 'none',
    '--tex-sizes': sizes.length > 0 ? sizes.join(', ') : 'auto',
    '--tex-positions': positions.length > 0 ? positions.join(', ') : '0 0',
    '--tex-repeats': repeats.length > 0 ? repeats.join(', ') : 'repeat',
    '--tex-attachment': settings.fixed ? 'fixed' : 'scroll',
    '--tex-mask': mask || 'none',
  }
}

/**
 * 生成 `mask-image` 值，把图案限制在页面某个区域。
 *
 * **逐行对齐参考页 `maskCss()`（无缝质感背景 (2).html）**——2026-12-10 修正：
 * 早先版本把「上下左右半」的渐变方向写反、把「仅边缘」实现成四条硬边 linear，
 * 与原设计不符（原设计是椭圆径向渐变，中心透明、边缘实心，柔过渡）。
 *
 * 核心算法：`st(b)` 把边界 b 扩成 `[b - fade/2, b + fade/2]` 的软过渡带，
 * 所有 11 种区域都由这一条规则拼出，不做硬切。
 *
 * `frameW/frameH` 只在「边框层」用得到：原页按窗口算出「整数倍瓦片」的厚度，
 * 服务端渲染时不知道视口尺寸，所以用 `min(px, Nvh)` 双重封顶——既保留整数倍
 * 意图，又不会在小视口上糊成整屏。
 */
export function textureRegionMask(
  region: TextureRegion,
  options: {
    /** 区域范围 10–90（%）。 */
    range?: number
    /** 边缘过渡 0–60（%）。 */
    fade?: number
    /** 边框层数 1–6。 */
    layers?: number
    /** 单格宽（px），边框层用。 */
    frameW?: number
    /** 单格高（px），边框层用。 */
    frameH?: number
    /** 边框层的瓦片单元系数：图片纹样「方格」为 1，其余 0.5（原页 `unit`）。 */
    unit?: number
  } = {},
): string {
  if (region === 'all') return ''

  const p = Math.min(90, Math.max(10, options.range ?? 50))
  const fade = Math.min(60, Math.max(0, options.fade ?? 25))
  const round1 = (value: number): number => Math.round(value * 10) / 10

  /** 边界 → [起, 止] 软过渡区间。 */
  const softEdge = (boundary: number): [number, number] => [
    round1(Math.max(0, boundary - fade / 2)),
    round1(Math.min(100, boundary + fade / 2)),
  ]
  const linear = (direction: string, boundary: number): string => {
    const [from, to] = softEdge(boundary)
    return `linear-gradient(${direction},#000 ${from}%,transparent ${to}%)`
  }
  const radial = (at: string, boundary: number): string => {
    const [from, to] = softEdge(boundary)
    return `radial-gradient(circle at ${at},#000 ${from}%,transparent ${to}%)`
  }
  /** 带状：中间一条实心带，两侧各留 fade/2 的过渡。 */
  const band = (direction: string): string => {
    const half = p / 2
    const outer = round1(50 - half - fade / 2)
    const innerTop = round1(50 - half + fade / 2)
    const innerBottom = round1(50 + half - fade / 2)
    const outerEnd = round1(50 + half + fade / 2)
    return `linear-gradient(${direction},transparent ${outer}%,#000 ${innerTop}%,#000 ${innerBottom}%,transparent ${outerEnd}%)`
  }

  switch (region) {
    case 'edge': {
      // 仅边缘：椭圆从中心透明渐到边缘实心（原页 `radial-gradient(ellipse …)`）。
      const [from, to] = softEdge(100 - p)
      return `radial-gradient(ellipse at 50% 50%,transparent ${from}%,#000 ${to}%)`
    }
    case 'center': {
      // 仅中心：与「仅边缘」互补，中心实心。
      const [from, to] = softEdge(p)
      return `radial-gradient(ellipse at 50% 50%,#000 ${from}%,transparent ${to}%)`
    }
    case 'border': {
      // 边框层：四条边各自一条硬渐变，厚度按「整数瓦片 × 层数」。
      // 原页按视口算整数格；SSR 不知视口，用 min(px, vh/vw) 封顶防糊屏。
      const layers = Math.min(6, Math.max(1, options.layers ?? 1))
      const unit = options.unit ?? 0.5
      const thicknessX = layers * unit * Math.max(1, options.frameW ?? 60)
      const thicknessY = layers * unit * Math.max(1, options.frameH ?? 60)
      const capPct = Math.min(30, layers * 6)
      const stopX = `min(${thicknessX.toFixed(2)}px,${capPct}vw)`
      const stopY = `min(${thicknessY.toFixed(2)}px,${capPct}vh)`
      return [
        `linear-gradient(to bottom,#000 ${stopY},transparent ${stopY})`,
        `linear-gradient(to top,#000 ${stopY},transparent ${stopY})`,
        `linear-gradient(to right,#000 ${stopX},transparent ${stopX})`,
        `linear-gradient(to left,#000 ${stopX},transparent ${stopX})`,
      ].join(',')
    }
    // 四个半区：注意方向与原页一致（上半用 to bottom，下半用 to top）。
    case 'top':
      return linear('to bottom', p)
    case 'bottom':
      return linear('to top', p)
    case 'left':
      return linear('to right', p)
    case 'right':
      return linear('to left', p)
    case 'corners':
      // 四角：四个圆，半径系数 0.7（原页 `cir(at, p*0.7)`）。
      return ['0 0', '100% 0', '0 100%', '100% 100%']
        .map((at) => radial(at, p * 0.7))
        .join(',')
    case 'diagonal':
      return band('135deg')
    case 'band':
      return band('to bottom')
    default:
      return ''
  }
}

/**
 * 参考页的单层合成顺序（颗粒 → 暗角 → 主图案 → 副图案，先列出的在最上层），
 * 透明度直接烘进各层，供不需要伪元素分层的场景（如管理端缩略预览）使用。
 */
export function textureBackgroundStyle(
  settings: TextureSettings,
  mode: TextureColorMode = 'light',
): Record<string, string> {
  const dark = mode === 'dark' && settings.themeAware
  const line = dark ? settings.lineColorDark : settings.lineColor
  const mainOpacity = Math.min(100, Math.max(0, settings.patternOpacity)) / 100
  const subOpacity = Math.min(100, Math.max(0, settings.patternSubOpacity)) / 100
  const mainSize = textureTileSize(settings.pattern, settings.scale)
  const subTile = textureTileSize(settings.patternSub, settings.scale)
  const subSize = subTile
    ? { width: Math.round(subTile.width * 1.8), height: Math.round(subTile.height * 1.8) }
    : null

  const layers: string[] = []
  const sizes: string[] = []
  const positions: string[] = []
  const repeats: string[] = []

  if (settings.grain > 0) {
    layers.push(textureGrainUrl(settings.grain))
    sizes.push('220px 220px')
    positions.push('0 0')
    repeats.push('repeat')
  }
  const vignetteLayer = textureVignetteLayer(settings.vignette)
  if (vignetteLayer) {
    layers.push(vignetteLayer)
    sizes.push('cover')
    positions.push('0 0')
    repeats.push('no-repeat')
  }
  if (settings.pattern !== 'none' && mainOpacity > 0 && mainSize) {
    layers.push(texturePatternUrl(settings.pattern, line, mainOpacity))
    sizes.push(`${mainSize.width}px ${mainSize.height}px`)
    positions.push('0 0')
    repeats.push('repeat')
  }
  if (settings.patternSub !== 'none' && subOpacity > 0 && subSize) {
    layers.push(texturePatternUrl(settings.patternSub, line, subOpacity))
    sizes.push(`${subSize.width}px ${subSize.height}px`)
    positions.push('23px 17px')
    repeats.push('repeat')
  }

  return {
    backgroundColor: dark ? settings.colorDark : settings.color,
    backgroundImage: layers.length > 0 ? layers.join(', ') : 'none',
    backgroundSize: sizes.length > 0 ? sizes.join(', ') : 'auto',
    backgroundPosition: positions.length > 0 ? positions.join(', ') : '0 0',
    backgroundRepeat: repeats.length > 0 ? repeats.join(', ') : 'repeat',
    backgroundAttachment: 'scroll',
  }
}
