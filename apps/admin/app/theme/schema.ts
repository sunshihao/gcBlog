/**
 * 主题配置 schema（docs/SPEC.md §6.1 + §6.5 + §6.6，binding）。
 *
 * 9 组键：basic_info / basic_style / post / texture / sidebar / page_config /
 * pop_notice / enhance / custom，当前合计 151 个键（v1.2 的 51 键 + v1.4 的 41 键 +
 * v1.6 的 6 键 + v1.7 的 9 键 + v1.9 的 14 键：nav_items、friends_enabled、
 * image_* 6、wave_* 4、music_dark_fit、music_auto_height；v1.7 的
 * cursor_style/cursor_custom 由 v1.9 的 cursor_preset/cursor_image/cursor_hotspot
 * 取代，净 +1；v1.10 的「背景质感」组 15 键，SPEC §6.10）。
 * 缺省值只存在代码里；数据库 `theme_config` 只存被改过的键（SPEC §6）。
 * 参考 halo-theme-dream2.0-plus（MIT）的设置结构，字段与文案按本项目重写。
 */

import {
  normalizeTextureScope,
  TEXTURE_PATTERN_OPTIONS,
  TEXTURE_PATTERN_LABELS,
  TEXTURE_CN_PATTERN_OPTIONS,
  TEXTURE_IMAGE_PATTERN_OPTIONS,
  TEXTURE_LAYOUT_OPTIONS,
  TEXTURE_REGION_OPTIONS,
  TEXTURE_SCOPE_OPTIONS,
  textureImagePatternSvg,
} from '@gascity/shared'

export type ThemeFieldType =
  | 'text'
  | 'textarea'
  | 'switch'
  | 'select'
  | 'color'
  | 'number'
  | 'range'
  | 'attachment'
  | 'code'
  | 'list'
  | 'multi'
  | 'date'

/** 配置值：JSON 标量或字符串数组（SPEC §6：value 统一 JSON.stringify）。 */
export type ThemeValue = string | number | boolean | string[]

export interface ThemeField {
  key: string
  label: string
  type: ThemeFieldType
  default: ThemeValue
  /** select / list 的合法取值。 */
  options?: Array<string | number>
  /**
   * select 字段专用：把 options 分成若干可分组展示的区间（SPEC §6.10）。
   * 管理端据此渲染成「经典图案」「中国传统纹样」两个并列分区。
   */
  optionGroups?: Array<{ label: string; options: Array<string | number> }>
  /**
   * list 字段专用：条目允许的可选方向后缀（SPEC §6.8）。
   * 设置后条目可为 `id` 或 `id@left` / `id@right`；未设置的 list 只接受纯 id。
   */
  itemSides?: string[]
  /**
   * list 字段专用：未知条目返回的错误码（SPEC §6.9.1 的 `invalid_nav_item`）。
   * 缺省沿用 `invalid_item`；服务端专用，不随 schema 下发。
   */
  invalidItemError?: string
  /**
   * multi 字段专用：保存前的归一化（如「背景质感」的 scope 规则，SPEC §6.10）。
   * 缺省去重后原样返回；服务端专用，不随 schema 下发。
   */
  normalizeMulti?: (items: string[]) => string[]
  help?: string
  min?: number
  max?: number
  /**
   * 服务端专用：入库前归一化字符串值，返回 null 表示非法。
   * 不随 `/api/theme/schema` 下发（`themeSchemaGroups()` 只挑选公开属性）。
   */
  normalize?: (value: string) => string | null
  /**
   * 服务端专用：`normalize` 返回 null 时下发的错误码。
   * 缺省沿用网易云 ID 的 `expected_music_id`。
   */
  normalizeError?: string
}

export interface ThemeGroup {
  id: string
  label: string
  fields: ThemeField[]
}

/**
 * 网易云 ID 归一化（SPEC §6.6）：纯数字原样返回；完整链接从 `id=` 提取数字；
 * 空串表示未设置；其余视为非法（返回 null）。
 * 例：`https://music.163.com/song?id=1824045033` → `1824045033`。
 */
export function parseMusicId(input: string): string | null {
  const value = input.trim()
  if (value === '') return ''
  if (/^\d+$/.test(value)) return value
  const match = /(?:^|[?&#])id=(\d+)/.exec(value)
  return match ? match[1] : null
}

/**
 * 归一化自定义光标的热点坐标（SPEC §6.9.7）：接受 `x,y` 或 `x y`，
 * 两个整数分别夹在 0–64；空串回落到默认 `4,4`；其余返回 null（400）。
 * 与博客端 `cursorHotspot()` 的口径一致，避免管理端存进前台无法理解的值。
 */
export function parseCursorHotspot(input: string): string | null {
  const value = input.trim()
  if (value === '') return '4,4'
  const match = /^(\d{1,2})\s*[, ]\s*(\d{1,2})$/.exec(value)
  if (!match) return null
  const clamp = (n: number) => Math.min(64, Math.max(0, n))
  return `${clamp(Number(match[1]))},${clamp(Number(match[2]))}`
}

/**
 * 拆分 list 条目里的可选方向后缀（SPEC §6.8）：`profile@left` →
 * `{ id: 'profile', side: 'left' }`；`profile` → `{ id: 'profile', side: null }`。
 */
export function splitListItem(entry: string): { id: string; side: string | null } {
  const at = entry.indexOf('@')
  if (at === -1) return { id: entry, side: null }
  return { id: entry.slice(0, at), side: entry.slice(at + 1) }
}

export const THEME_GROUPS: ThemeGroup[] = [
  {
    id: 'basic_info',
    label: '基础信息',
    fields: [
      {
        key: 'site_title',
        label: '站点标题',
        type: 'text',
        default: 'Gas City Blog',
        help: '浏览器标签、页头与 RSS 中显示的站点名。',
      },
      {
        key: 'site_subtitle',
        label: '站点副标题',
        type: 'text',
        default: '记录、思考与折腾',
        help: '首页 hero 标题下方的一句话。',
      },
      {
        key: 'site_description',
        label: '站点描述',
        type: 'textarea',
        default: '一个轻量、可交互的个人博客',
        help: '用于 SEO description 与 RSS 频道描述。',
      },
      { key: 'author_name', label: '作者名', type: 'text', default: 'Gas City' },
      {
        key: 'author_avatar',
        label: '作者头像',
        type: 'attachment',
        default: '',
        help: 'URL 或从媒体库选择。',
      },
      {
        key: 'logo',
        label: '站点 Logo',
        type: 'attachment',
        default: '',
        help: '页头圆标；留空使用站点标题文字。',
      },
      {
        key: 'logo_night',
        label: '暗色 Logo',
        type: 'attachment',
        default: '',
        help: '暗色模式下使用的 Logo；留空回退到站点 Logo。',
      },
      { key: 'footer_text', label: '页脚版权', type: 'text', default: '© 2026 Gas City Blog' },
      {
        key: 'footer_image',
        label: '页脚背景图',
        type: 'attachment',
        default: '',
        help: '页脚背景图片；从媒体库选择（也可粘贴图片 URL），留空隐藏。',
      },
      {
        key: 'footer_image_position',
        label: '页脚背景图位置',
        type: 'select',
        options: ['left', 'center', 'right'],
        default: 'center',
        help: '背景图片在页脚左侧 / 居中 / 右侧显示。',
      },
      {
        key: 'icp',
        label: '备案号',
        type: 'text',
        default: '',
        help: '显示在页脚，例如「京ICP备…号」；留空隐藏。',
      },
      {
        key: 'social_github',
        label: 'GitHub 链接',
        type: 'text',
        default: '',
        help: '页脚社交链接；留空隐藏。',
      },
      {
        key: 'social_x',
        label: 'X（Twitter）链接',
        type: 'text',
        default: '',
        help: '页脚社交链接；留空隐藏。',
      },
      {
        key: 'social_email',
        label: '联系邮箱',
        type: 'text',
        default: '',
        help: '纯邮箱或 mailto: 链接；留空隐藏。',
      },
      {
        key: 'index_notice',
        label: '首页通知条',
        type: 'text',
        default: '',
        help: '首页顶部的一行通知；留空隐藏。',
      },
      {
        key: 'document_hidden_title',
        label: '离屏标题（切走时）',
        type: 'text',
        default: '',
        help: '标签页切到后台时显示的标题；留空不启用。',
      },
      {
        key: 'document_visible_title',
        label: '离屏标题（切回时）',
        type: 'text',
        default: '',
        help: '回到页面时恢复的标题；留空使用站点标题。',
      },
      {
        key: 'favicon',
        label: '站点图标',
        type: 'attachment',
        default: '',
        help: '浏览器标签图标（<link rel="icon">）；留空使用默认图标。',
      },
      {
        key: 'time_format',
        label: '日期格式',
        type: 'select',
        options: ['YYYY-MM-DD', 'YYYY年M月D日', 'MMM D, YYYY'],
        default: 'YYYY-MM-DD',
        help: '全站文章日期与归档日期的显示格式。',
      },
      {
        key: 'police_icp',
        label: '公安备案号',
        type: 'text',
        default: '',
        help: '整串备案文本，例如「粤公网安备 44030502001234号」，显示在页脚 ICP 行同一排；留空隐藏。官方查询：https://beian.mps.gov.cn/',
      },
      {
        key: 'police_icp_url',
        label: '公安备案查询地址',
        type: 'text',
        default: 'https://beian.mps.gov.cn/',
        help: '点击页脚公安备案号跳转的地址，默认官方查询页；留空则只显示纯文本。',
      },
      {
        key: 'site_birthday',
        label: '建站日期',
        type: 'date',
        default: '',
        help: '用于页脚「已运行 N 天」；留空不显示。',
      },
      {
        key: 'copy_notice',
        label: '复制提示',
        type: 'text',
        default: '',
        help: '复制正文时追加的说明；留空不追加。',
      },
      {
        key: 'footer_layout',
        label: '页脚版式',
        type: 'select',
        options: ['simple', 'two-col'],
        default: 'simple',
        help: '页脚单栏简洁版式或双栏版式。',
      },
      {
        key: 'referrer_policy',
        label: '外链 Referrer 策略',
        type: 'select',
        options: ['no-referrer', 'strict-origin-when-cross-origin', ''],
        default: 'strict-origin-when-cross-origin',
        help: '写入页面的 referrer meta；选「空」不设置。',
      },
    ],
  },
  {
    id: 'basic_style',
    label: '基础样式',
    fields: [
      {
        key: 'accent_color',
        label: '强调色',
        type: 'color',
        default: '#89a876',
        help: '链接、按钮等强调元素的 CSS 变量。',
      },
      {
        key: 'font_size',
        label: '正文字号',
        type: 'select',
        options: [15, 16, 17, 18],
        default: 17,
        help: '正文基准字号（px）。',
      },
      {
        key: 'content_width',
        label: '正文列宽',
        type: 'number',
        min: 640,
        max: 900,
        default: 734,
        help: '正文列宽（px），建议 640–900。',
      },
      {
        key: 'default_dark',
        label: '默认暗色',
        type: 'switch',
        default: true,
        help: '首次访问默认使用暗色主题。',
      },
      {
        key: 'show_theme_toggle',
        label: '显示亮暗切换',
        type: 'switch',
        default: true,
        help: '在页头显示主题切换按钮。',
      },
      {
        key: 'hero_image',
        label: '首页封面图',
        type: 'attachment',
        default: '',
        help: '首页 hero 背景图或视频；留空使用默认样式。高分辨率视频命名规则：原片 `name.mp4`，2K 版为 `name#2k.mp4`，4K 版为 `name#4k.mp4`（# 跟原名后、扩展名前）；2K 及以上显示器会自动优先选用对应版本，找不到则回退原片。',
      },
      {
        key: 'hero_height',
        label: '封面高度',
        type: 'select',
        options: ['70', '85', '100'],
        default: '70',
        help: '首页封面图或视频的高度：70vh（标准）/ 85vh / 100vh（整屏全屏）。',
      },
      {
        key: 'hero_video_fit',
        label: '封面视频适配',
        type: 'select',
        options: ['cover', 'width', 'height'],
        default: 'cover',
        help: '仅对首页封面视频生效：自适应铺满（默认，裁切填满容器）/ 横向完整（宽度不裁，上下居中裁切）/ 纵向完整（高度不裁，左右居中裁切）。手机竖屏固定自适应铺满。',
      },
      {
        key: 'hero_title_position',
        label: '标题位置',
        type: 'select',
        options: ['center', 'bottom-left', 'bottom-right', 'hidden'],
        default: 'center',
        help: '首页大标题的位置：居中 / 左下角 / 右下角 / 隐藏（只留封面图或视频）。',
      },
      {
        key: 'noise_overlay',
        label: '颗粒遮罩',
        type: 'switch',
        default: true,
        help: '在页面背景叠加细微颗粒纹理。',
      },
      {
        key: 'accent_night',
        label: '暗色强调色',
        type: 'color',
        default: '#c99e63',
        help: '暗色模式下链接、按钮等强调元素的颜色。',
      },
      {
        key: 'font_family',
        label: '正文字体族',
        type: 'select',
        options: ['system', 'serif', 'rounded', 'mono'],
        default: 'system',
        help: '正文使用的字体类型。',
      },
      {
        key: 'bg_image',
        label: '站点背景图',
        type: 'attachment',
        default: '',
        help: '非首页使用的站点背景图；留空使用默认背景。',
      },
      {
        key: 'bg_blur',
        label: '背景图模糊',
        type: 'switch',
        default: true,
        help: '对背景图应用模糊效果。',
      },
      {
        key: 'banner_hide_mask',
        label: '隐藏 Banner 遮罩',
        type: 'switch',
        default: false,
        help: '关闭首页 Banner 上的渐变遮罩。',
      },
      {
        key: 'banner_description',
        label: 'Banner 副文案',
        type: 'text',
        default: '',
        help: '首页 Banner 的副标题；留空使用站点副标题。',
      },
      {
        key: 'toc_style',
        label: '目录形态',
        type: 'select',
        options: ['aside', 'drawer', 'both'],
        default: 'both',
        help: '侧栏目录、移动端抽屉目录或两者都启用。',
      },
      {
        key: 'sidebar_width',
        label: '侧栏宽度',
        type: 'number',
        min: 220,
        max: 380,
        default: 300,
        help: '桌面端侧栏宽度（px）。',
      },
      {
        key: 'show_progress',
        label: '顶部阅读进度条',
        type: 'switch',
        default: true,
        help: '文章页顶部显示阅读进度条。',
      },
      {
        key: 'wave_enabled',
        label: '顶部波浪',
        type: 'switch',
        default: true,
        help: '首页顶部显示装饰波浪（v1.9）。',
      },
      {
        key: 'wave_height',
        label: '波浪高度',
        type: 'number',
        min: 24,
        max: 160,
        default: 60,
        help: '波浪高度（px），建议 24–160。',
      },
      {
        key: 'wave_speed',
        label: '波浪速度',
        type: 'number',
        min: 0,
        max: 3,
        default: 1,
        help: '波浪动画速度倍率（0–3），0 表示静止。',
      },
      {
        key: 'wave_opacity',
        label: '波浪不透明度',
        type: 'number',
        min: 0,
        max: 1,
        default: 1,
        help: '波浪不透明度（0–1）。',
      },
    ],
  },
  {
    id: 'post',
    label: '文章',
    fields: [
      {
        key: 'default_cover',
        label: '默认文章封面',
        type: 'attachment',
        default: '',
        help: '文章没有封面时使用。',
      },
      {
        key: 'cover_from_body',
        label: '自动用正文首图作封面',
        type: 'switch',
        default: false,
        help: '默认关闭：没有单独设置封面就不显示封面。开启后，导入或回填会把正文第一张图写进文章封面。',
      },
      {
        key: 'list_cover_mode',
        label: '列表封面模式',
        type: 'select',
        options: ['full', 'left', 'none'],
        default: 'left',
        help: '列表中封面的展示方式。',
      },
      { key: 'meta_author', label: '显示作者', type: 'switch', default: true },
      { key: 'meta_date', label: '显示日期', type: 'switch', default: true },
      { key: 'meta_category', label: '显示分类', type: 'switch', default: true },
      { key: 'meta_tags', label: '显示标签', type: 'switch', default: true },
      { key: 'meta_views', label: '显示浏览量', type: 'switch', default: true },
      { key: 'meta_reading', label: '显示阅读时长', type: 'switch', default: true },
      { key: 'show_toc', label: '显示目录', type: 'switch', default: true },
      { key: 'show_related', label: '显示相关文章', type: 'switch', default: true },
      { key: 'show_prev_next', label: '显示上下篇', type: 'switch', default: true },
      {
        key: 'top_cover_mode',
        label: '置顶封面模式',
        type: 'select',
        options: ['full', 'small', 'none'],
        default: 'full',
        help: '置顶文章封面的展示方式。',
      },
      {
        key: 'show_breadcrumb',
        label: '显示面包屑',
        type: 'switch',
        default: true,
        help: '文章详情页顶部显示面包屑导航。',
      },
      {
        key: 'show_copyright',
        label: '显示版权声明',
        type: 'switch',
        default: true,
        help: '文章末尾显示版权声明块。',
      },
      {
        key: 'copyright_text',
        label: '版权文案',
        type: 'textarea',
        default: '本文作者：{{author}}，转载请注明出处。',
        help: '支持 {{author}} 与 {{url}} 占位符；仅存储，由博客端替换。',
      },
      {
        key: 'image_max_height',
        label: '正文图片最大高度',
        type: 'number',
        min: 200,
        max: 800,
        default: 480,
        help: '正文图片的最大高度（px）。',
      },
      {
        key: 'image_max_width',
        label: '正文图片最大宽度',
        type: 'select',
        options: ['100%', '720px', '560px'],
        default: '100%',
        help: '正文图片的最大宽度（v1.9）。',
      },
      {
        key: 'image_align',
        label: '正文图片对齐',
        type: 'select',
        options: ['center', 'left', 'right'],
        default: 'center',
        help: '正文图片水平对齐方式。',
      },
      {
        key: 'image_radius',
        label: '正文图片圆角',
        type: 'number',
        min: 0,
        max: 24,
        default: 8,
        help: '正文图片圆角（px），0 表示直角。',
      },
      {
        key: 'image_shadow',
        label: '正文图片阴影',
        type: 'switch',
        default: false,
        help: '为正文图片添加轻量阴影。',
      },
      {
        key: 'image_zoom',
        label: '正文图片点击放大',
        type: 'switch',
        default: true,
        help: '点击正文图片打开灯箱放大。',
      },
      {
        key: 'image_caption',
        label: '正文图片图注',
        type: 'switch',
        default: true,
        help: '用图片 alt 作为 figcaption 图注。',
      },
      {
        key: 'code_fold',
        label: '代码块折叠',
        type: 'switch',
        default: false,
        help: '超过 20 行的代码块默认折叠。',
      },
      {
        key: 'show_share',
        label: '显示分享按钮',
        type: 'switch',
        default: false,
        help: '文章页显示复制链接 / 微博分享按钮。',
      },
      {
        key: 'list_page_size',
        label: '首页每页文章数',
        type: 'number',
        min: 6,
        max: 24,
        default: 10,
        help: '首页与列表分页每页的文章数量。',
      },
      {
        key: 'donate_enabled',
        label: '文章赞赏',
        type: 'switch',
        default: false,
        help: '全局默认：文章底部是否显示赞赏块；文章可在编辑器里单独覆盖（跟随全局 / 显示 / 隐藏）。',
      },
      {
        key: 'donate_title',
        label: '赞赏块标题',
        type: 'text',
        default: '赞赏',
        help: '文章底部赞赏块的标题。',
      },
      {
        key: 'donate_note',
        label: '赞赏说明',
        type: 'textarea',
        default: '如果这篇文章对你有帮助，可以请作者喝杯咖啡。',
        help: '赞赏块标题下方的说明文案。',
      },
      {
        key: 'donate_wechat',
        label: '微信收款二维码',
        type: 'attachment',
        default: '',
        help: 'URL 或从媒体库选择；留空时该渠道不渲染。',
      },
      {
        key: 'donate_alipay',
        label: '支付宝收款二维码',
        type: 'attachment',
        default: '',
        help: 'URL 或从媒体库选择；留空时该渠道不渲染。',
      },
    ],
  },
  {
    id: 'texture',
    label: '背景质感',
    fields: [
      {
        key: 'bg_texture_enabled',
        label: '启用背景质感',
        type: 'switch',
        default: false,
        help: '总开关；关闭时前台不输出任何纹理节点与 CSS 变量，其余选项也置灰。',
      },
      {
        key: 'bg_texture_scope',
        label: '生效范围',
        type: 'multi',
        options: [...TEXTURE_SCOPE_OPTIONS],
        default: ['home', 'post'],
        normalizeMulti: normalizeTextureScope,
        help: '可多选：选「全站」则忽略其它选项；「仅 body 背景」与「仅首页 hero」互斥，同时选中时保留 hero。',
      },
      {
        key: 'bg_pattern',
        label: '主图案',
        type: 'select',
        // 经典图案与中国传统纹样两段并列；管理端按 group 渲染成分区网格。
        options: [
          ...TEXTURE_PATTERN_OPTIONS,
          ...TEXTURE_CN_PATTERN_OPTIONS,
          ...TEXTURE_IMAGE_PATTERN_OPTIONS,
        ],
        optionGroups: [
          { label: '经典图案', options: [...TEXTURE_PATTERN_OPTIONS] },
          { label: '中国传统纹样', options: [...TEXTURE_CN_PATTERN_OPTIONS] },
          { label: '图片纹样', options: [...TEXTURE_IMAGE_PATTERN_OPTIONS] },
        ],
        default: 'none',
        help: `经典 8 种 + 中国传统纹样 ${TEXTURE_CN_PATTERN_OPTIONS.length} 种 + 图片纹样 ${TEXTURE_IMAGE_PATTERN_OPTIONS.length} 种，共 ${TEXTURE_PATTERN_OPTIONS.length + TEXTURE_CN_PATTERN_OPTIONS.length + TEXTURE_IMAGE_PATTERN_OPTIONS.length - 1} 种可选（含「无」）。`,
      },
      {
        key: 'bg_pattern_sub',
        label: '副图案',
        type: 'select',
        options: [
          ...TEXTURE_PATTERN_OPTIONS,
          ...TEXTURE_CN_PATTERN_OPTIONS,
          ...TEXTURE_IMAGE_PATTERN_OPTIONS,
        ],
        optionGroups: [
          { label: '经典图案', options: [...TEXTURE_PATTERN_OPTIONS] },
          { label: '中国传统纹样', options: [...TEXTURE_CN_PATTERN_OPTIONS] },
          { label: '图片纹样', options: [...TEXTURE_IMAGE_PATTERN_OPTIONS] },
        ],
        default: 'none',
        help: '叠加在主图案之上的第二种图案，平铺尺寸为主图案的 1.8 倍。',
      },
      {
        key: 'bg_pattern_opacity',
        label: '主图案透明度',
        type: 'range',
        min: 0,
        max: 100,
        default: 100,
        help: '主图案图层的不透明度（%）。',
      },
      {
        key: 'bg_pattern_sub_opacity',
        label: '副图案透明度',
        type: 'range',
        min: 0,
        max: 100,
        default: 45,
        help: '副图案图层的不透明度（%）。',
      },
      {
        key: 'bg_grain',
        label: '纸张颗粒',
        type: 'range',
        min: 0,
        max: 100,
        default: 60,
        help: '颗粒层的强度（%），0 表示不输出颗粒层。',
      },
      {
        key: 'bg_vignette',
        label: '暗角',
        type: 'range',
        min: 0,
        max: 100,
        default: 50,
        help: '四周暗角强度（%），0 表示不输出暗角层。',
      },
      {
        key: 'bg_pattern_scale',
        label: '图案大小',
        type: 'range',
        min: 50,
        max: 200,
        default: 100,
        help: '图案平铺尺寸倍率（50–200，100 为原始大小）。',
      },
      {
        key: 'bg_pattern_density',
        label: '疏密度',
        type: 'range',
        min: 0,
        max: 100,
        default: 55,
        help: '仅对「图片纹样」生效：越小越密，越大越疏（参考页默认 55）。',
      },
      {
        key: 'bg_pattern_offset',
        label: '叠加副本',
        type: 'range',
        min: 0,
        max: 100,
        default: 0,
        help: '半格错位再叠一层：0 关闭；1–50 只横向错位；51–100 再叠加纵向。对所有纹样生效。',
      },
      {
        key: 'bg_pattern_layout',
        label: '排列',
        type: 'select',
        options: [...TEXTURE_LAYOUT_OPTIONS],
        default: 'stagger',
        help: '方格＝规则网格；交错＝平铺单元翻倍后错半格，适合图片纹样。',
      },
      {
        key: 'bg_texture_region',
        label: '生效区域',
        type: 'select',
        options: [...TEXTURE_REGION_OPTIONS],
        default: 'all',
        help: '限制纹理在页面内的可见区域（与上方「生效范围」的页面级筛选相互叠加）。「仅边缘 / 四角 / 对角带」用 CSS mask 实现。',
      },
      {
        key: 'bg_region_range',
        label: '区域范围',
        type: 'range',
        min: 10,
        max: 90,
        default: 50,
        help: '「生效区域」的大小（%）；「全屏」时不生效。',
      },
      {
        key: 'bg_region_fade',
        label: '边缘过渡',
        type: 'range',
        min: 0,
        max: 60,
        default: 25,
        help: '区域边界的柔化宽度（%）；0 为硬边。',
      },
      {
        key: 'bg_region_layers',
        label: '边框层数',
        type: 'range',
        min: 1,
        max: 6,
        default: 1,
        help: '仅「边框层」区域生效：外围图案叠几圈（按整数瓦片宽度计算）。',
      },
      {
        key: 'bg_color',
        label: '底色',
        type: 'color',
        default: '#1f3b31',
        help: '亮色主题下的页面底色。',
      },
      {
        key: 'bg_line_color',
        label: '线色',
        type: 'color',
        default: '#e9d8a6',
        help: '亮色主题下图案线条的颜色。',
      },
      {
        key: 'bg_color_dark',
        label: '暗色底色',
        type: 'color',
        default: '#0e122d',
        help: '暗色主题下的页面底色；「按主题区分」关闭时不生效。',
      },
      {
        key: 'bg_line_color_dark',
        label: '暗色线色',
        type: 'color',
        default: '#2d4963',
        help: '暗色主题下图案线条的颜色；「按主题区分」关闭时不生效。',
      },
      {
        key: 'bg_texture_fixed',
        label: '背景固定',
        type: 'switch',
        default: true,
        help: '开启时 background-attachment: fixed，页面滚动时纹理不移动。',
      },
      {
        key: 'bg_texture_theme_aware',
        label: '按主题区分',
        type: 'switch',
        default: true,
        help: '开启时亮/暗主题分别使用两套底色与线色；关闭时都用亮色那套。',
      },
    ],
  },
  {
    id: 'sidebar',
    label: '侧栏',
    fields: [
      {
        key: 'sidebar_position',
        label: '侧栏位置',
        type: 'select',
        options: ['left', 'right'],
        default: 'right',
        help: '未单独指定方向的部件默认停靠在这侧；选「左侧」时与左栏导航同列，目录仍留在右侧。部件本身没有内容时，即使指定了方向也不会显示。',
      },
      {
        key: 'sidebar_widgets',
        label: '侧栏部件',
        type: 'list',
        default: ['profile', 'categories', 'tags', 'recent', 'random', 'hot', 'notice'],
        options: ['profile', 'categories', 'tags', 'recent', 'random', 'hot', 'notice', 'notice-nav', 'music'],
        itemSides: ['left', 'right'],
        help: '展示哪些部件及顺序（可拖动或用 ↑/↓ 调整）：资料卡、分类、标签、最近文章、随机文章、热门文章、公告、公告+导航、网易云音乐。每个部件可单独选「左 / 右」，选「默认」则跟随上方侧栏位置。',
      },
      {
        key: 'sidebar_sticky',
        label: '侧栏吸顶',
        type: 'switch',
        default: false,
        help: '滚动时侧栏保持可见。默认关闭（v1.9）；旧配置里显式存为 true 的仍保持吸顶。',
      },
      {
        key: 'profile_location',
        label: '资料卡位置文案',
        type: 'text',
        default: '',
        help: '例如「杭州」；留空不显示。',
      },
      {
        key: 'profile_stats',
        label: '资料卡统计',
        type: 'select',
        options: ['posts', 'visits', 'none'],
        default: 'posts',
        help: '资料卡显示文章数、访问量或不显示。',
      },
      {
        key: 'widget_categories_limit',
        label: '分类部件条数',
        type: 'number',
        min: 3,
        max: 20,
        default: 8,
        help: '侧栏分类部件最多列出的分类数。',
      },
      {
        key: 'widget_tags_limit',
        label: '标签部件条数',
        type: 'number',
        min: 3,
        max: 30,
        default: 15,
        help: '侧栏标签部件最多列出的标签数。',
      },
      {
        key: 'widget_recent_limit',
        label: '最新文章条数',
        type: 'number',
        min: 3,
        max: 10,
        default: 5,
        help: '侧栏最近文章部件列出的文章数。',
      },
      {
        key: 'music_enabled',
        label: '网易云音乐部件',
        type: 'switch',
        default: false,
        help: '在侧栏显示网易云音乐播放器；关闭时即使「侧栏部件」里包含音乐也不渲染、不占位。',
      },
      {
        key: 'music_type',
        label: '音乐类型',
        type: 'select',
        options: ['song', 'playlist'],
        default: 'song',
        help: '单曲或歌单（对应外链播放器的 type=2 / type=0）。',
      },
      {
        key: 'music_id',
        label: '网易云歌曲/歌单 ID',
        type: 'text',
        default: '',
        help: '需在网易云网页版复制歌曲/歌单链接；可直接粘贴完整链接（自动提取 id= 后的数字），也可只填纯数字 ID。',
        normalize: parseMusicId,
      },
      {
        key: 'music_autoplay',
        label: '自动播放',
        type: 'switch',
        default: false,
        help: '浏览器通常拦截自动播放，仅作尝试。',
      },
      {
        key: 'music_height',
        label: '播放器高度',
        type: 'number',
        min: 66,
        max: 430,
        default: 66,
        help: '播放器高度（px）：单曲建议 66，歌单建议 430。开启「高度自适应」时忽略本值。',
      },
      {
        key: 'music_dark_fit',
        label: '播放器深色适配',
        type: 'switch',
        default: true,
        help: '播放器外框使用深色衬底，与深色主题融合；关闭时跟随页面主题的浅色外观。',
      },
      {
        key: 'music_auto_height',
        label: '播放器高度自适应',
        type: 'switch',
        default: true,
        help: '按类型自动取高度：单曲 66px；歌单按曲目数计算（约 64 + 曲目数×32 + 32，上限 420px），忽略「播放器高度」；关闭时按该值渲染。',
      },
    ],
  },
  {
    id: 'page_config',
    label: '页面',
    fields: [
      {
        key: 'nav_items',
        label: '顶部导航',
        type: 'list',
        default: ['home', 'archives', 'tags', 'categories', 'about', 'guestbook', 'friends'],
        options: [
          'home',
          'archives',
          'tags',
          'categories',
          'about',
          'guestbook',
          'friends',
          'search',
          'rss',
        ],
        invalidItemError: 'invalid_nav_item',
        help: '导航项与顺序（可拖动或用 ↑/↓ 调整，移除即隐藏）：首页、归档、标签、分类、关于、留言板、友链、搜索、RSS。留空或缺失时前台回退默认顺序。',
      },
      {
        key: 'friends_enabled',
        label: '友链入口',
        type: 'switch',
        default: true,
        help: '关闭后前台导航不显示友链入口，/friends 返回 404。',
      },
      {
        key: 'friends_intro',
        label: '友链页说明',
        type: 'textarea',
        default: '',
        help: '友链页顶部的介绍文案。',
      },
      {
        key: 'friends_avatar_default',
        label: '友链默认头像',
        type: 'attachment',
        default: '',
        help: '友链未设置头像时使用。',
      },
      {
        key: 'archives_group',
        label: '归档分组方式',
        type: 'select',
        options: ['year', 'month'],
        default: 'year',
        help: '归档页按年或按月分组。',
      },
      {
        key: 'search_enabled',
        label: '站内搜索',
        type: 'switch',
        default: true,
        help: '显示搜索入口与 /search 页面。',
      },
      {
        key: 'message_board_enabled',
        label: '留言板页',
        type: 'switch',
        default: false,
        help: '启用独立留言板页面。',
      },
      {
        key: 'message_board_intro',
        label: '留言板说明',
        type: 'textarea',
        default: '',
        help: '留言板页顶部的介绍文案。',
      },
      {
        key: 'friends_apply_url',
        label: '友链申请地址',
        type: 'text',
        default: '',
        help: '友链页「申请友链」按钮的链接；留空隐藏按钮。',
      },
      {
        key: 'tag_colors',
        label: '标签随机配色',
        type: 'switch',
        default: false,
        help: '为标签徽标启用随机配色。',
      },
    ],
  },
  {
    id: 'pop_notice',
    label: '弹窗通知',
    fields: [
      { key: 'pop_enabled', label: '启用弹窗通知', type: 'switch', default: false },
      { key: 'pop_title', label: '标题', type: 'text', default: '' },
      {
        key: 'pop_content',
        label: '内容',
        type: 'textarea',
        default: '',
        help: '允许 HTML。',
      },
      { key: 'pop_button', label: '按钮文案', type: 'text', default: '我知道了' },
      {
        key: 'pop_mode',
        label: '弹出频率',
        type: 'select',
        options: ['once', 'session', 'always'],
        default: 'once',
        help: '每访客一次 / 每会话一次 / 每次都弹。',
      },
      {
        key: 'pop_delay',
        label: '延迟秒数',
        type: 'number',
        min: 0,
        max: 30,
        default: 1,
        help: '页面加载后延迟多少秒弹出。',
      },
    ],
  },
  {
    id: 'enhance',
    label: '增强',
    fields: [
      {
        key: 'back_to_top',
        label: '回到顶部',
        type: 'switch',
        default: true,
        help: '页面右下角显示回到顶部按钮。',
      },
      {
        key: 'code_copy',
        label: '代码块复制',
        type: 'switch',
        default: true,
        help: '代码块右上角显示复制按钮。',
      },
      {
        key: 'css_preview',
        label: 'CSS 代码块实时预览',
        type: 'switch',
        default: true,
        help: '开启后，文章中的 CSS 代码块变为可编辑源码 + 实时预览；关闭后保持普通代码块。',
      },
      {
        key: 'css_preview_layout',
        label: 'CSS 预览默认布局',
        type: 'select',
        options: ['side', 'stack'],
        default: 'side',
        help: '实时预览的默认排布：左右并排（桌面）/ 上下堆叠；页面上每个代码块旁也可临时切换。',
      },
      {
        key: 'lightbox',
        label: '图片点击放大',
        type: 'switch',
        default: true,
        help: '点击正文图片打开大图浏览。',
      },
      {
        key: 'external_new_tab',
        label: '外链新窗口打开',
        type: 'switch',
        default: true,
        help: '站外链接使用新窗口打开。',
      },
      {
        key: 'reading_progress',
        label: '段落阅读进度',
        type: 'switch',
        default: true,
        help: '按滚动比例显示段落阅读进度（与顶部进度条独立）。',
      },
      {
        key: 'smooth_scroll',
        label: '锚点平滑滚动',
        type: 'switch',
        default: true,
        help: '锚点跳转使用平滑滚动。',
      },
      {
        key: 'cursor_preset',
        label: '鼠标指针',
        type: 'select',
        options: ['system', 'minimal', 'dot', 'cartoon', 'neon', 'pixel', 'crosshair', 'custom'],
        default: 'system',
        help: '选择全局指针风格（SPEC §6.9.7）。自定义光标只对鼠标设备生效；输入框与触摸设备保持系统样式。',
      },
      {
        key: 'cursor_image',
        label: '自定义光标图',
        type: 'attachment',
        default: '',
        help: '32×32 PNG / .cur 光标图；选择「自定义上传」时使用，缺图时前台回退系统指针。',
      },
      {
        key: 'cursor_hotspot',
        label: '光标热点',
        type: 'text',
        default: '4,4',
        help: '指针热点坐标 x,y（0–64），默认 4,4（箭头尖端）；支持「4,4」或「4 4」写法。',
        normalize: parseCursorHotspot,
        normalizeError: 'expected_hotspot',
      },
      {
        key: 'cursor_click_effect',
        label: '点击特效',
        type: 'select',
        options: ['none', 'ripple'],
        default: 'none',
        help: 'ripple = 点击处扩散一圈强调色波纹（prefers-reduced-motion 下自动关闭）。',
      },
    ],
  },
  {
    id: 'custom',
    label: '自定义代码',
    fields: [
      {
        key: 'external_css',
        label: '外链 CSS',
        type: 'text',
        default: '',
        help: '注入 <head> 的 CSS 地址。',
      },
      {
        key: 'inline_css',
        label: '内联 CSS',
        type: 'code',
        default: '',
        help: '原样注入 <head> 的 CSS。',
      },
      {
        key: 'external_js',
        label: '外链 JS',
        type: 'text',
        default: '',
        help: '注入 body 尾部的 JS 地址。',
      },
      {
        key: 'inline_js',
        label: '内联 JS',
        type: 'code',
        default: '',
        help: '原样注入 body 尾部的 JS。仅站点所有者可编辑，构建时原样输出，注意风险。',
      },
      {
        key: 'external_js_head',
        label: '外链 JS（head）',
        type: 'text',
        default: '',
        help: '注入 <head> 的 JS 地址（如统计脚本）。',
      },
      {
        key: 'inline_js_head',
        label: '内联 JS（head）',
        type: 'code',
        default: '',
        help: '原样注入 <head> 的 JS；构建时原样输出，注意风险。',
      },
      {
        key: 'head_extra_html',
        label: '额外 head HTML',
        type: 'code',
        default: '',
        help: '追加到 </head> 前的原始 HTML（如统计脚本）；构建时原样输出，注意风险。',
      },
    ],
  },
]

export const THEME_FIELDS: ThemeField[] = THEME_GROUPS.flatMap((group) => group.fields)

export const THEME_FIELD_BY_KEY: ReadonlyMap<string, ThemeField> = new Map(
  THEME_FIELDS.map((field) => [field.key, field]),
)

function copyDefault(value: ThemeValue): ThemeValue {
  return Array.isArray(value) ? [...value] : value
}

/** 全部键的默认值（数组已复制，可安全修改）。 */
export function themeDefaults(): Record<string, ThemeValue> {
  const values: Record<string, ThemeValue> = {}
  for (const field of THEME_FIELDS) values[field.key] = copyDefault(field.default)
  return values
}

/** GET /api/theme/schema 的 `groups` 载荷（SPEC §6.2）。 */
export function themeSchemaGroups(): Array<{
  id: string
  label: string
  fields: Array<{
    key: string
    label: string
    type: ThemeFieldType
    default: ThemeValue
    options?: Array<string | number>
    optionGroups?: Array<{ label: string; options: Array<string | number> }>
    itemSides?: string[]
    help?: string
    min?: number
    max?: number
  }>
}> {
  return THEME_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    fields: group.fields.map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
      default: copyDefault(field.default),
      ...(field.options ? { options: [...field.options] } : {}),
      ...(field.optionGroups
        ? {
            optionGroups: field.optionGroups.map((group) => ({
              label: group.label,
              options: [...group.options],
            })),
          }
        : {}),
      ...(field.itemSides ? { itemSides: [...field.itemSides] } : {}),
      ...(field.help ? { help: field.help } : {}),
      ...(field.min !== undefined ? { min: field.min } : {}),
      ...(field.max !== undefined ? { max: field.max } : {}),
    })),
  }))
}

export type ThemeValidation =
  | { ok: true; value: ThemeValue }
  | { ok: false; error: string }

const COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

/** `date` 只接受 HTML date input 的 ISO 日期（YYYY-MM-DD），空串表示未设置。 */
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

function isIsoDate(value: string): boolean {
  const match = ISO_DATE_PATTERN.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

const STRING_LIMITS: Partial<Record<ThemeFieldType, number>> = {
  text: 5_000,
  textarea: 100_000,
  attachment: 500,
  code: 200_000,
}

/**
 * 单个字段的类型/枚举/范围校验（SPEC §6.2：类型/枚举不符 400）。
 * 数字与数字型 select 允许数字字符串，返回时归一化为 number。
 */
export function validateThemeValue(field: ThemeField, value: unknown): ThemeValidation {
  switch (field.type) {
    case 'switch':
      return typeof value === 'boolean'
        ? { ok: true, value }
        : { ok: false, error: 'expected_boolean' }

    case 'select': {
      const options = field.options ?? []
      for (const option of options) {
        if (typeof option === 'number') {
          const numeric =
            typeof value === 'number'
              ? value
              : typeof value === 'string' && value.trim() !== ''
                ? Number(value)
                : Number.NaN
          if (numeric === option) return { ok: true, value: option }
        } else if (value === option) {
          return { ok: true, value: option }
        }
      }
      return { ok: false, error: `expected_one_of:${options.join('|')}` }
    }

    case 'number':
    case 'range': {
      if (typeof value !== 'number' && typeof value !== 'string') {
        return { ok: false, error: 'expected_number' }
      }
      const numeric = typeof value === 'number' ? value : value.trim() === '' ? Number.NaN : Number(value)
      if (!Number.isFinite(numeric)) return { ok: false, error: 'expected_number' }
      if (field.min !== undefined && numeric < field.min) return { ok: false, error: 'too_small' }
      if (field.max !== undefined && numeric > field.max) return { ok: false, error: 'too_large' }
      return { ok: true, value: numeric }
    }

    case 'list': {
      if (!Array.isArray(value)) return { ok: false, error: 'expected_array' }
      const items: string[] = []
      // key = 条目 id（不含 @side）；去重按 id，重复时以后出现的取值为准（SPEC §6.8）。
      const indexById = new Map<string, number>()
      for (const entry of value) {
        if (typeof entry !== 'string') return { ok: false, error: 'expected_string_item' }
        const { id, side } = splitListItem(entry)
        if (field.options && !field.options.some((option) => String(option) === id)) {
          return { ok: false, error: field.invalidItemError ?? 'invalid_item' }
        }
        if (side !== null && (!field.itemSides || !field.itemSides.includes(side))) {
          // 非法后缀直接 400，不静默丢弃（SPEC §6.8）。
          return { ok: false, error: 'invalid_side' }
        }
        const existing = indexById.get(id)
        if (existing !== undefined) {
          items[existing] = entry
        } else {
          indexById.set(id, items.length)
          items.push(entry)
        }
      }
      return { ok: true, value: items }
    }

    case 'multi': {
      // 多选枚举（SPEC §6.10）：条目必须命中 options，去重后按 field.normalizeMulti 归一化。
      if (!Array.isArray(value)) return { ok: false, error: 'expected_array' }
      const items: string[] = []
      for (const entry of value) {
        if (typeof entry !== 'string') return { ok: false, error: 'expected_string_item' }
        if (field.options && !field.options.some((option) => String(option) === entry)) {
          return { ok: false, error: 'invalid_item' }
        }
        if (!items.includes(entry)) items.push(entry)
      }
      const normalized = field.normalizeMulti ? field.normalizeMulti(items) : items
      return { ok: true, value: normalized }
    }

    case 'date': {
      if (typeof value !== 'string') return { ok: false, error: 'expected_string' }
      if (value === '') return { ok: true, value }
      return isIsoDate(value) ? { ok: true, value } : { ok: false, error: 'expected_date' }
    }

    default: {
      // text / textarea / attachment / color / code
      if (typeof value !== 'string') return { ok: false, error: 'expected_string' }
      const limit = STRING_LIMITS[field.type] ?? 5_000
      if (value.length > limit) return { ok: false, error: 'too_long' }
      if (field.type === 'color' && value !== '' && !COLOR_PATTERN.test(value)) {
        return { ok: false, error: 'expected_color' }
      }
      if (field.normalize) {
        const normalized = field.normalize(value)
        if (normalized === null) {
          return { ok: false, error: field.normalizeError ?? 'expected_music_id' }
        }
        return { ok: true, value: normalized }
      }
      return { ok: true, value }
    }
  }
}
