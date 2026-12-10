/**
 * 「背景质感」·中国传统纹样（SPEC §6.10）。
 *
 * 18 种可无缝平铺的中式传统纹样，与 `texture.ts` 里的 8 种经典图案并列，
 * 在管理端「主图案 / 副图案」里各占一个独立分区展示。
 *
 * 2026-12-10 按 `无缝质感背景 (2).html` **整批替换**：移除 8 种（万字纹、万字不到头、
 * 八卦纹、八宝纹、卷草纹、团花纹、联珠纹、龟背纹），新增 8 种（蝙蝠纹、莲花纹、
 * 梅花纹、海棠纹、鱼鳞纹、蝴蝶纹、竹叶纹、葫芦纹）。旧 id 登记在
 * `LEGACY_CN_PATTERN_IDS`，渲染时兜底为「无」。
 *
 * 设计约束：
 * - 纯线稿，只用 `stroke` 与低透明度 `fill`，颜色由 `bg_line_color` 注入；
 * - 每块瓦片的接缝处复制元素，保证四边可平铺；
 * - 零运行时依赖，浏览器与 Node 都能直接调用。
 */

const SVG_NS = "xmlns='http://www.w3.org/2000/svg'"

const wrap = (w: number, h: number, body: string): string =>
  `<svg ${SVG_NS} width='${w}' height='${h}'>${body}</svg>`

/** 描边属性组。 */
const st = (color: string, opacity: number, width: number): string =>
  `fill='none' stroke='${color}' stroke-opacity='${opacity}' stroke-width='${width}'`

const n = (value: number): string => Number(value.toFixed(2)).toString()

/** 单条描边路径（圆头圆角，线稿风格统一）。 */
const cp = (c: string, d: string, opacity = 0.5, width = 1.1): string =>
  `<path d='${d}' ${st(c, opacity, width)} stroke-linecap='round' stroke-linejoin='round'/>`

/** 填充圆点。 */
const dot = (cx: number, cy: number, r: number, opacity = 1): string =>
  `<circle cx='${n(cx)}' cy='${n(cy)}' r='${n(r)}'${
    opacity === 1 ? '' : ` fill-opacity='${opacity}'`
  }/>`

/** 平移 + 旋转 + 缩放一个片段。 */
const tf = (x: number, y: number, scale: number, rotate: number, body: string): string =>
  `<g transform='translate(${n(x)} ${n(y)}) rotate(${n(rotate)}) scale(${n(scale)})'>${body}</g>`

/** `<use>` 引用一个已在 `<defs>` 里定义的 id。 */
const use = (id: string, x: number, y: number, scale = 1, rotate = 0): string =>
  `<use href='#${id}' transform='translate(${n(x)} ${n(y)}) rotate(${n(rotate)}) scale(${n(scale)})'/>`

const J = (items: ReadonlyArray<string>): string => items.join('')

/** `[0,1,...,count-1]`。 */
const R = (count: number): number[] => [...Array(count).keys()]

/** 五瓣花 + 叶片的共享 `defs`（缠枝纹用）。 */
const fdef = (c: string): string =>
  `<defs><g id='f' ${st(c, 0.55, 1.1)}>` +
  J(R(5).map((i) => `<ellipse cx='0' cy='-11' rx='5.5' ry='10' transform='rotate(${i * 72})'/>`)) +
  `<circle r='3.6' fill='${c}' fill-opacity='.5'/><circle r='7' stroke-dasharray='1 2'/></g>` +
  `<path id='l' d='M4 0C10-7 20-7 26 0C20 7 10 7 4 0Z' fill='${c}' fill-opacity='.14' ` +
  `stroke='${c}' stroke-opacity='.4' stroke-width='.9'/></defs>`

export type TextureCnPatternId =
  | 'huiwen'
  | 'yunwen'
  | 'ruyi'
  | 'bianfu'
  | 'tongqian'
  | 'shuiwen'
  | 'binglie'
  | 'chanzhi'
  | 'lianhua'
  | 'meihua'
  | 'baoxiang'
  | 'haitang'
  | 'yulin'
  | 'panchang'
  | 'fangsheng'
  | 'hudie'
  | 'zhuye'
  | 'hulu'

/**
 * 已下线的旧纹样 id → 中文名。它们可能还留在历史 `theme_config` 里，
 * `textureCnPatternSvg()` 对它们返回空串（前台按「无」渲染）。
 */
export const LEGACY_CN_PATTERN_IDS: Readonly<Record<string, string>> = {
  wanzi: '万字纹',
  wanbufang: '万字不到头',
  bagua: '八卦纹',
  babao: '八宝纹',
  juancao: '卷草纹',
  tuanhua: '团花纹',
  lianzhu: '联珠纹',
  guibei: '龟背纹',
}

/** 主/副图案下拉里的「中国传统纹样」分区取值（不含 `none`）。 */
export const TEXTURE_CN_PATTERN_OPTIONS: TextureCnPatternId[] = [
  'huiwen',
  'yunwen',
  'ruyi',
  'bianfu',
  'tongqian',
  'shuiwen',
  'binglie',
  'chanzhi',
  'lianhua',
  'meihua',
  'baoxiang',
  'haitang',
  'yulin',
  'panchang',
  'fangsheng',
  'hudie',
  'zhuye',
  'hulu',
]

export const TEXTURE_CN_PATTERN_LABELS: Record<TextureCnPatternId, string> = {
  huiwen: '回纹',
  yunwen: '云纹',
  ruyi: '如意纹',
  bianfu: '蝙蝠纹',
  tongqian: '铜钱纹',
  shuiwen: '水波纹',
  binglie: '冰裂纹',
  chanzhi: '缠枝纹',
  lianhua: '莲花纹',
  meihua: '梅花纹',
  baoxiang: '宝相花',
  haitang: '海棠纹',
  yulin: '鱼鳞纹',
  panchang: '盘长纹',
  fangsheng: '方胜纹',
  hudie: '蝴蝶纹',
  zhuye: '竹叶纹',
  hulu: '葫芦纹',
}

/** 每个纹样的中文释义，用作管理端卡片的 title 提示。 */
export const TEXTURE_CN_PATTERN_NOTES: Record<TextureCnPatternId, string> = {
  huiwen: '回字连续不断，寓意富贵不断头',
  yunwen: '云气舒卷，寓意祥瑞如意',
  ruyi: '如意头形，寓意事事如意',
  bianfu: '蝠谐音「福」，五蝠捧寿是最常见的吉祥构图',
  tongqian: '外圆内方，寓意财源广进',
  shuiwen: '层层水波，寓意绵延不绝',
  binglie: '冰面开片，寓意清雅脱俗',
  chanzhi: '枝蔓缠绕，寓意生生不息',
  lianhua: '出水芙蓉，寓意清净高洁',
  meihua: '五瓣寒梅，寓意坚韧与五福',
  baoxiang: '复合花形，寓意端庄圆满',
  haitang: '四瓣海棠，寓意富贵满堂',
  yulin: '鱼鳞叠压，寓意年年有余',
  panchang: '回环无端，寓意长久不断',
  fangsheng: '两菱相叠，寓意同心相胜',
  hudie: '蝶恋花间，寓意美满姻缘',
  zhuye: '修竹清影，寓意虚心有节',
  hulu: '葫芦谐音「福禄」，寓意多子多福',
}

export interface CnPattern {
  width: number
  height: number
  svg: (lineColor: string) => string
}

export const TEXTURE_CN_PATTERNS: Record<TextureCnPatternId, CnPattern> = {
  // 回纹 —— 回字嵌套折线，一个瓦片一个完整回字。
  huiwen: {
    width: 40,
    height: 40,
    svg: (c) => wrap(40, 40, cp(c, 'M3 37V3H37V37H11V11H29V29H19V19', 0.55, 1.3)),
  },

  // 云纹 —— 两个云头错落，小云头补右下空位。
  yunwen: {
    width: 80,
    height: 60,
    svg: (c) => {
      const head =
        cp(c, 'M26 30C26 22 36 20 40 26C43 31 37 35 33 32C31 30 33 27 35 28') +
        cp(c, 'M26 30C16 30 12 38 20 41C26 43 32 40 40 41C52 43 60 38 56 33C53 30 47 31 44 32')
      return wrap(80, 60, tf(4, -2, 1, 0, head) + tf(54, -1, 0.4, 0, head))
    },
  },

  // 如意纹 —— 如意头（双卷 + 中轴）在上中与底部两点重复。
  ruyi: {
    width: 40,
    height: 40,
    svg: (c) => {
      const head =
        cp(c, 'M-14 8C-21 8-21-3-12-3C-12-13 12-13 12-3C21-3 21 8 14 8') +
        cp(c, 'M-6 8C-6 1 6 1 6 8', 0.35) +
        dot(0, -4, 1.4)
      return wrap(
        40,
        40,
        J(['20 12', '0 32', '40 32'].map((point) => {
          const [x, y] = point.split(' ').map(Number) as [number, number]
          return tf(x, y, 0.95, 0, head)
        })),
      )
    },
  },

  // 蝙蝠纹 —— 双蝠对角，翼展向两侧张开。
  bianfu: {
    width: 60,
    height: 60,
    svg: (c) => {
      const bat =
        cp(c, 'M0 0C-6-8-18-8-24-2C-20-2-18 2-16 4C-14 1-10 1-8 4C-6 1-3 1 0 4') +
        cp(c, 'M0 0C6-8 18-8 24-2C20-2 18 2 16 4C14 1 10 1 8 4C6 1 3 1 0 4') +
        `<ellipse cx='0' cy='2' rx='2.4' ry='6' fill='${c}' fill-opacity='.45'/>` +
        cp(c, 'M-2-3L-3-7M2-3L3-7', 0.5, 0.9)
      return wrap(60, 60, tf(15, 17, 0.55, -20, bat) + tf(45, 47, 0.55, 20, bat))
    },
  },

  // 铜钱纹 —— 外圆内方，四角与中心各一枚。
  tongqian: {
    width: 40,
    height: 40,
    svg: (c) => {
      const coin =
        `<g ${st(c, 0.5, 1)}><circle r='14'/><circle r='11.5' stroke-opacity='.25'/>` +
        `<rect x='-4' y='-4' width='8' height='8'/></g>`
      return wrap(
        40,
        40,
        J(['20 20', '0 0', '40 0', '0 40', '40 40'].map((point) => {
          const [x, y] = point.split(' ').map(Number) as [number, number]
          return tf(x, y, 1, 0, coin)
        })),
      )
    },
  },

  // 水波纹 —— 两道错相正弦波。
  shuiwen: {
    width: 40,
    height: 24,
    svg: (c) =>
      wrap(40, 24, cp(c, 'M0 6Q10-2 20 6T40 6', 0.5, 1.2) + cp(c, 'M0 18Q10 10 20 18T40 18', 0.32, 1)),
  },

  // 冰裂纹 —— 不规则折线网格，角点连通到瓦片边缘。
  binglie: {
    width: 80,
    height: 80,
    svg: (c) =>
      wrap(
        80,
        80,
        cp(
          c,
          'M30 0L34 20L62 16L60 0M0 25L34 20M62 16L80 25M34 20L24 48M62 16L52 44M24 48L52 44' +
            'M0 55L24 48M52 44L70 58M70 58L80 55M24 48L30 80M70 58L60 80',
          0.5,
          1.2,
        ),
      ),
  },

  // 缠枝纹 —— 主轴连续 S 曲线，叶与花苞沿枝分布。
  chanzhi: {
    width: 60,
    height: 40,
    svg: (c) =>
      wrap(
        60,
        40,
        fdef(c) +
          cp(c, 'M0 20C10 6 20 6 30 20S50 34 60 20', 0.55, 1.2) +
          use('l', 15, 11, 0.6, -40) +
          use('l', 45, 29, 0.6, 140) +
          use('l', 23, 16, 0.5, 35) +
          use('l', 37, 24, 0.5, 215) +
          dot(30, 20, 2),
      ),
  },

  // 莲花纹 —— 五瓣仰莲，花心与底弧。
  lianhua: {
    width: 60,
    height: 60,
    svg: (c) => {
      const petal = 'M0 0C-7-6-7-15 0-22C7-15 7-6 0 0Z'
      const petals: ReadonlyArray<readonly [number, number]> = [
        [-70, 0.8],
        [70, 0.8],
        [-35, 0.92],
        [35, 0.92],
        [0, 1],
      ]
      return wrap(
        60,
        60,
        J(petals.map(([rotate, scale]) => tf(30, 46, scale, rotate, cp(c, petal, 0.55, 1.1)))) +
          dot(30, 46, 2) +
          cp(c, 'M10 54Q30 60 50 54', 0.3, 1),
      )
    },
  },

  // 梅花纹 —— 五圆环梅花，四角各一枚缩小版。
  meihua: {
    width: 48,
    height: 48,
    svg: (c) => {
      const flower =
        `<g ${st(c, 0.55, 1.1)}>` +
        J(R(5).map((i) => `<circle cx='0' cy='-7' r='5.5' transform='rotate(${i * 72})'/>`)) +
        `<circle cx='0' cy='0' r='1.6' fill='${c}' fill-opacity='.5'/>` +
        J(
          R(5).map(
            (i) =>
              `<circle cx='0' cy='-3.6' r='.7' fill='${c}' fill-opacity='.5' transform='rotate(${i * 72})'/>`,
          ),
        ) +
        `</g>`
      const corners: ReadonlyArray<readonly [number, number]> = [
        [0, 0],
        [48, 0],
        [0, 48],
        [48, 48],
      ]
      return wrap(
        48,
        48,
        tf(24, 24, 1, 0, flower) +
          J(corners.map(([x, y]) => tf(x, y, 0.6, 0, flower))),
      )
    },
  },

  // 宝相花 —— 八瓣大花 + 八片小瓣 + 圆心，四角缩小版。
  baoxiang: {
    width: 80,
    height: 80,
    svg: (c) => {
      const corners: ReadonlyArray<readonly [number, number]> = [
        [0, 0],
        [80, 0],
        [0, 80],
        [80, 80],
      ]
      return wrap(
        80,
        80,
        `<defs><g id='b' ${st(c, 0.5, 1.1)}>` +
          J(R(8).map((i) => `<ellipse cx='0' cy='-21' rx='7' ry='13' transform='rotate(${i * 45})'/>`)) +
          J(
            R(8).map(
              (i) =>
                `<ellipse cx='0' cy='-11' rx='4.5' ry='8' stroke-opacity='.3' ` +
                `transform='rotate(${i * 45 + 22.5})'/>`,
            ),
          ) +
          `<circle r='5'/><circle r='1.8' fill='${c}' fill-opacity='.5'/></g></defs>` +
          use('b', 40, 40, 0.75) +
          J(corners.map(([x, y]) => use('b', x, y, 0.5))),
      )
    },
  },

  // 海棠纹 —— 四瓣海棠（圆弧菱形）+ 花心。
  haitang: {
    width: 40,
    height: 40,
    svg: (c) => {
      const flower =
        cp(c, 'M0-12A8 8 0 0 1 12 0A8 8 0 0 1 0 12A8 8 0 0 1-12 0A8 8 0 0 1 0-12Z', 0.55, 1.2) +
        `<circle r='2.4' fill='none' stroke='${c}' stroke-opacity='.4'/>` +
        `<circle r='.9' fill='${c}' fill-opacity='.5'/>`
      return wrap(
        40,
        40,
        J(['20 20', '0 0', '40 0', '0 40', '40 40'].map((point) => {
          const [x, y] = point.split(' ').map(Number) as [number, number]
          return tf(x, y, 0.75, 0, flower)
        })),
      )
    },
  },

  // 鱼鳞纹 —— 三层同心半圆叠压，上下行错半格。
  yulin: {
    width: 40,
    height: 20,
    svg: (c) => {
      const arc = (x: number, y: number): string =>
        ([20, 13, 6] as const)
          .map((r, i) => cp(c, `M${x - r} ${y}A${r} ${r} 0 0 0 ${x + r} ${y}`, 0.5 - i * 0.12, 1))
          .join('')
      return wrap(40, 20, arc(20, 0) + arc(0, 10) + arc(40, 10) + arc(0, -10) + arc(40, -10))
    },
  },

  // 盘长纹 —— 方框 + 内菱 + 四边延伸线，四角一点。
  panchang: {
    width: 40,
    height: 40,
    svg: (c) => {
      const corners: ReadonlyArray<readonly [number, number]> = [
        [0, 0],
        [40, 0],
        [0, 40],
        [40, 40],
      ]
      return wrap(
        40,
        40,
        cp(c, 'M10 10H30V30H10Z M10 20H30M20 10V30', 0.5, 1.1) +
          cp(c, 'M20 10L30 20L20 30L10 20Z', 0.4, 1) +
          cp(c, 'M0 20H10M30 20H40M20 0V10M20 30V40', 0.4, 1) +
          dot(20, 20, 1.8) +
          J(corners.map(([x, y]) => dot(x, y, 2))),
      )
    },
  },

  // 方胜纹 —— 两菱左右相叠成组，四角与中点各一组。
  fangsheng: {
    width: 50,
    height: 40,
    svg: (c) => {
      const diamond =
        `<path d='M0-12L12 0 0 12-12 0Z'/><path d='M0-6L6 0 0 6-6 0Z' stroke-opacity='.3'/>`
      return wrap(
        50,
        40,
        `<defs><g id='p' ${st(c, 0.5, 1.1)}><g transform='translate(-8 0)'>${diamond}</g>` +
          `<g transform='translate(8 0)'>${diamond}</g></g></defs>` +
          J(
            (['25 10', '0 30', '50 30', '25 50'] as const).map((point) => {
              const [x, y] = point.split(' ').map(Number) as [number, number]
              return use('p', x, y)
            }),
          ),
      )
    },
  },

  // 蝴蝶纹 —— 上下双翅各一对椭圆，躯干竖直。
  hudie: {
    width: 60,
    height: 60,
    svg: (c) =>
      wrap(
        60,
        60,
        `<g transform='translate(30 30)'><g ${st(c, 0.55, 1.1)}>` +
          J(
            ([-1, 1] as const).map(
              (s) =>
                `<ellipse cx='${s * 12}' cy='-5' rx='11' ry='7' transform='rotate(${-s * 30} ${s * 12} -5)'/>` +
                `<ellipse cx='${s * 9}' cy='8' rx='8' ry='6' transform='rotate(${s * 30} ${s * 9} 8)'/>` +
                `<circle cx='${s * 14}' cy='-6' r='2' fill='${c}' fill-opacity='.4'/>`,
            ),
          ) +
          cp(c, 'M0-8Q-3-14-6-14M0-8Q3-14 6-14', 0.5, 0.9) +
          `</g><ellipse rx='1.8' ry='9' fill='${c}' fill-opacity='.5'/></g>`,
      ),
  },

  // 竹叶纹 —— 斜向竹枝，三处各两片叶。
  zhuye: {
    width: 60,
    height: 60,
    svg: (c) => {
      const leaf =
        `<path d='M0 0C4-3 14-3 22 0C14 3 4 3 0 0Z' fill='${c}' fill-opacity='.18' ` +
        `stroke='${c}' stroke-opacity='.5' stroke-width='.9'/>`
      const spots: ReadonlyArray<readonly [number, number]> = [
        [16, 44],
        [30, 30],
        [44, 16],
      ]
      return wrap(
        60,
        60,
        cp(c, 'M0 60L60 0', 0.5, 1.3) +
          J(spots.map(([x, y]) => tf(x, y, 0.7, -85, leaf) + tf(x, y, 0.7, -5, leaf))),
      )
    },
  },

  // 葫芦纹 —— 上小下大双球 + 藤蔓 + 底弧，四角一点。
  hulu: {
    width: 50,
    height: 50,
    svg: (c) => {
      const corners: ReadonlyArray<readonly [number, number]> = [
        [0, 0],
        [50, 0],
        [0, 50],
        [50, 50],
      ]
      return wrap(
        50,
        50,
        tf(
          25,
          28,
          1,
          0,
          cp(
            c,
            'M-4-13C-9-13-10-5-5-3C-13 0-13 14 0 14C13 14 13 0 5-3C10-5 9-13 4-13C2-15-2-15-4-13Z',
            0.55,
            1.2,
          ) +
            cp(c, 'M3-14C6-19 12-17 10-13', 0.5, 1) +
            cp(c, 'M-8 6Q0 9 8 6', 0.3, 0.9),
        ) +
          J(corners.map(([x, y]) => dot(x, y, 1.6))),
      )
    },
  },
}

/** 纹样瓦片在 scale=100 时的原始尺寸。 */
export function textureCnTileSize(
  pattern: string,
  scale = 100,
): { width: number; height: number } | null {
  const definition = TEXTURE_CN_PATTERNS[pattern as TextureCnPatternId]
  if (!definition) return null
  const factor = Math.min(400, Math.max(25, scale)) / 100
  return {
    width: Math.round(definition.width * factor),
    height: Math.round(definition.height * factor),
  }
}

/**
 * 生成「中国传统纹样」的 SVG 源码。
 * 已下线的旧 id（见 `LEGACY_CN_PATTERN_IDS`）与未知 id 都返回空串，前台按「无」处理。
 */
export function textureCnPatternSvg(pattern: string, lineColor: string): string {
  const definition = TEXTURE_CN_PATTERNS[pattern as TextureCnPatternId]
  if (!definition) return ''
  return definition.svg(lineColor || '#e9d8a6')
}

/** 是否是已下线的旧纹样 id（管理端用来提示「该纹样已下线」）。 */
export function isLegacyCnPattern(pattern: string): boolean {
  return pattern in LEGACY_CN_PATTERN_IDS
}
