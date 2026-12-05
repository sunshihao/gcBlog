#!/usr/bin/env bash
# 内容变更才重建静态站。由 gcblog-rebuild.timer 每 5 分钟调用。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB="$ROOT/apps/admin/data/blog.db"
OUT="$ROOT/apps/blog/dist/index.html"
MARK="$ROOT/apps/blog/dist/.last-build"

BLOG_API_URL="${BLOG_API_URL:-http://127.0.0.1:3000}"
: "${PUBLIC_API_URL:?PUBLIC_API_URL 必须设置（浏览器访问 API 的公开地址）}"
: "${SITE_URL:?SITE_URL 必须设置（站点公开地址）}"

if [[ ! -f "$OUT" ]]; then
  echo "[rebuild] 首次构建"
elif [[ ! -f "$DB" ]]; then
  echo "[rebuild] 找不到数据库 $DB，跳过"
  exit 0
elif [[ "$DB" -ot "$OUT" ]]; then
  echo "[rebuild] 内容未变更，跳过"
  exit 0
fi

echo "[rebuild] $(date '+%F %T') 检测到内容变更，开始构建"
cd "$ROOT"
BLOG_API_URL="$BLOG_API_URL" PUBLIC_API_URL="$PUBLIC_API_URL" SITE_URL="$SITE_URL" \
  npm run build -w apps/blog
touch "$OUT"
echo "[rebuild] 完成"
