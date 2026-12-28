import { useEffect, useMemo, useState } from 'react'

import {
  normalizeTextureScope,
  textureBackgroundStyle,
  texturePatternUrl,
  textureSettingsFromValues,
  TEXTURE_PATTERN_LABELS,
  TEXTURE_CN_PATTERN_LABELS,
  TEXTURE_CN_PATTERN_NOTES,
  TEXTURE_REGION_LABELS,
  TEXTURE_SCOPE_LABELS,
} from '@gascity/shared'
import type { ThemeField, ThemeGroup, ThemeValue } from '../../app/theme/schema.ts'
import { ApiError, api, errorMessage } from '../api.ts'
import { ErrorBox, Spinner, Toast } from '../components.tsx'
import { cursorPreview } from '../cursor-presets.ts'
import { MediaPicker } from '../media-picker.tsx'

/** 这个附件地址是不是视频——决定预览用 <video> 还是 <img>。 */
function isVideoPath(value: string): boolean {
  const path = value.split(/[?#]/)[0].toLowerCase()
  return /\.(mp4|webm|ogv|mov)$/.test(path)
}

type ThemeValues = Record<string, ThemeValue>

interface WidgetStatus {
  hasContent: boolean
  reason: string | null
}

interface ThemeResponse {
  version: number
  values: ThemeValues
  updated_at: string | null
  widget_status?: Record<string, WidgetStatus>
}

const OPTION_LABELS: Record<string, string> = {
  full: '大图',
  left: '左图',
  small: '小图',
  none: '无',
  posts: '文章数',
  visits: '访问量',
  year: '按年',
  month: '按月',
  once: '每访客一次',
  session: '每会话一次',
  always: '每次都弹',
  profile: '作者资料',
  categories: '分类',
  tags: '标签',
  recent: '最近文章',
  random: '随机文章',
  notice: '公告',
  'notice-nav': '公告+导航',
  music: '网易云音乐',
  home: '首页',
  archives: '归档',
  about: '关于',
  guestbook: '留言板',
  friends: '友链',
  search: '搜索',
  rss: 'RSS',
  'hero_height:70': '70vh（标准）',
  'hero_height:85': '85vh',
  'hero_height:100': '100vh（全屏）',
  'css_preview_layout:side': '左右并排',
  'css_preview_layout:stack': '上下堆叠',
  'hero_video_fit:cover': '自适应铺满（默认）',
  'hero_video_fit:width': '横向完整（宽度不裁）',
  'hero_video_fit:height': '纵向完整（高度不裁）',
  'hero_title_position:center': '居中',
  'hero_title_position:bottom-left': '左下角',
  'hero_title_position:bottom-right': '右下角',
  'hero_title_position:hidden': '隐藏',
  'image_align:center': '居中',
  'image_align:left': '左对齐',
  'image_align:right': '右对齐',
  'sidebar_position:left': '左侧',
  'sidebar_position:right': '右侧',
  'music_type:song': '单曲',
  'music_type:playlist': '歌单',
  'font_size:15': '15 px',
  'font_size:16': '16 px',
  'font_size:17': '17 px',
  'font_size:18': '18 px',
  'font_family:system': '系统默认',
  'font_family:serif': '衬线体',
  'font_family:rounded': '圆体',
  'font_family:mono': '等宽',
  'toc_style:aside': '侧栏目录',
  'toc_style:drawer': '抽屉目录',
  'toc_style:both': '侧栏 + 抽屉',
  'footer_layout:simple': '简洁',
  'footer_layout:two-col': '双栏',
  'footer_image_position:left': '左侧',
  'footer_image_position:center': '居中',
  'footer_image_position:right': '右侧',
  'top_cover_mode:full': '大图',
  'top_cover_mode:small': '小图',
  'top_cover_mode:none': '无',
  'referrer_policy:no-referrer': '不发送 Referer',
  'referrer_policy:strict-origin-when-cross-origin': '仅发送来源',
  'referrer_policy:': '空（不设置）',
  'cursor_preset:system': '系统默认',
  'cursor_preset:minimal': '商务',
  'cursor_preset:dot': '极简圆点',
  'cursor_preset:cartoon': '卡通',
  'cursor_preset:neon': '霓虹',
  'cursor_preset:pixel': '像素',
  'cursor_preset:crosshair': '准星',
  'cursor_preset:custom': '自定义上传',
  'cursor_click_effect:none': '关闭',
  'cursor_click_effect:ripple': '波纹',
  'bg_pattern:none': TEXTURE_PATTERN_LABELS.none,
  'bg_pattern:floral': TEXTURE_PATTERN_LABELS.floral,
  'bg_pattern:daisy': TEXTURE_PATTERN_LABELS.daisy,
  'bg_pattern:badge': TEXTURE_PATTERN_LABELS.badge,
  'bg_pattern:deco': TEXTURE_PATTERN_LABELS.deco,
  'bg_pattern:argyle': TEXTURE_PATTERN_LABELS.argyle,
  'bg_pattern:star': TEXTURE_PATTERN_LABELS.star,
  'bg_pattern:chevron': TEXTURE_PATTERN_LABELS.chevron,
  'bg_pattern:sunburst': TEXTURE_PATTERN_LABELS.sunburst,
  'bg_pattern_sub:none': TEXTURE_PATTERN_LABELS.none,
  'bg_pattern_sub:floral': TEXTURE_PATTERN_LABELS.floral,
  'bg_pattern_sub:daisy': TEXTURE_PATTERN_LABELS.daisy,
  'bg_pattern_sub:badge': TEXTURE_PATTERN_LABELS.badge,
  'bg_pattern_sub:deco': TEXTURE_PATTERN_LABELS.deco,
  'bg_pattern_sub:argyle': TEXTURE_PATTERN_LABELS.argyle,
  'bg_pattern_sub:star': TEXTURE_PATTERN_LABELS.star,
  'bg_pattern_sub:chevron': TEXTURE_PATTERN_LABELS.chevron,
  'bg_pattern_sub:sunburst': TEXTURE_PATTERN_LABELS.sunburst,
  archive: TEXTURE_SCOPE_LABELS.archive,
  site: TEXTURE_SCOPE_LABELS.site,
  body: TEXTURE_SCOPE_LABELS.body,
  hero: TEXTURE_SCOPE_LABELS.hero,
}

const FIELD_ERROR_LABELS: Record<string, string> = {
  unknown_key: '未知字段',
  expected_string: '应为字符串',
  expected_boolean: '应为布尔值',
  expected_number: '应为数字',
  expected_array: '应为数组',
  expected_string_item: '数组项应为字符串',
  invalid_nav_item: '未知导航项',
  expected_color: '应为十六进制颜色，例如 #89a876',
  expected_date: '应为合法日期（YYYY-MM-DD）',
  expected_music_id: '应为网易云歌曲/歌单 ID（纯数字，或包含 id= 数字的链接）',
  invalid_item: '包含不允许的条目',
  invalid_side: '方向后缀非法（只支持 @left / @right）',
  too_small: '小于允许的最小值',
  too_large: '超过允许的最大值',
  too_long: '内容过长',
  required: '必填',
  expected_hotspot: '应为 x,y 两个 0–64 的整数，例如 4,4',
  unknown: '未知分组',
  expected_boolean_or_null: '应为 true / false / null',
}

function optionLabel(field: ThemeField, option: string | number): string {
  const text = String(option)
  return OPTION_LABELS[`${field.key}:${text}`] ?? OPTION_LABELS[text] ?? text
}

/** list 条目的方向后缀显示名（SPEC §6.8）。 */
const ITEM_SIDE_LABELS: Record<string, string> = {
  left: '左',
  right: '右',
}

function listItemId(entry: string): string {
  const at = entry.indexOf('@')
  return at === -1 ? entry : entry.slice(0, at)
}

function listItemSide(entry: string): string {
  const at = entry.indexOf('@')
  return at === -1 ? '' : entry.slice(at + 1)
}

function withListItemSide(entry: string, side: string): string {
  return side ? `${listItemId(entry)}@${side}` : listItemId(entry)
}

/** 用两段式选择器渲染的 select 字段（选项仍由 schema 下发）。 */
const SEGMENTED_SELECT_KEYS = new Set(['sidebar_position'])

function errorText(code: string): string {
  if (code.startsWith('expected_one_of:')) {
    return `应为以下之一：${code.slice('expected_one_of:'.length).split('|').join(' / ')}`
  }
  return FIELD_ERROR_LABELS[code] ?? code
}

function serialize(value: ThemeValue | undefined): string {
  return JSON.stringify(value)
}

function cloneDefault(value: ThemeValue): ThemeValue {
  return Array.isArray(value) ? [...value] : value
}

export function ThemePage() {
  const [groups, setGroups] = useState<ThemeGroup[] | null>(null)
  const [values, setValues] = useState<ThemeValues | null>(null)
  const [saved, setSaved] = useState<ThemeValues | null>(null)
  const [version, setVersion] = useState(1)
  const [activeGroupId, setActiveGroupId] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [pickerKey, setPickerKey] = useState<string | null>(null)
  const [widgetStatus, setWidgetStatus] = useState<Record<string, WidgetStatus>>({})
  const [saveWarnings, setSaveWarnings] = useState<string[]>([])

  useEffect(() => {
    let alive = true
    Promise.all([
      api<{ groups: ThemeGroup[] }>('/api/theme/schema'),
      api<ThemeResponse>('/api/theme'),
    ])
      .then(([schemaResult, theme]) => {
        if (!alive) return
        setGroups(schemaResult.groups)
        setValues(theme.values)
        setSaved(theme.values)
        setVersion(theme.version)
        setWidgetStatus(theme.widget_status ?? {})
        setActiveGroupId(schemaResult.groups[0]?.id ?? '')
      })
      .catch((err) => {
        if (alive) setError(errorMessage(err))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const dirtyKeys = useMemo(() => {
    const keys = new Set<string>()
    if (!values || !saved) return keys
    for (const key of Object.keys(values)) {
      if (serialize(values[key]) !== serialize(saved[key])) keys.add(key)
    }
    return keys
  }, [values, saved])

  const activeGroup = groups?.find((group) => group.id === activeGroupId) ?? groups?.[0] ?? null
  // cursor_image / cursor_hotspot 只在 cursor_preset=custom 时随卡片展开（blog-0re）。
  const hasCursorPreset =
    activeGroup?.fields.some((field) => field.key === 'cursor_preset') ?? false
  const totalKeys = groups?.reduce((sum, group) => sum + group.fields.length, 0) ?? 0
  const activeModifiedCount = activeGroup ? groupModifiedCount(activeGroup, values) : 0

  function updateValue(key: string, value: ThemeValue) {
    setValues((current) => (current ? { ...current, [key]: value } : current))
    setFieldErrors((current) => {
      if (!(key in current)) return current
      const next = { ...current }
      delete next[key]
      return next
    })
    setNotice('')
  }

  async function save() {
    if (!values) return
    const snapshot = values
    const changed: ThemeValues = {}
    for (const key of dirtyKeys) changed[key] = snapshot[key]

    if (Object.keys(changed).length === 0) {
      setNotice('没有修改需要保存')
      return
    }

    setSaving(true)
    setError('')
    setFieldErrors({})
    setNotice('')
    setSaveWarnings([])
    try {
      const result = await api<{ updated: number; warnings?: string[]; rebuild?: string }>('/api/theme', {
        method: 'PUT',
        json: { values: changed },
      })
      setSaved(snapshot)
      setSaveWarnings(result.warnings ?? [])
      // 主题是构建期生效的，服务端保存后会自动踢一次重建，
      // 这里必须说清楚「还在重建」，否则用户回前台看不到变化以为没生效。
      setNotice(
        result.rebuild === 'started'
          ? `已保存 ${result.updated} 项修改，正在重建站点…`
          : result.rebuild === 'already_running'
            ? `已保存 ${result.updated} 项修改（已有重建在跑，稍后自动带上）`
            : `已保存 ${result.updated} 项修改`,
      )
      // 保存会改变部件可用性（公告文案、音乐开关、文章/分类/标签数），
      // 重新读取 GET /api/theme 刷新状态点；失败不影响保存结果。
      try {
        const fresh = await api<ThemeResponse>('/api/theme')
        setWidgetStatus(fresh.widget_status ?? {})
        setVersion(fresh.version)
      } catch {
        setVersion((current) => current + 1)
      }
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.code === 'validation' &&
        err.details !== null &&
        typeof err.details === 'object' &&
        !Array.isArray(err.details)
      ) {
        setFieldErrors(err.details as Record<string, string>)
        setError('部分字段校验失败，请检查标红字段。')
      } else {
        setError(errorMessage(err))
      }
    } finally {
      setSaving(false)
    }
  }

  async function resetGroup() {
    if (!activeGroup || !values) return
    const confirmed = window.confirm(
      `恢复「${activeGroup.label}」的 ${activeGroup.fields.length} 个字段为默认值？`,
    )
    if (!confirmed) return

    setResetting(true)
    setError('')
    setFieldErrors({})
    setNotice('')
    try {
      await api<{ reset: number }>('/api/theme/reset', {
        method: 'POST',
        json: { group: activeGroup.id, confirm: true },
      })
      const next = { ...values }
      for (const field of activeGroup.fields) next[field.key] = cloneDefault(field.default)
      setValues(next)
      setSaved((current) => {
        if (!current) return current
        const updated = { ...current }
        for (const field of activeGroup.fields) updated[field.key] = cloneDefault(field.default)
        return updated
      })
      setVersion((current) => current + 1)
      setNotice(`已恢复「${activeGroup.label}」默认值`)
      // 重置也可能改变部件可用性，刷新状态点；失败不影响重置结果。
      try {
        const fresh = await api<ThemeResponse>('/api/theme')
        setWidgetStatus(fresh.widget_status ?? {})
        setVersion(fresh.version)
      } catch {
        // 保留本地版本号
      }
    } catch (err) {
      // 服务端环境守卫（bead blog-5lp）：生产/未开 ADMIN_ALLOW_RESET 时 reset 被禁用。
      if (err instanceof ApiError && err.code === 'reset_disabled') {
        setError(
          '服务端已禁用主题重置（未设置 ADMIN_ALLOW_RESET=1）。这是保护生产库的默认行为；' +
            '如需重置，请手动修改字段后保存，或仅在测试实例上临时开启该变量。',
        )
      } else {
        setError(errorMessage(err))
      }
    } finally {
      setResetting(false)
    }
  }

  if (loading) {
    return (
      <section className="page">
        <Spinner label="加载主题配置…" />
      </section>
    )
  }

  if (!groups || !values || !activeGroup) {
    return (
      <section className="page">
        <ErrorBox message={error || '主题 schema 为空'} />
      </section>
    )
  }

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <h1>主题配置</h1>
          <p className="muted">
            {groups.length} 组、{totalKeys} 个站点外观键；博客端构建时通过 <code>GET /api/theme</code> 读取。
            当前版本 v{version}
            {dirtyKeys.size > 0 ? ` · ${dirtyKeys.size} 项未保存` : ''}。
          </p>
        </div>
      </header>

      {notice ? <Toast message={notice} /> : null}
      {error ? <ErrorBox message={error} /> : null}
      {saveWarnings.length > 0 ? (
        <div className="theme-warning" role="status">
          <div className="theme-warning-body">
            <strong>保存成功，但有 {saveWarnings.length} 条提醒：</strong>
            <ul>
              {saveWarnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
            <p className="theme-warning-hint">
              补上对应内容后再保存，提示会自动消失。
            </p>
          </div>
          <button
            className="btn btn-ghost btn-small"
            type="button"
            onClick={() => setSaveWarnings([])}
          >
            关闭
          </button>
        </div>
      ) : null}

      <div className="theme-layout">
        <aside className="theme-side" aria-label="主题分组">
          <div className="side-card">
            <h2>分组</h2>
            <div className="theme-group-list">
              {groups.map((group) => {
                const modifiedCount = groupModifiedCount(group, values)
                return (
                  <button
                    key={group.id}
                    type="button"
                    className={
                      group.id === activeGroup.id
                        ? 'theme-group-item is-active'
                        : 'theme-group-item'
                    }
                    onClick={() => {
                      setActiveGroupId(group.id)
                      setFieldErrors({})
                    }}
                  >
                    <span className="theme-group-name">{group.label}</span>
                    <span className="theme-group-meta">
                      {modifiedCount > 0 ? (
                        <span className="badge badge-amber">
                          已改 {modifiedCount}/{group.fields.length}
                        </span>
                      ) : (
                        <span className="group-count">{group.fields.length}</span>
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
            <p className="theme-side-hint muted">共 {totalKeys} 个键</p>
          </div>
        </aside>

        <div className="theme-main">
          <div className="theme-card">
            <header className="theme-card-head">
              <div>
                <h2>
                  {activeGroup.label}
                  {activeModifiedCount > 0 ? (
                    <span className="badge badge-amber">
                      已改 {activeModifiedCount}/{activeGroup.fields.length}
                    </span>
                  ) : null}
                </h2>
                <p className="muted">{activeGroup.fields.length} 个字段</p>
              </div>
            </header>

            {activeGroup.id === 'texture' ? (
              <TextureGroupPanel
                group={activeGroup}
                values={values}
                fieldErrors={fieldErrors}
                onChange={updateValue}
                onNotice={setNotice}
              />
            ) : (
              activeGroup.fields.map((field) => {
                if (
                  hasCursorPreset &&
                  (field.key === 'cursor_image' || field.key === 'cursor_hotspot')
                ) {
                  return null
                }
                if (field.key === 'cursor_preset') {
                  return (
                    <CursorPresetField
                      key={field.key}
                      field={field}
                      value={values[field.key]}
                      error={fieldErrors[field.key]}
                      values={values}
                      fields={activeGroup.fields}
                      fieldErrors={fieldErrors}
                      widgetStatus={widgetStatus}
                      onValueChange={updateValue}
                      onPick={setPickerKey}
                    />
                  )
                }
                return (
                  <ThemeFieldRow
                    key={field.key}
                    field={field}
                    value={values[field.key]}
                    error={fieldErrors[field.key]}
                    widgetStatus={widgetStatus}
                    onChange={(next) => updateValue(field.key, next)}
                    onPick={() => setPickerKey(field.key)}
                  />
                )
              })
            )}
          </div>

          <div className="theme-savebar">
            <span className="muted">
              {dirtyKeys.size > 0 ? `${dirtyKeys.size} 项未保存` : '所有修改已保存'}
            </span>
            <div className="theme-savebar-actions">
              <button
                className="btn btn-ghost"
                type="button"
                onClick={() => void resetGroup()}
                disabled={resetting || saving}
              >
                {resetting ? '恢复中…' : '恢复本组默认'}
              </button>
              <button
                className="btn btn-primary"
                type="button"
                onClick={() => void save()}
                disabled={saving || resetting}
              >
                {saving ? '保存中…' : '保存'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {pickerKey ? (
        <MediaPicker
          onClose={() => setPickerKey(null)}
          onPick={(url) => {
            updateValue(pickerKey, url)
            setPickerKey(null)
          }}
        />
      ) : null}
    </section>
  )
}

/**
 * 「背景质感」组（SPEC §6.10，bead blog-lex）：
 * 9 个图案缩略图卡片网格（每张用共享模块同一份 SVG 渲染 48×48）、生效范围 chip、
 * 滑杆、亮暗两套色，右侧固定 320×200 实时预览；关闭总开关时其余控件置灰。
 */
function TextureGroupPanel({
  group,
  values,
  fieldErrors,
  onChange,
  onNotice,
}: {
  group: ThemeGroup
  values: ThemeValues
  fieldErrors: Record<string, string>
  onChange: (key: string, value: ThemeValue) => void
  onNotice: (message: string) => void
}) {
  const settings = textureSettingsFromValues(values as Record<string, unknown>)
  const enabled = settings.enabled
  const [previewDark, setPreviewDark] = useState(true)

  const fieldByKey = new Map(group.fields.map((field) => [field.key, field]))
  const previewStyle = textureBackgroundStyle(settings, previewDark ? 'dark' : 'light')
  const modified = groupModifiedCount(group, values)

  const patternField = fieldByKey.get('bg_pattern')
  const patternSubField = fieldByKey.get('bg_pattern_sub')
  const scopeField = fieldByKey.get('bg_texture_scope')

  // 滑杆列表从 schema 派生，新增键（疏密度 / 叠加副本 / 区域范围 / 边缘过渡 / 边框层数）
  // 自动出现，不再维护硬编码清单（2026-12-10 修正：新键曾因这里写死而不显示）。
  const RANGE_ORDER = [
    'bg_pattern_opacity',
    'bg_pattern_sub_opacity',
    'bg_grain',
    'bg_vignette',
    'bg_pattern_scale',
    'bg_pattern_density',
    'bg_pattern_offset',
    'bg_region_range',
    'bg_region_fade',
    'bg_region_layers',
  ]
  // 只挑 schema 里 type === 'range' 的键——「排列」「生效区域」是 select，
  // 交给下面的 select 区块渲染（2026-12-10 修正：否则标签会串到 select 上）。
  const RANGE_UNITS: Record<string, string> = {
    bg_pattern_scale: '', // 倍率，无单位
    bg_region_layers: '层', // 圈数，不是百分比
  }
  const ranges: Array<{ key: string; unit: string }> = RANGE_ORDER.filter(
    (key) => fieldByKey.get(key)?.type === 'range',
  ).map((key) => ({ key, unit: RANGE_UNITS[key] ?? '%' }))

  // 「生效区域」「排列」这类 select 由 schema 驱动渲染。
  const regionField = fieldByKey.get('bg_texture_region')
  const layoutField = fieldByKey.get('bg_pattern_layout')

  const lowContrast =
    settings.patternOpacity > 70 && settings.patternSubOpacity > 70

  function resetGroupLocal() {
    for (const field of group.fields) {
      onChange(field.key, cloneDefault(field.default))
    }
    onNotice('「背景质感」已恢复默认（尚未保存）')
  }

  function toggleScope(value: string) {
    const current = settings.scope
    const next = current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value]
    onChange('bg_texture_scope', normalizeTextureScope(next))
  }

  return (
    <div className={enabled ? 'texture-panel' : 'texture-panel is-disabled'}>
      <div className="texture-panel-main">
        {/* 总开关 */}
        {fieldByKey.get('bg_texture_enabled') ? (
          <TextureSwitchRow
            field={fieldByKey.get('bg_texture_enabled')!}
            checked={enabled}
            onChange={(next) => onChange('bg_texture_enabled', next)}
          />
        ) : null}

        {/* 图案选择：主 / 副 */}
        <div className="texture-section">
          {patternField ? (
            <TexturePatternGrid
              field={patternField}
              value={settings.pattern}
              disabled={!enabled}
              onChange={(next) => onChange('bg_pattern', next)}
              error={fieldErrors.bg_pattern}
            />
          ) : null}
          {patternSubField ? (
            <TexturePatternGrid
              field={patternSubField}
              value={settings.patternSub}
              disabled={!enabled}
              onChange={(next) => onChange('bg_pattern_sub', next)}
              error={fieldErrors.bg_pattern_sub}
            />
          ) : null}
        </div>

        {/* 滑杆 */}
        <div className="texture-section">
          {ranges.map(({ key, unit }) => {
            const field = fieldByKey.get(key)
            if (!field) return null
            const raw = values[key]
            const current =
              typeof raw === 'number'
                ? raw
                : typeof raw === 'string' && raw !== ''
                  ? Number(raw)
                  : Number(field.default)
            return (
              <div key={key} className="texture-slider-row">
                <span className="texture-slider-label">{field.label}</span>
                <div className="range-control">
                  <input
                    type="range"
                    min={field.min ?? 0}
                    max={field.max ?? 100}
                    step={1}
                    value={Number.isFinite(current) ? current : Number(field.default)}
                    aria-label={field.label}
                    disabled={!enabled}
                    onChange={(event) => onChange(key, Number(event.target.value))}
                  />
                  <output>
                    {Number.isFinite(current) ? current : Number(field.default)}
                    {unit}
                  </output>
                </div>
                {fieldErrors[key] ? (
                  <p className="field-error">{errorText(fieldErrors[key])}</p>
                ) : null}
              </div>
            )
          })}
        </div>

        {/* 排列 + 生效区域（select，schema 驱动） */}
        {layoutField || regionField ? (
          <div className="texture-section">
            <div className="texture-section-title">
              <span className="theme-field-name">排列与区域</span>
              <span className="theme-field-help">
                「排列」控制平铺是否错位；「生效区域」用 CSS mask 把纹理限制在页面某一块，
                与上方「生效范围」的页面级筛选叠加生效。
              </span>
            </div>
            <div className="texture-select-grid">
              {layoutField ? (
                <label className="texture-select-row">
                  <span className="texture-slider-label">{layoutField.label}</span>
                  <select
                    value={String(values.bg_pattern_layout ?? layoutField.default)}
                    disabled={!enabled}
                    onChange={(event) => onChange('bg_pattern_layout', event.target.value)}
                  >
                    {(layoutField.options ?? []).map((option) => (
                      <option key={String(option)} value={String(option)}>
                        {String(option) === 'grid' ? '方格' : '交错'}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {regionField ? (
                <label className="texture-select-row">
                  <span className="texture-slider-label">{regionField.label}</span>
                  <select
                    value={String(values.bg_texture_region ?? regionField.default)}
                    disabled={!enabled}
                    onChange={(event) => onChange('bg_texture_region', event.target.value)}
                  >
                    {(regionField.options ?? []).map((option) => (
                      <option key={String(option)} value={String(option)}>
                        {TEXTURE_REGION_LABELS[option as keyof typeof TEXTURE_REGION_LABELS] ??
                          String(option)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
            {fieldErrors.bg_texture_region ? (
              <p className="field-error">{errorText(fieldErrors.bg_texture_region)}</p>
            ) : null}
          </div>
        ) : null}

        {/* 生效范围 */}
        {scopeField ? (
          <div className="texture-section">
            <div className="texture-section-title">
              <span className="theme-field-name">{scopeField.label}</span>
              <span className="theme-field-help">{scopeField.help}</span>
            </div>
            <div className="texture-scope-chips" role="group" aria-label={scopeField.label}>
              {(scopeField.options ?? []).map((option) => {
                const value = String(option)
                const checked = settings.scope.includes(value)
                // 归一化后 scope 不会同时包含 site 与其它值；这里把被忽略的选项置灰，
                // 让「选全站则忽略其它」「body/hero 互斥」的规则在 UI 上可见。
                const blocked =
                  enabled &&
                  ((value !== 'site' && settings.scope.includes('site')) ||
                    (value === 'body' && settings.scope.includes('hero')))
                return (
                  <button
                    key={value}
                    type="button"
                    className={checked ? 'texture-chip is-on' : 'texture-chip'}
                    aria-pressed={checked}
                    disabled={!enabled || blocked}
                    title={
                      blocked
                        ? value === 'body'
                          ? '与「仅首页 hero」互斥，hero 优先'
                          : '已选「全站」，其它范围自动忽略'
                        : undefined
                    }
                    onClick={() => toggleScope(value)}
                  >
                    {TEXTURE_SCOPE_LABELS[value as keyof typeof TEXTURE_SCOPE_LABELS] ?? value}
                  </button>
                )
              })}
            </div>
            {fieldErrors.bg_texture_scope ? (
              <p className="field-error">{errorText(fieldErrors.bg_texture_scope)}</p>
            ) : null}
          </div>
        ) : null}

        {/* 颜色两套 */}
        <div className="texture-section">
          <div className="texture-section-title">
            <span className="theme-field-name">底色与线色</span>
            <span className="theme-field-help">亮色 / 暗色各一套；「按主题区分」关闭时只用亮色那套。</span>
          </div>
          <div className="texture-color-grid">
            {['bg_color', 'bg_line_color', 'bg_color_dark', 'bg_line_color_dark'].map((key) => {
              const field = fieldByKey.get(key)
              if (!field) return null
              const darkModeField = key === 'bg_color_dark' || key === 'bg_line_color_dark'
              const disabled = !enabled || (darkModeField && !settings.themeAware)
              return (
                <div key={key} className={disabled ? 'texture-color-item is-muted' : 'texture-color-item'}>
                  <span className="texture-color-label">{field.label}</span>
                  {renderColorInput(field, values[key], disabled, (next) => onChange(key, next))}
                  {fieldErrors[key] ? (
                    <p className="field-error">{errorText(fieldErrors[key])}</p>
                  ) : null}
                </div>
              )
            })}
          </div>
        </div>

        {/* 两个开关 */}
        <div className="texture-section">
          {[
            { key: 'bg_texture_fixed', disabled: false },
            { key: 'bg_texture_theme_aware', disabled: false },
          ].map(({ key }) => {
            const field = fieldByKey.get(key)
            if (!field) return null
            return (
              <TextureSwitchRow
                key={key}
                field={field}
                checked={values[key] === true}
                disabled={!enabled}
                onChange={(next) => onChange(key, next)}
              />
            )
          })}
        </div>

        {lowContrast ? (
          <div className="theme-warning" role="status">
            <div className="theme-warning-body">
              <strong>对比度提醒：</strong>
              <ul>
                <li>
                  主、副图案透明度都超过 70%，暗色主题下图案可能压低正文对比度；建议主图案 ≤ 70%
                  或关闭副图案。
                </li>
              </ul>
            </div>
          </div>
        ) : null}
      </div>

      {/* 右侧实时预览 */}
      <aside className="texture-panel-aside" aria-label="背景质感实时预览">
        <div className="texture-preview-head">
          <span className="theme-field-name">实时预览</span>
          <div className="segmented" role="radiogroup" aria-label="预览主题">
            <button
              type="button"
              role="radio"
              aria-checked={!previewDark}
              className={!previewDark ? 'segment is-active' : 'segment'}
              onClick={() => setPreviewDark(false)}
            >
              亮色
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={previewDark}
              className={previewDark ? 'segment is-active' : 'segment'}
              onClick={() => setPreviewDark(true)}
            >
              暗色
            </button>
          </div>
        </div>
        <div
          className="texture-preview"
          style={enabled ? previewStyle : { backgroundColor: previewDark ? '#1c1b1a' : '#f6f3ea' }}
          aria-label="背景质感预览"
        >
          <div className="texture-preview-card">
            <strong>{String(values.site_title ?? 'Gas City Blog')}</strong>
            <p>{String(values.site_subtitle ?? '记录、思考与折腾')}</p>
          </div>
        </div>
        <p className="muted texture-preview-hint">
          {enabled
            ? '320×200 预览直接套用当前参数；博客端使用同一套图案定义与 CSS 变量名。'
            : '总开关已关闭：前台不输出任何纹理节点与 CSS 变量，预览仅显示底色。'}
        </p>
        <button
          className="btn btn-ghost btn-small"
          type="button"
          onClick={resetGroupLocal}
        >
          恢复默认
        </button>
        {modified > 0 ? (
          <span className="muted texture-preview-count">已改 {modified}/{group.fields.length}</span>
        ) : null}
      </aside>
    </div>
  )
}

function TextureSwitchRow({
  field,
  checked,
  disabled = false,
  onChange,
}: {
  field: ThemeField
  checked: boolean
  disabled?: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <div className="texture-switch-row">
      <div className="theme-field-label">
        <span className="theme-field-name">{field.label}</span>
        {field.help ? <span className="theme-field-help">{field.help}</span> : null}
      </div>
      <label className={disabled ? 'switch is-disabled' : 'switch'}>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="switch-track" aria-hidden="true" />
        <span className="switch-text">{checked ? '开启' : '关闭'}</span>
      </label>
    </div>
  )
}

function TexturePatternGrid({
  field,
  value,
  disabled,
  onChange,
  error,
}: {
  field: ThemeField
  value: string
  disabled: boolean
  onChange: (value: string) => void
  error?: string
}) {
  const options = (field.options ?? []).map(String)
  // 主/副图案按 optionGroups 分成「经典图案」「中国传统纹样」两个并列分区
  // （SPEC §6.10）。没有分组的字段退回单个网格。
  const sections =
    field.optionGroups && field.optionGroups.length > 0
      ? field.optionGroups.map((group) => ({
          label: group.label,
          options: group.options.map(String),
        }))
      : [{ label: '', options }]

  const renderCard = (option: string) => {
    const active = option === value
    const label =
      TEXTURE_PATTERN_LABELS[option as keyof typeof TEXTURE_PATTERN_LABELS] ??
      TEXTURE_CN_PATTERN_LABELS[option as keyof typeof TEXTURE_CN_PATTERN_LABELS] ??
      option
    const note = TEXTURE_CN_PATTERN_NOTES[option as keyof typeof TEXTURE_CN_PATTERN_NOTES]
    // 缩略图用与博客端同一份图案定义，48×48 单瓦片。
    const thumb = option === 'none' ? '' : texturePatternUrl(option, '#8a8375', 1)
    const isCn = Boolean(note)
    return (
      <button
        key={option}
        type="button"
        role="radio"
        aria-checked={active}
        className={
          (active ? 'texture-pattern-card is-active' : 'texture-pattern-card') +
          (isCn ? ' is-cn' : '')
        }
        disabled={disabled}
        title={note ? `${label}：${note}` : label}
        onClick={() => onChange(option)}
      >
        <span
          className="texture-pattern-thumb"
          aria-hidden="true"
          style={
            thumb
              ? {
                  backgroundColor: '#f2ecdc',
                  backgroundImage: thumb,
                  backgroundSize: '48px 48px',
                  backgroundRepeat: 'repeat',
                }
              : undefined
          }
        >
          {option === 'none' ? <span className="texture-pattern-slash">／</span> : null}
        </span>
        <span className="texture-pattern-name">{label}</span>
      </button>
    )
  }

  return (
    <div className="texture-pattern-block">
      <div className="texture-section-title">
        <span className="theme-field-name">{field.label}</span>
        {field.help ? <span className="theme-field-help">{field.help}</span> : null}
      </div>
      {sections.map((section) => (
        <div key={section.label || 'all'} className="texture-pattern-section">
          {section.label ? (
            <h4 className="texture-pattern-section-title">
              {section.label}
              <span className="texture-pattern-section-count">{section.options.length}</span>
            </h4>
          ) : null}
          <div
            className={disabled ? 'texture-pattern-grid is-disabled' : 'texture-pattern-grid'}
            role="radiogroup"
            aria-label={section.label ? `${field.label} · ${section.label}` : field.label}
          >
            {section.options.map(renderCard)}
          </div>
        </div>
      ))}
      {error ? <p className="field-error">{errorText(error)}</p> : null}
    </div>
  )
}

/** 与主控件同一套颜色输入（取色器 + 文本），texture 组内联使用。 */
function renderColorInput(
  field: ThemeField,
  value: ThemeValue | undefined,
  disabled: boolean,
  onChange: (value: ThemeValue) => void,
) {
  const text = typeof value === 'string' ? value : ''
  const swatch = /^#[0-9a-fA-F]{6}$/.test(text) ? text : '#89a876'
  return (
    <div className="color-input">
      <input
        type="color"
        value={swatch}
        disabled={disabled}
        aria-label={`${field.label}取色`}
        onChange={(event) => onChange(event.target.value)}
      />
      <input
        type="text"
        value={text}
        disabled={disabled}
        placeholder="#89a876"
        aria-label={field.label}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

function groupModifiedCount(group: ThemeGroup, values: ThemeValues | null): number {
  if (!values) return 0
  return group.fields.filter(
    (field) => serialize(values[field.key]) !== serialize(field.default),
  ).length
}

function ThemeFieldRow({
  field,
  value,
  error,
  widgetStatus,
  onChange,
  onPick,
}: {
  field: ThemeField
  value: ThemeValue | undefined
  error?: string
  widgetStatus: Record<string, WidgetStatus>
  onChange: (value: ThemeValue) => void
  onPick: () => void
}) {
  const isSwitch = field.type === 'switch'
  return (
    <div className={isSwitch ? 'theme-field theme-field-switch' : 'theme-field'}>
      <div className="theme-field-label">
        <span className="theme-field-name">{field.label}</span>
        {field.help ? <span className="theme-field-help">{field.help}</span> : null}
      </div>
      <div className="theme-field-control">
        {renderControl(field, value, widgetStatus, onChange, onPick)}
      </div>
      {error ? <p className="field-error">{errorText(error)}</p> : null}
    </div>
  )
}

/**
 * 鼠标样式预览卡片网格（blog-0re / SPEC §6.9.7）。
 * 8 张卡片展示 32px 内联预览图 + 中文名；选中「自定义上传」后
 * 在下方展开 cursor_image 上传（复用媒体库弹层）与 cursor_hotspot 输入。
 */
function CursorPresetField({
  field,
  value,
  error,
  values,
  fields,
  fieldErrors,
  widgetStatus,
  onValueChange,
  onPick,
}: {
  field: ThemeField
  value: ThemeValue | undefined
  error?: string
  values: ThemeValues
  fields: ThemeField[]
  fieldErrors: Record<string, string>
  widgetStatus: Record<string, WidgetStatus>
  onValueChange: (key: string, value: ThemeValue) => void
  onPick: (key: string) => void
}) {
  const preset = typeof value === 'string' ? value : 'system'
  const image = typeof values.cursor_image === 'string' ? values.cursor_image : ''
  const options = (field.options ?? []).map(String)
  const imageField = fields.find((item) => item.key === 'cursor_image')
  const hotspotField = fields.find((item) => item.key === 'cursor_hotspot')

  return (
    <div className="theme-field">
      <div className="theme-field-label">
        <span className="theme-field-name">{field.label}</span>
        {field.help ? <span className="theme-field-help">{field.help}</span> : null}
      </div>
      <div className="theme-field-control">
        <div className="cursor-preset-grid" role="radiogroup" aria-label={field.label}>
          {options.map((option) => {
            const active = option === preset
            const label = optionLabel(field, option)
            return (
              <div
                key={option}
                className={active ? 'cursor-preset-card is-active' : 'cursor-preset-card'}
                role="radio"
                aria-checked={active}
                aria-label={label}
                tabIndex={0}
                onClick={() => onValueChange(field.key, option)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onValueChange(field.key, option)
                  }
                }}
              >
                <span className="cursor-preset-thumb" aria-hidden="true">
                  <img src={cursorPreview(option, image)} alt="" width={32} height={32} />
                </span>
                <span className="cursor-preset-name">{label}</span>
                {option === 'custom' ? (
                  <button
                    className="btn btn-ghost btn-small cursor-preset-upload"
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation()
                      onValueChange(field.key, 'custom')
                      onPick('cursor_image')
                    }}
                  >
                    上传
                  </button>
                ) : null}
              </div>
            )
          })}
        </div>

        {preset === 'custom' ? (
          <div className="cursor-custom-panel">
            {imageField ? (
              <ThemeFieldRow
                field={imageField}
                value={values[imageField.key]}
                error={fieldErrors[imageField.key]}
                widgetStatus={widgetStatus}
                onChange={(next) => onValueChange(imageField.key, next)}
                onPick={() => onPick(imageField.key)}
              />
            ) : null}
            {hotspotField ? (
              <ThemeFieldRow
                field={hotspotField}
                value={values[hotspotField.key]}
                error={fieldErrors[hotspotField.key]}
                widgetStatus={widgetStatus}
                onChange={(next) => onValueChange(hotspotField.key, next)}
                onPick={() => onPick(hotspotField.key)}
              />
            ) : null}
          </div>
        ) : null}
      </div>
      {error ? <p className="field-error">{errorText(error)}</p> : null}
    </div>
  )
}

function renderControl(
  field: ThemeField,
  value: ThemeValue | undefined,
  widgetStatus: Record<string, WidgetStatus>,
  onChange: (value: ThemeValue) => void,
  onPick: () => void,
) {
  switch (field.type) {
    case 'switch':
      return (
        <label className="switch">
          <input
            type="checkbox"
            checked={value === true}
            onChange={(event) => onChange(event.target.checked)}
          />
          <span className="switch-track" aria-hidden="true" />
          <span className="switch-text">{value === true ? '开启' : '关闭'}</span>
        </label>
      )

    case 'textarea':
      return (
        <textarea
          className="textarea-small theme-textarea"
          rows={3}
          aria-label={field.label}
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
        />
      )

    case 'code':
      return (
        <textarea
          className="theme-code"
          rows={6}
          spellCheck={false}
          aria-label={field.label}
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
        />
      )

    case 'date':
      return (
        <input
          type="date"
          aria-label={field.label}
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
        />
      )

    case 'select': {
      const options = field.options ?? []
      if (SEGMENTED_SELECT_KEYS.has(field.key)) {
        return (
          <div className="segmented" role="radiogroup" aria-label={field.label}>
            {options.map((option) => {
              const active = String(value) === String(option)
              return (
                <button
                  key={String(option)}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={active ? 'segment is-active' : 'segment'}
                  onClick={() => onChange(option)}
                >
                  {optionLabel(field, option)}
                </button>
              )
            })}
          </div>
        )
      }
      return (
        <select
          value={String(value ?? '')}
          aria-label={field.label}
          onChange={(event) => {
            const raw = event.target.value
            const option = options.find((item) => String(item) === raw)
            onChange(option ?? raw)
          }}
        >
          {options.map((option) => (
            <option key={String(option)} value={String(option)}>
              {optionLabel(field, option)}
            </option>
          ))}
        </select>
      )
    }

    case 'color': {
      const text = typeof value === 'string' ? value : ''
      const swatch = /^#[0-9a-fA-F]{6}$/.test(text) ? text : '#89a876'
      return (
        <div className="color-input">
          <input
            type="color"
            value={swatch}
            aria-label={`${field.label}取色`}
            onChange={(event) => onChange(event.target.value)}
          />
          <input
            type="text"
            value={text}
            placeholder="#89a876"
            aria-label={field.label}
            onChange={(event) => onChange(event.target.value)}
          />
        </div>
      )
    }

    case 'number':
    case 'range': {
      if (field.type === 'range') {
        const current = typeof value === 'number' ? value : Number(field.default)
        return (
          <div className="range-control">
            <input
              type="range"
              min={field.min ?? 0}
              max={field.max ?? 100}
              step={1}
              value={current}
              aria-label={field.label}
              onChange={(event) => onChange(Number(event.target.value))}
            />
            <output>{current}</output>
          </div>
        )
      }
      return (
        <input
          type="number"
          min={field.min}
          max={field.max}
          step={1}
          aria-label={field.label}
          value={typeof value === 'number' ? value : typeof value === 'string' ? value : ''}
          onChange={(event) =>
            onChange(event.target.value === '' ? '' : Number(event.target.value))
          }
        />
      )
    }

    case 'attachment': {
      const url = typeof value === 'string' ? value : ''
      return (
        <div className="attachment-control">
          <div className="attachment-row">
            <input
              type="text"
              value={url}
              placeholder="/uploads/… 或 https://…"
              aria-label={field.label}
              onChange={(event) => onChange(event.target.value)}
            />
            <button className="btn btn-ghost btn-small" type="button" onClick={onPick}>
              媒体库
            </button>
            {url ? (
              <button
                className="btn btn-ghost btn-small"
                type="button"
                onClick={() => onChange('')}
              >
                清除
              </button>
            ) : null}
          </div>
          {url ? (
            <span className="attachment-preview">
              {/* 附件字段既能放图也能放视频（2026-12-15）。
                  以前一律用 <img>：填视频时加载失败、onError 把预览隐藏，
                  用户看到空白，以为没设置成功。按扩展名分流。 */}
              {isVideoPath(url) ? (
                <video key={url} src={url} muted loop playsInline preload="metadata" />
              ) : (
                <img
                  key={url}
                  src={url}
                  alt={`${field.label}预览`}
                  onError={(event) => {
                    event.currentTarget.style.display = 'none'
                  }}
                />
              )}
            </span>
          ) : null}
        </div>
      )
    }

    case 'list':
      return (
        <ListEditor
          field={field}
          value={value}
          statusById={widgetStatus}
          onChange={onChange}
        />
      )

    case 'multi': {
      // 通用 multi 渲染（「背景质感」的 scope 有自己的 chip 面板，走 TextureGroupPanel）。
      const items = Array.isArray(value) ? value.map(String) : []
      const options = (field.options ?? []).map(String)
      return (
        <div className="texture-scope-chips" role="group" aria-label={field.label}>
          {options.map((option) => {
            const checked = items.includes(option)
            return (
              <button
                key={option}
                type="button"
                className={checked ? 'texture-chip is-on' : 'texture-chip'}
                aria-pressed={checked}
                onClick={() =>
                  onChange(
                    checked
                      ? items.filter((item) => item !== option)
                      : [...items, option],
                  )
                }
              >
                {optionLabel(field, option)}
              </button>
            )
          })}
        </div>
      )
    }

    default:
      return (
        <input
          type="text"
          value={typeof value === 'string' ? value : ''}
          aria-label={field.label}
          onChange={(event) => onChange(event.target.value)}
        />
      )
  }
}

function widgetStatusTitle(label: string, entry: string, status: WidgetStatus): string {
  if (status.hasContent) return `${label}部件有内容，前台会正常显示。`
  const side = listItemSide(entry)
  const reason = status.reason ?? '缺少配置'
  if (side === 'left' || side === 'right') {
    const sideText = side === 'left' ? '左栏' : '右栏'
    return `${label}部件已放在${sideText}，但${reason}，前台不会显示该部件。`
  }
  return `${label}部件没有内容（${reason}），前台不会显示该部件。`
}

function ListEditor({
  field,
  value,
  statusById,
  onChange,
}: {
  field: ThemeField
  value: ThemeValue | undefined
  statusById: Record<string, WidgetStatus>
  onChange: (value: ThemeValue) => void
}) {
  const items = Array.isArray(value) ? value : []
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [overIndex, setOverIndex] = useState<number | null>(null)
  const [addValue, setAddValue] = useState('')

  // 同一部件只允许出现一次（方向不同也算同一个），按基础 id 判断（SPEC §6.8）。
  const available = field.options
    ? field.options
        .map(String)
        .filter((option) => !items.some((item) => listItemId(item) === option))
    : []

  function move(from: number, to: number) {
    if (to < 0 || to >= items.length || from === to) return
    const next = [...items]
    const [entry] = next.splice(from, 1)
    next.splice(to, 0, entry)
    onChange(next)
  }

  function remove(index: number) {
    onChange(items.filter((_, position) => position !== index))
  }

  function updateSide(index: number, side: string) {
    const current = items[index]
    if (current === undefined) return
    const next = [...items]
    next[index] = withListItemSide(current, side)
    onChange(next)
  }

  function add() {
    const entry = addValue.trim()
    if (!entry || items.some((item) => listItemId(item) === entry)) return
    if (field.options && !field.options.some((option) => String(option) === entry)) return
    onChange([...items, entry])
    setAddValue('')
  }

  return (
    <div className="list-editor-wrap">
      <ul className="list-editor">
        {items.map((item, index) => {
          const itemId = listItemId(item)
          const itemLabel = optionLabel(field, itemId)
          const status = statusById[itemId]
          return (
            <li
              key={`${itemId}-${index}`}
              className={overIndex === index ? 'list-item is-over' : 'list-item'}
              draggable
              onDragStart={(event) => {
                setDragIndex(index)
                event.dataTransfer.effectAllowed = 'move'
              }}
              onDragOver={(event) => {
                event.preventDefault()
                setOverIndex(index)
              }}
              onDragLeave={() => setOverIndex((current) => (current === index ? null : current))}
              onDrop={(event) => {
                event.preventDefault()
                if (dragIndex !== null) move(dragIndex, index)
                setDragIndex(null)
                setOverIndex(null)
              }}
              onDragEnd={() => {
                setDragIndex(null)
                setOverIndex(null)
              }}
            >
              <span className="drag-handle" aria-hidden="true">
                ⋮⋮
              </span>
              {status ? (
                <span
                  className={
                    status.hasContent
                      ? 'widget-status-dot is-ok'
                      : 'widget-status-dot is-empty'
                  }
                  title={widgetStatusTitle(itemLabel, item, status)}
                  role="img"
                  aria-label={
                    status.hasContent
                      ? `${itemLabel}有内容`
                      : `${itemLabel}没有内容：${status.reason ?? '缺少配置'}`
                  }
                />
              ) : null}
              <span className="list-item-label">{itemLabel}</span>
              {field.itemSides && field.itemSides.length > 0 ? (
                <select
                  className="list-item-side"
                  value={listItemSide(item)}
                  aria-label={`${itemLabel}显示在哪一侧`}
                  onChange={(event) => updateSide(index, event.target.value)}
                >
                  <option value="">默认</option>
                  {field.itemSides.map((side) => (
                    <option key={side} value={side}>
                      {ITEM_SIDE_LABELS[side] ?? side}
                    </option>
                  ))}
                </select>
              ) : null}
              <span className="list-item-actions">
                <button
                  type="button"
                  disabled={index === 0}
                  aria-label={`上移 ${itemLabel}`}
                  onClick={() => move(index, index - 1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  disabled={index === items.length - 1}
                  aria-label={`下移 ${itemLabel}`}
                  onClick={() => move(index, index + 1)}
                >
                  ↓
                </button>
                <button type="button" aria-label={`移除 ${itemLabel}`} onClick={() => remove(index)}>
                  ✕
                </button>
              </span>
            </li>
          )
        })}
      </ul>

      {items.length === 0 ? <p className="muted list-add-hint">尚未添加部件。</p> : null}

      {field.options ? (
        available.length > 0 ? (
          <div className="list-add">
            <select
              value={addValue}
              aria-label="待添加的部件"
              onChange={(event) => setAddValue(event.target.value)}
            >
              <option value="">选择要添加的部件…</option>
              {available.map((option) => (
                <option key={option} value={option}>
                  {optionLabel(field, option)}
                </option>
              ))}
            </select>
            <button
              className="btn btn-ghost btn-small"
              type="button"
              onClick={add}
              disabled={!addValue}
            >
              添加
            </button>
          </div>
        ) : (
          <p className="muted list-add-hint">全部部件都已添加。</p>
        )
      ) : (
        <div className="list-add">
          <input
            type="text"
            value={addValue}
            placeholder="输入条目"
            aria-label="新条目"
            onChange={(event) => setAddValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                add()
              }
            }}
          />
          <button
            className="btn btn-ghost btn-small"
            type="button"
            onClick={add}
            disabled={!addValue.trim()}
          >
            添加
          </button>
        </div>
      )}
    </div>
  )
}
