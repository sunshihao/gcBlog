#!/usr/bin/env bash
# Repository hygiene gate — docs/SPEC.md §8 item 6.
# Checks only *tracked* content plus a secret-pattern triage of the tree.
# Usage: bash scripts/qa/hygiene.sh [--strict]
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

FAIL=0
say() { printf '%s\n' "$*"; }
pass() { say "PASS  $1"; }
fail() { say "FAIL  $1"; FAIL=1; }

tracked_hits() {
  # $1 = EXTENDED REGEX; prints matching tracked files (empty when clean).
  git ls-files | grep -E "$1" || true
}

check_no_tracked() {
  local label="$1" pattern="$2"
  local hits
  hits="$(tracked_hits "$pattern")"
  if [ -z "$hits" ]; then
    pass "$label"
  else
    fail "$label"
    printf '%s\n' "$hits" | sed 's/^/        /'
  fi
}

say "== repository hygiene (tracked files) =="
check_no_tracked "no node_modules/ tracked" '(^|/)node_modules/'
check_no_tracked "no SQLite database files tracked" '\.(db|db-wal|db-shm|sqlite|sqlite3)$'
check_no_tracked "no uploads/data directory tracked" '^apps/admin/data/'
check_no_tracked "no build output (dist/, .astro/) tracked" '(^|/)(dist|\.astro)/'
check_no_tracked "no bare .env file tracked" '(^|/)\.env$'

# .env.example is allowed by the line above; double-check no other .env slipped in.
ENV_HITS="$(git ls-files | grep -E '(^|/)\.env($|\.)' | grep -v '^\.env\.example$' || true)"
if [ -z "$ENV_HITS" ]; then
  pass "only .env.example is tracked as an env file"
else
  fail "unexpected env files tracked"
  printf '%s\n' "$ENV_HITS" | sed 's/^/        /'
fi

say ""
say "== secret triage =="

# High-signal patterns: a key/token assignment with a long literal value.
SECRET_PATTERN='(api[_-]?key|client[_-]?secret|access[_-]?token|private[_-]?key|BEGIN [A-Z ]*PRIVATE KEY)[[:space:]]*[:=][[:space:]]*["'"'"'][A-Za-z0-9_./+=-]{16,}'
SECRET_HITS="$(git grep -nIE "$SECRET_PATTERN" -- ':!*.md' ':!package-lock.json' ':!.env.example' 2>/dev/null || true)"
if [ -z "$SECRET_HITS" ]; then
  pass "no hardcoded long-lived keys/tokens found"
else
  fail "possible hardcoded secret(s) found"
  printf '%s\n' "$SECRET_HITS" | sed 's/^/        /'
fi

# Broad keyword sweep: informational, for human triage in the QA report.
KEYWORD_HITS="$(git grep -nIiE 'password|secret|token' -- ':!*.md' ':!package-lock.json' 2>/dev/null || true)"
KEYWORD_COUNT="$(printf '%s' "$KEYWORD_HITS" | grep -c . || true)"
say "INFO  broad keyword sweep (password|secret|token) matched $KEYWORD_COUNT line(s) — triaged manually:"
printf '%s\n' "$KEYWORD_HITS" | sed 's/^/        /' | head -40

say ""
say "== untracked, non-ignored files (informational) =="
UNTRACKED="$(git ls-files --others --exclude-standard)"
if [ -z "$UNTRACKED" ]; then
  pass "working tree has no untracked, non-ignored files"
else
  say "INFO  untracked files (not committed, not ignored):"
  printf '%s\n' "$UNTRACKED" | sed 's/^/        /' | head -20
fi

say ""
if [ "$FAIL" -eq 0 ]; then
  say "HYGIENE: PASS"
else
  say "HYGIENE: FAIL"
fi
exit "$FAIL"
