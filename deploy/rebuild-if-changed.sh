#!/usr/bin/env bash
# 内容变更才重建静态站。由 gcblog-rebuild.timer 每 5 分钟调用。
#
# 2026-12-10 重写：原来比较 blog.db 与 dist/index.html 的 mtime，在 WAL 模式下
# 根本不成立 —— 写入先进 blog.db-wal，主库 mtime 可能几天不变，脚本永远判定
# 「内容未变更」，新发布的文章永远不上线，必须手动重启/重建。
#
# 现在改成「内容指纹」：把影响静态输出的表做一次 SQL 摘要（行数 + 最大
# updated_at + 内容长度），与上次构建记录的指纹比较。与文件 mtime、时区、
# 时钟精度都无关，同秒内多次写入也能区分。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB="$ROOT/apps/admin/data/blog.db"
OUT="$ROOT/apps/blog/dist/index.html"
STAMP="$ROOT/apps/blog/dist/.last-build"

BLOG_API_URL="${BLOG_API_URL:-http://127.0.0.1:3000}"
: "${PUBLIC_API_URL:?PUBLIC_API_URL 必须设置（浏览器访问 API 的公开地址）}"
: "${SITE_URL:?SITE_URL 必须设置（站点公开地址）}"

# 完整正文接口已要求构建令牌；systemd 的 .env.blog 没配时，回落到 .env.admin
# 里的同一份 GC_BUILD_TOKEN，避免定时重建拿到 403 产出空站。
if [[ -z "${GC_BUILD_TOKEN:-}" && -f "$ROOT/.env.admin" ]]; then
  _token_line="$(grep -E '^GC_BUILD_TOKEN=' "$ROOT/.env.admin" | tail -n 1 || true)"
  if [[ -n "$_token_line" ]]; then
    GC_BUILD_TOKEN="${_token_line#*=}"
    export GC_BUILD_TOKEN
  fi
fi

if [[ ! -f "$DB" ]]; then
  echo "[rebuild] 找不到数据库 ${DB}，跳过"
  exit 0
fi

# 指纹：覆盖所有写进静态站的表。任一表不存在就让整段失败 → 跳过本轮，
# 不会误判成「有变化」而反复重建。
# 实测列名（2026-12-10）：settings 只有 key/value（无 updated_at），
# 主题在 theme_config(key,value,updated_at)，标签/分类是 tags/categories + post_tags。
fingerprint() {
  sqlite3 "$DB" <<'SQL'
SELECT 'posts',       COUNT(*), IFNULL(MAX(updated_at),''), IFNULL(SUM(LENGTH(content_md)),0) FROM posts;
SELECT 'settings',    COUNT(*), '',                          IFNULL(SUM(LENGTH(value)),0)     FROM settings;
SELECT 'theme',       COUNT(*), IFNULL(MAX(updated_at),''), IFNULL(SUM(LENGTH(value)),0)     FROM theme_config;
SELECT 'categories',  COUNT(*), '',                          IFNULL(SUM(LENGTH(name)),0)      FROM categories;
SELECT 'tags',        COUNT(*), '',                          IFNULL(SUM(LENGTH(name)),0)      FROM tags;
SELECT 'post_tags',   COUNT(*), '',                          ''                               FROM post_tags;
SELECT 'friend_links',COUNT(*), '',                          IFNULL(SUM(LENGTH(name)),0)      FROM friend_links;
SELECT 'media',       COUNT(*), '',                          IFNULL(SUM(LENGTH(url)),0)       FROM media;
SQL
}

CURRENT="$(fingerprint 2>/dev/null || true)"
if [[ -z "$CURRENT" ]]; then
  echo "[rebuild] 无法读取数据库指纹，跳过本轮"
  exit 0
fi
CURRENT_HASH="$(printf '%s' "$CURRENT" | shasum -a 256 | cut -c1-16)"

if [[ ! -f "$OUT" ]]; then
  echo "[rebuild] 首次构建（指纹 ${CURRENT_HASH}）"
elif [[ -f "$STAMP" && "$(cat "$STAMP" 2>/dev/null)" == "$CURRENT_HASH" ]]; then
  echo "[rebuild] 内容未变更（指纹 ${CURRENT_HASH}），跳过"
  exit 0
else
  echo "[rebuild] 检测到内容变更（指纹 ${CURRENT_HASH}）"
fi

# 构建前先确认 admin 是带 views 的新版（2026-12-11）。
# 否则会把「阅读数全是 0」烘焙进静态页，而且构建照样 exit 0，很难发现。
if ! BLOG_API_URL="$BLOG_API_URL" bash "$ROOT/deploy/precheck-api.sh"; then
  # 用非零退出，让 systemd 的 failed 状态把问题暴露出来；
  # 若这里 exit 0，定时器会当作「无需重建」，故障会被静默吞掉。
  echo "[rebuild] 前置检查未通过，本轮跳过（不产出错误页面）" >&2
  exit 1
fi

echo "[rebuild] $(date '+%F %T') 开始构建"
cd "$ROOT"
BLOG_API_URL="$BLOG_API_URL" PUBLIC_API_URL="$PUBLIC_API_URL" SITE_URL="$SITE_URL" \
  npm run build -w apps/blog
printf '%s' "$CURRENT_HASH" > "$STAMP"
echo "[rebuild] 完成（指纹 ${CURRENT_HASH}）"
