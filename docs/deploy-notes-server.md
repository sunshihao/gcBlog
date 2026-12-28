# 服务器部署与运维记录（gcBlog 线上实例）

> 记录对象：`https://dhc.ink`（gcBlog）在生产服务器上的实际部署方式、做过的调整、踩过的坑。
> 目的：换机器 / 重建环境时照着这篇走，不用再重复排查。
> 最后更新：2026-12-10

---

## 0. 变更摘要（2026-12-10 首次上线）

### 服务器层改动（不入库，换机器需重做）

| # | 类别 | 改动 | 位置 | 目的 |
|---|---|---|---|---|
| 1 | 依赖 | `npm install` + `install-scripts approve better-sqlite3 / esbuild` + `npm rebuild` | `/root/gcBlog` | npm 11 默认跳过原生模块编译，不补就起不来 |
| 2 | 配置 | 新建 `.env.admin`（口令 / `ADMIN_PORT=3000` / `UPLOAD_DIR` / `BLOG_API_URL`） | `/root/gcBlog/.env.admin` | 配置与密钥外置，权限 600 |
| 3 | 配置 | `SITE_URL` 由 `http://60.205.2.102:8090` 改为 **`https://dhc.ink`** | 同上 | canonical / OG / RSS / sitemap 指向真实域名 |
| 4 | 配置 | 新增 **`PUBLIC_API_URL=https://dhc.ink`** | 同上 | 浏览器侧 API 与图片地址，避免烘焙 `127.0.0.1` |
| 5 | 配置 | 新增 **`ALLOWED_ORIGINS=https://dhc.ink,http://dhc.ink`** | 同上 | 通过 CSRF 来源白名单，否则写操作全 403 |
| 6 | 配置 | 新增 **`BLOG_REPO_ROOT=/root/gcBlog`** | 同上 | 让「重建博客」按钮能找到仓库根 |
| 7 | 服务 | 新建 `gcblog-admin.service`（node 绝对路径 / EnvironmentFile / PATH / Restart=always） | `/etc/systemd/system/` | API + 管理端常驻，开机自启 |
| 8 | 服务 | 新建 `gcblog-web.service`（运行 `deploy/serve.js`） | 同上 | 8090 前台 + 8091 管理端反代常驻 |
| 9 | 反代 | 新建 `deploy/serve.js`（零依赖；8090 静态 + `/api`、`/uploads` 反代；8091 整站反代） | `/root/gcBlog/deploy/serve.js` | 复用旧端口，不装 nginx，省约 20 MB |
| 10 | 反代 | **保留原始 `Host` 头**（不再改写为 `127.0.0.1:3000`） | 同上 | 修 403 forbidden（CSRF origin 对不上） |
| 11 | 防火墙 | `ufw allow 8090/tcp`、`8091/tcp` | ufw | ufw 默认 `INPUT DROP`，只开安全组无效 |
| 12 | 构建 | 先 `build admin`（客户端 780.9 KB）再 `build blog`（93 页） | — | 顺序反了会白屏 / 静态站取不到数 |
| 13 | 数据 | 导入导出包（**merge 模式**）：46 篇 / 20 标签 / 18 分类 / 121 媒体 | `apps/admin/data/` | 迁移旧站内容 |
| 14 | 备份 | `data-backup-20261210-142131.db` + 自动 `pre-import-*.db` | 同上 | 导入前后可回滚 |
| 15 | git | 本仓库设 `http.version=HTTP/1.1`、`http.postBuffer=500MB` | `.git/config` | 解决 GnuTLS 断连导致的 pull/push 失败 |
| 16 | 文档 | 新增本文件（13 节，含 7 条排障对照） | 仓库 | 换机器照着走 |

### 代码层改动（已提交 GitHub）

| 提交 | 内容 |
|---|---|
| `4072d9e` | 修双栏 CSS 层叠冲突：55 处 `:root` → `:root:root`，左右侧栏不再重叠 |
| `9afe4d7` | 提交 `deploy/serve.js` + 本部署文档 |
| `6bcb22b` | 文档补充「改 `.env.admin` 后必须重启 admin」 |

### 首日踩到并修掉的 4 个坑

1. 反代改写 `Host` → 登录 / 点赞 / 留言全部 **403 forbidden**
2. 只 build blog 没 build admin → 管理端 **200 但白屏**（`/assets/app.js` 404）
3. `PUBLIC_API_URL` 缺失 → 静态页里 700 处 `127.0.0.1:3000`，图片与交互全坏
4. 改完 env **未重启 admin** → 点「重建博客」又把 `127.0.0.1` 写回产物

## 1. 运行环境

| 项 | 值 |
|---|---|
| 主机 | 阿里云 ECS（公网 `60.205.2.102`，内网 `172.28.87.196`） |
| 系统 | Ubuntu 26.04，2 核 / 1.7 GB 内存 / 40 GB 磁盘 |
| Node | v26.7.0，路径 `/root/.hermes/tools/node-26.7.0-linux-x64/bin/node` |
| npm | 11.19.0（**注意：会静默跳过 install script，见 §3**） |
| 代码目录 | `/root/gcBlog` |
| 对外域名 | `https://dhc.ink`（前面有一层反向代理，回源到本机 8090） |

> 本机内存只有 1.7 GB，Halo（Java，约 620 MB）与 gcBlog 不要同时常驻。

---

## 2. 端口与进程总览

| 端口 | 用途 | 进程 |
|---|---|---|
| 80 | 企业微信回调 | `wecom-callback`（systemd，与博客无关） |
| **3000** | admin（JSON API + 管理端），**仅监听 127.0.0.1** | `gcblog-admin.service` |
| **8090** | 博客前台（静态 dist + `/api`、`/uploads` 反代） | `gcblog-web.service` |
| **8091** | 管理端入口（整站反代到 3000） | `gcblog-web.service` |
| 22 | SSH | sshd |
| 8090/8091 | 需在 **ufw** 与 **阿里云安全组** 同时放行 | — |

服务清单：

```bash
systemctl status gcblog-admin gcblog-web
```

两个单元都是 `Restart=always` + `enable`（开机自启）。

---

## 3. 首次部署步骤（按顺序，勿跳）

```bash
# 1) 拉代码
git clone https://github.com/sunshihao/gcBlog.git /root/gcBlog
cd /root/gcBlog

# 2) 装依赖——npm 11 会跳过原生模块的 install script！
npm install --no-audit --no-fund
npm install-scripts ls          # 若列出 better-sqlite3 / esbuild，必须批准
npm install-scripts approve better-sqlite3
npm install-scripts approve esbuild
npm rebuild better-sqlite3 esbuild

# 3) 验证原生模块真的能跑（别信 "added N packages"）
node -e "const D=require('better-sqlite3');new D(':memory:').exec('create table t(a)');console.log('OK')"

# 4) 写环境变量（见 §4），建库
set -a; . ./.env.admin; set +a
npm run seed -w apps/admin

# 5) 先起 API，再构建静态站（顺序错了会得到一堆空页面且不报错）
systemctl enable --now gcblog-admin
npm run build -w apps/admin      # 必须！否则管理端白屏（见 §10-3）
npm run build -w apps/blog

# 6) 起反代
systemctl enable --now gcblog-web

# 7) 放行端口
ufw allow 8090/tcp && ufw allow 8091/tcp
```

编译原生模块需要 `gcc g++ make`（本机已装）。

---

## 4. 环境变量（`.env.admin`）

文件位置：`/root/gcBlog/.env.admin`，权限 `600`，**不入库**（`.gitignore` 里 `.env` 只匹配根目录那份，这份要手动保证不提交）。

```ini
# admin
ADMIN_PASSWORD=<管理端口令>
ADMIN_PORT=3000
UPLOAD_DIR=/root/gcBlog/apps/admin/data/uploads

# 构建期：静态站去哪里取数（服务端，走回环）
BLOG_API_URL=http://127.0.0.1:3000

# 构建期全文接口令牌：GET /api/posts/:slug 的 content_md 只对管理端登录态
# 或带 x-gc-build-token 的构建请求开放，防止爬虫遍历 API 拉全文。
# 建议用 `openssl rand -hex 32` 生成；admin 与博客构建共用（rebuild-if-changed.sh
# 会自动从 .env.admin 读取，也可以把同一行写进 .env.blog）。
GC_BUILD_TOKEN=<随机长串>

# 浏览器侧：必须写公网可访问的源，否则点赞/留言/图片全坏（见 §10-1）
PUBLIC_API_URL=https://dhc.ink

# 站点自身地址（canonical / OG / RSS / sitemap）
SITE_URL=https://dhc.ink
SITE_TITLE=<站点名>
SITE_DESCRIPTION=<站点描述>

# 「重建博客」按钮定位仓库根（见 §10-4）
BLOG_REPO_ROOT=/root/gcBlog

# 写操作的 CSRF 白名单，必须包含真实访问域名（见 §10-2）
ALLOWED_ORIGINS=https://dhc.ink,http://dhc.ink

# 前置了反代时必须开：让 admin 采信 X-Forwarded-For，
# 否则所有访客都是 127.0.0.1 —— UV 恒为 1、地区统计全空（见 §10-8）
TRUST_PROXY=1
```

要点：

- `BLOG_API_URL` 只给**构建期**用，可以是 `127.0.0.1`。
- `PUBLIC_API_URL` 会被**烘焙进 HTML**，给浏览器用，绝不能是 `127.0.0.1`。
- `SITE_URL` 与 `ALLOWED_ORIGINS` 要和用户实际输入的域名/协议完全一致（`https` 和 `http` 是两个不同 origin）。

---

## 5. systemd 单元

用 heredoc 写（`write_file` 会拒写 `/etc/systemd/system/`）。`ExecStart` 必须用**解释器绝对路径**，裸 `node` 会 `203/EXEC`。

`/etc/systemd/system/gcblog-admin.service`

```ini
[Unit]
Description=gcBlog Admin (JSON API + admin UI, internal :3000)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/root/gcBlog
EnvironmentFile=/root/gcBlog/.env.admin
Environment=PATH=/root/.hermes/tools/node-26.7.0-linux-x64/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ExecStart=/root/.hermes/tools/node-26.7.0-linux-x64/bin/node --import remix/node-tsx /root/gcBlog/apps/admin/server.ts
Restart=always
RestartSec=5
StandardOutput=append:/root/gcBlog/logs/admin.log
StandardError=append:/root/gcBlog/logs/admin.log

[Install]
WantedBy=multi-user.target
```

`/etc/systemd/system/gcblog-web.service`

```ini
[Unit]
Description=gcBlog public site (:8090) + admin proxy (:8091)
After=network-online.target gcblog-admin.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/root/gcBlog
ExecStart=/root/.hermes/tools/node-26.7.0-linux-x64/bin/node /root/gcBlog/deploy/serve.js
Restart=always
RestartSec=5
StandardOutput=append:/root/gcBlog/logs/web.log
StandardError=append:/root/gcBlog/logs/web.log

[Install]
WantedBy=multi-user.target
```

`Environment=PATH=...` 不能省：admin 的「重建博客」会用 `spawn('npm', ...)`，PATH 里没有 node 目录就起不来。

---

## 6. 端口复用：为什么没用 nginx

`deploy/serve.js`（零依赖，约 90 行）同时干两件事：

- **8090**：`apps/blog/dist` 静态文件 + `/api`、`/uploads` 反代到 `127.0.0.1:3000`
- **8091**：整站反代到 `127.0.0.1:3000`（管理端）

比装 nginx 省 ~20 MB 内存，够用。

**反代必须保留原始 `Host` 头**，不要改写成 `127.0.0.1:3000` —— 否则 admin 的 CSRF 校验算出的 origin 对不上浏览器（详见 §10-2）。

```js
// 对：headers: { ...req.headers }
// 错：headers: { ...req.headers, host: '127.0.0.1:3000' }
```

---

## 7. 防火墙

**两层都要放行**，只开一层等于没开：

1. 本机 ufw（默认 `INPUT DROP`，只放行了少数端口）
   ```bash
   ufw status numbered
   ufw allow 8090/tcp && ufw allow 8091/tcp
   ```
2. 阿里云安全组入方向：`8090/8091 TCP 0.0.0.0/0`

验证「真的从外面能连」，用第三方节点探测（本机 curl 公网 IP 在云上常因 hairpin NAT 假阴性）：

```bash
RID=$(curl -sH 'Accept: application/json' \
  "https://check-host.net/check-tcp?host=60.205.2.102:8090&max_nodes=2" \
  | python3 -c 'import sys,json;print(json.load(sys.stdin)["request_id"])')
sleep 10; curl -sH 'Accept: application/json' "https://check-host.net/check-result/$RID"
```

> 已知限制：**80/443 在未备案域名下会被云厂商封**。本机 `curl 127.0.0.1:80` 有响应、外网超时 → 不是服务问题，也不是安全组。

---

## 8. 构建与发布

顺序固定：

```bash
cd /root/gcBlog
set -a; . ./.env.admin; set +a

npm run build -w apps/admin      # 1) 管理端前端 bundle
systemctl restart gcblog-admin   # 2) 让新 API 代码生效（关键顺序！）
npm run build -w apps/blog       # 3) 静态站取数，必须在 admin 重启之后

# 反例：先 build blog 再重启 admin → 静态页烘焙的是旧 API 的响应，
# 例如列表阅读数全变 0（2026-12-11 实际踩到）。
```

### 自动校验（2026-12-11 起）

`deploy/precheck-api.sh` 会在构建前确认 admin 的摘要接口已经带 `views` 字段：

```bash
bash deploy/precheck-api.sh
# ✓ admin 就绪，摘要带 views 字段
# ✗ 摘要接口没有 views 字段 —— 说明运行中的 admin 还是旧代码
```

两处入口都已接上：

| 入口 | 失败行为 |
|---|---|
| `deploy/rebuild-if-changed.sh`（cron/systemd） | **exit 1**，让 systemd 暴露故障，不当成「无需重建」 |
| 管理端「重建博客」按钮 | 结论写进 rebuild 日志，不阻断（已在跑的就是新代码） |

空站（0 篇文章）会跳过该检查，此时无法判断字段。

日常改内容不需要登服务器：管理端 **设置 → 重建博客** 按钮会异步跑 `npm run build -w apps/blog`，走 `BLOG_REPO_ROOT` 定位仓库，返回 202，状态可查：

```bash
curl -b /tmp/ck.txt http://127.0.0.1:3000/api/rebuild    # {ok, exitCode, log[]}
```

构建成功后写 `apps/blog/dist/.last-build` 指纹，供定时重建脚本判断是否需要重跑。

---

## 9. 内容导入

支持 gcBlog 导出的 `.json` 或 `.tar.gz`（含 `manifest.json` + `files/`）：

```bash
# 备份
sqlite3 apps/admin/data/blog.db ".backup '/root/gcBlog/data-backup-$(date +%Y%m%d-%H%M%S).db'"

# 登录拿 cookie
curl -s -c /tmp/ck.txt -o /dev/null -X POST http://127.0.0.1:3000/api/auth/login \
  -H 'content-type: application/json' -d '{"password":"<ADMIN_PASSWORD>"}'

# 导入（默认 merge；replace 需服务端 ADMIN_ALLOW_RESET=1）
curl -s -b /tmp/ck.txt -X POST "http://127.0.0.1:3000/api/import?confirm=1" \
  -H 'content-type: application/gzip' --data-binary @export.tar.gz
```

- `merge`：按 slug upsert，媒体按 `原始文件名 + sha256` 复用
- `replace`：清库重导，需 `ADMIN_ALLOW_RESET=1`，**生产环境谨慎**
- 导入前自动生成 `apps/admin/data/pre-import-<ts>.db` 快照
- 导入后必须重跑 `npm run build -w apps/blog`，否则前台看不到新内容

---

## 10. 排障对照表（都实际踩过）

### 10-1 点赞/留言点了没反应（浏览器控制台 `Failed to fetch`）
- 现象：请求打到 `http://127.0.0.1:3000/api/...`，图片也是 `127.0.0.1:3000/uploads/...`
- 原因：构建时 `PUBLIC_API_URL` 缺失，回落到 `BLOG_API_URL`
- 处理：`PUBLIC_API_URL=https://<真实域名>`，重建静态站
- 自检：`grep -ro "127.0.0.1:3000" apps/blog/dist | wc -l` 必须为 **0**
- **易复发**：管理端「重建博客」按钮用 **admin 进程自己的环境** 去构建。
  只改 `.env.admin` 不重启 admin，按钮仍会回落成 `http://127.0.0.1:<ADMIN_PORT>`，
  旧故障原地复活（2026-12-10 实际发生过一次）。改完环境变量必须：
  ```bash
  systemctl restart gcblog-admin   # 先让进程吃到新 env
  # 再点按钮，或手动 npm run build -w apps/blog
  ```
  判断依据：`tr '\0' '\n' < /proc/$(systemctl show -p MainPID --value gcblog-admin)/environ | grep PUBLIC_API_URL`

### 10-2 写操作全部 403 `forbidden`（GET 正常）
- 原因：`Origin` 白名单不含真实来源。两种触发：
  - 域名没进 `ALLOWED_ORIGINS`
  - 反代改写了 `Host`，后端算出的 `url.origin` 与浏览器 `Origin` 不一致
- 定位（一条命令分辨 403 / 401）：
  ```bash
  curl -s -o /dev/null -w '%{http_code}\n' -X POST http://<IP>:8091/api/auth/login \
    -H 'Origin: http://<IP>:8091' -H 'content-type: application/json' -d '{"password":"..."}'
  # 204/200 正常；403 = Origin 没过；401 = 口令错
  ```
- 处理：`ALLOWED_ORIGINS=https://域名,http://域名`；反代保留 `Host`

### 10-3 管理端 200 但白屏
- 原因：只 build 了 blog，没 build admin → `/assets/app.js` **404**
- 自检：`curl -o /dev/null -w '%{http_code}' http://127.0.0.1:8091/assets/app.js`
- 处理：`npm run build -w apps/admin` 后重启 admin；浏览器 Ctrl+F5

### 10-4 「重建博客」按钮报 `repo_missing`
- 原因：端点用 `process.cwd()/../..` 猜仓库根；systemd 的 cwd 是 `/root/gcBlog`，往上两级是 `/`
- 处理：`BLOG_REPO_ROOT=/root/gcBlog`（不用改代码）

### 10-5 双栏布局在 ≥1024px 重叠
- 原因：`BaseLayout.css` 的 `:root[data-sidebar-position=...] .page-shell:has(...)` 与 `PageRail.css` 的三列规则特指度同为 (0,4,0)，但后加载 → 覆盖，两条 aside 落进同一列
- 处理：`sidebar-sides.css` 里 55 处 `:root` 提升为 `:root:root`（0,5,0）
- 验证：360–1800px 扫描，<768 堆叠、768–1199 并排、≥1200 三列

### 10-6 `git pull/push` 报 `GnuTLS recv error (-110)`
- 原因：本机到 GitHub 的 TLS 间歇被掐；`curl https://github.com` 却是 200
- 处理：仓库本地配置降级到 HTTP/1.1
  ```bash
  git config http.version HTTP/1.1
  git config http.postBuffer 524288000
  ```
- 兜底：对象已 fetch 到本地时，用 `git merge --ff-only origin/main` 快进，不必重拉

### 10-8 地区统计全空、UV 永远 1
- 现象：`pageviews` 里 `country/province/city` 全是空，`visitor_hash` 全部相同
- 原因：站点前面有一层反代（本例 dhc.ink → 118.89.85.82 → 本机 8090），
  admin 的 `client.address` 拿到的是回环地址；`TRUST_PROXY` 没开就不会读 `X-Forwarded-For`
- 处理：`.env.admin` 加 `TRUST_PROXY=1` 后重启 admin；`deploy/serve.js` 会把真实 IP
  注入 `x-gc-client-ip`，两者配合才成立
- 自检（两个不同 IP 应产生两行、地区不同）：
  ```bash
  for ip in 1.202.0.1 113.108.77.1; do
    curl -s -o /dev/null -X POST http://127.0.0.1:3000/api/pageviews \
      -H 'content-type: application/json' -H "x-forwarded-for: $ip" -d '{"path":"/uv-test"}'
  done
  sqlite3 apps/admin/data/blog.db \
    "select substr(visitor_hash,1,8),country,province,city from pageviews where path='/uv-test';"
  # 期望：北京 / 深圳各一行；若都为空 → TRUST_PROXY 没生效
  ```

### 10-7 停止进程把自己杀了（`exit -15 / SIGTERM`）
- 原因：`pkill -f "<pattern>"` 会匹配到执行它的那条 bash 命令行自身
- 处理：按端口取 PID 再 kill
  ```bash
  pid=$(ss -tlnpH "sport = :3000" | grep -oP 'pid=\K[0-9]+' | head -1); [ -n "$pid" ] && kill "$pid"
  ```

---

## 11. 升级流程（每次 `git pull` 后）

```bash
cd /root/gcBlog
git fetch --all --prune
git rev-list --count HEAD..origin/main        # 有更新再往下
# 若本地有 package.json 改动（npm 批准脚本产生的），先 stash 再拉
git stash push -m local package.json package-lock.json
git merge --ff-only origin/main               # TLS 不稳时比 pull 可靠
git stash pop

git diff --name-only <old>..HEAD | grep -E 'package(-lock)?\.json' && npm install
npm run build -w apps/admin
systemctl restart gcblog-admin
npm run build -w apps/blog                    # 需 admin 在线
systemctl restart gcblog-web

# 冒烟
for u in http://127.0.0.1:8090/ http://127.0.0.1:8090/api/posts \
         http://127.0.0.1:8091/ http://127.0.0.1:8091/assets/app.js; do
  printf '%-42s %s\n' "$u" "$(curl -s -o /dev/null -w '%{http_code}' -m 8 "$u")"
done
```

---

## 12. 备份与回滚

| 内容 | 位置 | 说明 |
|---|---|---|
| 整库快照 | `apps/admin/data/pre-import-<ts>.db` | 导入前自动，保留 5 份 |
| 手动备份 | `/root/gcBlog/data-backup-<ts>.db` | `sqlite3 ... ".backup '<path>'"`（WAL 下不能直接 cp） |
| 上传文件 | `apps/admin/data/uploads/` | 121 个文件约 21 MB |
| 代码回滚 | `git reset --hard <sha>` + 重建 | 静态站需重跑 build |

---

## 13. 已知限制与注意事项

- **80/443 需备案**：未备案时只能走 8090/8091 或前置反代（当前就是 `dhc.ink` 反代回源 8090）。
- **内存 1.7 GB**：admin ≈ 90 MB、web ≈ 60 MB；与 Halo（620 MB）不可共存。
- **静态站**：内容变更必须重建，否则前台不变；`dist/.last-build` 只是指纹，不是自动构建。
- **管理端密码**：默认 `admin`，已在 `.env.admin` 改成强口令；修改后需把 `ADMIN_PASSWORD` 同步给所有使用方并重启。
- **`state.db` / `blog.db` / `.env.admin` 不入库**：换机器要单独拷。
- **`ALLOWED_ORIGINS` 与 `SITE_URL` 必须与真实访问域名/协议一致**，换域名时两处一起改，否则写操作全 403。


---

## 反爬虫网关（deploy/serve.js，P0）

`deploy/serve.js` 对公开入口 8090 做两层处理：

- **AI 爬虫 UA 拦截**：GPTBot / ClaudeBot / CCBot / Bytespider / PerplexityBot / Diffbot 等
  与 `apps/blog/src/pages/robots.txt.ts` 的 AI_AGENTS 对齐，返回 `403`（`/robots.txt` 仍可读）；
- **按 IP 的路径限速**（内存 token bucket）：HTML 30 次/分（burst 20）、RSS/sitemap 6 次/分、
  `/api/*` 20 次/分、`/uploads/*` 120 次/分，越限 `429 + Retry-After: 60`；
  静态资源（`_astro/`、`_tex/`、图片字体等）不占额度。
- 可选环境变量：
  - `GC_RATE_LIMIT=0`：临时关闭限速（排障用）；
  - `GC_TRUSTED_PROXIES=118.89.85.82`：只有这些反代来源才采信 `X-Real-IP` / `X-Forwarded-For`，
    否则使用 socket IP（防直连 8090 伪造 IP 绕过限速；未设置时保持历史信任行为）。

`robots.txt` 同时已加 `Disallow: /api/`。完整正文接口 `GET /api/posts/:slug` 需要管理端登录态
或 `x-gc-build-token: $GC_BUILD_TOKEN`，否则 403。


### 人机验证（操作认证）

`deploy/serve.js` 还提供一层针对 HTML 页面的操作认证：

- **触发条件**（仅在页面请求且未持有有效放行 Cookie 时）：
  - UA 是脚本/无头类型（curl、wget、python-requests、Go-http-client、HeadlessChrome、Playwright、Scrapy 等）；
  - 浏览器 UA 但缺少 `Accept-Language` / `Sec-Fetch-*` 等导航头；
  - 页面请求超过限速额度，且客户端像浏览器。
- **不触发**：AI UA 仍直接 `403`；`/rss.xml`、`/sitemap*`、`/api/*`、`/uploads/*`、静态资源、`/robots.txt` 不走挑战；
  已知搜索引擎（Googlebot / bingbot / Baiduspider 等）、社交预览抓取和 RSS 阅读器 UA 放行。
- **流程**：原 URL 返回带内联 CSS/JS 的「操作认证」挑战页（`403` 或 `429`，`no-store`），
  浏览器用 WebCrypto 计算 SHA-256 工作量证明后 `POST /__gc/verify`，通过后写入
  `HttpOnly; SameSite=Lax` 的签名 Cookie `gc_human`（绑定 IP，默认 2 小时有效），
  再跳回原地址；通过验证的浏览器页面额度为 60 次/分钟。
- **环境变量**：
  - `GC_CHALLENGE_SECRET`：签发挑战/放行 Cookie 的 HMAC 密钥；不设置则每次重启随机生成，
    重启后旧 Cookie 失效；
  - `GC_CHALLENGE_DIFFICULTY`：工作量证明前导十六进制 0 个数，默认 `4`（可调 2–5）；
  - `GC_HUMAN_CHECK=0`：临时关闭操作认证（排障用，限速仍生效）。

说明：PoW 是「需要真实浏览器执行 JS」的廉价门槛，不是 CAPTCHA，也不替代限速、自动封禁和
`x-gc-build-token` 全文接口保护；P1 的搜索引擎 rDNS 验证仍未做。
