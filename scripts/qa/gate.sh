#!/usr/bin/env bash
# QA gate — docs/SPEC.md §8. Run from anywhere in the repo:
#   bash scripts/qa/gate.sh
#
# What it does, in order:
#   1. npm install (skip with QA_SKIP_INSTALL=1)
#   2. build admin + seed a fresh scratch database (qa-gate.test.db — the
#      destructive seed guard requires --yes and a standalone test DB)
#   3. boot the admin (README's `npm run dev` command) and run
#      tests/taxonomy.test.mjs then tests/api.test.mjs, then the reset-guard
#      suite (tests/reset-guard.test.mjs, bead blog-5lp) and the
#      import/export suite (tests/import-export.test.mjs, bead blog-7p4; the
#      admin is booted with ADMIN_ALLOW_RESET=1 + IMPORT_ALLOW_REPLACE=1 so the
#      replace path is exercised for real)
#   4. build the blog against that API and run tests/blog.test.mjs and
#      tests/dream2.test.mjs on the dist (the admin stays up for the latter:
#      its fixture rebuild flips theme config, then restores it)
#   5. repository hygiene checks
#   6. print a per-item pass/fail summary; exit non-zero on any failure
#
# Environment overrides:
#   QA_ADMIN_PORT (default 3000), QA_BLOG_PORT (default 4321),
#   QA_GATE_DB_REL (default apps/admin/data/qa-gate.test.db; must end .test.db),
#   QA_SKIP_INSTALL=1, QA_KEEP_ARTIFACTS=1,
#   QA_DONATE_E2E=1 (opt-in headless Chrome check of the donate popover and
#   like/view round-trip; needs Google Chrome, adds ~1 min)
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

# The gate is a destructive test run: keep it off the shared dev database.
# apps/admin/app/db.ts resolves DB_PATH against the repo root.
QA_DB_REL="${QA_GATE_DB_REL:-apps/admin/data/qa-gate.test.db}"
QA_DB="$ROOT/$QA_DB_REL"

# Hard guard before anything destructive: the gate deletes, seeds and mutates
# this database. It must be a scratch *.test.db, never apps/admin/data/blog.db.
case "$QA_DB" in
  *".test.db") ;;
  *)
    printf 'GATE ABORTED: QA_DB must be a *.test.db scratch database (got: %s)\n' "$QA_DB"
    exit 1
    ;;
esac
ADMIN_PORT="${QA_ADMIN_PORT:-3000}"
BLOG_PORT="${QA_BLOG_PORT:-4321}"
ADMIN_BASE="http://127.0.0.1:${ADMIN_PORT}"
SITE_BASE="http://127.0.0.1:${BLOG_PORT}"
ARTIFACTS="${QA_ARTIFACTS_DIR:-${TMPDIR:-/tmp}/gascity-qa-artifacts}"
RESULT_FILE="$ARTIFACTS/gate-results.txt"
FAIL=0
ADMIN_PID=""
BLOG_PID=""
ADMIN_STARTED=0
BLOG_STARTED=0

kill_port() {
  local port="$1" pids
  pids="$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  if [ -n "$pids" ]; then
    # shellcheck disable=SC2086
    kill $pids 2>/dev/null || true
  fi
}

require_free_port() {
  local port="$1" label="$2"
  if lsof -tiTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    say "GATE ABORTED: $label port $port is already in use (pid $(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null | head -1))."
    say "Stop it, or run with QA_ADMIN_PORT/QA_BLOG_PORT set to free ports."
    exit 1
  fi
}

mkdir -p "$ARTIFACTS"
: >"$RESULT_FILE"

say() { printf '%s\n' "$*"; }
record() { printf '%s\n' "$*" >>"$RESULT_FILE"; }
step_pass() { say "PASS  $1"; record "PASS  $1"; }
step_fail() { say "FAIL  $1"; record "FAIL  $1"; FAIL=1; }

cleanup() {
  local pid
  for pid in "$ADMIN_PID" "$BLOG_PID"; do
    [ -n "$pid" ] || continue
    kill "$pid" 2>/dev/null || true
    pkill -P "$pid" 2>/dev/null || true
  done
  # npm run dev spawns npm -> sh -> node; killing the pid is not enough.
  # The port owner is ours once we passed require_free_port().
  if [ "$ADMIN_STARTED" = "1" ]; then kill_port "$ADMIN_PORT"; fi
  if [ "$BLOG_STARTED" = "1" ]; then kill_port "$BLOG_PORT"; fi
  # Astro 7 preview daemonizes: stop it so it does not hold port 4321.
  if [ -x "$ROOT/node_modules/.bin/astro" ] && [ -d "$ROOT/apps/blog" ]; then
    (cd "$ROOT/apps/blog" && "$ROOT/node_modules/.bin/astro" preview stop >/dev/null 2>&1 || true)
  fi
  # Give the children a moment to release their ports.
  sleep 1
}
trap cleanup EXIT

wait_http() {
  local url="$1" tries="${2:-120}" i
  for ((i = 0; i < tries; i += 1)); do
    if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  return 1
}

say "== QA gate (docs/SPEC.md §8) =="
say "repo:   $ROOT"
say "commit: $(git rev-parse HEAD 2>/dev/null || echo 'not-a-git-repo')"
say "node:   $(node --version)"
say "date:   $(date -u '+%Y-%m-%dT%H:%M:%SZ')"
say ""

# ---------------------------------------------------------------------------
# 1. Install + builds
# ---------------------------------------------------------------------------
if [ "${QA_SKIP_INSTALL:-0}" = "1" ]; then
  say "SKIP  npm install (QA_SKIP_INSTALL=1)"
else
  if npm install --no-audit --no-fund >"$ARTIFACTS/npm-install.log" 2>&1; then
    step_pass "1a. npm install (exit 0)"
  else
    step_fail "1a. npm install"
    tail -30 "$ARTIFACTS/npm-install.log"
    say ""
    say "GATE ABORTED: install failed."
    exit 1
  fi
fi

if npm run build -w apps/admin >"$ARTIFACTS/admin-build.log" 2>&1; then
  step_pass "1b. npm run build -w apps/admin (exit 0)"
else
  step_fail "1b. npm run build -w apps/admin"
  tail -30 "$ARTIFACTS/admin-build.log"
fi

# ---------------------------------------------------------------------------
# 2. Fresh scratch database + seed
# ---------------------------------------------------------------------------
rm -f "$QA_DB" "$QA_DB-wal" "$QA_DB-shm"
if DB_PATH="$QA_DB_REL" npm run seed -w apps/admin -- --yes >"$ARTIFACTS/seed.log" 2>&1; then
  step_pass "1c. npm run seed -w apps/admin -- --yes (fresh scratch DB migrated + seeded)"
else
  step_fail "1c. npm run seed -w apps/admin -- --yes"
  tail -30 "$ARTIFACTS/seed.log"
fi

# ---------------------------------------------------------------------------
# 3. Boot admin + API conformance
# ---------------------------------------------------------------------------
say ""
require_free_port "$ADMIN_PORT" "admin"
say "starting admin on $ADMIN_BASE ..."
ADMIN_PASSWORD=admin ADMIN_PORT="$ADMIN_PORT" DB_PATH="$QA_DB_REL" \
  ADMIN_ALLOW_RESET=1 \
  npm run dev -w apps/admin >"$ARTIFACTS/admin-dev.log" 2>&1 &
ADMIN_PID=$!
ADMIN_STARTED=1

if wait_http "$ADMIN_BASE/api/auth/me"; then
  step_pass "2a. admin boots with the README command and answers /api/auth/me"
  # Taxonomy runs first: it needs the pristine seed, cleans up after itself,
  # and rebuilds the blog once with a fixture post (category ≠ first tag)
  # before step 3a rebuilds the default site for the blog suite.
  # ALLOW_LIVE_DB=1：门禁默认就用 3000（live 端口），但 DB_PATH 是
  # *.test.db scratch 库；tests/helpers.mjs 的端口守卫需要这个显式确认。
  if ADMIN_BASE_URL="$ADMIN_BASE" ADMIN_PASSWORD=admin \
      QA_DB_PATH="$QA_DB" ALLOW_LIVE_DB=1 \
      node --test tests/taxonomy.test.mjs >"$ARTIFACTS/taxonomy-tests.log" 2>&1; then
    step_pass "2b. taxonomy contract suite (tests/taxonomy.test.mjs)"
  else
    step_fail "2b. taxonomy contract suite (tests/taxonomy.test.mjs)"
  fi
  if ADMIN_BASE_URL="$ADMIN_BASE" ADMIN_PASSWORD=admin \
      QA_DB_PATH="$QA_DB" ALLOW_LIVE_DB=1 \
      node --test tests/api.test.mjs >"$ARTIFACTS/api-tests.log" 2>&1; then
    step_pass "2c. API contract suite (tests/api.test.mjs)"
  else
    step_fail "2c. API contract suite (tests/api.test.mjs)"
  fi
  # Reset guard (bead blog-5lp): helpers must refuse unsafe targets without a
  # request; the admin was booted with ADMIN_ALLOW_RESET=1, so an authenticated
  # reset must still succeed here (RESET_GUARD_EXPECT defaults to "enabled").
  if ADMIN_BASE_URL="$ADMIN_BASE" ADMIN_PASSWORD=admin \
      QA_DB_PATH="$QA_DB" ALLOW_LIVE_DB=1 \
      node --test tests/reset-guard.test.mjs >"$ARTIFACTS/reset-guard-tests.log" 2>&1; then
    step_pass "2d. reset guard suite (tests/reset-guard.test.mjs)"
  else
    step_fail "2d. reset guard suite (tests/reset-guard.test.mjs)"
  fi
  # Import/export (bead blog-7p4): replace mode is exercised for real because
  # this instance runs with ADMIN_ALLOW_RESET=1 on a scratch DB.
  if ADMIN_BASE_URL="$ADMIN_BASE" ADMIN_PASSWORD=admin \
      QA_DB_PATH="$QA_DB" ALLOW_LIVE_DB=1 IMPORT_ALLOW_REPLACE=1 \
      node --test tests/import-export.test.mjs >"$ARTIFACTS/import-export-tests.log" 2>&1; then
    step_pass "2e. import/export suite (tests/import-export.test.mjs)"
  else
    step_fail "2e. import/export suite (tests/import-export.test.mjs)"
  fi
else
  step_fail "2a. admin failed to start"
  tail -40 "$ARTIFACTS/admin-dev.log"
  step_fail "2b. taxonomy contract suite (admin unavailable)"
  step_fail "2c. API contract suite (admin unavailable)"
  step_fail "2d. reset guard suite (admin unavailable)"
  step_fail "2e. import/export suite (admin unavailable)"
fi

# ---------------------------------------------------------------------------
# 3. 媒体完整性（只读，不阻断 build；docs/media-backup.md §五）
# ---------------------------------------------------------------------------
if node scripts/qa/check-media.mjs >"$ARTIFACTS/media-check.log" 2>&1; then
  step_pass "2f. media integrity (scripts/qa/check-media.mjs)"
else
  step_fail "2f. media integrity (scripts/qa/check-media.mjs)"
  tail -20 "$ARTIFACTS/media-check.log"
fi

# ---------------------------------------------------------------------------
# 4. Blog build + static output (the admin must stay up: the build fetches it)
# ---------------------------------------------------------------------------
if BLOG_API_URL="http://127.0.0.1:${ADMIN_PORT}" npm run build -w apps/blog >"$ARTIFACTS/blog-build.log" 2>&1; then
  step_pass "3a. BLOG_API_URL=... npm run build -w apps/blog (exit 0)"
else
  step_fail "3a. npm run build -w apps/blog"
  tail -40 "$ARTIFACTS/blog-build.log"
fi

# The admin stays up through the blog suites: tests/dream2.test.mjs flips
# theme config (notice / widget order / default cover), rebuilds a fixture
# site with `--outDir`, then restores the config. The EXIT trap stops it.

if [ -d apps/blog/dist ]; then
  say ""
  require_free_port "$BLOG_PORT" "blog"
  say "starting static server for apps/blog/dist on $SITE_BASE ..."
  QA_BLOG_PORT="$BLOG_PORT" node scripts/qa/serve-dist.mjs apps/blog/dist "$BLOG_PORT" \
    >"$ARTIFACTS/blog-serve.log" 2>&1 &
  BLOG_PID=$!
  BLOG_STARTED=1

  if wait_http "$SITE_BASE/"; then
    step_pass "3b. built site serves (scripts/qa/serve-dist.mjs)"
    if SITE_BASE_URL="$SITE_BASE" DIST_DIR="$ROOT/apps/blog/dist" BLOG_API_URL="$ADMIN_BASE" \
        node --test tests/blog.test.mjs >"$ARTIFACTS/blog-tests.log" 2>&1; then
      step_pass "3c. blog output suite (tests/blog.test.mjs)"
    else
      step_fail "3c. blog output suite (tests/blog.test.mjs)"
    fi
    if SITE_BASE_URL="$SITE_BASE" DIST_DIR="$ROOT/apps/blog/dist" BLOG_API_URL="$ADMIN_BASE" \
        ADMIN_BASE_URL="$ADMIN_BASE" ADMIN_PASSWORD=admin ALLOW_LIVE_DB=1 \
        node --test tests/dream2.test.mjs >"$ARTIFACTS/dream2-tests.log" 2>&1; then
      step_pass "3d. Dream2.0 layout suite (tests/dream2.test.mjs)"
    else
      step_fail "3d. Dream2.0 layout suite (tests/dream2.test.mjs)"
    fi
  else
    step_fail "3b. built site failed to serve"
    tail -20 "$ARTIFACTS/blog-serve.log"
    step_fail "3c. blog output suite (site unavailable)"
    step_fail "3d. Dream2.0 layout suite (site unavailable)"
  fi

  if [ -n "$BLOG_PID" ]; then
    kill "$BLOG_PID" 2>/dev/null || true
    pkill -P "$BLOG_PID" 2>/dev/null || true
    kill_port "$BLOG_PORT"
    BLOG_PID=""
    sleep 1
  fi

  say ""
  say "dist size: $(du -sh apps/blog/dist | cut -f1) ($(find apps/blog/dist -type f | wc -l | tr -d ' ') files)"
  record "INFO  dist size: $(du -sh apps/blog/dist | cut -f1)"
else
  step_fail "3b. apps/blog/dist missing"
fi

# ---------------------------------------------------------------------------
# 4b. Donate popover + like/view browser check (opt-in: QA_DONATE_E2E=1).
#     Needs Google Chrome. `PUBLIC_API_URL` must equal the page's own origin —
#     the browser fetches /api and /uploads through the `astro preview` proxy,
#     which forwards them to the admin (same-origin topology, mirrors deploy).
#     Mixing localhost and 127.0.0.1 here would test a cross-origin setup the
#     site is not meant to run in (and Astro 7's dev server 403s it via
#     Sec-Fetch-Site; preview does not). Each origin is checked separately,
#     because they are distinct browser origins to the API's Origin guard.
#     The seeded DB ships donate disabled, so on a clean gate this reports SKIP.
# ---------------------------------------------------------------------------
if [ "${QA_DONATE_E2E:-0}" = "1" ] && [ -d apps/blog/dist ]; then
  say ""
  for PREVIEW_HOST in localhost 127.0.0.1; do
    PREVIEW_URL="http://${PREVIEW_HOST}:${BLOG_PORT}"
    LABEL="4b. donate browser check (${PREVIEW_HOST})"
    # The preview process resolves the proxy target from astro.config.mjs at
    # startup, so BLOG_API_URL must be in its environment (not just the build's).
    if PUBLIC_API_URL="$PREVIEW_URL" SITE_URL="$PREVIEW_URL" \
        BLOG_API_URL="$ADMIN_BASE" npm run build -w apps/blog >"$ARTIFACTS/blog-build-donate.log" 2>&1; then
      ( cd apps/blog && BLOG_API_URL="$ADMIN_BASE" "$ROOT/node_modules/.bin/astro" preview --port "$BLOG_PORT" \
          >"$ARTIFACTS/blog-preview-donate.log" 2>&1 ) &
      BLOG_PID=$!
      if wait_http "$PREVIEW_URL/" 60; then
        if node scripts/qa/donate-e2e.mjs --base "$PREVIEW_URL" >"$ARTIFACTS/donate-e2e-${PREVIEW_HOST}.log" 2>&1; then
          if grep -q 'SKIP  donate block not configured' "$ARTIFACTS/donate-e2e-${PREVIEW_HOST}.log"; then
            say "SKIP  $LABEL (donate block not configured in this DB)"
            record "SKIP  $LABEL (not configured in this DB)"
          else
            step_pass "$LABEL"
          fi
        else
          step_fail "$LABEL"
          tail -30 "$ARTIFACTS/donate-e2e-${PREVIEW_HOST}.log"
        fi
      else
        step_fail "$LABEL (astro preview failed to serve)"
        tail -20 "$ARTIFACTS/blog-preview-donate.log"
      fi
      ( cd apps/blog && "$ROOT/node_modules/.bin/astro" preview stop >/dev/null 2>&1 || true )
      if [ -n "$BLOG_PID" ]; then
        kill "$BLOG_PID" 2>/dev/null || true
        pkill -P "$BLOG_PID" 2>/dev/null || true
        BLOG_PID=""
      fi
      kill_port "$BLOG_PORT"
      sleep 1
    else
      step_fail "$LABEL (origin-matched rebuild failed)"
      tail -20 "$ARTIFACTS/blog-build-donate.log"
      break
    fi
  done
fi

# ---------------------------------------------------------------------------
# 5. README preview command smoke test (only when using the default port)
# ---------------------------------------------------------------------------
if [ "$BLOG_PORT" = "4321" ] && [ -d apps/blog/dist ]; then
  # Astro 7 preview runs as a background daemon bound to ::1 (localhost).
  PREVIEW_URL="http://localhost:${BLOG_PORT}"
  npm run preview -w apps/blog >"$ARTIFACTS/blog-preview.log" 2>&1 &
  BLOG_PID=$!
  if wait_http "$PREVIEW_URL/" 60; then
    step_pass "4a. npm run preview -w apps/blog serves the site"
  else
    step_fail "4a. npm run preview -w apps/blog failed to serve"
  fi
  (cd apps/blog && "$ROOT/node_modules/.bin/astro" preview stop >/dev/null 2>&1 || true)
  kill "$BLOG_PID" 2>/dev/null || true
  pkill -P "$BLOG_PID" 2>/dev/null || true
  BLOG_PID=""
fi

# ---------------------------------------------------------------------------
# 6. Hygiene
# ---------------------------------------------------------------------------
say ""
if bash scripts/qa/hygiene.sh >"$ARTIFACTS/hygiene.log" 2>&1; then
  step_pass "5. repository hygiene (no db/env/dist/secrets tracked)"
else
  step_fail "5. repository hygiene"
fi
cat "$ARTIFACTS/hygiene.log"

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
say ""
say "== summary (full logs in $ARTIFACTS/) =="
cat "$RESULT_FILE"

if [ "$FAIL" -eq 0 ]; then
  say ""
  say "GATE: PASS"
else
  say ""
  say "GATE: FAIL — see $ARTIFACTS/*.log"
fi
exit "$FAIL"
