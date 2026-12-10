#!/usr/bin/env bash
# GoatCounter 部署脚本（在目标服务器上以 root 或 sudo 运行）
#
# 用法：
#   sudo bash deploy/goatcounter-install.sh blog.example.com you@example.com
#
# 做完的事：
#   1) 下载官方 linux-amd64 二进制到 /usr/local/bin
#   2) 建 /srv/goatcounter 与独立的系统用户 gcstats
#   3) 生成 systemd 单元（listen 127.0.0.1:8081，不占公网端口）
#   4) 建 site（输出需要手填的计数端点）
#   5) 打印 nginx 需要加的 location 片段
#
# 幂等：重复运行不会重复建用户/站点，只会更新二进制。
set -euo pipefail

DOMAIN="${1:?用法: $0 <域名> <邮箱>}"
EMAIL="${2:?用法: $0 <域名> <邮箱>}"
GC_VERSION="${GC_VERSION:-v2.7.0}"
PREFIX="/usr/local/bin/goatcounter"
DATA="/srv/goatcounter"
USER_NAME="gcstats"
PORT="${GC_PORT:-8081}"

[[ $EUID -eq 0 ]] || { echo "需要 root（用 sudo 跑）"; exit 1; }

echo "== 1/5 下载 GoatCounter ${GC_VERSION}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -fsSL -o "${TMP}/gc.gz" \
  "https://github.com/arp242/goatcounter/releases/download/${GC_VERSION}/goatcounter-${GC_VERSION}-linux-amd64.gz"
gunzip -f "${TMP}/gc.gz"
install -m 0755 "${TMP}/gc" "$PREFIX"
echo "   安装到 ${PREFIX} — $("$PREFIX" version)"

echo "== 2/5 建用户与目录"
id -u "$USER_NAME" >/dev/null 2>&1 || useradd --system --home "$DATA" --shell /usr/sbin/nologin "$USER_NAME"
mkdir -p "$DATA"
chown -R "${USER_NAME}:${USER_NAME}" "$DATA"

echo "== 3/5 写 systemd 单元"
cat > /etc/systemd/system/goatcounter.service <<UNIT
[Unit]
Description=GoatCounter analytics
After=network.target

[Service]
Type=simple
User=${USER_NAME}
Group=${USER_NAME}
WorkingDirectory=${DATA}
ExecStart=${PREFIX} serve -listen 127.0.0.1:${PORT} -tls off -db ${DATA}/goatcounter.sqlite3
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=${DATA}

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now goatcounter

echo "== 4/5 建站点（若已存在会报错，可忽略）"
sleep 2
sudo -u "$USER_NAME" "$PREFIX" db create site \
  -db "${DATA}/goatcounter.sqlite3" \
  -vhost "$DOMAIN" \
  -user.email "$EMAIL" \
  2>&1 | sed 's/^/   /' || echo "   （站点可能已存在，跳过）"

echo "== 5/5 完成。检查状态："
systemctl --no-pager --lines=0 status goatcounter || true

cat <<NGINX

--------------------------------------------------------------
把下面这段加进 nginx 的 server 块（blog.example.com），然后
nginx -t && systemctl reload nginx：

    # GoatCounter 计数端点（浏览器直连，必须走公网）
    location = /count {
        proxy_pass http://127.0.0.1:${PORT}/count;
        proxy_set_header Host              \$host;
        proxy_set_header X-Real-IP         \$remote_addr;
        proxy_set_header X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
    location = /count.js {
        proxy_pass http://127.0.0.1:${PORT}/count.js;
    }
    # 统计后台（建议加 HTTP 基本认证或用内网访问）
    location /stats/ {
        proxy_pass http://127.0.0.1:${PORT}/;
        proxy_set_header Host              \$host;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }

然后在管理端「主题 → 自定义代码 → 额外 head HTML」填：

<script data-goatcounter="https://${DOMAIN}/count"
        async src="https://${DOMAIN}/count.js"></script>

验证：
    curl -sI https://${DOMAIN}/count.js | head -1     # 期望 200
    curl -s  https://${DOMAIN}/stats/ | head -5       # 后台登录页
--------------------------------------------------------------
NGINX
