/**
 * 「背景质感」·中国传统纹样（SPEC §6.10 扩展）。
 *
 * 18 种可无缝平铺的中式传统纹样，与 `texture.ts` 里的 8 种经典图案并列，
 * 在管理端「主图案 / 副图案」里各占一个独立分区展示。
 *
 * 设计约束（与 texture.ts 保持一致）：
 * - 纯线稿，只用 `stroke` 与低透明度 `fill`，颜色由 `bg_line_color` 注入；
 * - 每块瓦片的角点 / 边中点 / 中心同时放元素，保证四边接缝一致（无缝平铺）；
 * - 零运行时依赖，浏览器与 Node 都能直接调用。
 */

const SVG_NS = "xmlns='http://www.w3.org/2000/svg'"

const wrap = (w: number, h: number, body: string): string =>
  `<svg ${SVG_NS} width='${w}' height='${h}'>${body}</svg>`

/** 描边属性组。 */
const st = (color: string, opacity: number, width: number): string =>
  `fill='none' stroke='${color}' stroke-opacity='${opacity}' stroke-width='${width}'`

/** 填充属性组。 */
const fl = (color: string, opacity: number): string =>
  `fill='${color}' fill-opacity='${opacity}'`

const dot = (cx: number, cy: number, r: number): string =>
  `<circle cx='${cx}' cy='${cy}' r='${r}'/>`

const seg = (x1: number, y1: number, x2: number, y2: number): string =>
  `<path d='M${x1} ${y1}L${x2} ${y2}'/>`

const n = (value: number): string => Number(value.toFixed(2)).toString()

/** 正多边形顶点序列（用于六边形等）。 */
function polygon(cx: number, cy: number, radius: number, sides: number, rotation = 0): string {
  const points: string[] = []
  for (let i = 0; i < sides; i += 1) {
    const angle = rotation + (i * 2 * Math.PI) / sides
    points.push(`${n(cx + radius * Math.cos(angle))} ${n(cy + radius * Math.sin(angle))}`)
  }
  return `<path d='M${points.join('L')}Z'/>`
}

/** 四角 + 四边中点 + 中心的排布（保证平铺无缝）。 */
const CORNERS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
]
const MIDS: ReadonlyArray<readonly [number, number]> = [
  [0.5, 0],
  [0.5, 1],
  [0, 0.5],
  [1, 0.5],
]

/** 在瓦片各处重复一个元素：`fn(x, y)` 按比例给出坐标。 */
function tileGrid(
  w: number,
  h: number,
  fn: (x: number, y: number) => string,
  spots: ReadonlyArray<readonly [number, number]> = [...CORNERS, ...MIDS, [0.5, 0.5]],
): string {
  return spots.map(([fx, fy]) => fn(fx * w, fy * h)).join('')
}

export type TextureCnPatternId =
  | 'huiwen'
  | 'yunwen'
  | 'shuiwen'
  | 'wanzi'
  | 'guibei'
  | 'fangsheng'
  | 'panchang'
  | 'chanzhi'
  | 'juancao'
  | 'ruyi'
  | 'tongqian'
  | 'binglie'
  | 'lianzhu'
  | 'tuanhua'
  | 'baoxiang'
  | 'babao'
  | 'bagua'
  | 'wanbufang'

/** 主/副图案下拉里的「中国传统纹样」分区取值（不含 `none`）。 */
export const TEXTURE_CN_PATTERN_OPTIONS: TextureCnPatternId[] = [
  'huiwen',
  'yunwen',
  'shuiwen',
  'wanzi',
  'guibei',
  'fangsheng',
  'panchang',
  'chanzhi',
  'juancao',
  'ruyi',
  'tongqian',
  'binglie',
  'lianzhu',
  'tuanhua',
  'baoxiang',
  'babao',
  'bagua',
  'wanbufang',
]

export const TEXTURE_CN_PATTERN_LABELS: Record<TextureCnPatternId, string> = {
  huiwen: '回纹',
  yunwen: '云纹',
  shuiwen: '水波纹',
  wanzi: '万字纹',
  guibei: '龟背纹',
  fangsheng: '方胜纹',
  panchang: '盘长纹',
  chanzhi: '缠枝纹',
  juancao: '卷草纹',
  ruyi: '如意纹',
  tongqian: '铜钱纹',
  binglie: '冰裂纹',
  lianzhu: '联珠纹',
  tuanhua: '团花纹',
  baoxiang: '宝相花',
  babao: '八宝纹',
  bagua: '八卦纹',
  wanbufang: '万字不到头',
}

/** 每个纹样的中文释义，用作管理端卡片的 title 提示。 */
export const TEXTURE_CN_PATTERN_NOTES: Record<TextureCnPatternId, string> = {
  huiwen: '回字连续不断，寓意富贵不断头',
  yunwen: '云气舒卷，寓意祥瑞如意',
  shuiwen: '层层水波，寓意绵延不绝',
  wanzi: '「卍」字连缀，寓意万福万寿',
  guibei: '六边形如龟甲，寓意长寿坚固',
  fangsheng: '两菱相叠，寓意同心相连、优胜',
  panchang: '绳结回环无端，寓意长久永恒',
  chanzhi: '枝蔓缠绕连绵，寓意生生不息',
  juancao: '卷曲草叶，寓意柔韧生长',
  ruyi: '如意云头，寓意称心如意',
  tongqian: '古钱交错，寓意招财进宝',
  binglie: '冰面裂纹，寓意清雅孤高',
  lianzhu: '珠连成串，寓意团圆圆满',
  tuanhua: '团簇花形，寓意圆满团聚',
  baoxiang: '层瓣宝花，寓意富贵吉祥',
  babao: '八件法宝，寓意吉祥护佑',
  bagua: '八卦爻象，寓意趋吉避凶',
  wanbufang: '万字相连不断头，寓意福寿绵长',
}

interface CnPattern {
  width: number
  height: number
  svg: (lineColor: string) => string
}

export const TEXTURE_CN_PATTERNS: Record<TextureCnPatternId, CnPattern> = {
  // 回纹 —— 嵌套方环（回字），角与中心重复，接缝即方环外沿。
  huiwen: {
    width: 60,
    height: 60,
    svg: (c) =>
      wrap(
        60,
        60,
        `<g ${st(c, 0.5, 1.2)}>` +
          tileGrid(
            60,
            60,
            (x, y) =>
              `<rect x='${n(x - 13)}' y='${n(y - 13)}' width='26' height='26'/>` +
              `<rect x='${n(x - 7)}' y='${n(y - 7)}' width='14' height='14' stroke-opacity='.7'/>`,
          ) +
          `</g><g ${fl(c, 0.35)}>` +
          tileGrid(60, 60, (x, y) => dot(x, y, 1.4)) +
          `</g>`,
      ),
  },

  // 云纹 —— 连续云头（三连弧），两行错位叠出流动感。
  yunwen: {
    width: 80,
    height: 40,
    svg: (c) =>
      wrap(
        80,
        40,
        `<g ${st(c, 0.5, 1.2)}>` +
          `<path d='M0 20c6-9 14-9 20 0s14 9 20 0 14-9 20 0 14 9 20 0'/>` +
          `<path d='M0 30c6-9 14-9 20 0s14 9 20 0 14-9 20 0 14 9 20 0' stroke-opacity='.35'/>` +
          `<path d='M0 10c6-9 14-9 20 0s14 9 20 0 14-9 20 0 14 9 20 0' stroke-opacity='.35'/>` +
          `</g><g ${fl(c, 0.4)}>` +
          tileGrid(
            80,
            40,
            (x, y) => dot(x, y, 1.6),
            [
              [0.25, 0],
              [0.75, 0],
              [0.25, 1],
              [0.75, 1],
            ],
          ) +
          `</g>`,
      ),
  },

  // 水波纹 —— 密排短波，上下层反向，形成粼粼水面。
  shuiwen: {
    width: 40,
    height: 20,
    svg: (c) =>
      wrap(
        40,
        20,
        `<g ${st(c, 0.45, 1.1)}>` +
          `<path d='M0 6q5-5 10 0t10 0 10 0 10 0'/>` +
          `<path d='M0 14q5 5 10 0t10 0 10 0 10 0' stroke-opacity='.55'/>` +
          `</g>`,
      ),
  },

  // 万字纹 —— 「卍」在网格点重复，四臂向外延展成连续锦底。
  wanzi: {
    width: 60,
    height: 60,
    svg: (c) => {
      const swastika = (x: number, y: number, s: number): string =>
        `<g transform='translate(${n(x)} ${n(y)}) scale(${n(s)})'>` +
        seg(-8, 0, 8, 0) +
        seg(0, -8, 0, 8) +
        seg(0, -8, 8, -8) +
        seg(8, 0, 8, 8) +
        seg(0, 8, -8, 8) +
        seg(-8, 0, -8, -8) +
        `</g>`
      return wrap(
        60,
        60,
        `<g ${st(c, 0.5, 1.1)}>` +
          tileGrid(
            60,
            60,
            (x, y) => swastika(x, y, 1),
            [
              [0.25, 0.25],
              [0.75, 0.75],
              [0.75, 0.25],
              [0.25, 0.75],
            ],
          ) +
          `</g><g ${fl(c, 0.3)}>` +
          tileGrid(
            60,
            60,
            (x, y) => dot(x, y, 1.5),
            [
              [0, 0],
              [1, 0],
              [0, 1],
              [1, 1],
            ],
          ) +
          `</g>`,
      )
    },
  },

  // 龟背纹 —— 六边形蜂窝（龟甲），角点各一个，形成无缝蜂巢。
  guibei: {
    width: 60,
    height: 60,
    svg: (c) =>
      wrap(
        60,
        60,
        `<g ${st(c, 0.45, 1.1)}>` +
          tileGrid(
            60,
            60,
            (x, y) => polygon(x, y, 20, 6, Math.PI / 2),
            [...CORNERS, [0.5, 0.5]] as ReadonlyArray<readonly [number, number]>,
          ) +
          `</g><g ${st(c, 0.28, 0.8)}>` +
          tileGrid(
            60,
            60,
            (x, y) => polygon(x, y, 10, 6, Math.PI / 2),
            [...CORNERS, [0.5, 0.5]] as ReadonlyArray<readonly [number, number]>,
          ) +
          `</g>`,
      ),
  },

  // 方胜纹 —— 两个菱形错角相叠（古「方胜」首饰形），四角重复。
  fangsheng: {
    width: 60,
    height: 60,
    svg: (c) =>
      wrap(
        60,
        60,
        `<g ${st(c, 0.5, 1.2)}>` +
          tileGrid(60, 60, (x, y) => {
            const a = polygon(x - 8, y, 11, 4, Math.PI / 4)
            const b = polygon(x + 8, y, 11, 4, Math.PI / 4)
            return a + b
          }) +
          `</g><g ${fl(c, 0.32)}>` +
          tileGrid(60, 60, (x, y) => dot(x, y, 1.6)) +
          `</g>`,
      ),
  },

  // 盘长纹 —— 方形回环绳结（盘长结化简），交叉处留白表现「穿插」。
  panchang: {
    width: 60,
    height: 60,
    svg: (c) =>
      wrap(
        60,
        60,
        `<g ${st(c, 0.5, 1.2)}>` +
          `<rect x='10' y='10' width='40' height='40' rx='4'/>` +
          seg(10, 30, 50, 30) +
          seg(30, 10, 30, 50) +
          `<rect x='20' y='20' width='20' height='20' stroke-opacity='.6'/>` +
          `</g><g ${st(c, 0.3, 0.9)}>` +
          seg(0, 0, 10, 10) +
          seg(60, 0, 50, 10) +
          seg(0, 60, 10, 50) +
          seg(60, 60, 50, 50) +
          `</g><g ${fl(c, 0.4)}>` +
          tileGrid(
            60,
            60,
            (x, y) => dot(x, y, 1.8),
            [
              [0.5, 0.5],
              [0, 0],
              [1, 0],
              [0, 1],
              [1, 1],
            ],
          ) +
          `</g>`,
      ),
  },

  // 缠枝纹 —— S 形枝蔓 + 叶片，纵向连续缠绕。
  chanzhi: {
    width: 60,
    height: 60,
    svg: (c) =>
      wrap(
        60,
        60,
        `<g ${st(c, 0.48, 1.1)}>` +
          `<path d='M0 30c15-22 45-22 60 0'/>` +
          `<path d='M0 30c15 22 45 22 60 0' stroke-opacity='.5'/>` +
          `<path d='M30 0c-22 15-22 45 0 60' stroke-opacity='.5'/>` +
          `</g><g ${fl(c, 0.3)}>` +
          `<path d='M22 20c6-2 10 2 10 8-6 2-10-2-10-8Z'/>` +
          `<path d='M38 40c-6 2-10-2-10-8 6-2 10 2 10 8Z'/>` +
          `</g><g ${fl(c, 0.42)}>` +
          tileGrid(
            60,
            60,
            (x, y) => dot(x, y, 1.6),
            [
              [0, 0],
              [1, 0],
              [0, 1],
              [1, 1],
              [0.5, 0.5],
            ],
          ) +
          `</g>`,
      ),
  },

  // 卷草纹 —— 双螺卷 + 连接叶，传统的「忍冬卷草」化简。
  juancao: {
    width: 60,
    height: 60,
    svg: (c) =>
      wrap(
        60,
        60,
        `<g ${st(c, 0.48, 1.1)}>` +
          `<path d='M30 30a8 8 0 1 1 8-8 5 5 0 1 0 5 5'/>` +
          `<path d='M30 30a8 8 0 1 0-8 8 5 5 0 1 1-5-5' stroke-opacity='.6'/>` +
          `<path d='M0 30a8 8 0 1 1 8-8'/>` +
          `<path d='M60 30a8 8 0 1 0-8 8'/>` +
          `</g><g ${fl(c, 0.28)}>` +
          tileGrid(
            60,
            60,
            (x, y) => dot(x, y, 1.4),
            [
              [0.5, 0],
              [0.5, 1],
              [0, 0.5],
              [1, 0.5],
            ],
          ) +
          `</g>`,
      ),
  },

  // 如意纹 —— 三瓣云头（如意头），四角与中心重复。
  ruyi: {
    width: 60,
    height: 60,
    svg: (c) =>
      wrap(
        60,
        60,
        `<g ${st(c, 0.5, 1.2)}>` +
          tileGrid(60, 60, (x, y) => {
            const head =
              `<path d='M${n(x - 12)} ${n(y + 6)}a7 7 0 0 1 7-11 7 7 0 0 1 5 3 7 7 0 0 1 5-3 7 7 0 0 1 7 11'/>`
            return head + seg(x, y + 6, x, y + 13)
          }) +
          `</g><g ${fl(c, 0.4)}>` +
          tileGrid(60, 60, (x, y) => dot(x, y + 2, 1.5)) +
          `</g>`,
      ),
  },

  // 铜钱纹 —— 圆形古钱交错相套，中间方孔。
  tongqian: {
    width: 48,
    height: 48,
    svg: (c) =>
      wrap(
        48,
        48,
        `<g ${st(c, 0.45, 1.1)}>` +
          tileGrid(48, 48, (x, y) => `<circle cx='${n(x)}' cy='${n(y)}' r='11'/>`) +
          tileGrid(
            48,
            48,
            (x, y) => `<rect x='${n(x - 3.2)}' y='${n(y - 3.2)}' width='6.4' height='6.4'/>`,
          ) +
          `</g><g ${fl(c, 0.32)}>` +
          tileGrid(
            48,
            48,
            (x, y) => dot(x, y, 1.2),
            [
              [0.5, 0],
              [0.5, 1],
              [0, 0.5],
              [1, 0.5],
            ],
          ) +
          `</g>`,
      ),
  },

  // 冰裂纹 —— 折线切割的碎冰，坐标固定，四边接点对齐。
  binglie: {
    width: 60,
    height: 60,
    svg: (c) =>
      wrap(
        60,
        60,
        `<g ${st(c, 0.42, 1)}>` +
          seg(0, 12, 18, 22) +
          seg(18, 22, 33, 8) +
          seg(33, 8, 60, 16) +
          seg(18, 22, 12, 42) +
          seg(12, 42, 34, 50) +
          seg(34, 50, 44, 30) +
          seg(44, 30, 33, 8) +
          seg(34, 50, 60, 44) +
          seg(0, 32, 12, 42) +
          `</g><g ${st(c, 0.26, 0.8)}>` +
          seg(44, 30, 60, 32) +
          seg(0, 12, 0, 32) +
          seg(18, 22, 20, 0) +
          `</g>`,
      ),
  },

  // 联珠纹 —— 珠串横向连线，上下两行错位，古波斯-唐式联珠。
  lianzhu: {
    width: 40,
    height: 40,
    svg: (c) =>
      wrap(
        40,
        40,
        `<g ${st(c, 0.42, 1)}>` +
          seg(0, 10, 40, 10) +
          seg(0, 30, 40, 30) +
          `</g><g ${st(c, 0.55, 1.1)}>` +
          `<circle cx='10' cy='10' r='3.6'/><circle cx='30' cy='30' r='3.6'/>` +
          `<circle cx='30' cy='10' r='2.4'/><circle cx='10' cy='30' r='2.4'/>` +
          `</g><g ${fl(c, 0.3)}>` +
          `<circle cx='0' cy='20' r='2'/><circle cx='40' cy='20' r='2'/>` +
          `<circle cx='20' cy='0' r='2'/><circle cx='20' cy='40' r='2'/>` +
          `</g>`,
      ),
  },

  // 团花纹 —— 圆形团簇：外环 + 八向短瓣 + 花心。
  tuanhua: {
    width: 80,
    height: 80,
    svg: (c) =>
      wrap(
        80,
        80,
        `<g ${st(c, 0.5, 1.2)}>` +
          tileGrid(
            80,
            80,
            (x, y) => {
              const petals: string[] = []
              for (let i = 0; i < 8; i += 1) {
                const a = (i * Math.PI) / 4
                petals.push(
                  seg(
                    x + 9 * Math.cos(a),
                    y + 9 * Math.sin(a),
                    x + 17 * Math.cos(a),
                    y + 17 * Math.sin(a),
                  ),
                )
              }
              return `<circle cx='${n(x)}' cy='${n(y)}' r='9'/>` +
                `<circle cx='${n(x)}' cy='${n(y)}' r='17' stroke-opacity='.6'/>` +
                petals.join('')
            },
            [...CORNERS, [0.5, 0.5]] as ReadonlyArray<readonly [number, number]>,
          ) +
          `</g><g ${fl(c, 0.4)}>` +
          tileGrid(
            80,
            80,
            (x, y) => dot(x, y, 2.2),
            [...CORNERS, [0.5, 0.5]] as ReadonlyArray<readonly [number, number]>,
          ) +
          `</g>`,
      ),
  },

  // 宝相花 —— 层瓣宝相：内四瓣 + 外八瓣 + 同心环，唐代宝相花化简。
  baoxiang: {
    width: 80,
    height: 80,
    svg: (c) =>
      wrap(
        80,
        80,
        `<g ${st(c, 0.48, 1.15)}>` +
          tileGrid(80, 80, (x, y) => {
            const inner: string[] = []
            for (let i = 0; i < 4; i += 1) {
              const a = (i * Math.PI) / 2 + Math.PI / 4
              inner.push(
                `<path d='M${n(x)} ${n(y)}L${n(x + 8 * Math.cos(a))} ${n(y + 8 * Math.sin(a))}' stroke-opacity='.85'/>`,
              )
            }
            const outer: string[] = []
            for (let i = 0; i < 8; i += 1) {
              const a = (i * Math.PI) / 4
              const [px, py] = [x + 13 * Math.cos(a), y + 13 * Math.sin(a)]
              outer.push(`<ellipse cx='${n(px)}' cy='${n(py)}' rx='3.4' ry='5.6' transform='rotate(${n((a * 180) / Math.PI)} ${n(px)} ${n(py)})'/>`)
            }
            return `<circle cx='${n(x)}' cy='${n(y)}' r='4'/>` +
              `<circle cx='${n(x)}' cy='${n(y)}' r='9' stroke-opacity='.7'/>` +
              `<circle cx='${n(x)}' cy='${n(y)}' r='19' stroke-opacity='.5'/>` +
              inner.join('') + outer.join('')
          }) +
          `</g><g ${fl(c, 0.38)}>` +
          tileGrid(80, 80, (x, y) => dot(x, y, 1.8)) +
          `</g>`,
      ),
  },

  // 八宝纹 —— 八个法宝符号（轮/螺/伞/盖/花/瓶/鱼/结）用几何简化表示。
  babao: {
    width: 80,
    height: 80,
    svg: (c) => {
      const glyph = (kind: number, x: number, y: number): string => {
        switch (kind % 8) {
          case 0: // 轮
            return `<circle cx='${n(x)}' cy='${n(y)}' r='5'/>` + seg(x - 7, y, x + 7, y) + seg(x, y - 7, x, y + 7)
          case 1: // 螺
            return `<path d='M${n(x - 5)} ${n(y + 3)}a5 5 0 1 1 5 5'/>`
          case 2: // 伞
            return `<path d='M${n(x - 6)} ${n(y + 2)}a6 6 0 0 1 12 0z'/>` + seg(x, y + 2, x, y + 7)
          case 3: // 盖
            return `<path d='M${n(x - 6)} ${n(y)}h12'/>` + `<path d='M${n(x - 4)} ${n(y + 4)}h8'/>`
          case 4: // 花
            return `<circle cx='${n(x)}' cy='${n(y)}' r='2.4'/>` + polygon(x, y, 6, 4, Math.PI / 4)
          case 5: // 瓶
            return `<path d='M${n(x - 3)} ${n(y - 6)}h6l-1 4 2 3v4h-8v-4l2-3z'/>`
          case 6: // 鱼
            return `<path d='M${n(x - 7)} ${n(y)}q5-5 10 0t-10 0'/>`
          default: // 结
            return `<rect x='${n(x - 5)}' y='${n(y - 5)}' width='10' height='10' rx='2'/>` + seg(x - 5, y, x + 5, y) + seg(x, y - 5, x, y + 5)
        }
      }
      const spots: Array<[number, number]> = [
        [0.25, 0.25],
        [0.75, 0.25],
        [0.25, 0.75],
        [0.75, 0.75],
        [0.5, 0.12],
        [0.5, 0.88],
        [0.12, 0.5],
        [0.88, 0.5],
      ]
      return wrap(
        80,
        80,
        `<g ${st(c, 0.5, 1.1)}>` +
          spots.map(([fx, fy], i) => glyph(i, fx * 80, fy * 80)).join('') +
          `</g><g ${fl(c, 0.3)}>` +
          tileGrid(
            80,
            80,
            (x, y) => dot(x, y, 1.4),
            [...CORNERS, [0.5, 0.5]] as ReadonlyArray<readonly [number, number]>,
          ) +
          `</g>`,
      )
    },
  },

  // 八卦纹 —— 环形三爻（乾/坤/离/坎四正卦），中心太极圈。
  bagua: {
    width: 80,
    height: 80,
    svg: (c) => {
      const trigram = (x: number, y: number, broken: boolean[]): string => {
        const bars = broken.map((isBroken, i) => {
          const yy = y + i * 4
          return isBroken
            ? seg(x - 8, yy, x - 1.6, yy) + seg(x + 1.6, yy, x + 8, yy)
            : seg(x - 8, yy, x + 8, yy)
        })
        return bars.join('')
      }
      return wrap(
        80,
        80,
        `<g ${st(c, 0.5, 1.1)}>` +
          `<circle cx='40' cy='40' r='9'/>` +
          `<path d='M40 31a9 9 0 0 1 0 18 4.5 4.5 0 0 1 0-9 4.5 4.5 0 0 0 0-9Z' fill='${c}' fill-opacity='.35' stroke='none'/>` +
          `<g transform='translate(40 10)'>${trigram(0, -3, [false, false, false])}</g>` +
          `<g transform='translate(40 64)'>${trigram(0, -3, [true, true, true])}</g>` +
          `<g transform='translate(10 40)'>${trigram(0, -1, [false, true, false])}</g>` +
          `<g transform='translate(64 40)'>${trigram(0, -1, [true, false, true])}</g>` +
          `</g><g ${fl(c, 0.3)}>` +
          tileGrid(
            80,
            80,
            (x, y) => dot(x, y, 1.5),
            [
              [0, 0],
              [1, 0],
              [0, 1],
              [1, 1],
            ],
          ) +
          `</g>`,
      )
    },
  },

  // 万字不到头 —— 「卍」四向相连，无起无终，织锦常用底纹。
  wanbufang: {
    width: 60,
    height: 60,
    svg: (c) => {
      const arm = (x: number, y: number, dir: number): string =>
        `<g transform='translate(${n(x)} ${n(y)}) rotate(${dir * 90})'>` +
        seg(0, 0, 0, -14) +
        seg(0, -14, 7, -14) +
        `</g>`
      return wrap(
        60,
        60,
        `<g ${st(c, 0.48, 1.1)}>` +
          tileGrid(
            60,
            60,
            (x, y) => arm(x, y, 0) + arm(x, y, 1) + arm(x, y, 2) + arm(x, y, 3),
            [...CORNERS, ...MIDS, [0.5, 0.5]] as ReadonlyArray<readonly [number, number]>,
          ) +
          `</g><g ${fl(c, 0.34)}>` +
          tileGrid(60, 60, (x, y) => dot(x, y, 1.8)) +
          `</g>`,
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

/** 生成「中国传统纹样」的 SVG 源码。 */
export function textureCnPatternSvg(pattern: string, lineColor: string): string {
  const definition = TEXTURE_CN_PATTERNS[pattern as TextureCnPatternId]
  if (!definition) return ''
  return definition.svg(lineColor || '#e9d8a6')
}
