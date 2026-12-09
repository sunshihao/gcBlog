/**
 * 备份与恢复契约 — SPEC §10，bead blog-7p4。
 *
 * Prerequisites: admin running on ADMIN_BASE_URL with a fresh seed
 * (scripts/qa/gate.sh does this before the suites). The instance must be a
 * scratch *.test.db — the replace-mode test clears most tables (helpers.mjs
 * refuses port 3000 without ALLOW_LIVE_DB=1).
 *
 * Covers:
 *   - GET /api/export contains theme / categories / media / guestbook / settings
 *     (and keeps the v1 posts/tags/post_tags/comments shapes).
 *   - export -> merge import round-trips post/tag/theme-key counts.
 *   - POST /api/import without confirm -> 400; malformed JSON -> 400.
 *   - content_md with `<script>` -> 400 and nothing is written.
 *   - replace mode without ADMIN_ALLOW_RESET -> 403 reset_disabled.
 *   - `__proto__` keys in the payload -> 400.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  assertErrorBody,
  assertSafeAdminBase,
  jsonRequest,
  login,
} from './helpers.mjs'

assertSafeAdminBase()

const REPLACE_ENABLED = process.env.IMPORT_ALLOW_REPLACE === '1'

async function getJson(path) {
  const { res, data } = await jsonRequest(path, { useSession: true })
  return { res, data }
}

async function postImport(body, query = '') {
  return jsonRequest(`/api/import${query}`, {
    method: 'POST',
    json: body,
    useSession: true,
  })
}

function counts(dump) {
  return {
    posts: dump.posts.length,
    tags: dump.tags.length,
    post_tags: dump.post_tags.length,
    comments: dump.comments.length,
    categories: dump.categories.length,
    guestbook: dump.guestbook.length,
    media: dump.media.items.length,
    themeKeys: Object.keys(dump.theme.values).length,
  }
}

test('import/export: export includes theme/categories/media/guestbook/settings and keeps v1 shapes', async () => {
  const { res: loginRes } = await login()
  assert.equal(loginRes.status, 204)

  const { res, data } = await getJson('/api/export')
  assert.equal(res.status, 200)
  assert.deepEqual(Object.keys(data).sort(), [
    'categories',
    'comments',
    'guestbook',
    'media',
    'post_tags',
    'posts',
    'settings',
    'site',
    'tags',
    'theme',
  ])
  assert.ok(Array.isArray(data.posts))
  assert.ok(Array.isArray(data.tags))
  assert.ok(Array.isArray(data.post_tags))
  assert.ok(Array.isArray(data.comments))
  assert.ok(Array.isArray(data.categories))
  assert.ok(Array.isArray(data.guestbook))
  assert.ok(Array.isArray(data.media.items))
  assert.ok(Array.isArray(data.media.groups))
  assert.equal(typeof data.theme.version, 'number')
  assert.ok(data.theme.values && typeof data.theme.values === 'object')
  // 主题导出的是合并默认值后的全量键（含 blog-lex 的 15 个背景质感键）。
  assert.ok(Object.keys(data.theme.values).length >= 138)
  assert.ok('bg_texture_enabled' in data.theme.values)
  assert.ok(data.settings && typeof data.settings === 'object')
  assert.equal(data.site.schema, 1)
  assert.equal(typeof data.site.exported_at, 'string')
  assert.equal(typeof data.site.software, 'string')
  // 默认不内联上传文件（体积大）。
  assert.equal(data.media.files, undefined)
})

test('import/export: merge import restores post/tag/theme counts after clearing', async () => {
  // 1. 导出当前库（不预设 seed 行数：api.test 会删掉部分种子文章，gate 顺序
  //    决定了本套件运行时库里剩什么；round-trip 只和 export 时的快照比）。
  await login()
  const { data: dump } = await getJson('/api/export')
  const before = counts(dump)

  // 2. 清空：用 replace 模式导入一个空壳（需要 ADMIN_ALLOW_RESET=1）。
  //    若实例未开启 replace，跳过清空步骤，改为验证 merge 幂等（重复导入不翻倍）。
  if (REPLACE_ENABLED) {
    const clear = await postImport(
      {
        confirm: true,
        mode: 'replace',
        posts: [],
        tags: [],
        categories: [],
        comments: [],
        guestbook: [],
        media: {},
        site: { schema: 1 },
      },
      '?confirm=1',
    )
    assert.equal(clear.res.status, 200)
    assert.equal(clear.data.replaced, true)

    const { data: emptied } = await getJson('/api/export')
    assert.equal(emptied.posts.length, 0, 'replace cleared posts')
  }

  // 3. 合并导入刚导出的全量文件。
  const imported = await postImport({ ...dump, confirm: true, mode: 'merge' })
  assert.equal(imported.res.status, 200, JSON.stringify(imported.data))
  assert.ok(imported.data.posts.created + imported.data.posts.updated >= before.posts)

  // 4. 计数一致：文章数、标签数、主题键数。
  const { data: after } = await getJson('/api/export')
  const rebuilt = counts(after)
  assert.equal(rebuilt.posts, before.posts, 'post count round-trips')
  assert.equal(rebuilt.tags, before.tags, 'tag count round-trips')
  assert.equal(rebuilt.themeKeys, before.themeKeys, 'theme key count round-trips')
  assert.ok(rebuilt.categories >= before.categories)

  // 5. merge 幂等：再导一次，文章数不翻倍（按 slug upsert）。
  const again = await postImport({ ...dump, confirm: true, mode: 'merge' })
  assert.equal(again.res.status, 200)
  const { data: final } = await getJson('/api/export')
  assert.equal(final.posts.length, before.posts, 'merge is idempotent by slug')
})

test('import/export: confirm is required, bad JSON is 400, script payloads are rejected', async () => {
  await login()

  const noConfirm = await postImport({ posts: [] })
  assert.equal(noConfirm.res.status, 400)
  assertErrorBody(assert, noConfirm.data, 'confirm_required')

  const badJson = await jsonRequest('/api/import?confirm=1', {
    method: 'POST',
    body: '{not json',
    headers: { 'content-type': 'application/json' },
    useSession: true,
  })
  assert.equal(badJson.res.status, 400)
  assertErrorBody(assert, badJson.data, 'validation')
  assert.equal(badJson.data.details?.body, 'invalid_json')

  // <script> 注入：拒绝且不落库。
  const script = await postImport({
    confirm: true,
    posts: [
      {
        slug: 'xss-attempt',
        title: 'XSS',
        content_md: 'hello <script>alert(1)</script>',
        status: 'draft',
      },
    ],
  })
  assert.equal(script.res.status, 400)
  assertErrorBody(assert, script.data, 'validation')
  assert.equal(script.data.details?.['posts[0].content_md'], 'script_not_allowed')

  // __proto__ 键：拒绝。
  const proto = await postImport({
    confirm: true,
    settings: JSON.parse('{"__proto__":{"polluted":true}}'),
  })
  assert.equal(proto.res.status, 400)
  assertErrorBody(assert, proto.data, 'validation')

  // 封面 URL 白名单。
  const badCover = await postImport({
    confirm: true,
    posts: [
      {
        slug: 'bad-cover',
        title: 'Bad cover',
        content_md: '',
        cover_url: 'javascript:alert(1)',
      },
    ],
  })
  assert.equal(badCover.res.status, 400)
  assert.equal(badCover.data.details?.['posts[0].cover_url'], 'unsafe_url')

  const { data: after } = await getJson('/api/export')
  assert.ok(
    !after.posts.some((post) => post.slug === 'xss-attempt'),
    'rejected payload must not be written',
  )
})

test('import/export: replace mode is 403 reset_disabled unless ADMIN_ALLOW_RESET=1', async () => {
  await login()
  // 用刚导出的全量文件做替换：既验证 replace 路径，又在允许时把库恢复成导出时的状态
  // （gate 在 2e 之后还要用这个实例构建博客，不能留空库）。
  const { data: dump } = await getJson('/api/export')
  const before = counts(dump)

  const { res, data } = await postImport(
    { ...dump, confirm: true, mode: 'replace' },
    '?confirm=1',
  )

  if (REPLACE_ENABLED) {
    assert.equal(res.status, 200, JSON.stringify(data))
    assert.equal(data.replaced, true)
    const { data: after } = await getJson('/api/export')
    const rebuilt = counts(after)
    assert.equal(rebuilt.posts, before.posts, 'replace restores the post count')
    assert.equal(rebuilt.tags, before.tags, 'replace restores the tag count')
    assert.equal(rebuilt.categories, before.categories, 'replace restores the category count')
    assert.equal(rebuilt.themeKeys, before.themeKeys, 'replace restores the theme key count')
  } else {
    assert.equal(res.status, 403, JSON.stringify(data))
    assertErrorBody(assert, data, 'reset_disabled')
    const { data: after } = await getJson('/api/export')
    assert.equal(after.posts.length, before.posts, 'a disabled replace must not touch the data')
  }
})
