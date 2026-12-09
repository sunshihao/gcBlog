#!/usr/bin/env bash
# 验收：导出三档 + 友链（本轮 blog-1tnx / blog-id76）
# 由我把关，不看 agent 自述，只认命令输出。
set -u
API=http://127.0.0.1:3000
BLOG=http://127.0.0.1:4321
CJ=/tmp/verify-cookies.txt
PASS=0; FAIL=0
ok(){ echo "  PASS  $1"; PASS=$((PASS+1)); }
no(){ echo "  FAIL  $1"; FAIL=$((FAIL+1)); }

echo "== 1. 迁移 =="
if sqlite3 apps/admin/data/blog.db ".schema friend_links" 2>/dev/null | grep -q "CREATE TABLE"; then
  ok "friend_links 表存在"
  sqlite3 apps/admin/data/blog.db ".schema friend_links" | grep -q "idx_friend_links_order" \
    && ok "索引存在" || no "缺索引 idx_friend_links_order"
else
  no "friend_links 表不存在"
fi

echo "== 2. 登录 =="
CODE=$(curl -s -c $CJ -o /dev/null -w '%{http_code}' -X POST $API/api/auth/login \
  -H 'Content-Type: application/json' -d '{"password":"admin"}')
[ "$CODE" = "204" ] && ok "登录 204" || no "登录 $CODE"

echo "== 3. 友链 CRUD =="
RESP=$(curl -s -b $CJ -X POST $API/api/friend-links -H 'Content-Type: application/json' \
  -H "Origin: $API" -d '{"name":"验收友链","url":"https://example.com","description":"验收用"}')
ID=$(echo "$RESP" | python3 -c 'import json,sys
try:
    d=json.load(sys.stdin)
    print((d.get("item") or d).get("id",""))
except Exception: print("")' 2>/dev/null)
[ -n "$ID" ] && ok "新建成功 id=$ID" || no "新建失败: $(echo $RESP | head -c 160)"

if [ -n "$ID" ]; then
  curl -s $API/api/friend-links | grep -q "验收友链" && ok "公开列表可见" || no "公开列表不可见"
  curl -s -b $CJ -X PATCH $API/api/friend-links/$ID -H 'Content-Type: application/json' \
    -H "Origin: $API" -d '{"visible":false}' -o /dev/null
  curl -s $API/api/friend-links | grep -q "验收友链" \
    && no "隐藏后仍出现在公开列表" || ok "隐藏后公开列表移除"
  curl -s -b $CJ "$API/api/friend-links?all=1" | grep -q "验收友链" \
    && ok "?all=1 仍能看到隐藏项" || no "?all=1 看不到隐藏项"
  # 收尾：删掉测试数据，别污染真实友链
  curl -s -b $CJ -X DELETE "$API/api/friend-links/$ID" -o /dev/null
fi

echo "== 4. 未登录写 → 401 =="
CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST $API/api/friend-links \
  -H 'Content-Type: application/json' -d '{"name":"x","url":"/y"}')
[ "$CODE" = "401" ] && ok "未登录 401" || no "未登录返回 $CODE（期望 401）"

echo "== 5. 校验分支 =="
CODE=$(curl -s -b $CJ -o /dev/null -w '%{http_code}' -X POST $API/api/friend-links \
  -H 'Content-Type: application/json' -H "Origin: $API" -d '{"name":"","url":"https://a.b"}')
[ "$CODE" = "400" ] && ok "空 name → 400" || no "空 name → $CODE"
CODE=$(curl -s -b $CJ -o /dev/null -w '%{http_code}' -X POST $API/api/friend-links \
  -H 'Content-Type: application/json' -H "Origin: $API" -d '{"name":"x","url":"javascript:alert(1)"}')
[ "$CODE" = "400" ] && ok "javascript: url → 400" || no "javascript: url → $CODE"

echo "== 6. 三档导出 =="
M=$(curl -s -b $CJ "$API/api/export" | python3 -c 'import json,sys
d=json.load(sys.stdin); m=d["media"]
print(m.get("mode"), len(m.get("files",[])), len(m.get("omitted",[])))' 2>/dev/null)
echo "  manifest: $M"
echo "$M" | grep -q "^manifest 0 " && ok "manifest 档：0 个内联" || no "manifest 档形状不对"

I=$(curl -s -b $CJ "$API/api/export?include=media" | python3 -c 'import json,sys
d=json.load(sys.stdin); m=d["media"]
print(m.get("mode"), len(m.get("files",[])), len(m.get("omitted",[])), m.get("limit_bytes"))' 2>/dev/null)
echo "  inline:   $I"
echo "$I" | grep -q "^inline" && ok "inline 档 mode=inline" || no "inline 档 mode 不对"

curl -s -b $CJ "$API/api/export?mode=archive" -o /tmp/verify-e.tar.gz -w '  archive: %{size_download}B %{content_type}\n' > /tmp/v-a.txt
cat /tmp/v-a.txt
if tar -tzf /tmp/verify-e.tar.gz >/tmp/v-list.txt 2>/dev/null; then
  ok "archive 是合法 tar.gz"
  grep -q "^manifest.json$" /tmp/v-list.txt && ok "含 manifest.json" || no "缺 manifest.json"
  grep -q "^files/" /tmp/v-list.txt && ok "含 files/（$(grep -c '^files/' /tmp/v-list.txt) 个）" || no "缺 files/"
else
  no "archive 不是合法 tar.gz"
fi

echo "== 7. 归档导入 =="
curl -s -b $CJ -X POST "$API/api/import?confirm=1" -H 'Content-Type: application/gzip' \
  -H "Origin: $API" --data-binary @/tmp/verify-e.tar.gz -o /tmp/v-imp.json -w '  status=%{http_code}\n'
head -c 200 /tmp/v-imp.json; echo
python3 -c 'import json;d=json.load(open("/tmp/v-imp.json"));print("  keys:",list(d)[:6])' 2>/dev/null \
  && ok "归档导入返回 JSON" || no "归档导入失败"

echo "== 8. blog 友链页 =="
if [ -f apps/blog/dist/friends/index.html ]; then
  N=$(grep -o 'friend-card' apps/blog/dist/friends/index.html | wc -l | tr -d ' ')
  [ "$N" -gt 0 ] && ok "构建产物含 $N 个 friend-card" || no "产物无 friend-card"
  grep -q '暂无友链数据' apps/blog/dist/friends/index.html && echo "  (仍显示空状态文案)"
else
  no "dist/friends/index.html 不存在"
fi

echo "== 9. 媒体完整性没退步 =="
node scripts/qa/check-media.mjs >/dev/null 2>&1 && ok "check-media exit 0" || no "check-media 报警"

echo
echo "==== 合计 PASS=$PASS FAIL=$FAIL ===="
[ "$FAIL" -eq 0 ] || exit 1
