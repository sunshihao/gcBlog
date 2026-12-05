/**
 * 标签与分类（docs/SPEC.md §7，v1.3）端到端契约 — bead blog-bzp。
 *
 * Prerequisites: admin on ADMIN_BASE_URL with a fresh seed (`npm run seed -w
 * apps/admin -- --yes`, DB_PATH=…qa-gate.test.db); scripts/qa/gate.sh seeds
 * and boots it. gate.sh runs this suite
 * right after the seed and before tests/api.test.mjs, so the seed taxonomy is
 * pristine. Every fixture created here is deleted again and the last test
 * asserts the seed state is restored.
 *
 * Coverage:
 *   1. 迁移 0004 回填（在临时库里重放 0001→0004 的旧数据）与种子库的不变量
 *   2. /api/tags 与 /api/categories 的公开形状、分页、q、只统计已发布
 *   3. 标签 CRUD：409 slug 冲突、409 in_use {count}、?force=1、merge 去重
 *   4. 分类 CRUD：保留分类、改 slug 跟随、?reassign=、缺省回落 uncategorized
 *   5. 文章接口的 category/tags 集成与 ?category= 过滤、草稿不外泄
 *   6. 管理页 /tags、/categories、编辑器的页面壳与 bundle 关键标记
 *   7. 用「分类 ≠ 首个标签」的临时文章重建一次博客，证明博客端消费真实
 *      `post.category`（而不是首个标签）；重建后 gate.sh 会用种子数据再构建
 *      默认站点供 tests/blog.test.mjs 使用。
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  ADMIN_BASE,
  assertErrorBody,
  clearSession,
  jsonRequest,
  login,
  request,
} from './helpers.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MIGRATIONS = path.join(ROOT, 'apps/admin/db/migrations')
/** 存储层断言只在显式提供测试库时执行；未设置时跳过，绝不回落到生产库。 */
const DB_PATH = process.env.QA_DB_PATH ? path.resolve(process.env.QA_DB_PATH) : null
const DIST = path.join(ROOT, 'apps/blog/dist')

const SEED = {
  tags: ['remix', 'sqlite'],
  categories: ['remix', 'sqlite', 'uncategorized'],
  hello: 'hello-remix-3',
  sqlite: 'sqlite-is-enough',
  draft: 'draft-next-post',
}

function readMigration(name) {
  return fs.readFileSync(path.join(MIGRATIONS, name), 'utf8')
}

function assertTagShape(tag, where) {
  for (const key of ['id', 'slug', 'name', 'count']) {
    assert.ok(key in tag, `${where}: missing Tag field "${key}"`)
  }
  assert.equal(typeof tag.id, 'number')
  assert.equal(typeof tag.slug, 'string')
  assert.equal(typeof tag.name, 'string')
  assert.equal(typeof tag.count, 'number')
}

function assertCategoryShape(category, where) {
  for (const key of ['id', 'slug', 'name', 'description', 'count', 'sort']) {
    assert.ok(key in category, `${where}: missing Category field "${key}"`)
  }
  assert.equal(typeof category.id, 'number')
  assert.equal(typeof category.slug, 'string')
  assert.equal(typeof category.name, 'string')
  assert.ok(category.description === null || typeof category.description === 'string')
  assert.equal(typeof category.count, 'number')
  assert.equal(typeof category.sort, 'number')
}

function assertCategoryRef(ref, where) {
  assert.ok(ref && typeof ref === 'object', `${where}: category must be an object`)
  assert.deepEqual(Object.keys(ref).sort(), ['id', 'name', 'slug'], `${where}: {id,slug,name}`)
  assert.equal(typeof ref.id, 'number')
  assert.equal(typeof ref.slug, 'string')
  assert.equal(typeof ref.name, 'string')
}

async function findTag(slug) {
  const { data } = await jsonRequest(`/api/tags?q=${encodeURIComponent(slug)}&limit=200`, {
    useSession: true,
  })
  return data.items.find((item) => item.slug === slug) ?? null
}

async function findCategory(slug) {
  const { data } = await jsonRequest(
    `/api/categories?q=${encodeURIComponent(slug)}&limit=200`,
    { useSession: true },
  )
  return data.items.find((item) => item.slug === slug) ?? null
}

async function findAdminPost(slug) {
  const { data } = await jsonRequest('/api/posts?status=all&limit=100', { useSession: true })
  return data.items.find((item) => item.slug === slug) ?? null
}

/** Delete leftover fixtures from an aborted run (the gate reseeds, but local reruns). */
async function removeTagBySlug(slug) {
  const tag = await findTag(slug)
  if (tag) await request(`/api/tags/${tag.id}?force=1`, { method: 'DELETE', useSession: true })
}

async function removeCategoryBySlug(slug) {
  const category = await findCategory(slug)
  if (category) {
    await request(`/api/categories/${category.id}`, { method: 'DELETE', useSession: true })
  }
}

async function removePostBySlug(slug) {
  const post = await findAdminPost(slug)
  if (post) await request(`/api/posts/${post.id}`, { method: 'DELETE', useSession: true })
}

// ---------------------------------------------------------------------------
// 1. Migration + seed invariants
// ---------------------------------------------------------------------------

test('migration 0004: legacy 0001→0003 data backfills categories from the first tag', () => {
  assert.ok(fs.existsSync(path.join(MIGRATIONS, '0004_tags_categories.sql')), '0004 migration')

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-tax-migration-'))
  const db = new DatabaseSync(path.join(dir, 'legacy.db'))
  try {
    for (const file of ['0001_init.sql', '0002_media.sql', '0003_theme.sql']) {
      db.exec(readMigration(file))
    }

    const iso = '2026-01-01T00:00:00.000Z'
    const insertPost = db.prepare(
      `INSERT INTO posts (slug, title, content_md, status, created_at, updated_at)
       VALUES (?, ?, '# legacy', ?, ?, ?)`,
    )
    insertPost.run('legacy-sqlite-first', 'Legacy SQLite first', 'published', iso, iso)
    insertPost.run('legacy-remix-first', 'Legacy Remix first', 'published', iso, iso)
    insertPost.run('legacy-no-tags', 'Legacy without tags', 'published', iso, iso)
    insertPost.run('legacy-draft', 'Legacy draft', 'draft', iso, iso)

    const insertTag = db.prepare('INSERT INTO tags (slug, name) VALUES (?, ?)')
    insertTag.run('sqlite', 'SQLite')
    insertTag.run('remix', 'Remix')

    const postId = (slug) =>
      db.prepare('SELECT id FROM posts WHERE slug = ?').get(slug).id
    const tagId = (slug) => db.prepare('SELECT id FROM tags WHERE slug = ?').get(slug).id
    const link = db.prepare('INSERT INTO post_tags (post_id, tag_id) VALUES (?, ?)')

    // Insertion order decides the "first tag": SQLite first here, Remix second.
    link.run(postId('legacy-sqlite-first'), tagId('sqlite'))
    link.run(postId('legacy-sqlite-first'), tagId('remix'))
    link.run(postId('legacy-remix-first'), tagId('remix'))
    link.run(postId('legacy-draft'), tagId('remix'))

    // The migration must run on the pre-existing legacy rows.
    db.exec(readMigration('0004_tags_categories.sql'))

    const columns = db.prepare('PRAGMA table_info(posts)').all().map((row) => row.name)
    assert.ok(columns.includes('category_id'), 'posts.category_id is added')

    const nulls = db.prepare('SELECT COUNT(*) AS count FROM posts WHERE category_id IS NULL').get()
    assert.equal(nulls.count, 0, 'no post may keep a NULL category after the backfill')

    const categories = Object.fromEntries(
      db.prepare('SELECT slug, name FROM categories').all().map((row) => [row.slug, row.name]),
    )
    assert.deepEqual(categories, { sqlite: 'SQLite', remix: 'Remix', uncategorized: '未分类' })

    const categoryOf = (slug) =>
      db
        .prepare(
          `SELECT c.slug AS slug FROM posts p JOIN categories c ON c.id = p.category_id
           WHERE p.slug = ?`,
        )
        .get(slug).slug

    assert.equal(categoryOf('legacy-sqlite-first'), 'sqlite', 'first tag wins (insertion order)')
    assert.equal(categoryOf('legacy-remix-first'), 'remix')
    assert.equal(categoryOf('legacy-draft'), 'remix', 'drafts are backfilled too')
    assert.equal(categoryOf('legacy-no-tags'), 'uncategorized', 'untagged posts fall back')
  } finally {
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test(
  'seed: every post has a category and the first-tag rule holds on the live DB',
  { skip: DB_PATH === null ? 'QA_DB_PATH not set — refusing to read the production DB' : false },
  () => {
  assert.ok(fs.existsSync(DB_PATH), `database at ${DB_PATH}`)
  const db = new DatabaseSync(DB_PATH, { readOnly: true })
  try {
    const nulls = db.prepare('SELECT COUNT(*) AS count FROM posts WHERE category_id IS NULL').get()
    assert.equal(nulls.count, 0, 'seeded posts must all have a category')

    const rows = db
      .prepare(
        `SELECT p.slug AS post, c.slug AS category, c.name AS category_name
         FROM posts p LEFT JOIN categories c ON c.id = p.category_id`,
      )
      .all()
    const byPost = Object.fromEntries(rows.map((row) => [row.post, row]))
    assert.equal(byPost[SEED.hello].category, 'remix')
    assert.equal(byPost[SEED.sqlite].category, 'sqlite')
    assert.equal(byPost[SEED.draft].category, 'sqlite')

    const firstTags = db
      .prepare(
        `SELECT p.slug AS post, t.slug AS tag
         FROM posts p
         JOIN post_tags pt ON pt.post_id = p.id
         JOIN tags t ON t.id = pt.tag_id
         WHERE pt.rowid = (SELECT MIN(rowid) FROM post_tags WHERE post_id = p.id)`,
      )
      .all()
    for (const row of firstTags) {
      assert.equal(
        byPost[row.post].category,
        row.tag,
        `${row.post}: category must match the first tag after the §7.5 backfill`,
      )
    }

    const uncategorized = db
      .prepare("SELECT name FROM categories WHERE slug = 'uncategorized'")
      .get()
    assert.equal(uncategorized.name, '未分类')
  } finally {
    db.close()
  }
  },
)

// ---------------------------------------------------------------------------
// 2. Public taxonomy API
// ---------------------------------------------------------------------------

test('public: GET /api/tags is {items,total,page,limit}, searches, paginates, counts published', async () => {
  const all = await jsonRequest('/api/tags')
  assert.equal(all.res.status, 200)
  for (const key of ['items', 'total', 'page', 'limit']) {
    assert.ok(key in all.data, `GET /api/tags missing "${key}"`)
  }
  assert.equal(all.data.total, SEED.tags.length)
  assert.equal(all.data.items.length, SEED.tags.length)
  for (const item of all.data.items) assertTagShape(item, 'GET /api/tags')

  const remix = all.data.items.find((item) => item.slug === 'remix')
  const sqlite = all.data.items.find((item) => item.slug === 'sqlite')
  assert.equal(remix.count, 3, 'Remix is on 3 published seed posts')
  assert.equal(sqlite.count, 1, 'SQLite is on 1 published seed post (draft excluded)')

  const search = await jsonRequest('/api/tags?q=remix')
  assert.equal(search.res.status, 200)
  assert.equal(search.data.total, 1)
  assert.equal(search.data.items[0].slug, 'remix')

  const secondPage = await jsonRequest('/api/tags?page=2&limit=1')
  assert.equal(secondPage.res.status, 200)
  assert.equal(secondPage.data.total, 2)
  assert.equal(secondPage.data.page, 2)
  assert.equal(secondPage.data.limit, 1)
  assert.equal(secondPage.data.items.length, 1)
})

test('public: GET /api/categories lists seed categories with published-only counts', async () => {
  const { res, data } = await jsonRequest('/api/categories')
  assert.equal(res.status, 200)
  assert.ok(Array.isArray(data.items))
  assert.equal(typeof data.total, 'number')
  assert.equal(data.total, SEED.categories.length)

  for (const item of data.items) assertCategoryShape(item, 'GET /api/categories')

  const bySlug = Object.fromEntries(data.items.map((item) => [item.slug, item]))
  assert.deepEqual(Object.keys(bySlug).sort(), [...SEED.categories].sort())
  assert.equal(bySlug.remix.name, 'Remix')
  assert.equal(bySlug.remix.count, 2, 'Remix has 2 published posts')
  assert.equal(bySlug.sqlite.count, 1, 'SQLite has 1 published post (the draft is excluded)')
  assert.equal(bySlug.uncategorized.name, '未分类')
  assert.equal(bySlug.uncategorized.count, 0)

  const filtered = await jsonRequest('/api/categories?q=remix')
  assert.equal(filtered.res.status, 200)
  assert.equal(filtered.data.total, 1)
  assert.equal(filtered.data.items[0].slug, 'remix')
})

test('public: PostSummary/Post carry category {id,slug,name}; ?category= filters published', async () => {
  const list = await jsonRequest('/api/posts?status=published&limit=100')
  assert.equal(list.res.status, 200)
  assert.ok(list.data.items.length >= 3)
  for (const item of list.data.items) {
    assertCategoryRef(item.category, `GET /api/posts item ${item.slug}`)
  }

  const bySlug = Object.fromEntries(list.data.items.map((item) => [item.slug, item]))
  assert.equal(bySlug[SEED.hello].category.slug, 'remix')
  assert.equal(bySlug[SEED.hello].category.name, 'Remix')
  assert.equal(bySlug[SEED.sqlite].category.slug, 'sqlite')

  const full = await jsonRequest(`/api/posts/${SEED.hello}`)
  assert.equal(full.res.status, 200)
  assertCategoryRef(full.data.category, 'GET /api/posts/:slug')

  const remix = await jsonRequest('/api/posts?status=published&category=remix&limit=100')
  assert.equal(remix.res.status, 200)
  assert.equal(remix.data.total, 2)
  assert.deepEqual(
    remix.data.items.map((item) => item.slug).sort(),
    [SEED.hello, 'markdown-longform-guide'].sort(),
  )

  const sqlite = await jsonRequest('/api/posts?status=published&category=sqlite&limit=100')
  assert.equal(sqlite.data.total, 1)
  assert.equal(sqlite.data.items[0].slug, SEED.sqlite)

  const empty = await jsonRequest('/api/posts?status=published&category=uncategorized')
  assert.equal(empty.res.status, 200)
  assert.equal(empty.data.total, 0)
})

// ---------------------------------------------------------------------------
// 3. Auth
// ---------------------------------------------------------------------------

test('auth: taxonomy admin endpoints reject unauthenticated writes with 401', async () => {
  clearSession()
  const attempts = [
    { method: 'POST', path: '/api/tags', json: { name: 'QA nope' } },
    { method: 'PATCH', path: '/api/tags/1', json: { name: 'QA nope' } },
    { method: 'DELETE', path: '/api/tags/1' },
    { method: 'POST', path: '/api/tags/merge', json: { from: ['remix'], to: 'sqlite' } },
    { method: 'POST', path: '/api/categories', json: { name: 'QA nope' } },
    { method: 'PATCH', path: '/api/categories/1', json: { name: 'QA nope' } },
    { method: 'DELETE', path: '/api/categories/1' },
  ]

  for (const attempt of attempts) {
    const { res, data } = await jsonRequest(attempt.path, {
      method: attempt.method,
      json: attempt.json,
    })
    assert.equal(res.status, 401, `${attempt.method} ${attempt.path} must be 401`)
    assertErrorBody(assert, data, 'unauthorized')
  }

  await login()
})

// ---------------------------------------------------------------------------
// 4. Tags CRUD
// ---------------------------------------------------------------------------

test('admin tags: create 201, slug conflict 409, rename/改 slug follows posts, in_use 409, force delete', async () => {
  await login()

  const created = await jsonRequest('/api/tags', {
    method: 'POST',
    useSession: true,
    json: { name: 'QA Tag Lifecycle' },
  })
  assert.equal(created.res.status, 201)
  assertTagShape(created.data, 'POST /api/tags')
  assert.equal(created.data.slug, 'qa-tag-lifecycle')
  assert.equal(created.data.count, 0)

  const conflict = await jsonRequest('/api/tags', {
    method: 'POST',
    useSession: true,
    json: { name: 'QA Duplicate', slug: 'qa-tag-lifecycle' },
  })
  assert.equal(conflict.res.status, 409, 'duplicate tag slug must be 409')
  assertErrorBody(assert, conflict.data, 'conflict')

  // Use the tag on a published post so the rename and the in_use branch are real.
  const post = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: 'QA tag lifecycle post',
      slug: 'qa-tag-lifecycle-post',
      content_md: '# QA tag lifecycle\n\nRegression fixture.',
      status: 'published',
      tags: ['qa-tag-lifecycle'],
    },
  })
  assert.equal(post.res.status, 201)
  assert.deepEqual(post.data.tags, ['qa-tag-lifecycle'])

  const renamed = await jsonRequest(`/api/tags/${created.data.id}`, {
    method: 'PATCH',
    useSession: true,
    json: { name: 'QA Tag Renamed', slug: 'qa-tag-renamed' },
  })
  assert.equal(renamed.res.status, 200)
  assert.equal(renamed.data.slug, 'qa-tag-renamed')
  assert.equal(renamed.data.name, 'QA Tag Renamed')
  assert.equal(renamed.data.count, 1)

  const followed = await jsonRequest('/api/posts/qa-tag-lifecycle-post')
  assert.equal(followed.res.status, 200)
  assert.deepEqual(followed.data.tags, ['qa-tag-renamed'], 'posts follow the tag row slug')

  const inUse = await jsonRequest(`/api/tags/${created.data.id}`, {
    method: 'DELETE',
    useSession: true,
  })
  assert.equal(inUse.res.status, 409)
  assertErrorBody(assert, inUse.data, 'in_use')
  assert.equal(inUse.data.count, 1, 'in_use.count reports the referencing posts')

  const forced = await request(`/api/tags/${created.data.id}?force=1`, {
    method: 'DELETE',
    useSession: true,
  })
  assert.equal(forced.status, 204)
  assert.equal((await forced.text()).length, 0)

  const detached = await jsonRequest('/api/posts/qa-tag-lifecycle-post')
  assert.deepEqual(detached.data.tags, [], 'force delete detaches the tag from posts')

  const gone = await jsonRequest(`/api/tags?q=qa-tag-renamed`, { useSession: true })
  assert.equal(gone.data.total, 0, 'the tag row is gone')

  const deletedPost = await request(`/api/posts/${post.data.id}`, {
    method: 'DELETE',
    useSession: true,
  })
  assert.equal(deletedPost.status, 204)
})

test('admin tags: POST /api/tags/merge moves references and de-duplicates', async () => {
  await login()

  const makeTag = async (name, slug) => {
    const { res, data } = await jsonRequest('/api/tags', {
      method: 'POST',
      useSession: true,
      json: { name, slug },
    })
    assert.equal(res.status, 201, `create tag ${slug}`)
    return data
  }

  const one = await makeTag('QA Merge One', 'qa-merge-one')
  const two = await makeTag('QA Merge Two', 'qa-merge-two')
  const target = await makeTag('QA Merge Target', 'qa-merge-target')

  const post = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: 'QA merge post',
      slug: 'qa-merge-post',
      content_md: '# QA merge\n\nMerge fixture.',
      status: 'published',
      tags: ['qa-merge-one', 'qa-merge-two', 'qa-merge-target'],
    },
  })
  assert.equal(post.res.status, 201)
  assert.deepEqual(new Set(post.data.tags), new Set(['qa-merge-one', 'qa-merge-two', 'qa-merge-target']))

  const merged = await jsonRequest('/api/tags/merge', {
    method: 'POST',
    useSession: true,
    json: { from: ['qa-merge-one', 'qa-merge-two'], to: 'qa-merge-target' },
  })
  assert.equal(merged.res.status, 200)
  assert.deepEqual(merged.data, { merged: 2 })

  const after = await jsonRequest('/api/posts/qa-merge-post')
  assert.deepEqual(after.data.tags, ['qa-merge-target'], 'duplicate references collapse to one')

  for (const slug of ['qa-merge-one', 'qa-merge-two']) {
    const result = await jsonRequest(
      `/api/tags?q=${encodeURIComponent(slug)}`,
      { useSession: true },
    )
    assert.equal(result.data.total, 0, `${slug} must be deleted by merge`)
  }

  const targetAfter = await findTag('qa-merge-target')
  assert.equal(targetAfter.count, 1, 'target tag now counts the merged post')
  assert.equal(one.slug, 'qa-merge-one')
  assert.equal(two.slug, 'qa-merge-two')
  assert.equal(target.slug, 'qa-merge-target')

  await request(`/api/posts/${post.data.id}`, { method: 'DELETE', useSession: true })
  await removeTagBySlug('qa-merge-target')
})

// ---------------------------------------------------------------------------
// 5. Categories CRUD
// ---------------------------------------------------------------------------

test('admin categories: create 201, PATCH, slug rename follows posts, delete with ?reassign=', async () => {
  await login()

  const created = await jsonRequest('/api/categories', {
    method: 'POST',
    useSession: true,
    json: { name: 'QA Category A', slug: 'qa-cat-a', description: 'fixture', sort: 7 },
  })
  assert.equal(created.res.status, 201)
  assertCategoryShape(created.data, 'POST /api/categories')
  assert.equal(created.data.slug, 'qa-cat-a')
  assert.equal(created.data.description, 'fixture')
  assert.equal(created.data.sort, 7)

  const conflict = await jsonRequest('/api/categories', {
    method: 'POST',
    useSession: true,
    json: { name: 'QA duplicate', slug: 'qa-cat-a' },
  })
  assert.equal(conflict.res.status, 409, 'duplicate category slug must be 409')

  const post = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: 'QA category lifecycle post',
      slug: 'qa-cat-post',
      content_md: '# QA category\n\nCategory fixture.',
      status: 'published',
      category: 'qa-cat-a',
      tags: [],
    },
  })
  assert.equal(post.res.status, 201)
  assert.equal(post.data.category.slug, 'qa-cat-a')

  const patched = await jsonRequest(`/api/categories/${created.data.id}`, {
    method: 'PATCH',
    useSession: true,
    json: { name: 'QA Category Renamed', description: 'updated', sort: 9 },
  })
  assert.equal(patched.res.status, 200)
  assert.equal(patched.data.name, 'QA Category Renamed')
  assert.equal(patched.data.description, 'updated')
  assert.equal(patched.data.sort, 9)

  const slugChanged = await jsonRequest(`/api/categories/${created.data.id}`, {
    method: 'PATCH',
    useSession: true,
    json: { slug: 'qa-cat-a2' },
  })
  assert.equal(slugChanged.res.status, 200)
  assert.equal(slugChanged.data.slug, 'qa-cat-a2')

  const followed = await jsonRequest('/api/posts/qa-cat-post')
  assert.equal(followed.data.category.slug, 'qa-cat-a2', 'posts follow category_id automatically')

  // A second post (draft) to exercise delete-with-reassign for every status.
  const second = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: 'QA category draft post',
      slug: 'qa-cat-post-2',
      content_md: '# QA category draft\n\nDraft fixture.',
      status: 'draft',
      category: 'qa-cat-a2',
    },
  })
  assert.equal(second.res.status, 201)
  assert.equal(second.data.category.slug, 'qa-cat-a2')

  const deleted = await request(`/api/categories/${created.data.id}?reassign=sqlite`, {
    method: 'DELETE',
    useSession: true,
  })
  assert.equal(deleted.status, 204, 'delete with ?reassign= returns 204')

  for (const slug of ['qa-cat-post', 'qa-cat-post-2']) {
    const after = await jsonRequest(`/api/posts/${slug}`, { useSession: true })
    assert.equal(after.res.status, 200)
    assert.equal(after.data.category.slug, 'sqlite', `${slug}: reassigned to sqlite`)
  }

  const list = await jsonRequest('/api/categories?q=qa-cat-a2', { useSession: true })
  assert.equal(list.data.total, 0, 'the deleted category is gone')

  for (const slug of ['qa-cat-post', 'qa-cat-post-2']) {
    const adminPost = await findAdminPost(slug)
    await request(`/api/posts/${adminPost.id}`, { method: 'DELETE', useSession: true })
  }
})

test('admin categories: default delete reassigns to uncategorized; unknown reassign is 400', async () => {
  await login()

  const category = await jsonRequest('/api/categories', {
    method: 'POST',
    useSession: true,
    json: { name: 'QA Category Default', slug: 'qa-cat-default' },
  })
  assert.equal(category.res.status, 201)

  const post = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: 'QA category default post',
      slug: 'qa-cat-default-post',
      content_md: '# QA default\n\nFixture.',
      status: 'published',
      category: 'qa-cat-default',
    },
  })
  assert.equal(post.res.status, 201)

  const unknown = await request(
    `/api/categories/${category.data.id}?reassign=does-not-exist`,
    { method: 'DELETE', useSession: true },
  )
  assert.equal(unknown.status, 400, 'unknown reassign must be 400')
  assertErrorBody(assert, await unknown.json(), 'validation')
  assert.ok(await findCategory('qa-cat-default'), 'a rejected delete must keep the category')

  const deleted = await request(`/api/categories/${category.data.id}`, {
    method: 'DELETE',
    useSession: true,
  })
  assert.equal(deleted.status, 204, 'missing reassign defaults to uncategorized')

  const after = await jsonRequest('/api/posts/qa-cat-default-post')
  assert.equal(after.data.category.slug, 'uncategorized')

  const adminPost = await findAdminPost('qa-cat-default-post')
  await request(`/api/posts/${adminPost.id}`, { method: 'DELETE', useSession: true })
})

test('admin categories: uncategorized is reserved (no delete, no slug change, no duplicate)', async () => {
  await login()

  const list = await jsonRequest('/api/categories?limit=200', { useSession: true })
  const reserved = list.data.items.find((item) => item.slug === 'uncategorized')
  assert.ok(reserved, 'uncategorized exists')

  const slugChange = await jsonRequest(`/api/categories/${reserved.id}`, {
    method: 'PATCH',
    useSession: true,
    json: { slug: 'not-uncategorized' },
  })
  assert.equal(slugChange.res.status, 400, 'uncategorized slug is immutable')
  assertErrorBody(assert, slugChange.data, 'validation')

  const deleteReserved = await jsonRequest(`/api/categories/${reserved.id}`, {
    method: 'DELETE',
    useSession: true,
  })
  assert.equal(deleteReserved.res.status, 400, 'uncategorized cannot be deleted')
  assertErrorBody(assert, deleteReserved.data, 'validation')

  const createReserved = await jsonRequest('/api/categories', {
    method: 'POST',
    useSession: true,
    json: { name: 'QA duplicate reserved', slug: 'uncategorized' },
  })
  assert.ok(
    [400, 409].includes(createReserved.res.status),
    `creating the reserved slug must be rejected, got ${createReserved.res.status}`,
  )

  const stillThere = await findCategory('uncategorized')
  assert.equal(stillThere.name, '未分类')
})

// ---------------------------------------------------------------------------
// 6. Posts integration + draft visibility
// ---------------------------------------------------------------------------

test('admin posts: category/tags round-trip, unknown category 400, default uncategorized', async () => {
  await login()

  const created = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: 'QA taxonomy integration post',
      slug: 'qa-taxonomy-integration',
      content_md: '# QA taxonomy\n\nIntegration fixture.',
      status: 'published',
      category: 'remix',
      tags: ['SQLite'],
    },
  })
  assert.equal(created.res.status, 201)
  assertCategoryRef(created.data.category, 'POST /api/posts')
  assert.equal(created.data.category.slug, 'remix')
  assert.equal(created.data.category.name, 'Remix')
  assert.deepEqual(created.data.tags, ['sqlite'], 'tags stay a slug array')

  const publicView = await jsonRequest('/api/posts/qa-taxonomy-integration')
  assert.equal(publicView.res.status, 200)
  assert.equal(publicView.data.category.slug, 'remix')

  const byCategory = await jsonRequest(
    '/api/posts?status=published&category=remix&limit=100',
  )
  assert.equal(byCategory.data.total, 3, 'the new post joins the remix filter')
  assert.ok(byCategory.data.items.some((item) => item.slug === 'qa-taxonomy-integration'))

  const unknown = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: 'QA unknown category',
      content_md: '# nope',
      status: 'draft',
      category: 'qa-no-such-category',
    },
  })
  assert.equal(unknown.res.status, 400)
  assertErrorBody(assert, unknown.data, 'validation')

  const patched = await jsonRequest(`/api/posts/${created.data.id}`, {
    method: 'PATCH',
    useSession: true,
    json: { category: 'sqlite', tags: ['Remix'] },
  })
  assert.equal(patched.res.status, 200)
  assert.equal(patched.data.category.slug, 'sqlite')
  assert.deepEqual(patched.data.tags, ['remix'])

  const defaulted = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: 'QA default category',
      slug: 'qa-default-category',
      content_md: '# default',
      status: 'draft',
    },
  })
  assert.equal(defaulted.res.status, 201)
  assert.equal(defaulted.data.category.slug, 'uncategorized')

  await request(`/api/posts/${created.data.id}`, { method: 'DELETE', useSession: true })
  await request(`/api/posts/${defaulted.data.id}`, { method: 'DELETE', useSession: true })
})

test('visibility: drafts never leak into public taxonomy counts or ?category=/?tag= filters', async () => {
  await login()

  const category = await jsonRequest('/api/categories', {
    method: 'POST',
    useSession: true,
    json: { name: 'QA Draft Category', slug: 'qa-draft-cat' },
  })
  assert.equal(category.res.status, 201)

  const tag = await jsonRequest('/api/tags', {
    method: 'POST',
    useSession: true,
    json: { name: 'QA Draft Tag', slug: 'qa-draft-tag' },
  })
  assert.equal(tag.res.status, 201)

  const published = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: 'QA draft visibility published',
      slug: 'qa-vis-published',
      content_md: '# published',
      status: 'published',
      category: 'qa-draft-cat',
      tags: ['qa-draft-tag'],
    },
  })
  assert.equal(published.res.status, 201)

  const draft = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: 'QA draft visibility draft',
      slug: 'qa-vis-draft',
      content_md: '# draft',
      status: 'draft',
      category: 'qa-draft-cat',
      tags: ['qa-draft-tag'],
    },
  })
  assert.equal(draft.res.status, 201)

  const publicCategory = await findCategory('qa-draft-cat')
  assert.equal(publicCategory.count, 1, 'category count excludes the draft')

  const publicTag = await findTag('qa-draft-tag')
  assert.equal(publicTag.count, 1, 'tag count excludes the draft')

  const publicList = await jsonRequest('/api/posts?status=published&category=qa-draft-cat')
  assert.equal(publicList.data.total, 1)
  assert.deepEqual(
    publicList.data.items.map((item) => item.slug),
    ['qa-vis-published'],
  )

  const publicTagList = await jsonRequest('/api/posts?status=published&tag=qa-draft-tag')
  assert.equal(publicTagList.data.total, 1)

  const adminList = await jsonRequest('/api/posts?status=all&category=qa-draft-cat&limit=100', {
    useSession: true,
  })
  assert.equal(adminList.data.total, 2, 'the admin filter sees the draft too')

  const draftPublic = await jsonRequest('/api/posts/qa-vis-draft')
  assert.equal(draftPublic.res.status, 404, 'a draft is 404 for anonymous readers')

  // Occupancy for delete counts every referencing post (drafts included).
  const inUse = await jsonRequest(`/api/tags/${tag.data.id}`, {
    method: 'DELETE',
    useSession: true,
  })
  assert.equal(inUse.res.status, 409)
  assert.equal(inUse.data.count, 2, 'in_use counts drafts as well')

  await request(`/api/posts/${published.data.id}`, { method: 'DELETE', useSession: true })
  await request(`/api/posts/${draft.data.id}`, { method: 'DELETE', useSession: true })
  await removeTagBySlug('qa-draft-tag')
  await removeCategoryBySlug('qa-draft-cat')
})

// ---------------------------------------------------------------------------
// 7. Admin UI shell + bundle markup
// ---------------------------------------------------------------------------

test('admin UI: /tags and /categories serve the SPA shell and the bundle ships the screens', async () => {
  for (const page of ['/tags', '/categories', '/posts/new', '/posts/1/edit']) {
    const res = await request(page)
    assert.equal(res.status, 200, `${page} must serve the admin shell`)
    const html = await res.text()
    assert.match(html, /<div id="root"><\/div>/, `${page}: SPA mount point`)
    assert.match(html, /\/assets\/app\.js/, `${page}: client bundle reference`)
  }

  const bundleRes = await request('/assets/app.js')
  assert.equal(bundleRes.status, 200, 'client bundle must be built')
  const raw = await bundleRes.text()
  // esbuild escapes non-ASCII string literals; decode them for DOM/copy assertions.
  const bundle = raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  )

  for (const marker of [
    '合并到…', // /tags merge control
    '一篇文章一个分类', // /categories page header
    '转移到', // category delete/reassign panel
    '新建分类名称', // editor: inline category create
    '新建标签名称', // editor: inline tag create
    '标签（多选，计数只统计已发布文章）', // editor: multi-select tags with counts
  ]) {
    assert.ok(bundle.includes(marker), `admin bundle must ship the markup for "${marker}"`)
  }
  assert.ok(bundle.includes('"select"'), 'category single-select renders a <select>')
  assert.ok(bundle.includes('"checkbox"'), 'tag multi-select renders checkboxes')
  assert.ok(bundle.includes('"/api/tags/merge"'), 'tags page calls the merge endpoint')
})

// ---------------------------------------------------------------------------
// 8. Blog consumes the real category (fixture rebuild, cleaned up afterwards)
// ---------------------------------------------------------------------------

test('blog build: a post whose category differs from its first tag uses post.category', async () => {
  await login()

  const CAT_SLUG = 'qa-real-category'
  const TAG_SLUG = 'qa-first-tag'
  const POST_SLUG = 'qa-category-source-proof'
  const POST_TITLE = 'QA category source proof'

  // Leftovers from an aborted run would poison the proof: remove them first.
  await removePostBySlug(POST_SLUG)
  await removeTagBySlug(TAG_SLUG)
  await removeCategoryBySlug(CAT_SLUG)

  const category = await jsonRequest('/api/categories', {
    method: 'POST',
    useSession: true,
    json: { name: 'QA Real Category', slug: CAT_SLUG, sort: -1 },
  })
  assert.equal(category.res.status, 201)

  const post = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: POST_TITLE,
      slug: POST_SLUG,
      content_md: '# QA category source\n\nThe category must win over the first tag.',
      status: 'published',
      category: CAT_SLUG,
      tags: ['QA First Tag'],
    },
  })
  assert.equal(post.res.status, 201)
  assert.equal(post.data.category.slug, CAT_SLUG)
  assert.deepEqual(post.data.tags, [TAG_SLUG], 'fixture tag becomes the first tag')

  try {
    let output = ''
    try {
      output = execFileSync('npm', ['run', 'build', '-w', 'apps/blog'], {
        cwd: ROOT,
        env: { ...process.env, BLOG_API_URL: ADMIN_BASE },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 180_000,
      })
    } catch (error) {
      assert.fail(
        `fixture blog build failed (exit ${error.status}):\n${error.stdout ?? ''}\n${error.stderr ?? ''}`,
      )
    }
    assert.match(output, /Complete|complete|built/i)

    const postHtml = fs.readFileSync(path.join(DIST, 'posts', POST_SLUG, 'index.html'), 'utf8')
    assert.match(
      postHtml,
      new RegExp(`class="[^"]*article-meta__category[^"]*" href="/categories/${CAT_SLUG}"`),
      'article meta links the real category',
    )
    assert.ok(postHtml.includes('QA Real Category'), 'article meta shows the category name')
    assert.match(
      postHtml,
      new RegExp(`href="/tags/${TAG_SLUG}"`),
      'the first tag is still rendered as a tag',
    )
    assert.doesNotMatch(
      postHtml,
      new RegExp(`class="[^"]*category[^"]*"[^>]*href="/tags/${TAG_SLUG}"`),
      'category markup must not fall back to the first tag',
    )

    assert.ok(
      fs.existsSync(path.join(DIST, 'categories', CAT_SLUG, 'index.html')),
      'the category archive page is generated',
    )
    assert.ok(
      !fs.existsSync(path.join(DIST, 'categories', TAG_SLUG)),
      'a tag must not become a category archive page',
    )

    const categoryHtml = fs.readFileSync(
      path.join(DIST, 'categories', CAT_SLUG, 'index.html'),
      'utf8',
    )
    // Scope to the archive's own post list: the sidebar legitimately lists
    // recent posts from every category.
    const categoryList =
      categoryHtml.split('<ul class="post-list')[1]?.split('</ul>')[0] ?? ''
    assert.ok(categoryList.includes(POST_TITLE), 'category archive contains its post')
    assert.ok(
      !categoryList.includes('SQLite 就够用了'),
      'category archive list contains only posts from that category',
    )

    const home = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
    assert.ok(home.includes(`/categories/${CAT_SLUG}`), 'home cards use the real category')
    const sidebar = home.split('id="widget-categories"')[1]?.split('</section>')[0] ?? ''
    assert.ok(
      sidebar.includes(`/categories/${CAT_SLUG}`),
      'sidebar categories widget is built from post.category',
    )
    assert.match(home, /href="\/categories"[^>]*>\s*分类|href="\/categories"[^>]*>分类/, 'nav 分类')
  } finally {
    // Restore the seed taxonomy so the next gate build is deterministic.
    await request(`/api/posts/${post.data.id}`, { method: 'DELETE', useSession: true })
    await removeTagBySlug(TAG_SLUG)
    await removeCategoryBySlug(CAT_SLUG)
  }
})

// ---------------------------------------------------------------------------
// 9. Cleanup verification
// ---------------------------------------------------------------------------

test('cleanup: fixtures removed and the seed taxonomy is restored', async () => {
  await login()

  const tags = await jsonRequest('/api/tags?limit=200', { useSession: true })
  assert.deepEqual(
    tags.data.items.map((item) => item.slug).sort(),
    [...SEED.tags].sort(),
    'only the seed tags remain',
  )

  const categories = await jsonRequest('/api/categories?limit=200', { useSession: true })
  assert.deepEqual(
    categories.data.items.map((item) => item.slug).sort(),
    [...SEED.categories].sort(),
    'only the seed categories remain',
  )

  const allPosts = await jsonRequest('/api/posts?status=all&limit=100', { useSession: true })
  assert.equal(allPosts.data.total, 4, '4 seed posts (3 published + 1 draft) remain')
  const published = await jsonRequest('/api/posts?status=published&limit=100')
  assert.equal(published.data.total, 3, '3 published seed posts remain')
})
