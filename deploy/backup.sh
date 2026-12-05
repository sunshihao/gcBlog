#!/usr/bin/env bash
# 备份：SQLite 在线快照 + uploads + 主题配置。保留 14 天。
# cron: 20 3 * * * /srv/gcblog/deploy/backup.sh >> /var/log/gcblog-backup.log 2>&1
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="$ROOT/apps/admin/data"
DEST="${BACKUP_DIR:-$ROOT/backups}"
KEEP="${BACKUP_KEEP:-14}"
STAMP="$(date +%F)"
API="${BLOG_API_URL:-http://127.0.0.1:3000}"

mkdir -p "$DEST"

# 1) 数据库：必须用 .backup，WAL 下直接 cp 会拿到不一致快照
sqlite3 "$DATA/blog.db" ".backup '$DEST/blog-$STAMP.db'"
echo "[backup] db → $DEST/blog-$STAMP.db ($(du -h "$DEST/blog-$STAMP.db" | cut -f1))"

# 2) 图片原件（增量）
rsync -a --delete "$DATA/uploads/" "$DEST/uploads-$STAMP/" 2>/dev/null || \
  rsync -a "$DATA/uploads/" "$DEST/uploads-$STAMP/"
echo "[backup] uploads → $DEST/uploads-$STAMP/"

# 3) 主题配置（改主题后不跑备份也不至于丢；见 2026-12-04 事故）
curl -fsS -m 10 "$API/api/theme" > "$DEST/theme-$STAMP.json" || echo "[backup] theme 导出失败（admin 未运行？）"

# 4) 清理
find "$DEST" -maxdepth 1 -name 'blog-*.db' -mtime +"$KEEP" -delete
find "$DEST" -maxdepth 1 -name 'theme-*.json' -mtime +"$KEEP" -delete
find "$DEST" -maxdepth 1 -name 'uploads-*' -type d -mtime +"$KEEP" -exec rm -rf {} +

echo "[backup] 完成；当前保留 $(ls "$DEST"/blog-*.db 2>/dev/null | wc -l | tr -d ' ') 份"
