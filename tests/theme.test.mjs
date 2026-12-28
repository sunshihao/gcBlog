/**
 * Theme config API conformance — docs/SPEC.md §6 (v1.2–v1.8), bead blog-ag8 items 1/4/5.
 *
 * Prerequisites: admin running on ADMIN_BASE_URL with a fresh seed
 * (`npm run seed -w apps/admin`); scripts/qa/theme-e2e.sh guarantees that and
 * passes QA_DB_PATH so the storage-layer assertions can verify that
 * `theme_config` only stores changed keys.
 *
 * SAFETY (bead blog-5lp): this suite calls POST /api/theme/reset, which is
 * destructive. `ADMIN_BASE_URL` is **required** (no default; a missing value
 * makes every request throw) and a port-3000 target is refused unless
 * ALLOW_LIVE_DB=1. The admin itself must run with ADMIN_ALLOW_RESET=1, or
 * every reset answers 403 `reset_disabled` — never point this suite at a live
 * instance.
 *
 * Tests run sequentially: the suite resets the theme, then walks through
 * validation, partial update and both reset variants, leaving the database
 * at the built-in defaults for the build-time suite that follows.
 */

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'

import {
  assertErrorBody,
  assertSafeAdminBase,
  clearSession,
  jsonRequest,
  login,
} from './helpers.mjs'

// 双重保险：helpers 在 import 时已经检查过一次；这里再查一次，保证直接
// `node --test tests/theme.test.mjs` 不会在缺配置时发出任何 HTTP 请求。
assertSafeAdminBase()

/** SPEC §6.1 + §6.5–§6.10 及后续增量：9 groups, 151 keys（以 schema 实际下发为准）。 */
const GROUP_IDS = [
  'basic_info',
  'basic_style',
  'post',
  'texture',
  'sidebar',
  'page_config',
  'pop_notice',
  'enhance',
  'custom',
]
/**
 * SPEC §6.1(51) + §6.5(41) + §6.6(6) + §6.7(9) + §6.9(14) + §6.10(15) = 136 键，
 * 再加上后续增量（cover_from_body、police_icp_url、hero_video_fit 等），实际 schema 为 151 键。
 * 以 `GET /api/theme/schema` 实际下发为准（docs/admin/README.md 同步记 151）。
 */
const KEY_COUNT = 151

/** Spot checks against the SPEC §6.1 default column. */
const SPEC_DEFAULTS = {
  site_title: 'Gas City Blog',
  site_subtitle: '记录、思考与折腾',
  site_description: '一个轻量、可交互的个人博客',
  author_name: 'Gas City',
  footer_text: '© 2026 Gas City Blog',
  footer_image: '',
  footer_image_position: 'center',
  accent_color: '#89a876',
  font_size: 17,
  content_width: 734,
  default_dark: true,
  show_theme_toggle: true,
  hero_height: '70',
  hero_video_fit: 'cover',
  hero_title_position: 'center',
  noise_overlay: true,
  list_cover_mode: 'left',
  meta_views: true,
  show_toc: true,
  show_related: true,
  show_prev_next: true,
  sidebar_widgets: ['profile', 'categories', 'tags', 'recent', 'random', 'notice'],
  // SPEC §6.9.5 附：v1.9 起默认不吸顶（老配置显式 true 的仍按 true）。
  sidebar_sticky: false,
  profile_stats: 'posts',
  archives_group: 'year',
  pop_enabled: false,
  pop_button: '我知道了',
  pop_mode: 'once',
  pop_delay: 1,
  // SPEC §6.10 背景质感
  bg_texture_enabled: false,
  bg_texture_scope: ['home', 'post'],
  bg_pattern: 'none',
  bg_pattern_sub: 'none',
  bg_pattern_opacity: 100,
  bg_pattern_sub_opacity: 45,
  bg_grain: 60,
  bg_vignette: 50,
  bg_pattern_scale: 100,
  bg_color: '#1f3b31',
  bg_line_color: '#e9d8a6',
  bg_color_dark: '#1c1b1a',
  bg_line_color_dark: '#f4efe3',
  bg_texture_fixed: true,
  bg_texture_theme_aware: true,
}

/** The 12 keys named in bead blog-ag8 item 2. */
const BEAD_12 = {
  site_title: 'QA Theme Title 7f3a',
  site_subtitle: 'QA Subtitle 7f3a',
  index_notice: 'QA Notice 7f3a',
  accent_color: '#7f3ac2',
  font_size: 18,
  content_width: 812,
  meta_views: false,
  show_toc: false,
  sidebar_widgets: ['recent', 'tags', 'profile'],
  pop_enabled: true,
  footer_text: 'QA Footer 7f3a',
  inline_css: '.qa-theme-marker{color:#7f3ac2}',
}

/** 存储层断言只在显式提供测试库时执行；未设置时跳过，绝不回落到生产库。 */
const DB_PATH = process.env.QA_DB_PATH ? path.resolve(process.env.QA_DB_PATH) : null

function themeRowCount() {
  if (!DB_PATH || !existsSync(DB_PATH)) return null
  const db = new DatabaseSync(DB_PATH, { readOnly: true })
  try {
    return db.prepare('SELECT COUNT(*) AS n FROM theme_config').get().n
  } finally {
    db.close()
  }
}

async function getTheme() {
  const { res, data } = await jsonRequest('/api/theme')
  assert.equal(res.status, 200)
  return data
}

async function putTheme(values) {
  return jsonRequest('/api/theme', { method: 'PUT', json: { values }, useSession: true })
}

async function resetTheme(body) {
  // 主题重置是破坏性操作：必须显式 confirm（body true 或 query ?confirm=1），
  // 自 2026-12-04 起服务端缺省返回 400 confirm_required。
  const payload = body === undefined ? {} : { ...body }
  payload.confirm = true
  return jsonRequest('/api/theme/reset', {
    method: 'POST',
    json: payload,
    useSession: true,
  })
}

async function expectValidation(response, details) {
  const { res, data } = response
  assert.equal(res.status, 400, `expected 400, got ${res.status}: ${JSON.stringify(data)}`)
  assertErrorBody(assert, data, 'validation')
  for (const [key, value] of Object.entries(details)) {
    assert.equal(data.details?.[key], value, `details.${key}`)
  }
}

test('theme: GET is public; schema/PUT/reset are 401 without a session', async () => {
  clearSession()

  const pub = await jsonRequest('/api/theme')
  assert.equal(pub.res.status, 200)
  assert.equal(typeof pub.data.version, 'number')
  assert.ok(pub.data.values && typeof pub.data.values === 'object')

  const schema = await jsonRequest('/api/theme/schema')
  assert.equal(schema.res.status, 401)
  assertErrorBody(assert, schema.data, 'unauthorized')

  const put = await putTheme({ site_title: 'intruder' })
  assert.equal(put.res.status, 401)
  assertErrorBody(assert, put.data, 'unauthorized')

  const reset = await jsonRequest('/api/theme/reset', { method: 'POST', json: {} })
  assert.equal(reset.res.status, 401)
  assertErrorBody(assert, reset.data, 'unauthorized')
})

test('theme: admin session unlocks the schema (9 groups / 151 fields)', async () => {
  const { res } = await login()
  assert.equal(res.status, 204)

  const schema = await jsonRequest('/api/theme/schema', { useSession: true })
  assert.equal(schema.res.status, 200)
  assert.ok(Array.isArray(schema.data.groups))
  assert.deepEqual(
    schema.data.groups.map((group) => group.id),
    GROUP_IDS,
  )

  const fields = schema.data.groups.flatMap((group) => group.fields)
  assert.equal(fields.length, KEY_COUNT)
  assert.equal(new Set(fields.map((field) => field.key)).size, KEY_COUNT)

  for (const field of fields) {
    assert.equal(typeof field.key, 'string')
    assert.equal(typeof field.label, 'string')
    assert.equal(typeof field.type, 'string')
    assert.ok('default' in field, `${field.key}: default missing`)
    if (field.type === 'select' || field.type === 'list') {
      assert.ok(Array.isArray(field.options) && field.options.length > 0, `${field.key}: options`)
    }
    if (field.type === 'number' || field.type === 'range') {
      assert.equal(typeof field.min, 'number', `${field.key}: min`)
      assert.equal(typeof field.max, 'number', `${field.key}: max`)
    }
  }

  const byKey = new Map(fields.map((field) => [field.key, field]))
  assert.deepEqual(
    fields.filter((field) => field.type === 'attachment').map((field) => field.key),
    [
      'author_avatar',
      'logo',
      'logo_night',
      'favicon',
      'hero_image',
      'bg_image',
      'default_cover',
      'donate_wechat',
      'donate_alipay',
      'friends_avatar_default',
      'cursor_image',
    ],
    'attachment fields drive the media-library picker (SPEC §6.3/§6.5/§6.7/§6.9.7)',
  )
  assert.deepEqual(byKey.get('font_size').options, [15, 16, 17, 18])
  assert.deepEqual(byKey.get('list_cover_mode').options, ['full', 'left', 'none'])
  assert.deepEqual(byKey.get('hero_video_fit').options, ['cover', 'width', 'height'])
  assert.equal(byKey.get('hero_video_fit').default, 'cover')
  assert.deepEqual(byKey.get('pop_mode').options, ['once', 'session', 'always'])
  assert.equal(byKey.get('content_width').min, 640)
  assert.equal(byKey.get('content_width').max, 900)

  // SPEC §6.10 背景质感（blog-lex）：9 值图案、7 值 scope、range 上下限。
  assert.deepEqual(byKey.get('bg_pattern').options, [
    'none',
    'floral',
    'daisy',
    'badge',
    'deco',
    'argyle',
    'star',
    'chevron',
    'sunburst',
  ])
  assert.deepEqual(byKey.get('bg_pattern_sub').options, byKey.get('bg_pattern').options)
  assert.deepEqual(byKey.get('bg_texture_scope').options, [
    'home',
    'post',
    'archive',
    'page',
    'site',
    'body',
    'hero',
  ])
  assert.equal(byKey.get('bg_texture_scope').type, 'multi')
  assert.deepEqual(byKey.get('bg_texture_scope').default, ['home', 'post'])
  assert.equal(byKey.get('bg_pattern_scale').min, 50)
  assert.equal(byKey.get('bg_pattern_scale').max, 200)
  assert.equal(byKey.get('bg_grain').min, 0)
  assert.equal(byKey.get('bg_grain').max, 100)
})

test('theme: GET returns all 151 defaults merged, matching the schema defaults', async () => {
  const { res: resetRes, data: resetData } = await resetTheme({})
  assert.equal(resetRes.status, 200, 'reset before the defaults check')
  assert.ok(resetData.reset >= 0)

  const schema = await jsonRequest('/api/theme/schema', { useSession: true })
  const fields = schema.data.groups.flatMap((group) => group.fields)

  const payload = await getTheme()
  assert.deepEqual(
    Object.keys(payload.values).sort(),
    fields.map((field) => field.key).sort(),
    'values must expose every schema key',
  )
  assert.equal(Object.keys(payload.values).length, KEY_COUNT)
  assert.equal(payload.updated_at, null, 'fresh reset leaves updated_at null')

  for (const field of fields) {
    assert.deepEqual(payload.values[field.key], field.default, `${field.key}: default`)
  }
  for (const [key, expected] of Object.entries(SPEC_DEFAULTS)) {
    assert.deepEqual(payload.values[key], expected, `${key}: SPEC §6.1 default`)
  }
})

test('theme: PUT rejects unknown keys, bad types/enums/ranges and invalid bodies', async () => {
  const before = await getTheme()

  await expectValidation(await putTheme({ nope: 'x' }), { nope: 'unknown_key' })
  await expectValidation(await putTheme({ font_size: 19 }), {
    font_size: 'expected_one_of:15|16|17|18',
  })
  await expectValidation(await putTheme({ accent_color: 'green' }), {
    accent_color: 'expected_color',
  })
  await expectValidation(await putTheme({ content_width: 639 }), { content_width: 'too_small' })
  await expectValidation(await putTheme({ content_width: 901 }), { content_width: 'too_large' })
  await expectValidation(await putTheme({ meta_views: 'yes' }), {
    meta_views: 'expected_boolean',
  })
  await expectValidation(await putTheme({ sidebar_widgets: 'profile' }), {
    sidebar_widgets: 'expected_array',
  })
  // v1.8：同 id 重复按「后者为准」去重，不报错；非法方向后缀才 400。
  await expectValidation(await putTheme({ sidebar_widgets: ['profile@up'] }), {
    sidebar_widgets: 'invalid_side',
  })
  await expectValidation(await putTheme({ sidebar_widgets: ['nope'] }), {
    sidebar_widgets: 'invalid_item',
  })
  await expectValidation(await putTheme({ pop_delay: 31 }), { pop_delay: 'too_large' })

  // One bad key rejects the whole body: no partial write.
  await expectValidation(
    await putTheme({ site_title: 'should-not-stick', font_size: 19 }),
    { font_size: 'expected_one_of:15|16|17|18' },
  )
  const after = await getTheme()
  assert.equal(after.values.site_title, before.values.site_title, 'atomicity: valid key not stored')
  assert.equal(after.version, before.version, 'atomicity: version not bumped')

  const extra = await jsonRequest('/api/theme', {
    method: 'PUT',
    json: { values: { site_title: 'x' }, extra: 1 },
    useSession: true,
  })
  await expectValidation(extra, { extra: 'unknown_field' })

  for (const [body, detail] of [
    [{}, { values: 'required' }],
    [{ values: null }, { values: 'expected_object' }],
    [{ values: [] }, { values: 'expected_object' }],
    [{ values: 'x' }, { values: 'expected_object' }],
  ]) {
    const response = await jsonRequest('/api/theme', {
      method: 'PUT',
      json: body,
      useSession: true,
    })
    await expectValidation(response, detail)
  }

  const malformed = await jsonRequest('/api/theme', {
    method: 'PUT',
    body: '{not json',
    headers: { 'content-type': 'application/json' },
    useSession: true,
  })
  await expectValidation(malformed, { body: 'invalid_json' })

  const badGroup = await resetTheme({ group: 'nope' })
  await expectValidation(badGroup, { group: 'unknown' })
})

test('theme: texture scope normalizes (site wins, body/hero -> hero) and bad patterns 400', async () => {
  const { res: resetRes } = await resetTheme({})
  assert.equal(resetRes.status, 200)

  // 含 site 则忽略其它（SPEC §6.10）。
  const site = await putTheme({ bg_texture_scope: ['site', 'home', 'post'] })
  assert.equal(site.res.status, 200)
  assert.deepEqual((await getTheme()).values.bg_texture_scope, ['site'])

  // body 与 hero 同选时保留 hero。
  const hero = await putTheme({ bg_texture_scope: ['body', 'hero', 'post'] })
  assert.equal(hero.res.status, 200)
  assert.deepEqual((await getTheme()).values.bg_texture_scope, ['hero', 'post'])

  // 重复条目去重，保持顺序。
  const dedupe = await putTheme({ bg_texture_scope: ['home', 'home', 'post'] })
  assert.equal(dedupe.res.status, 200)
  assert.deepEqual((await getTheme()).values.bg_texture_scope, ['home', 'post'])

  // 非法 scope 条目 / 非法图案 / 越界滑杆。
  await expectValidation(await putTheme({ bg_texture_scope: ['nope'] }), {
    bg_texture_scope: 'invalid_item',
  })
  await expectValidation(await putTheme({ bg_pattern: 'plaid' }), {
    bg_pattern: 'expected_one_of:none|floral|daisy|badge|deco|argyle|star|chevron|sunburst',
  })
  await expectValidation(await putTheme({ bg_pattern_sub: 'plaid' }), {
    bg_pattern_sub: 'expected_one_of:none|floral|daisy|badge|deco|argyle|star|chevron|sunburst',
  })
  await expectValidation(await putTheme({ bg_grain: 101 }), { bg_grain: 'too_large' })
  await expectValidation(await putTheme({ bg_pattern_scale: 49 }), {
    bg_pattern_scale: 'too_small',
  })
  await expectValidation(await putTheme({ bg_color: 'green' }), { bg_color: 'expected_color' })

  // 合法写入并回读一致；15 键默认值在 GET 中齐全。
  const applied = await putTheme({
    bg_texture_enabled: true,
    bg_pattern: 'floral',
    bg_pattern_sub: 'daisy',
    bg_pattern_opacity: 80,
    bg_pattern_sub_opacity: 40,
    bg_grain: 30,
    bg_vignette: 20,
    bg_pattern_scale: 120,
    bg_color: '#1d2b4a',
    bg_line_color: '#bfe3cf',
    bg_color_dark: '#101010',
    bg_line_color_dark: '#eeeeee',
    bg_texture_fixed: false,
    bg_texture_theme_aware: false,
  })
  assert.equal(applied.res.status, 200)
  const payload = await getTheme()
  for (const [key, value] of Object.entries({
    bg_texture_enabled: true,
    bg_pattern: 'floral',
    bg_pattern_sub: 'daisy',
    bg_pattern_opacity: 80,
    bg_pattern_sub_opacity: 40,
    bg_grain: 30,
    bg_vignette: 20,
    bg_pattern_scale: 120,
    bg_color: '#1d2b4a',
    bg_line_color: '#bfe3cf',
    bg_color_dark: '#101010',
    bg_line_color_dark: '#eeeeee',
    bg_texture_fixed: false,
    bg_texture_theme_aware: false,
  })) {
    assert.deepEqual(payload.values[key], value, `${key}: round-trip`)
  }
  // 主/副透明度都 > 70 时给出对比度 warning（不阻断）。
  const warning = await putTheme({
    bg_pattern_opacity: 90,
    bg_pattern_sub_opacity: 90,
  })
  assert.equal(warning.res.status, 200)
  assert.ok(
    Array.isArray(warning.data.warnings) &&
      warning.data.warnings.some((text) => text.includes('对比度')),
    'contrast warning present',
  )

  const cleanup = await resetTheme({})
  assert.equal(cleanup.res.status, 200)
})

test('theme: PUT stores changed keys, normalizes types, and only changed keys hit the DB', async () => {
  const { res: resetRes } = await resetTheme({})
  assert.equal(resetRes.status, 200)
  const before = await getTheme()

  const { res, data } = await putTheme(BEAD_12)
  assert.equal(res.status, 200)
  assert.deepEqual(data, { updated: 12 })

  const after = await getTheme()
  assert.equal(after.version, before.version + 1, 'successful write bumps version')
  assert.ok(
    typeof after.updated_at === 'string' && !Number.isNaN(Date.parse(after.updated_at)),
    'updated_at is an ISO timestamp',
  )
  for (const [key, value] of Object.entries(BEAD_12)) {
    assert.deepEqual(after.values[key], value, `${key}: round-trip`)
  }
  assert.equal(typeof after.values.font_size, 'number')
  assert.equal(typeof after.values.content_width, 'number')
  assert.equal(typeof after.values.meta_views, 'boolean')
  assert.ok(Array.isArray(after.values.sidebar_widgets))

  const rows = themeRowCount()
  if (rows !== null) assert.equal(rows, 12, 'theme_config stores exactly the changed keys')

  // Setting a key back to its default removes the row (SPEC §6: only modified keys).
  const { res: resetOne } = await putTheme({ site_title: 'Gas City Blog' })
  assert.equal(resetOne.status, 200)
  const restored = await getTheme()
  assert.equal(restored.values.site_title, 'Gas City Blog')
  if (rows !== null) assert.equal(themeRowCount(), 11, 'default-valued key was deleted')
})

test('theme: group reset clears only that group; full reset empties theme_config', async () => {
  // State from the previous test: 11 rows (no site_title).
  const groupReset = await resetTheme({ group: 'basic_style' })
  assert.equal(groupReset.res.status, 200)
  assert.equal(groupReset.data.reset, 3, 'basic_style owns accent_color/font_size/content_width')

  const afterGroup = await getTheme()
  assert.equal(afterGroup.values.accent_color, '#89a876')
  assert.equal(afterGroup.values.font_size, 17)
  assert.equal(afterGroup.values.content_width, 734)
  assert.equal(afterGroup.values.site_subtitle, 'QA Subtitle 7f3a', 'other groups untouched')
  assert.equal(afterGroup.values.meta_views, false)
  if (themeRowCount() !== null) assert.equal(themeRowCount(), 8)

  const versionBefore = afterGroup.version
  // resetTheme() 会带上 confirm:true；不传 group 即重置全部。
  const allReset = await resetTheme()
  assert.equal(allReset.res.status, 200)
  assert.equal(allReset.data.reset, 8)

  const final = await getTheme()
  assert.equal(final.updated_at, null)
  assert.equal(final.version, versionBefore + 1)
  assert.equal(final.values.site_subtitle, '记录、思考与折腾')
  assert.equal(final.values.index_notice, '')
  assert.equal(final.values.pop_enabled, false)
  assert.equal(final.values.inline_css, '')
  assert.deepEqual(final.values.sidebar_widgets, SPEC_DEFAULTS.sidebar_widgets)
  if (themeRowCount() !== null) assert.equal(themeRowCount(), 0, 'theme_config is empty')
})
