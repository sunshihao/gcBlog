/**
 * Reset guard regression — bead blog-5lp (2026-12-08 theme-wipe incident).
 *
 * Layer 1 (contract, needs a running admin): `POST /api/theme/reset` must be
 * disabled server-side unless the admin runs with ADMIN_ALLOW_RESET=1.
 *   - unauthenticated reset            -> 401 (auth checked before the guard)
 *   - authenticated reset, guard on    -> 403 {"error":"reset_disabled"}
 *   - theme_config row count unchanged
 * The gate/theme scripts boot the admin with ADMIN_ALLOW_RESET=1, so here the
 * guard is expected to be OFF; when the suite runs against an instance that
 * opted in (RESET_GUARD_EXPECT=enabled), the same request must succeed and a
 * backup file must be produced — those assertions live in theme.test.mjs.
 *
 * Layer 2 (no server needed): tests/helpers.mjs must refuse to run without
 * ADMIN_BASE_URL and against port 3000 unless ALLOW_LIVE_DB=1. Both checks
 * run as child processes with a scrubbed env; they must exit non-zero and
 * print the refusal reason without sending a request.
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  ADMIN_BASE,
  ADMIN_PASSWORD,
  assertErrorBody,
  clearSession,
  jsonRequest,
  login,
} from './helpers.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HELPERS = path.join(ROOT, 'tests', 'helpers.mjs')

// The gate boots the admin with ADMIN_ALLOW_RESET=1; a deliberately guarded
// instance can be probed with RESET_GUARD_EXPECT=disabled.
const EXPECT = process.env.RESET_GUARD_EXPECT ?? 'enabled'

/** Run a tiny script that imports the helpers under a scrubbed env. */
function runHelperProbe(env) {
  return spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import('./tests/helpers.mjs').then(() => console.log('IMPORT_OK'))`,
    ],
    {
      cwd: ROOT,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
      encoding: 'utf8',
      timeout: 30_000,
    },
  )
}

test('reset guard: helpers exit when ADMIN_BASE_URL is unset (no request is sent)', () => {
  const probe = runHelperProbe({})
  assert.equal(probe.status, 1, `expected exit 1, got ${probe.status}: ${probe.stderr}`)
  assert.match(probe.stderr, /ADMIN_BASE_URL 未设置/)
  assert.doesNotMatch(probe.stdout, /IMPORT_OK/)
})

test('reset guard: helpers exit on port 3000 unless ALLOW_LIVE_DB=1', () => {
  const probe = runHelperProbe({ ADMIN_BASE_URL: 'http://127.0.0.1:3000' })
  assert.equal(probe.status, 1, `expected exit 1, got ${probe.status}: ${probe.stderr}`)
  assert.match(probe.stderr, /3000 是 live admin 的默认端口/)

  const allowed = runHelperProbe({
    ADMIN_BASE_URL: 'http://127.0.0.1:3000',
    ALLOW_LIVE_DB: '1',
  })
  assert.equal(allowed.status, 0, `ALLOW_LIVE_DB=1 must import cleanly: ${allowed.stderr}`)
  assert.match(allowed.stdout, /IMPORT_OK/)
})

test('reset guard: reset is 401 without a session even when disabled', async () => {
  clearSession()
  const { res, data } = await jsonRequest('/api/theme/reset', {
    method: 'POST',
    json: { confirm: true },
  })
  assert.equal(res.status, 401)
  assertErrorBody(assert, data, 'unauthorized')
})

test('reset guard: ADMIN_ALLOW_RESET governs the 403 and leaves theme_config untouched', async () => {
  const { res: loginRes } = await login(ADMIN_PASSWORD)
  assert.equal(loginRes.status, 204, `admin login failed against ${ADMIN_BASE}`)

  // Read the DB directly (read-only) when the caller told us where it is.
  const dbPath = process.env.QA_DB_PATH ? path.resolve(ROOT, process.env.QA_DB_PATH) : null
  let rowsBefore = null
  if (dbPath) {
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      rowsBefore = db.prepare('SELECT COUNT(*) AS n FROM theme_config').get().n
    } finally {
      db.close()
    }
  }

  const reset = await jsonRequest('/api/theme/reset', {
    method: 'POST',
    json: { confirm: true },
    useSession: true,
  })

  if (EXPECT === 'enabled') {
    assert.equal(reset.res.status, 200, `guard should be off here: ${JSON.stringify(reset.data)}`)
    assert.ok(reset.data.reset >= 0)
  } else {
    assert.equal(reset.res.status, 403, JSON.stringify(reset.data))
    assertErrorBody(assert, reset.data, 'reset_disabled')

    if (rowsBefore !== null) {
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(dbPath, { readOnly: true })
      try {
        const rowsAfter = db.prepare('SELECT COUNT(*) AS n FROM theme_config').get().n
        assert.equal(rowsAfter, rowsBefore, 'theme_config must be untouched by a disabled reset')
      } finally {
        db.close()
      }
    }
  }
})
