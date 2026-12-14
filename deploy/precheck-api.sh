#!/usr/bin/env bash
# 博客构建前置检查：确认 admin API 已经是「带 views 的新版」。
#
# 为什么需要这个（2026-12-11）：
#   列表页的「N 阅读」来自 GET /api/posts 的 views 字段。这个字段是
#   admin 侧新加的，如果**代码更新了但 admin 没重启**，跑的还是旧进程，
#   摘要里没有 views → 博客构建出来的所有卡片都显示 0 阅读。
#
#   这个错误很隐蔽：构建成功、exit 0、日志干净，只有上线后才发现
#   阅读数全是 0。所以宁可在这里失败，也不要静默产出错误页面。
#
# 用法：
#   bash deploy/precheck-api.sh            # 默认查 http://127.0.0.1:3000
#   BLOG_API_URL=http://host:3000 bash deploy/precheck-api.sh
#
# 退出码：0 = 可以构建；1 = 不要构建（健康检查失败）
set -euo pipefail

API="${BLOG_API_URL:-http://127.0.0.1:3000}"
API="${API%/}"

fail() {
  echo "[precheck] ✗ $1" >&2
  exit 1
}

# 1) admin 活着吗
if ! curl -sf -m 8 -o /dev/null "$API/api/theme"; then
  fail "admin 未响应：$API/api/theme（先启动 admin 再构建）
        正确顺序：build admin → 重启 admin → build blog"
fi

# 2) 摘要接口是否带 views 字段
BODY="$(curl -sf -m 10 "$API/api/posts?page=1&limit=1" 2>/dev/null)" || \
  fail "摘要接口请求失败：$API/api/posts"

# 没有文章时无法判断字段（新库/空站），放行
COUNT="$(printf '%s' "$BODY" | python3 -c "
import json,sys
try:
    d=json.load(sys.stdin)
except Exception:
    print('parse-error'); raise SystemExit
print(len(d.get('items') or []))
" 2>/dev/null || echo 'parse-error')"

if [[ "$COUNT" == 'parse-error' ]]; then
  fail "摘要接口返回的不是合法 JSON：$API/api/posts"
fi

if [[ "$COUNT" == '0' ]]; then
  echo "[precheck] ○ 站点暂无文章，跳过 views 字段检查"
  exit 0
fi

HAS_VIEWS="$(printf '%s' "$BODY" | python3 -c "
import json,sys
d=json.load(sys.stdin)
item=(d.get('items') or [{}])[0]
print('yes' if 'views' in item else 'no')
" 2>/dev/null || echo 'no')"

if [[ "$HAS_VIEWS" != 'yes' ]]; then
  fail "摘要接口没有 views 字段 —— 说明运行中的 admin 还是旧代码。
        处理：npm run build -w apps/admin && 重启 admin，再回来构建博客。
        否则所有卡片会显示 0 阅读。"
fi

echo "[precheck] ✓ admin 就绪，摘要带 views 字段"
