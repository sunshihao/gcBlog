#!/usr/bin/env bash
# 全站备份：SQLite 在线快照 + uploads + 主题/设置/分类/媒体/导出 JSON + MANIFEST。
# 用法：bash scripts/backup-all.sh [目标目录]
# 默认：backups/backup-YYYYMMDD-HHMM/
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="$ROOT/apps/admin/data"
DEST="${1:-$ROOT/backups/backup-$(date +%Y%m%d-%H%M)}"
API="${BLOG_API_URL:-http://127.0.0.1:3000}"
PASS="${ADMIN_PASSWORD:-admin}"

mkdir -p "$DEST"
COOKIES="$(mktemp)"
trap 'rm -f "$COOKIES"' EXIT

# 1) 数据库在线快照（WAL 模式下必须用 .backup）
sqlite3 "$DATA/blog.db" ".backup '$DEST/blog.db'"
echo "[backup] db → $DEST/blog.db"

# 2) 图片原件
rsync -a "$DATA/uploads/" "$DEST/uploads/"
echo "[backup] uploads → $DEST/uploads/ ($(ls "$DEST/uploads" | wc -l | tr -d ' ') 个文件)"

# 3) API 侧配置（需要登录）
if curl -fsS -m 10 -c "$COOKIES" -X POST "$API/api/auth/login" \
     -H 'Content-Type: application/json' -H "Origin: $API" \
     -d "{\"password\":\"$PASS\"}" -o /dev/null; then
  for pair in "theme:/api/theme" "settings:/api/settings" "export:/api/export" \
              "categories:/api/categories" "tags:/api/tags" "media:/api/media" \
              "guestbook:/api/guestbook"; do
    name="${pair%%:*}"; path="${pair#*:}"
    if curl -fsS -m 20 -b "$COOKIES" "$API$path" -o "$DEST/$name.json"; then
      echo "[backup] $name.json ($(wc -c < "$DEST/$name.json" | tr -d ' ') bytes)"
    else
      echo "[backup] $name 导出失败（跳过）"
    fi
  done
else
  echo "[backup] 无法登录 $API，只备份了库与图片"
fi

# 4) 清单
{
  echo "# 备份清单"
  echo
  echo "- 时间：$(date '+%Y-%m-%d %H:%M:%S %z')"
  echo "- 来源：$ROOT"
  echo "- 库：blog.db（$(du -h "$DEST/blog.db" | cut -f1)）"
  echo "- 图片：uploads/（$(ls "$DEST/uploads" | wc -l | tr -d ' ') 个，$(du -sh "$DEST/uploads" | cut -f1)）"
  echo
  echo '| 文件 | 大小 | 条数 |'
  echo '| --- | --- | --- |'
  for f in "$DEST"/*.json; do
    [ -f "$f" ] || continue
    n=$(python3 - "$f" <<'PY'
import json, sys
try:
    d = json.load(open(sys.argv[1]))
except Exception:
    print('-'); raise SystemExit
if isinstance(d, dict):
    for key in ('items', 'rows', 'posts'):
        if isinstance(d.get(key), list):
            print(len(d[key])); raise SystemExit
    v = d.get('values')
    if isinstance(v, dict):
        print(f"{len(v)} 键"); raise SystemExit
    print(len(d))
else:
    print(len(d) if isinstance(d, list) else '-')
PY
)
    echo "| $(basename "$f") | $(du -h "$f" | cut -f1) | $n |"
  done
  echo
  echo "## 恢复方法"
  echo
  echo '```bash'
  echo "# 停服务后："
  echo "cp '$DEST/blog.db' apps/admin/data/blog.db && rm -f apps/admin/data/blog.db-wal apps/admin/data/blog.db-shm"
  echo "rsync -a '$DEST/uploads/' apps/admin/data/uploads/"
  echo "# 主题单独恢复："
  echo "python3 -c \"import json;d=json.load(open('$DEST/theme.json'));json.dump({'values':d['values']},open('/tmp/t.json','w'),ensure_ascii=False)\""
  echo "curl -b cookies -X PUT $API/api/theme -H 'Content-Type: application/json' -d @/tmp/t.json"
  echo '```'
} > "$DEST/MANIFEST.md"

echo "[backup] 完成 → $DEST"
du -sh "$DEST"
