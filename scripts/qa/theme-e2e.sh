#!/usr/bin/env bash
# Theme config end-to-end gate — docs/SPEC.md §6 (v1.2), bead blog-ag8.
# Run from anywhere in the repo:
#   bash scripts/qa/theme-e2e.sh
#
# What it does, in order:
#   1. npm install (skip with QA_SKIP_INSTALL=1), build admin, seed a fresh DB
#   2. boot the admin and run the theme API contract suite (tests/theme.test.mjs)
#   3. build the blog with default theme values and check the output
#      (tests/theme-build.test.mjs, THEME_BUILD_MODE=default)
#   4. PUT the 12+ key fixture, rebuild, assert every configured value shows up
#      in dist (THEME_BUILD_MODE=custom)
#   5. reset all -> defaults reload + theme_config emptied -> rebuild -> default
#   6. make /api/theme unavailable (500 and connection reset) behind a stub
#      proxy, rebuild: the build must succeed with the built-in defaults and a
#      warning (SPEC §6.4)
#   7. sanity-check the literal dead-port build (content API unreachable fails
#      per SPEC §5; recorded as INFO, the theme-specific fallback is step 6)
#   Plus (bead blog-5lp): the main admin runs with ADMIN_ALLOW_RESET=1; a second
#   guarded instance (no ADMIN_ALLOW_RESET) must answer 403 reset_disabled and
#   leave theme_config untouched (step 1e).
#
# Environment overrides:
#   QA_THEME_ADMIN_PORT (default 3311), QA_THEME_SITE_PORT (default 4411),
#   QA_THEME_PROXY_PORT (default 4511), QA_THEME_GUARD_PORT (default 3312),
#   QA_THEME_DB_REL (default apps/admin/data/theme-e2e.test.db; must end .test.db),
#   QA_SKIP_INSTALL=1, QA_KEEP_ARTIFACTS=1
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

ADMIN_PORT="${QA_THEME_ADMIN_PORT:-3311}"
SITE_PORT="${QA_THEME_SITE_PORT:-4411}"
PROXY_PORT="${QA_THEME_PROXY_PORT:-4511}"
GUARD_PORT="${QA_THEME_GUARD_PORT:-3312}"
ADMIN_BASE="http://127.0.0.1:${ADMIN_PORT}"
SITE_BASE="http://127.0.0.1:${SITE_PORT}"
PROXY_BASE="http://127.0.0.1:${PROXY_PORT}"
GUARD_BASE="http://127.0.0.1:${GUARD_PORT}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-admin}"
# 破坏性脚本：只允许测试库；绝不指向生产库 apps/admin/data/blog.db。
DB_REL="${QA_THEME_DB_REL:-apps/admin/data/theme-e2e.test.db}"
DB_PATH="$ROOT/$DB_REL"
case "$DB_PATH" in
  *".test.db") ;;
  *)
    printf 'GATE ABORTED: DB_PATH must be a *.test.db scratch database (got: %s)\n' "$DB_PATH"
    exit 1
    ;;
esac
ARTIFACTS="${QA_ARTIFACTS_DIR:-${TMPDIR:-/tmp}}"
ARTIFACTS="${ARTIFACTS%/}/gascity-theme-qa-artifacts"
RESULT_FILE="$ARTIFACTS/theme-results.txt"
COOKIES="$ARTIFACTS/admin-cookies.txt"
FAIL=0
ADMIN_PID=""
SITE_PID=""
PROXY_PID=""
GUARD_PID=""
ADMIN_STARTED=0
SITE_STARTED=0
PROXY_STARTED=0
GUARD_STARTED=0

say() { printf '%s\n' "$*"; }
record() { printf '%s\n' "$*" >>"$RESULT_FILE"; }
step_pass() { say "PASS  $1"; record "PASS  $1"; }
step_fail() { say "FAIL  $1"; record "FAIL  $1"; FAIL=1; }
step_info() { say "INFO  $1"; record "INFO  $1"; }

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
    say "Stop it, or run with QA_THEME_ADMIN_PORT/QA_THEME_SITE_PORT/QA_THEME_PROXY_PORT set to free ports."
    exit 1
  fi
}

mkdir -p "$ARTIFACTS"
: >"$RESULT_FILE"
rm -f "$COOKIES"

cleanup() {
  local pid
  for pid in "$ADMIN_PID" "$SITE_PID" "$PROXY_PID" "$GUARD_PID"; do
    [ -n "$pid" ] || continue
    kill "$pid" 2>/dev/null || true
    pkill -P "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  done
  # npm run dev spawns npm -> sh -> node; the port owner is ours once
  # require_free_port() passed and the server started.
  if [ "$ADMIN_STARTED" = "1" ]; then kill_port "$ADMIN_PORT"; fi
  if [ "$SITE_STARTED" = "1" ]; then kill_port "$SITE_PORT"; fi
  if [ "$PROXY_STARTED" = "1" ]; then kill_port "$PROXY_PORT"; fi
  if [ "$GUARD_STARTED" = "1" ]; then kill_port "$GUARD_PORT"; fi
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

admin_login() {
  curl -sS -c "$COOKIES" -X POST "$ADMIN_BASE/api/auth/login" \
    -H 'content-type: application/json' \
    -d "{\"password\":\"${ADMIN_PASSWORD}\"}" \
    -o /dev/null -w '%{http_code}'
}

admin_reset_all() {
  # 自 blog-9ju 起 reset 必须显式 confirm（缺省 400 confirm_required）；
  # 自 blog-5lp 起服务端还要 ADMIN_ALLOW_RESET=1（本脚本启动 admin 时已设置）。
  curl -sS -b "$COOKIES" -X POST "$ADMIN_BASE/api/theme/reset" \
    -H 'content-type: application/json' -d '{"confirm":true}' -o /dev/null -w '%{http_code}'
}

theme_rows() {
  node -e '
    const { DatabaseSync } = require("node:sqlite")
    const db = new DatabaseSync(process.argv[1], { readOnly: true })
    try {
      console.log(db.prepare("SELECT COUNT(*) AS n FROM theme_config").get().n)
    } finally {
      db.close()
    }
  ' "$DB_PATH"
}

build_blog() {
  local label="$1" api="$2"
  BLOG_API_URL="$api" npm run build -w apps/blog >"$ARTIFACTS/blog-build-${label}.log" 2>&1
}

run_build_suite() {
  local mode="$1" label="$2"
  THEME_BUILD_MODE="$mode" DIST_DIR="$ROOT/apps/blog/dist" SITE_BASE_URL="$SITE_BASE" \
    node --test tests/theme-build.test.mjs >"$ARTIFACTS/theme-build-${label}.log" 2>&1
}

say "== theme config e2e (docs/SPEC.md §6) =="
say "repo:   $ROOT"
say "commit: $(git rev-parse HEAD 2>/dev/null || echo 'not-a-git-repo')"
say "node:   $(node --version)"
say "date:   $(date -u '+%Y-%m-%dT%H:%M:%SZ')"
say ""

# ---------------------------------------------------------------------------
# 1. Install + build + fresh database
# ---------------------------------------------------------------------------
if [ "${QA_SKIP_INSTALL:-0}" = "1" ]; then
  say "SKIP  npm install (QA_SKIP_INSTALL=1)"
else
  if npm install --no-audit --no-fund >"$ARTIFACTS/npm-install.log" 2>&1; then
    step_pass "0a. npm install (exit 0)"
  else
    step_fail "0a. npm install"
    tail -30 "$ARTIFACTS/npm-install.log"
    say "GATE ABORTED: install failed."
    exit 1
  fi
fi

if npm run build -w apps/admin >"$ARTIFACTS/admin-build.log" 2>&1; then
  step_pass "0b. npm run build -w apps/admin (exit 0)"
else
  step_fail "0b. npm run build -w apps/admin"
  tail -30 "$ARTIFACTS/admin-build.log"
  say "GATE ABORTED: admin build failed."
  exit 1
fi

rm -f "$DB_PATH" "$DB_PATH-wal" "$DB_PATH-shm"
if DB_PATH="$DB_REL" npm run seed -w apps/admin -- --yes >"$ARTIFACTS/seed.log" 2>&1; then
  step_pass "0c. npm run seed -w apps/admin -- --yes (fresh scratch DB migrated + seeded)"
else
  step_fail "0c. npm run seed -w apps/admin -- --yes (scratch DB)"
  tail -30 "$ARTIFACTS/seed.log"
  say "GATE ABORTED: seed failed."
  exit 1
fi

# ---------------------------------------------------------------------------
# 2. Boot admin + theme API contract suite
# ---------------------------------------------------------------------------
say ""
require_free_port "$ADMIN_PORT" "admin"
say "starting admin on $ADMIN_BASE ..."
ADMIN_PASSWORD="$ADMIN_PASSWORD" ADMIN_PORT="$ADMIN_PORT" DB_PATH="$DB_REL" \
  ADMIN_ALLOW_RESET=1 \
  npm run dev -w apps/admin >"$ARTIFACTS/admin-dev.log" 2>&1 &
ADMIN_PID=$!
ADMIN_STARTED=1

if wait_http "$ADMIN_BASE/api/auth/me"; then
  step_pass "1a. admin boots and answers /api/auth/me"
  if ADMIN_BASE_URL="$ADMIN_BASE" ADMIN_PASSWORD="$ADMIN_PASSWORD" QA_DB_PATH="$DB_PATH" \
      node --test tests/theme.test.mjs >"$ARTIFACTS/theme-api-tests.log" 2>&1; then
    step_pass "1b. theme API contract suite (tests/theme.test.mjs)"
  else
    step_fail "1b. theme API contract suite (tests/theme.test.mjs)"
    tail -60 "$ARTIFACTS/theme-api-tests.log"
  fi
else
  step_fail "1a. admin failed to start"
  tail -40 "$ARTIFACTS/admin-dev.log"
  say "GATE ABORTED: admin unavailable."
  exit "$FAIL"
fi

LOGIN_STATUS="$(admin_login)"
if [ "$LOGIN_STATUS" = "204" ]; then
  step_pass "1c. admin login sets a session cookie"
else
  step_fail "1c. admin login (HTTP $LOGIN_STATUS)"
fi

# The /theme UI is a client-rendered SPA; without a browser driver we at
# least prove the route and the bundle that renders it are shipped.
THEME_UI_STATUS="$(curl -sS -o "$ARTIFACTS/theme-ui.html" -w '%{http_code}' "$ADMIN_BASE/theme")"
BUNDLE_STATUS="$(curl -sS -o "$ARTIFACTS/admin-app.js" -w '%{http_code}' "$ADMIN_BASE/assets/app.js")"
MEDIA_STATUS="$(curl -sS -b "$COOKIES" -o "$ARTIFACTS/media.json" -w '%{http_code}' "$ADMIN_BASE/api/media?limit=1")"
GROUPS_STATUS="$(curl -sS -b "$COOKIES" -o "$ARTIFACTS/media-groups.json" -w '%{http_code}' "$ADMIN_BASE/api/media/groups")"
if [ "$THEME_UI_STATUS" = "200" ] && [ "$BUNDLE_STATUS" = "200" ] && \
   [ "$MEDIA_STATUS" = "200" ] && [ "$GROUPS_STATUS" = "200" ] && \
   grep -q 'id="root"' "$ARTIFACTS/theme-ui.html" && \
   grep -q 'api/theme/reset' "$ARTIFACTS/admin-app.js" && \
   grep -q 'api/theme/schema' "$ARTIFACTS/admin-app.js" && \
   grep -q 'MediaPicker' "$ARTIFACTS/admin-app.js" && \
   grep -q '\\u4ECE\\u5A92\\u4F53\\u5E93\\u9009\\u62E9' "$ARTIFACTS/admin-app.js" && \
   jq -e '.items | type == "array"' "$ARTIFACTS/media.json" >/dev/null && \
   jq -e 'type == "array"' "$ARTIFACTS/media-groups.json" >/dev/null; then
  step_pass "1d. /theme UI shell + media-picker code + media-library data source (no browser interaction)"
else
  step_fail "1d. /theme UI / media picker missing (SPA $THEME_UI_STATUS, bundle $BUNDLE_STATUS, media $MEDIA_STATUS, groups $GROUPS_STATUS)"
fi

# --- 1e. Reset guard (bead blog-5lp): a guarded instance must refuse reset ---
# Boot a second admin on the same scratch DB *without* ADMIN_ALLOW_RESET and
# prove POST /api/theme/reset answers 403 reset_disabled, leaves theme_config
# untouched, and requires a session first (401 before 403). `npm run start`
# (not dev) so the second instance does not add another esbuild watcher.
require_free_port "$GUARD_PORT" "guarded admin"
say "starting guarded admin (no ADMIN_ALLOW_RESET) on $GUARD_BASE ..."
ADMIN_PASSWORD="$ADMIN_PASSWORD" ADMIN_PORT="$GUARD_PORT" DB_PATH="$DB_REL" \
  npm run start -w apps/admin >"$ARTIFACTS/admin-guard.log" 2>&1 &
GUARD_PID=$!
GUARD_STARTED=1
if wait_http "$GUARD_BASE/api/auth/me"; then
  GUARD_COOKIES="$ARTIFACTS/guard-cookies.txt"
  rm -f "$GUARD_COOKIES"
  GUARD_LOGIN="$(curl -sS -c "$GUARD_COOKIES" -X POST "$GUARD_BASE/api/auth/login" \
    -H 'content-type: application/json' -d "{\"password\":\"${ADMIN_PASSWORD}\"}" \
    -o /dev/null -w '%{http_code}')"
  # 先写一个键，证明 403 之后配置确实原样保留（0→0 证明力不够）。
  GUARD_SEED_PUT="$(curl -sS -b "$GUARD_COOKIES" -o /dev/null -w '%{http_code}' \
    -X PUT "$GUARD_BASE/api/theme" -H 'content-type: application/json' \
    -d '{"values":{"site_title":"Guard Probe 5lp"}}')"
  ROWS_BEFORE="$(theme_rows)"
  GUARD_401="$(curl -sS -o "$ARTIFACTS/guard-401.json" -w '%{http_code}' \
    -X POST "$GUARD_BASE/api/theme/reset" -H 'content-type: application/json' -d '{}')"
  GUARD_403="$(curl -sS -b "$GUARD_COOKIES" -o "$ARTIFACTS/guard-403.json" -w '%{http_code}' \
    -X POST "$GUARD_BASE/api/theme/reset" -H 'content-type: application/json' \
    -d '{"confirm":true}')"
  ROWS_AFTER="$(theme_rows)"
  if [ "$GUARD_LOGIN" = "204" ] && [ "$GUARD_SEED_PUT" = "200" ] && \
     [ "$GUARD_401" = "401" ] && [ "$GUARD_403" = "403" ] && \
     [ "$(jq -r '.error' "$ARTIFACTS/guard-403.json")" = "reset_disabled" ] && \
     [ "$ROWS_BEFORE" = "$ROWS_AFTER" ] && [ "$ROWS_AFTER" -ge 1 ]; then
    step_pass "1e. reset guard: 401 without session, 403 reset_disabled with session, theme_config unchanged ($ROWS_AFTER rows)"
  else
    step_fail "1e. reset guard (login $GUARD_LOGIN, seeded $GUARD_SEED_PUT, no-session $GUARD_401, guarded $GUARD_403, rows $ROWS_BEFORE→$ROWS_AFTER)"
  fi
else
  step_fail "1e. guarded admin failed to start"
  tail -40 "$ARTIFACTS/admin-guard.log"
fi
kill "$GUARD_PID" 2>/dev/null || true
pkill -P "$GUARD_PID" 2>/dev/null || true
wait "$GUARD_PID" 2>/dev/null || true
GUARD_PID=""
kill_port "$GUARD_PORT"
GUARD_STARTED=0
sleep 0.5

# ---------------------------------------------------------------------------
# 3. Default build + output assertions
# ---------------------------------------------------------------------------
say ""
RESET_STATUS="$(admin_reset_all)"
if [ "$RESET_STATUS" = "200" ]; then
  step_pass "2a. POST /api/theme/reset {} (HTTP 200)"
else
  step_fail "2a. POST /api/theme/reset {} (HTTP $RESET_STATUS)"
fi

if build_blog default "$ADMIN_BASE"; then
  step_pass "2b. BLOG_API_URL=<admin> npm run build -w apps/blog (defaults)"
else
  step_fail "2b. npm run build -w apps/blog (defaults)"
  tail -40 "$ARTIFACTS/blog-build-default.log"
fi

require_free_port "$SITE_PORT" "static site"
say "starting static server for apps/blog/dist on $SITE_BASE ..."
QA_BLOG_PORT="$SITE_PORT" node scripts/qa/serve-dist.mjs apps/blog/dist "$SITE_PORT" \
  >"$ARTIFACTS/site-serve.log" 2>&1 &
SITE_PID=$!
SITE_STARTED=1

if wait_http "$SITE_BASE/"; then
  step_pass "2c. built site serves (scripts/qa/serve-dist.mjs)"
  if run_build_suite default default; then
    step_pass "2d. default theme lands in dist (tests/theme-build.test.mjs)"
  else
    step_fail "2d. default theme build assertions"
    tail -80 "$ARTIFACTS/theme-build-default.log"
  fi
else
  step_fail "2c. static server failed to start"
  tail -20 "$ARTIFACTS/site-serve.log"
  step_fail "2d. default theme build assertions (site unavailable)"
fi

# ---------------------------------------------------------------------------
# 4. Custom theme values -> rebuild -> assertions
# ---------------------------------------------------------------------------
say ""
node -e '
  const fs = require("node:fs")
  const values = JSON.parse(fs.readFileSync("tests/fixtures/theme-custom.json", "utf8"))
  fs.writeFileSync(process.argv[1], JSON.stringify({ values }))
' "$ARTIFACTS/theme-custom-body.json"

PUT_STATUS="$(curl -sS -b "$COOKIES" -X PUT "$ADMIN_BASE/api/theme" \
  -H 'content-type: application/json' \
  --data-binary "@$ARTIFACTS/theme-custom-body.json" \
  -o "$ARTIFACTS/theme-put.json" -w '%{http_code}')"
if [ "$PUT_STATUS" = "200" ]; then
  step_pass "3a. PUT /api/theme with the custom fixture (HTTP 200, $(cat "$ARTIFACTS/theme-put.json"))"
else
  step_fail "3a. PUT /api/theme with the custom fixture (HTTP $PUT_STATUS)"
fi

if [ "$(theme_rows)" != "0" ]; then
  step_pass "3b. theme_config stores the changed keys ($(theme_rows) rows)"
else
  step_fail "3b. theme_config stores the changed keys (got 0 rows)"
fi

if build_blog custom "$ADMIN_BASE"; then
  step_pass "3c. rebuild with the custom theme (exit 0)"
  if run_build_suite custom custom; then
    step_pass "3d. custom theme values land in dist (12 keys + popup/notice/widgets/TOC/views)"
  else
    step_fail "3d. custom theme build assertions"
    tail -100 "$ARTIFACTS/theme-build-custom.log"
  fi
else
  step_fail "3c. rebuild with the custom theme"
  tail -40 "$ARTIFACTS/blog-build-custom.log"
  step_fail "3d. custom theme build assertions (build failed)"
fi

# ---------------------------------------------------------------------------
# 5. Reset -> defaults in the API and the rebuilt site
# ---------------------------------------------------------------------------
say ""
RESET_STATUS="$(admin_reset_all)"
GET_JSON="$(curl -sS "$ADMIN_BASE/api/theme")"
if [ "$RESET_STATUS" = "200" ] && \
   [ "$(printf '%s' "$GET_JSON" | jq -r '.values.site_title')" = "Gas City Blog" ] && \
   [ "$(printf '%s' "$GET_JSON" | jq -r '.updated_at')" = "null" ]; then
  step_pass "4a. reset restores GET /api/theme defaults (updated_at=null)"
else
  step_fail "4a. reset restores GET /api/theme defaults (HTTP $RESET_STATUS)"
fi

if [ "$(theme_rows)" = "0" ]; then
  step_pass "4b. theme_config is emptied by reset (0 rows)"
else
  step_fail "4b. theme_config is emptied by reset ($(theme_rows) rows)"
fi

if build_blog after-reset "$ADMIN_BASE"; then
  step_pass "4c. rebuild after reset (exit 0)"
  if run_build_suite default after-reset; then
    step_pass "4d. dist returns to built-in defaults after reset"
  else
    step_fail "4d. dist default assertions after reset"
    tail -80 "$ARTIFACTS/theme-build-after-reset.log"
  fi
else
  step_fail "4c. rebuild after reset"
  tail -40 "$ARTIFACTS/blog-build-after-reset.log"
  step_fail "4d. dist default assertions after reset (build failed)"
fi

# ---------------------------------------------------------------------------
# 6. /api/theme unavailable (500 and connection reset) -> build must succeed
# ---------------------------------------------------------------------------
for mode in 500 reset; do
  say ""
  require_free_port "$PROXY_PORT" "theme stub"
  say "starting theme stub on $PROXY_BASE (mode: $mode) -> $ADMIN_BASE ..."
  node scripts/qa/theme-stub.mjs "$PROXY_PORT" "$ADMIN_BASE" "$mode" \
    >"$ARTIFACTS/theme-stub-${mode}.log" 2>&1 &
  PROXY_PID=$!
  PROXY_STARTED=1
  if ! wait_http "$PROXY_BASE/api/auth/me" 20; then
    step_fail "5.${mode}a theme stub failed to start"
    kill "$PROXY_PID" 2>/dev/null || true
    PROXY_PID=""
    PROXY_STARTED=0
    continue
  fi

  if build_blog "fallback-${mode}" "$PROXY_BASE"; then
    step_pass "5.${mode}a. build succeeds while /api/theme is unavailable ($mode)"
  else
    step_fail "5.${mode}a. build fails while /api/theme is unavailable ($mode)"
    tail -40 "$ARTIFACTS/blog-build-fallback-${mode}.log"
  fi

  if grep -q "Theme API unavailable" "$ARTIFACTS/blog-build-fallback-${mode}.log"; then
    step_pass "5.${mode}b. build logs the theme fallback warning ($mode)"
  else
    step_fail "5.${mode}b. build did not log a theme fallback warning ($mode)"
  fi

  if run_build_suite default "fallback-${mode}"; then
    step_pass "5.${mode}c. dist uses built-in defaults while the theme API is unavailable ($mode)"
  else
    step_fail "5.${mode}c. dist default assertions for the fallback build ($mode)"
    tail -80 "$ARTIFACTS/theme-build-fallback-${mode}.log"
  fi

  kill "$PROXY_PID" 2>/dev/null || true
  pkill -P "$PROXY_PID" 2>/dev/null || true
  wait "$PROXY_PID" 2>/dev/null || true
  PROXY_PID=""
  kill_port "$PROXY_PORT"
  PROXY_STARTED=0
  sleep 0.5
done

# ---------------------------------------------------------------------------
# 7. Literal dead-port build — content API is part of the same origin
# ---------------------------------------------------------------------------
say ""
if BLOG_API_URL="http://127.0.0.1:9" npm run build -w apps/blog \
    >"$ARTIFACTS/blog-build-dead-port.log" 2>&1; then
  step_pass "6a. build with a dead BLOG_API_URL succeeded (content fallback present)"
else
  step_info "6a. build with a dead BLOG_API_URL fails on the content API (expected: SPEC §5 needs a healthy API; theme-only fallback is covered by 5.x)"
  grep -m1 "Cannot reach the blog API" "$ARTIFACTS/blog-build-dead-port.log" || true
fi

# Leave a coherent default build behind for whoever inspects the tree next.
if build_blog final "$ADMIN_BASE"; then
  step_pass "6b. final default build (exit 0)"
else
  step_fail "6b. final default build"
fi

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
say ""
say "== summary (full logs in $ARTIFACTS/) =="
cat "$RESULT_FILE"

if [ "$FAIL" -eq 0 ]; then
  say ""
  say "THEME GATE: PASS"
else
  say ""
  say "THEME GATE: FAIL — see $ARTIFACTS/*.log"
fi
exit "$FAIL"
