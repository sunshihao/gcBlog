/**
 * 主题配置 schema（docs/SPEC.md §6.1，binding）。
 *
 * 7 组键：basic_info / basic_style / post / sidebar / page_config / pop_notice / custom。
 * 缺省值只存在代码里；数据库 `theme_config` 只存被改过的键（SPEC §6）。
 * 参考 halo-theme-dream2.0-plus（MIT）的设置结构，字段与文案按本项目重写。
 */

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

/** 配置值：JSON 标量或字符串数组（SPEC §6：value 统一 JSON.stringify）。 */
export type ThemeValue = string | number | boolean | string[]

export interface ThemeField {
  key: string
  label: string
  type: ThemeFieldType
  default: ThemeValue
  /** select / list 的合法取值。 */
  options?: Array<string | number>
  help?: string
  min?: number
  max?: number
}

export interface ThemeGroup {
  id: string
  label: string
  fields: ThemeField[]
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
        help: '首页 hero 背景图；留空使用默认样式。',
      },
      {
        key: 'hero_full',
        label: '封面全屏',
        type: 'switch',
        default: true,
        help: '首页封面占满首屏高度。',
      },
      {
        key: 'noise_overlay',
        label: '颗粒遮罩',
        type: 'switch',
        default: true,
        help: '在页面背景叠加细微颗粒纹理。',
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
    ],
  },
  {
    id: 'sidebar',
    label: '侧栏',
    fields: [
      {
        key: 'sidebar_widgets',
        label: '侧栏部件',
        type: 'list',
        default: ['profile', 'categories', 'tags', 'recent', 'random', 'notice'],
        options: ['profile', 'categories', 'tags', 'recent', 'random', 'notice'],
        help: '展示哪些部件及顺序（可拖动排序）：资料卡、分类、标签、最近文章、随机文章、公告。',
      },
      {
        key: 'sidebar_sticky',
        label: '侧栏吸顶',
        type: 'switch',
        default: true,
        help: '滚动时侧栏保持可见。',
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
    ],
  },
  {
    id: 'page_config',
    label: '页面',
    fields: [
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
      const seen = new Set<string>()
      const items: string[] = []
      for (const entry of value) {
        if (typeof entry !== 'string') return { ok: false, error: 'expected_string_item' }
        if (field.options && !field.options.some((option) => String(option) === entry)) {
          return { ok: false, error: 'invalid_item' }
        }
        if (seen.has(entry)) return { ok: false, error: 'duplicate_item' }
        seen.add(entry)
        items.push(entry)
      }
      return { ok: true, value: items }
    }

    default: {
      // text / textarea / attachment / color / code
      if (typeof value !== 'string') return { ok: false, error: 'expected_string' }
      const limit = STRING_LIMITS[field.type] ?? 5_000
      if (value.length > limit) return { ok: false, error: 'too_long' }
      if (field.type === 'color' && value !== '' && !COLOR_PATTERN.test(value)) {
        return { ok: false, error: 'expected_color' }
      }
      return { ok: true, value }
    }
  }
}
