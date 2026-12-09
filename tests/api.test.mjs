/**
 * API contract conformance — docs/SPEC.md §3 and §8 items 2, 3, 5.
 *
 * Prerequisites: admin is running on ADMIN_BASE_URL with fresh seed data
 * (`npm run seed -w apps/admin`). scripts/qa/gate.sh guarantees that.
 *
 * Tests run sequentially on purpose: several flows share state (session,
 * created ids) and the comment rate limit is per IP, so ordering matters.
 */

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'

import {
  ADMIN_BASE,
  ADMIN_PASSWORD,
  assertErrorBody,
  clearSession,
  currentCookie,
  jsonRequest,
  login,
  request,
} from './helpers.mjs'

const SEED = {
  published: 3,
  hello: 'hello-remix-3',
  draft: 'draft-next-post',
  remixTag: 'remix',
  sqliteTag: 'sqlite',
}

const state = {
  post: null, // created in the admin CRUD flow
  approvedCommentId: null,
}

const SUMMARY_KEYS = [
  'id',
  'slug',
  'title',
  'excerpt',
  'published_at',
  'reading_minutes',
  'tags',
  'cover_url',
  'featured',
]

function assertSummaryShape(item, where) {
  for (const key of SUMMARY_KEYS) {
    assert.ok(key in item, `${where}: missing PostSummary field "${key}"`)
  }
  assert.equal(typeof item.id, 'number')
  assert.equal(typeof item.slug, 'string')
  assert.equal(typeof item.title, 'string')
  assert.ok(item.excerpt === null || typeof item.excerpt === 'string')
  assert.ok(item.published_at === null || typeof item.published_at === 'string')
  assert.equal(typeof item.reading_minutes, 'number')
  assert.ok(Array.isArray(item.tags))
  assert.ok(item.tags.every((tag) => typeof tag === 'string'))
  assert.ok(item.cover_url === null || typeof item.cover_url === 'string')
  assert.equal(typeof item.featured, 'boolean', `${where}: featured must be a boolean`)
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

test('public: GET /api/posts returns the published PostSummary page', async () => {
  const { res, data } = await jsonRequest('/api/posts?status=published')
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /application\/json/)

  assert.deepEqual(Object.keys(data).sort(), ['items', 'limit', 'page', 'total'])
  assert.equal(data.total, SEED.published)
  assert.equal(data.page, 1)
  assert.equal(data.limit, 10)
  assert.equal(data.items.length, SEED.published)

  for (const item of data.items) {
    assertSummaryShape(item, 'public list')
    // Public PostSummary must not leak admin-only/full-post fields.
    assert.equal(item.status, undefined)
    assert.equal(item.content_md, undefined)
  }

  const slugs = data.items.map((item) => item.slug)
  assert.ok(slugs.includes(SEED.hello))
  assert.ok(!slugs.includes(SEED.draft), 'draft must not appear in the public list')
})

test('public: filters by tag and q, paginates, and validates query params', async () => {
  const remix = await jsonRequest(`/api/posts?tag=${SEED.remixTag}`)
  assert.equal(remix.res.status, 200)
  assert.equal(remix.data.total, 3)
  assert.ok(remix.data.items.every((item) => item.tags.includes(SEED.remixTag)))

  const sqlite = await jsonRequest(`/api/posts?tag=${SEED.sqliteTag}`)
  assert.equal(sqlite.res.status, 200)
  assert.equal(sqlite.data.total, 1, 'only the published SQLite post is public; the draft is excluded')

  const phrase = encodeURIComponent('就够用了')
  const search = await jsonRequest(`/api/posts?q=${phrase}`)
  assert.equal(search.res.status, 200)
  assert.equal(search.data.total, 1)
  assert.equal(search.data.items[0].slug, 'sqlite-is-enough')

  const none = await jsonRequest(`/api/posts?q=${encodeURIComponent('不存在的关键词zzz')}`)
  assert.equal(none.res.status, 200)
  assert.equal(none.data.total, 0)
  assert.deepEqual(none.data.items, [])

  const page1 = await jsonRequest('/api/posts?limit=2&page=1')
  const page2 = await jsonRequest('/api/posts?limit=2&page=2')
  const page3 = await jsonRequest('/api/posts?limit=2&page=3')
  assert.equal(page1.data.items.length, 2)
  assert.equal(page1.data.total, SEED.published)
  assert.equal(page2.data.items.length, 1)
  assert.equal(page3.data.items.length, 0)

  for (const query of ['limit=0', 'limit=101', 'limit=abc', 'page=0', 'page=nope']) {
    const bad = await jsonRequest(`/api/posts?${query}`)
    assert.equal(bad.res.status, 400, `${query} should be rejected`)
    assertErrorBody(assert, bad.data, 'validation')
  }

  const badStatus = await jsonRequest('/api/posts?status=archived')
  assert.equal(badStatus.res.status, 400)
  assertErrorBody(assert, badStatus.data, 'validation')
})

test('public: GET /api/posts/:slug returns full Post; unknown and draft are 404', async () => {
  const { res, data } = await jsonRequest(`/api/posts/${SEED.hello}`)
  assert.equal(res.status, 200)

  assertSummaryShape(data, 'single post')
  for (const key of ['content_md', 'author', 'status', 'updated_at', 'likes', 'views']) {
    assert.ok(key in data, `Post missing "${key}"`)
  }
  assert.equal(data.status, 'published')
  assert.equal(typeof data.content_md, 'string')
  assert.ok(data.content_md.includes('Remix 3'))
  assert.equal(typeof data.likes, 'number')
  assert.equal(typeof data.views, 'number')
  assert.ok(Number.isInteger(data.reading_minutes) && data.reading_minutes >= 1)

  const missing = await jsonRequest('/api/posts/no-such-post-xyz')
  assert.equal(missing.res.status, 404)
  assertErrorBody(assert, missing.data, 'not_found')

  const draft = await jsonRequest(`/api/posts/${SEED.draft}`)
  assert.equal(draft.res.status, 404, 'drafts must be invisible without a session')
  assertErrorBody(assert, draft.data, 'not_found')
})

test('public: GET /api/tags counts only published posts', async () => {
  const { res, data } = await jsonRequest('/api/tags')
  assert.equal(res.status, 200)
  // SPEC §7.2 (v1.3): {items,total,page,limit}
  assert.ok(Array.isArray(data.items))
  assert.equal(data.page, 1)
  assert.ok(Number.isInteger(data.total))
  assert.ok(Number.isInteger(data.limit) && data.limit > 0)

  for (const tag of data.items) {
    for (const key of ['id', 'slug', 'name', 'count']) {
      assert.ok(key in tag, `tag missing "${key}"`)
    }
    assert.equal(typeof tag.count, 'number')
  }

  const remix = data.items.find((tag) => tag.slug === SEED.remixTag)
  const sqlite = data.items.find((tag) => tag.slug === SEED.sqliteTag)
  assert.ok(remix, 'remix tag should exist')
  assert.ok(sqlite, 'sqlite tag should exist')
  assert.equal(remix.count, 3)
  assert.equal(sqlite.count, 1, 'the draft using sqlite must not be counted')
})

test('public: GET comments returns only approved comments with the public shape', async () => {
  const { res, data } = await jsonRequest(`/api/posts/${SEED.hello}/comments`)
  assert.equal(res.status, 200)
  assert.ok(Array.isArray(data))
  assert.equal(data.length, 2, 'seed data ships two approved comments')

  for (const comment of data) {
    assert.deepEqual(Object.keys(comment).sort(), [
      'author',
      'body',
      'body_html',
      'created_at',
      'id',
    ])
    assert.equal(typeof comment.id, 'number')
    assert.equal(typeof comment.author, 'string')
    assert.equal(typeof comment.body, 'string')
    assert.equal(typeof comment.body_html, 'string')
    assert.equal(typeof comment.created_at, 'string')
  }

  const draft = await jsonRequest(`/api/posts/${SEED.draft}/comments`)
  assert.equal(draft.res.status, 404)
  assertErrorBody(assert, draft.data, 'not_found')
})

test('public: POST comment validates payload; empty/malicious input is rejected', async () => {
  const cases = [
    { name: 'empty body', path: `/api/posts/${SEED.hello}/comments`, body: undefined },
    { name: 'missing author', body: { body: '没有昵称' } },
    { name: 'missing text', body: { author: 'QA' } },
    { name: 'blank author', body: { author: '   ', body: '正文' } },
    { name: 'invalid email', body: { author: 'QA', email: 'not-an-email', body: '正文' } },
    { name: 'unknown field', body: { author: 'QA', body: '正文', admin: true } },
    { name: 'non-object', body: ['author'] },
  ]
  for (const entry of cases) {
    const { res, data } = await jsonRequest(`/api/posts/${SEED.hello}/comments`, {
      method: 'POST',
      json: entry.body,
    })
    assert.equal(res.status, 400, `${entry.name} should be 400`)
    assertErrorBody(assert, data, 'validation')
    assert.ok(data.details, `${entry.name}: 400 should include details`)
  }

  // Malformed JSON is also a validation error, not a 500.
  const malformed = await request(`/api/posts/${SEED.hello}/comments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"author":',
  })
  assert.equal(malformed.status, 400)
  const malformedBody = await malformed.json()
  assertErrorBody(assert, malformedBody, 'validation')

  const unknownPost = await jsonRequest('/api/posts/no-such-post-xyz/comments', {
    method: 'POST',
    json: { author: 'QA', body: '正文' },
  })
  assert.equal(unknownPost.res.status, 404)
  assertErrorBody(assert, unknownPost.data, 'not_found')

  const draftPost = await jsonRequest(`/api/posts/${SEED.draft}/comments`, {
    method: 'POST',
    json: { author: 'QA', body: '正文' },
  })
  assert.equal(draftPost.res.status, 404)
  assertErrorBody(assert, draftPost.data, 'not_found')
})

test('public: reactions are idempotent per visitor; bad kind and unknown slug are rejected', async () => {
  const first = await jsonRequest(`/api/posts/${SEED.hello}/reactions`, {
    method: 'POST',
    json: { kind: 'like' },
  })
  assert.equal(first.res.status, 200)
  assert.equal(typeof first.data.likes, 'number')
  assert.equal(first.data.reacted, true)
  assert.equal(first.data.likes, 1)

  const again = await jsonRequest(`/api/posts/${SEED.hello}/reactions`, {
    method: 'POST',
    json: { kind: 'like' },
  })
  assert.equal(again.res.status, 200)
  assert.equal(again.data.likes, 1, 'the same visitor must not inflate the count')
  assert.equal(again.data.reacted, true)

  const badKind = await jsonRequest(`/api/posts/${SEED.hello}/reactions`, {
    method: 'POST',
    json: { kind: 'heart' },
  })
  assert.equal(badKind.res.status, 400)
  assertErrorBody(assert, badKind.data, 'validation')

  const unknown = await jsonRequest('/api/posts/no-such-post-xyz/reactions', {
    method: 'POST',
    json: { kind: 'like' },
  })
  assert.equal(unknown.res.status, 404)
  assertErrorBody(assert, unknown.data, 'not_found')
})

test('public: POST views returns 204 and increments the daily view count', async () => {
  const before = await jsonRequest(`/api/posts/${SEED.hello}`)
  const viewsBefore = before.data.views

  const res = await request(`/api/posts/${SEED.hello}/views`, { method: 'POST' })
  assert.equal(res.status, 204)
  assert.equal((await res.text()).length, 0)

  const after = await jsonRequest(`/api/posts/${SEED.hello}`)
  assert.equal(after.data.views, viewsBefore + 1)

  const unknown = await request('/api/posts/no-such-post-xyz/views', { method: 'POST' })
  assert.equal(unknown.status, 404)
})

// ---------------------------------------------------------------------------
// Auth & CSRF
// ---------------------------------------------------------------------------

test('auth: login sets an HttpOnly session cookie; me reflects it; logout clears it', async () => {
  clearSession()

  const anonymous = await jsonRequest('/api/auth/me')
  assert.equal(anonymous.res.status, 200)
  assert.deepEqual(anonymous.data, { authenticated: false })

  const wrong = await jsonRequest('/api/auth/login', {
    method: 'POST',
    json: { password: 'definitely-wrong' },
  })
  assert.equal(wrong.res.status, 401)
  assertErrorBody(assert, wrong.data, 'unauthorized')

  const emptyLogin = await jsonRequest('/api/auth/login', { method: 'POST' })
  assert.equal(emptyLogin.res.status, 401)
  assertErrorBody(assert, emptyLogin.data, 'unauthorized')

  const { res, setCookies, sidCookie } = await login(ADMIN_PASSWORD)
  assert.equal(res.status, 204)
  assert.ok(sidCookie, 'login must set a sid cookie')
  const rawCookie = setCookies.find((entry) => entry.startsWith('sid=')) ?? ''
  assert.match(rawCookie, /HttpOnly/i, 'sid cookie must be HttpOnly')
  assert.match(rawCookie, /SameSite=Lax/i)
  assert.match(rawCookie, /Path=\//)
  assert.match(rawCookie, /Max-Age=\d+/)

  const me = await jsonRequest('/api/auth/me', { useSession: true })
  assert.equal(me.res.status, 200)
  assert.deepEqual(me.data, { authenticated: true })

  const cookieBeforeLogout = currentCookie()
  const logout = await request('/api/auth/logout', { method: 'POST', useSession: true })
  assert.equal(logout.status, 204)
  const logoutCookies = logout.headers.getSetCookie()
  assert.ok(
    logoutCookies.some((entry) => /^sid=;/.test(entry) && /Max-Age=0/i.test(entry)),
    'logout must clear the sid cookie',
  )

  // The old cookie value must no longer authenticate.
  const afterLogout = await jsonRequest('/api/auth/me', {
    headers: { cookie: cookieBeforeLogout },
  })
  assert.deepEqual(afterLogout.data, { authenticated: false })
  clearSession()
})

test('auth: every admin endpoint rejects unauthenticated access with 401', async () => {
  clearSession()
  const attempts = [
    { method: 'GET', path: '/api/posts?status=all' },
    { method: 'GET', path: '/api/posts?status=draft' },
    {
      method: 'POST',
      path: '/api/posts',
      json: { title: 'x', content_md: 'y', status: 'draft' },
    },
    { method: 'PATCH', path: '/api/posts/1', json: { title: 'x' } },
    { method: 'DELETE', path: '/api/posts/1' },
    { method: 'GET', path: '/api/comments' },
    { method: 'PATCH', path: '/api/comments/1', json: { status: 'approved' } },
    { method: 'GET', path: '/api/settings' },
    { method: 'PUT', path: '/api/settings', json: { site_title: 'x' } },
    { method: 'GET', path: '/api/media' },
    { method: 'GET', path: '/api/media/groups' },
    { method: 'GET', path: '/api/export' },
  ]

  for (const attempt of attempts) {
    const { res, data } = await jsonRequest(attempt.path, {
      method: attempt.method,
      json: attempt.json,
    })
    assert.equal(res.status, 401, `${attempt.method} ${attempt.path} should be 401`)
    assertErrorBody(assert, data, 'unauthorized')
  }

  // multipart media upload also requires a session.
  const form = new FormData()
  form.append('file', new Blob([Buffer.from('x')], { type: 'image/png' }), 'x.png')
  const media = await request('/api/media', { method: 'POST', body: form })
  assert.equal(media.status, 401)
  assertErrorBody(assert, await media.json(), 'unauthorized')
})

test('auth: Origin guard blocks cross-site writes and allows the blog origin (CORS)', async () => {
  // A cross-site browser request must be rejected before the handler runs.
  const evil = await jsonRequest(`/api/posts/${SEED.hello}/views`, {
    method: 'POST',
    origin: 'http://evil.example',
  })
  assert.equal(evil.res.status, 403)
  assertErrorBody(assert, evil.data, 'forbidden')

  // Even with a valid session, a foreign Origin cannot write.
  await login()
  const evilAdmin = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    origin: 'http://evil.example',
    json: { title: 'csrf', content_md: 'csrf', status: 'draft' },
  })
  assert.equal(evilAdmin.res.status, 403)
  assertErrorBody(assert, evilAdmin.data, 'forbidden')

  // The blog origin is allowed and gets CORS headers on the response.
  const allowed = await jsonRequest(`/api/posts/${SEED.hello}/reactions`, {
    method: 'POST',
    origin: 'http://localhost:4321',
    json: { kind: 'like' },
  })
  assert.equal(allowed.res.status, 200)
  assert.equal(allowed.res.headers.get('access-control-allow-origin'), 'http://localhost:4321')

  // Preflight for a JSON POST from the blog origin.
  const preflight = await request(`/api/posts/${SEED.hello}/comments`, {
    method: 'OPTIONS',
    origin: 'http://localhost:4321',
    headers: {
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type',
    },
  })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:4321')
  assert.match(preflight.headers.get('access-control-allow-methods') ?? '', /POST/)

  const evilPreflight = await request(`/api/posts/${SEED.hello}/comments`, {
    method: 'OPTIONS',
    origin: 'http://evil.example',
  })
  assert.equal(evilPreflight.status, 204)
  assert.equal(evilPreflight.headers.get('access-control-allow-origin'), null)
})

// ---------------------------------------------------------------------------
// Admin API
// ---------------------------------------------------------------------------

test('admin: GET /api/posts?status=all includes drafts and admin-only fields', async () => {
  await login()

  const all = await jsonRequest('/api/posts?status=all&limit=100', { useSession: true })
  assert.equal(all.res.status, 200)
  assert.equal(all.data.total, SEED.published + 1)
  assert.ok(all.data.items.some((item) => item.slug === SEED.draft))
  for (const item of all.data.items) {
    assert.equal(typeof item.status, 'string')
    assert.equal(typeof item.updated_at, 'string')
  }

  const drafts = await jsonRequest('/api/posts?status=draft', { useSession: true })
  assert.equal(drafts.res.status, 200)
  assert.equal(drafts.data.total, 1)
  assert.equal(drafts.data.items[0].slug, SEED.draft)
})

test('admin CRUD: create draft -> validation errors -> publish -> public -> delete', async () => {
  await login()

  const created = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: 'QA 门禁验证文章',
      content_md: '# QA\n\n这是一篇用于验收的文章，包含 `code` 与 **强调**。',
      status: 'draft',
      tags: ['QA Tag'],
      featured: false,
    },
  })
  assert.equal(created.res.status, 201)
  const post = created.data
  state.post = post

  assertSummaryShape(post, 'created post')
  assert.equal(post.status, 'draft')
  assert.equal(post.published_at, null)
  assert.equal(post.featured, false)
  assert.deepEqual(post.tags, ['qa-tag'])
  assert.ok(post.reading_minutes >= 1)
  assert.equal(typeof post.id, 'number')

  const publicList = await jsonRequest('/api/posts?status=published')
  assert.ok(
    !publicList.data.items.some((item) => item.id === post.id),
    'a draft must not appear in the public list',
  )
  const adminAll = await jsonRequest('/api/posts?status=all&limit=100', { useSession: true })
  assert.ok(adminAll.data.items.some((item) => item.id === post.id))

  // Duplicate explicit slug -> 400.
  const duplicate = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: 'Dup',
      slug: post.slug,
      content_md: 'dup',
      status: 'draft',
    },
  })
  assert.equal(duplicate.res.status, 400)
  assertErrorBody(assert, duplicate.data, 'validation')
  assert.ok(duplicate.data.details.slug)

  // Empty body, unknown fields and invalid enum values are all 400 validation.
  const emptyPatch = await jsonRequest(`/api/posts/${post.id}`, {
    method: 'PATCH',
    useSession: true,
    json: {},
  })
  assert.equal(emptyPatch.res.status, 400)
  assertErrorBody(assert, emptyPatch.data, 'validation')

  const unknownField = await jsonRequest(`/api/posts/${post.id}`, {
    method: 'PATCH',
    useSession: true,
    json: { admin_only: true },
  })
  assert.equal(unknownField.res.status, 400)
  assertErrorBody(assert, unknownField.data, 'validation')

  const badStatus = await jsonRequest(`/api/posts/${post.id}`, {
    method: 'PATCH',
    useSession: true,
    json: { status: 'archived' },
  })
  assert.equal(badStatus.res.status, 400)
  assertErrorBody(assert, badStatus.data, 'validation')

  const missingPost = await jsonRequest('/api/posts/99999999', {
    method: 'PATCH',
    useSession: true,
    json: { title: 'nope' },
  })
  assert.equal(missingPost.res.status, 404)
  assertErrorBody(assert, missingPost.data, 'not_found')

  // Publish and verify the round-trip.
  const published = await jsonRequest(`/api/posts/${post.id}`, {
    method: 'PATCH',
    useSession: true,
    json: { status: 'published', featured: true },
  })
  assert.equal(published.res.status, 200)
  assert.equal(published.data.status, 'published')
  assert.equal(published.data.featured, true)
  assert.ok(published.data.published_at, 'publishing must stamp published_at')

  const publicAfter = await jsonRequest('/api/posts?status=published')
  assert.ok(
    publicAfter.data.items.some((item) => item.id === post.id),
    'a published post must appear in the public list',
  )
  assert.equal(publicAfter.data.total, SEED.published + 1)

  const bySlug = await jsonRequest(`/api/posts/${post.slug}`)
  assert.equal(bySlug.res.status, 200)
  assert.equal(bySlug.data.content_md, post.content_md)
  assert.deepEqual(bySlug.data.tags, ['qa-tag'])
})

test('admin comments: pending -> approved -> public; invalid status and unknown id rejected', async () => {
  await login()

  const markdown = [
    '<script>alert(1)</script>',
    '',
    '<img src=x onerror=alert(1)>',
    '',
    '[x](javascript:alert(1))',
    '',
    '**粗** 与 `code`',
    '',
    '> 引用',
  ].join('\n')

  const submitted = await jsonRequest(`/api/posts/${SEED.hello}/comments`, {
    method: 'POST',
    json: {
      author: 'QA 验收',
      email: 'qa@example.com',
      body: markdown,
    },
  })
  assert.equal(submitted.res.status, 201)
  assert.equal(typeof submitted.data.id, 'number')
  assert.equal(submitted.data.status, 'pending')
  const commentId = submitted.data.id
  state.approvedCommentId = commentId

  const publicBefore = await jsonRequest(`/api/posts/${SEED.hello}/comments`)
  assert.ok(
    !publicBefore.data.some((comment) => comment.id === commentId),
    'pending comments must not be public',
  )

  const pending = await jsonRequest('/api/comments?status=pending', { useSession: true })
  assert.equal(pending.res.status, 200)
  const pendingEntry = pending.data.find((comment) => comment.id === commentId)
  assert.ok(pendingEntry, 'submitted comment should be in the pending queue')
  assert.equal(pendingEntry.post_slug, SEED.hello)
  for (const key of [
    'id',
    'post_id',
    'post_slug',
    'author',
    'body',
    'body_html',
    'status',
    'created_at',
  ]) {
    assert.ok(key in pendingEntry, `admin comment missing "${key}"`)
  }

  // blog-sp0：原文照存，body_html 为转义 + marked + 白名单清洗的结果。
  assert.equal(pendingEntry.body, markdown, 'raw markdown is stored untouched')
  const html = pendingEntry.body_html
  assert.equal(typeof html, 'string')
  assert.ok(html.length > 0)
  assert.ok(!html.includes('<script'), 'script tag must not survive')
  assert.ok(!html.includes('<img'), 'img tag must not survive')
  assert.ok(html.includes('&lt;script&gt;'), 'script source is rendered as text')
  assert.ok(!html.includes('javascript:'), 'javascript: links degrade to plain text')
  assert.ok(html.includes('<strong>粗</strong>'), '**bold** renders <strong>')
  assert.ok(html.includes('<code>code</code>'), '`code` renders <code>')
  assert.ok(html.includes('<blockquote>'), '> renders <blockquote>')

  const approve = await jsonRequest(`/api/comments/${commentId}`, {
    method: 'PATCH',
    useSession: true,
    json: { status: 'approved' },
  })
  assert.equal(approve.res.status, 200)
  assert.equal(approve.data.id, commentId)
  assert.equal(approve.data.status, 'approved')

  const publicAfter = await jsonRequest(`/api/posts/${SEED.hello}/comments`)
  const publicComment = publicAfter.data.find((comment) => comment.id === commentId)
  assert.ok(publicComment, 'approved comments must become public')
  assert.equal(publicComment.body_html, html, 'public list ships the sanitized body_html')

  const badStatus = await jsonRequest(`/api/comments/${commentId}`, {
    method: 'PATCH',
    useSession: true,
    json: { status: 'deleted' },
  })
  assert.equal(badStatus.res.status, 400)
  assertErrorBody(assert, badStatus.data, 'validation')

  const missingStatus = await jsonRequest(`/api/comments/${commentId}`, {
    method: 'PATCH',
    useSession: true,
    json: {},
  })
  assert.equal(missingStatus.res.status, 400)
  assertErrorBody(assert, missingStatus.data, 'validation')

  const missingComment = await jsonRequest('/api/comments/99999999', {
    method: 'PATCH',
    useSession: true,
    json: { status: 'approved' },
  })
  assert.equal(missingComment.res.status, 404)
  assertErrorBody(assert, missingComment.data, 'not_found')

  const badQuery = await jsonRequest('/api/comments?status=deleted', { useSession: true })
  assert.equal(badQuery.res.status, 400)
  assertErrorBody(assert, badQuery.data, 'validation')
})

test('comments rate limit: the 4th comment from one IP within 10 minutes is 429', async () => {
  // One comment was already created (and approved) by the previous test.
  const second = await jsonRequest(`/api/posts/${SEED.hello}/comments`, {
    method: 'POST',
    json: { author: 'QA 验收', body: '速率限制测试 2/4' },
  })
  assert.equal(second.res.status, 201)

  const third = await jsonRequest(`/api/posts/${SEED.hello}/comments`, {
    method: 'POST',
    json: { author: 'QA 验收', body: '速率限制测试 3/4' },
  })
  assert.equal(third.res.status, 201)

  const fourth = await jsonRequest(`/api/posts/${SEED.hello}/comments`, {
    method: 'POST',
    json: { author: 'QA 验收', body: '速率限制测试 4/4' },
  })
  assert.equal(fourth.res.status, 429, 'the 4th comment within 10 minutes must be rate limited')
  assertErrorBody(assert, fourth.data, 'rate_limited')
})

// ---------------------------------------------------------------------------
// Rich-text comments (blog-sp0): escape -> marked -> whitelist at write time,
// body_html returned by the list endpoints and included in the export.
// ---------------------------------------------------------------------------

test('comments: markdown rejects more than three links and oversized HTML', async () => {
  // 两个请求都在落库前被拒绝，不占用评论速率配额。
  const fourLinks = await jsonRequest(`/api/posts/${SEED.hello}/comments`, {
    method: 'POST',
    json: {
      author: '富文本 QA',
      body: '[a](https://a.example) [b](https://b.example) [c](https://c.example) [d](https://d.example)',
    },
  })
  assert.equal(fourLinks.res.status, 400)
  assertErrorBody(assert, fourLinks.data, 'too_many_links')

  // 5000 个 `<` 整体转义后超过 20000 字符的 HTML 上限。
  const tooLong = await jsonRequest(`/api/posts/${SEED.hello}/comments`, {
    method: 'POST',
    json: { author: '富文本 QA', body: '<'.repeat(5000) },
  })
  assert.equal(tooLong.res.status, 400)
  assertErrorBody(assert, tooLong.data, 'html_too_long')
})

test('guestbook: markdown uses the same sanitizer and body_html shape', async () => {
  const markdown = '**加粗** 留言\n\n<script>alert(1)</script>'

  const created = await jsonRequest('/api/guestbook', {
    method: 'POST',
    json: { author: '留言 QA', body: markdown },
  })
  assert.equal(created.res.status, 201)

  await login()
  const admin = await jsonRequest('/api/guestbook?status=pending&page=1&limit=100', {
    useSession: true,
  })
  const entry = admin.data.items.find((item) => item.id === created.data.id)
  assert.ok(entry, 'the guestbook entry should be in the admin queue')
  assert.equal(entry.body, markdown)
  assert.ok(entry.body_html.includes('<strong>加粗</strong>'))
  assert.ok(entry.body_html.includes('&lt;script&gt;'))
  assert.ok(!entry.body_html.includes('<script'))

  const approve = await jsonRequest(`/api/guestbook/${created.data.id}`, {
    method: 'PATCH',
    useSession: true,
    json: { status: 'approved' },
  })
  assert.equal(approve.res.status, 200)

  const publicList = await jsonRequest('/api/guestbook?page=1&limit=100')
  const publicEntry = publicList.data.items.find((item) => item.id === created.data.id)
  assert.ok(publicEntry, 'approved guestbook entry should be public')
  assert.equal(publicEntry.body_html, entry.body_html)

  const fourLinks = await jsonRequest('/api/guestbook', {
    method: 'POST',
    json: {
      author: '留言 QA',
      body: '[a](https://a.example) [b](https://b.example) [c](https://c.example) [d](https://d.example)',
    },
  })
  assert.equal(fourLinks.res.status, 400)
  assertErrorBody(assert, fourLinks.data, 'too_many_links')
})

// ---------------------------------------------------------------------------
// Media library (SPEC §3 v1.1): list pagination, groups, PATCH/DELETE, in_use
// ---------------------------------------------------------------------------

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

const MEDIA_KEYS = [
  'alt',
  'bytes',
  'caption',
  'created_at',
  'group_slug',
  'height',
  'id',
  'mime',
  'original_name',
  'url',
  'width',
].sort()

function assertMediaShape(item, where) {
  assert.deepEqual(Object.keys(item).sort(), MEDIA_KEYS, `${where}: Media field set`)
  assert.equal(typeof item.id, 'number')
  assert.match(item.url, /^\/uploads\//, `${where}: url`)
  assert.equal(typeof item.original_name, 'string')
  assert.equal(typeof item.mime, 'string')
  assert.equal(typeof item.bytes, 'number')
  assert.ok(item.width === null || typeof item.width === 'number')
  assert.ok(item.height === null || typeof item.height === 'number')
  assert.equal(typeof item.group_slug, 'string')
  assert.ok(item.caption === null || typeof item.caption === 'string')
  assert.ok(item.alt === null || typeof item.alt === 'string')
  assert.equal(typeof item.created_at, 'string')
}

async function uploadImage(name, group) {
  const form = new FormData()
  form.append('file', new Blob([PNG_1X1], { type: 'image/png' }), name)
  if (group) form.append('group', group)
  const res = await request('/api/media', { method: 'POST', body: form, useSession: true })
  return { res, body: await res.json() }
}

async function listMedia(query = '') {
  const { res, data } = await jsonRequest(`/api/media${query}`, { useSession: true })
  assert.equal(res.status, 200, `GET /api/media${query}`)
  return data
}

async function findMediaByUrl(url) {
  const data = await listMedia('?limit=200')
  return data.items.find((item) => item.url === url)
}

test('admin media: png upload works; list is {items,total,page,limit}; validation kept', async () => {
  await login()

  const { res: uploaded, body: payload } = await uploadImage('pixel.png')
  assert.equal(uploaded.status, 200)
  assert.match(payload.url, /^\/uploads\/[A-Za-z0-9-]+\.png$/)

  const served = await fetch(`${ADMIN_BASE}${payload.url}`)
  assert.equal(served.status, 200)
  assert.match(served.headers.get('content-type') ?? '', /image\/png/)
  assert.equal((await served.arrayBuffer()).byteLength, PNG_1X1.length)

  // SPEC §3 v1.1: list is paginated, not a bare array.
  const list = await listMedia()
  assert.ok(Array.isArray(list.items))
  assert.equal(list.page, 1)
  assert.equal(list.limit, 48, 'default page size is 48')
  assert.ok(list.total >= 1)
  const entry = list.items.find((item) => item.url === payload.url)
  assert.ok(entry, 'uploaded media must appear in the list')
  assertMediaShape(entry, 'uploaded media')

  const badForm = new FormData()
  badForm.append('file', new Blob([Buffer.from('hello')], { type: 'text/plain' }), 'notes.txt')
  const bad = await request('/api/media', {
    method: 'POST',
    body: badForm,
    useSession: true,
  })
  assert.equal(bad.status, 400)
  assertErrorBody(assert, await bad.json(), 'validation')

  const emptyForm = new FormData()
  const missingFile = await request('/api/media', {
    method: 'POST',
    body: emptyForm,
    useSession: true,
  })
  assert.equal(missingFile.status, 400)
  assertErrorBody(assert, await missingFile.json(), 'validation')
})

test('admin media: groups list/CRUD, count invariant, uncategorized fallback', async () => {
  await login()

  const groupsRes = await jsonRequest('/api/media/groups', { useSession: true })
  assert.equal(groupsRes.res.status, 200)
  const groups = groupsRes.data
  assert.ok(Array.isArray(groups), 'groups endpoint returns an array')
  for (const group of groups) {
    for (const key of ['slug', 'name', 'count', 'sort']) {
      assert.ok(key in group, `media group missing "${key}"`)
    }
    assert.equal(typeof group.count, 'number')
  }
  const uncategorized = groups.find((group) => group.slug === 'uncategorized')
  assert.ok(uncategorized, 'uncategorized is always present')
  assert.equal(uncategorized.name, '未分组')
  const before = await listMedia('?limit=200')
  assert.equal(
    groups.reduce((sum, group) => sum + group.count, 0),
    before.total,
    'group counts must sum to the media total',
  )

  const created = await jsonRequest('/api/media/groups', {
    method: 'POST',
    useSession: true,
    json: { slug: 'qa-media-group', name: 'QA 媒体分组', sort: 7 },
  })
  assert.equal(created.res.status, 201)
  assert.equal(created.data.slug, 'qa-media-group')
  assert.equal(created.data.name, 'QA 媒体分组')
  assert.equal(created.data.count, 0)

  const duplicate = await jsonRequest('/api/media/groups', {
    method: 'POST',
    useSession: true,
    json: { slug: 'qa-media-group' },
  })
  assert.equal(duplicate.res.status, 400)
  assertErrorBody(assert, duplicate.data, 'validation')
  assert.equal(duplicate.data.details.slug, 'taken')

  const reserved = await jsonRequest('/api/media/groups', {
    method: 'POST',
    useSession: true,
    json: { slug: 'uncategorized' },
  })
  assert.equal(reserved.res.status, 400)
  assert.equal(reserved.data.details.slug, 'reserved')

  const patched = await jsonRequest('/api/media/groups/qa-media-group', {
    method: 'PATCH',
    useSession: true,
    json: { name: 'QA 媒体分组 2', sort: 8 },
  })
  assert.equal(patched.res.status, 200)
  assert.equal(patched.data.name, 'QA 媒体分组 2')
  assert.equal(patched.data.sort, 8)

  // Move an image into the group, then verify filtering and fallback.
  const upload = await uploadImage('grouped.png')
  const entry = await findMediaByUrl(upload.body.url)
  assert.ok(entry)
  const moved = await jsonRequest(`/api/media/${entry.id}`, {
    method: 'PATCH',
    useSession: true,
    json: { group: 'qa-media-group', caption: 'QA 图注', alt: 'QA alt' },
  })
  assert.equal(moved.res.status, 200)
  assert.equal(moved.data.group_slug, 'qa-media-group')
  assert.equal(moved.data.caption, 'QA 图注')
  assert.equal(moved.data.alt, 'QA alt')
  assertMediaShape(moved.data, 'patched media')

  const filtered = await listMedia('?group=qa-media-group')
  assert.equal(filtered.total, 1)
  assert.equal(filtered.items[0].url, entry.url)

  const deletedGroup = await request('/api/media/groups/qa-media-group', {
    method: 'DELETE',
    useSession: true,
  })
  assert.equal(deletedGroup.status, 204)

  const after = await listMedia('?limit=200')
  const fallenBack = after.items.find((item) => item.id === entry.id)
  assert.equal(fallenBack.group_slug, 'uncategorized', 'group deletion moves media to uncategorized')

  const groupsAfter = await jsonRequest('/api/media/groups', { useSession: true })
  assert.ok(!groupsAfter.data.some((group) => group.slug === 'qa-media-group'))
  assert.equal(
    groupsAfter.data.reduce((sum, group) => sum + group.count, 0),
    after.total,
    'count invariant holds after group deletion',
  )

  for (const attempt of [
    { method: 'PATCH', json: { name: 'x' } },
    { method: 'DELETE' },
  ]) {
    const response = await jsonRequest('/api/media/groups/uncategorized', {
      method: attempt.method,
      ...(attempt.json ? { json: attempt.json } : {}),
      useSession: true,
    })
    assert.equal(response.res.status, 400, `uncategorized ${attempt.method} must be rejected`)
    assert.equal(response.data.details.slug, 'reserved')
  }
})

test('admin media: PATCH fields; DELETE 204; 409 in_use and ?force=1', async () => {
  await login()

  const upload = await uploadImage('delete-me.png')
  const entry = await findMediaByUrl(upload.body.url)
  assert.ok(entry)

  const unknownGroup = await jsonRequest(`/api/media/${entry.id}`, {
    method: 'PATCH',
    useSession: true,
    json: { group: 'no-such-group' },
  })
  assert.equal(unknownGroup.res.status, 400)
  assert.equal(unknownGroup.data.details.group, 'unknown')

  const emptyPatch = await jsonRequest(`/api/media/${entry.id}`, {
    method: 'PATCH',
    useSession: true,
    json: {},
  })
  assert.equal(emptyPatch.res.status, 400)
  assert.equal(emptyPatch.data.details.body, 'empty')

  const missing = await jsonRequest('/api/media/99999999', {
    method: 'PATCH',
    useSession: true,
    json: { caption: 'x' },
  })
  assert.equal(missing.res.status, 404)
  assertErrorBody(assert, missing.data, 'not_found')

  const patched = await jsonRequest(`/api/media/${entry.id}`, {
    method: 'PATCH',
    useSession: true,
    json: { caption: 'QA 图注', alt: 'QA alt 文本', original_name: 'renamed.png' },
  })
  assert.equal(patched.res.status, 200)
  assert.equal(patched.data.caption, 'QA 图注')
  assert.equal(patched.data.alt, 'QA alt 文本')
  assert.equal(patched.data.original_name, 'renamed.png')
  assertMediaShape(patched.data, 'patched media')

  // A post referencing the URL blocks deletion with 409 in_use.
  const post = await jsonRequest('/api/posts', {
    method: 'POST',
    useSession: true,
    json: {
      title: '媒体引用检查',
      content_md: `正文引用图片：\n\n![alt](${entry.url})`,
      status: 'draft',
    },
  })
  assert.equal(post.res.status, 201)
  const postId = post.data.id

  const inUse = await request(`/api/media/${entry.id}`, { method: 'DELETE', useSession: true })
  assert.equal(inUse.status, 409)
  const inUseBody = await inUse.json()
  assertErrorBody(assert, inUseBody, 'in_use')
  assert.ok(
    inUseBody.details.posts.some((reference) => reference.id === postId),
    'in_use details must name the referencing post',
  )

  const forced = await request(`/api/media/${entry.id}?force=1`, {
    method: 'DELETE',
    useSession: true,
  })
  assert.equal(forced.status, 204)
  assert.equal(await findMediaByUrl(entry.url), undefined)
  const fileGone = await fetch(`${ADMIN_BASE}${entry.url}`)
  assert.equal(fileGone.status, 404, 'force delete removes the file from disk')

  const deletePost = await request(`/api/posts/${postId}`, { method: 'DELETE', useSession: true })
  assert.equal(deletePost.status, 204)

  // An unreferenced image deletes without force; a second delete is 404.
  const plain = await uploadImage('plain-delete.png')
  const plainEntry = await findMediaByUrl(plain.body.url)
  assert.ok(plainEntry)
  const deleted = await request(`/api/media/${plainEntry.id}`, {
    method: 'DELETE',
    useSession: true,
  })
  assert.equal(deleted.status, 204)
  const again = await request(`/api/media/${plainEntry.id}`, {
    method: 'DELETE',
    useSession: true,
  })
  assert.equal(again.status, 404)
})

test('admin settings: GET shape, PUT partial merge, invalid value 400, restore', async () => {
  await login()

  const original = await jsonRequest('/api/settings', { useSession: true })
  assert.equal(original.res.status, 200)
  assert.equal(typeof original.data.site_title, 'string')
  assert.equal(typeof original.data.site_description, 'string')
  assert.equal(typeof original.data.social_links, 'object')

  const updated = await jsonRequest('/api/settings', {
    method: 'PUT',
    useSession: true,
    json: { site_title: 'QA Gate Title' },
  })
  assert.equal(updated.res.status, 200)
  assert.equal(updated.data.site_title, 'QA Gate Title')
  assert.equal(updated.data.site_description, original.data.site_description, 'partial update must merge')

  const withLinks = await jsonRequest('/api/settings', {
    method: 'PUT',
    useSession: true,
    json: { social_links: { github: 'https://example.com/qa' } },
  })
  assert.equal(withLinks.res.status, 200)
  assert.equal(withLinks.data.social_links.github, 'https://example.com/qa')
  assert.equal(withLinks.data.site_title, 'QA Gate Title')

  const invalid = await jsonRequest('/api/settings', {
    method: 'PUT',
    useSession: true,
    json: { site_title: 123 },
  })
  assert.equal(invalid.res.status, 400)
  assertErrorBody(assert, invalid.data, 'validation')

  const restore = await jsonRequest('/api/settings', {
    method: 'PUT',
    useSession: true,
    json: {
      site_title: original.data.site_title,
      site_description: original.data.site_description,
      social_links: original.data.social_links,
    },
  })
  assert.equal(restore.res.status, 200)
  assert.equal(restore.data.site_title, original.data.site_title)
})

test('admin export: full dump shape and current data', async () => {
  await login()
  const { res, data } = await jsonRequest('/api/export', { useSession: true })
  assert.equal(res.status, 200)
  // v1.11 (blog-7p4)：在四张表之上增加 theme / categories / media / guestbook /
  // settings / site；原有四表形状保持不变。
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
  assert.ok(
    data.posts.some((post) => post.id === state.post.id),
    'export must include the newly created post',
  )
  assert.ok(
    data.post_tags.some((row) => row.post_id === state.post.id),
    'export must include post_tags for the new post',
  )
  const exportedComment = data.comments.find(
    (comment) => comment.id === state.approvedCommentId,
  )
  assert.ok(exportedComment, 'export must include the submitted comment')
  assert.equal(
    typeof exportedComment.body_html,
    'string',
    'export includes sanitized body_html (blog-sp0)',
  )
  assert.ok(exportedComment.body_html.length > 0)
})

test('admin UI: SPA shell and built client assets are served', async () => {
  for (const page of [
    '/',
    '/login',
    '/posts/new',
    '/posts/1/edit',
    '/comments',
    '/media',
    '/settings',
    '/export',
  ]) {
    const res = await request(page)
    assert.equal(res.status, 200, `${page} should serve the admin shell`)
    const text = await res.text()
    assert.match(text, /<div id="root"><\/div>/, `${page}: SPA mount point`)
    assert.match(text, /\/assets\/app\.js/, `${page}: client bundle reference`)
  }

  const js = await request('/assets/app.js')
  assert.equal(js.status, 200, 'client bundle must be built')
  assert.match(js.headers.get('content-type') ?? '', /javascript/)

  const css = await request('/assets/app.css')
  assert.equal(css.status, 200, 'admin stylesheet must be built from the CSS import')
  assert.match(css.headers.get('content-type') ?? '', /text\/css/)

  const favicon = await request('/favicon.svg')
  assert.equal(favicon.status, 200)
})

test('cascade: deleting a post removes post_tags/comments/reactions/views', async () => {
  await login()
  const post = state.post

  // Materialize reactions/views/comments to prove the cascade later.
  const reaction = await jsonRequest(`/api/posts/${post.slug}/reactions`, {
    method: 'POST',
    json: { kind: 'like' },
  })
  assert.equal(reaction.res.status, 200)
  assert.equal(reaction.data.likes, 1)

  const view = await request(`/api/posts/${post.slug}/views`, { method: 'POST' })
  assert.equal(view.status, 204)

  const deleted = await request(`/api/posts/${post.id}`, {
    method: 'DELETE',
    useSession: true,
  })
  assert.equal(deleted.status, 204)
  assert.equal((await deleted.text()).length, 0)

  const gone = await jsonRequest(`/api/posts/${post.slug}`)
  assert.equal(gone.res.status, 404)
  assertErrorBody(assert, gone.data, 'not_found')

  const publicList = await jsonRequest('/api/posts?status=published')
  assert.ok(!publicList.data.items.some((item) => item.id === post.id))
  assert.equal(publicList.data.total, SEED.published)

  const adminAll = await jsonRequest('/api/posts?status=all&limit=100', { useSession: true })
  assert.ok(!adminAll.data.items.some((item) => item.id === post.id))

  const dump = await jsonRequest('/api/export', { useSession: true })
  assert.ok(!dump.data.posts.some((row) => row.id === post.id))
  assert.ok(!dump.data.post_tags.some((row) => row.post_id === post.id))
  assert.ok(!dump.data.comments.some((row) => row.post_id === post.id))

  // Verify reactions/views at the storage layer: /api/export deliberately omits them.
  // Only when a scratch DB is explicitly provided — never fall back to
  // apps/admin/data/blog.db (2026-12-05 incident: tests must not touch production).
  const storageDbPath = process.env.QA_DB_PATH ? path.resolve(process.env.QA_DB_PATH) : null
  if (storageDbPath && existsSync(storageDbPath)) {
    const db = new DatabaseSync(storageDbPath, { readOnly: true })
    try {
      for (const table of ['posts', 'post_tags', 'comments', 'reactions', 'views']) {
        const column = table === 'posts' ? 'id' : 'post_id'
        const row = db
          .prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${column} = ?`)
          .get(post.id)
        assert.equal(row.count, 0, `${table} rows for the deleted post must be gone`)
      }
    } finally {
      db.close()
    }
  }
})
