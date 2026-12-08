# GasCity Blog 服务器部署手册

面向：一台 Linux VPS（Ubuntu 22.04 / 24.04 或同代 Debian 系），部署
`apps/admin`（Remix 3 API + 管理端 + SQLite）与 `apps/blog`（Astro 静态站）。

> 本手册里的命令都按「单机、单实例、SQLite 本地文件」这一形态写。要不要上
> Postgres / 多实例，见第 10 节「什么时候该换掉 SQLite」。

---

## 1. 架构与端口

```
                     ┌──────────── nginx (443) ────────────┐
  浏览器 ──https──▶ │  blog.example.com  → 静态文件         │
                     │      /api/*  ─┐  /uploads/* ─┐      │
                     │  admin.example.com → 反代         │   │
                     └───────────────┼──────────────┼──────┘
                                     ▼              ▼
                        apps/admin  :3000 (Node)  读同一个目录
                                     │
                     apps/admin/data/blog.db  ← SQLite (WAL)
                     apps/admin/data/uploads/ ← 图片原始文件
                                     │
                     构建时一次性抓取 → apps/blog/dist（静态 HTML）
```

| 组件 | 端口 | 说明 |
|---|---|---|
| `apps/admin` | 3000 | JSON API + 管理端页面 + `/uploads` + `/assets` |
| `apps/blog` | 4321 | 只在**开发**时跑；生产是静态文件，由 nginx 直接发 |
| SQLite | — | 单文件 `apps/admin/data/blog.db`，无独立服务进程 |

关键点：**博客是静态站**，内容更新后需要重新构建；`/api` 与 `/uploads` 由
nginx 反代到 admin，浏览器看到的仍是同源地址。

---

## 2. 服务器准备

```bash
# 基础工具（sqlite3 只用于备份/体检，应用本身不依赖系统 sqlite）
sudo apt update
sudo apt install -y curl git build-essential python3 nginx sqlite3 rsync ufw

# 专用用户与目录
sudo useradd -m -s /bin/bash gcblog
sudo mkdir -p /srv/gcblog && sudo chown gcblog:gcblog /srv/gcblog
sudo -iu gcblog
```

### 2.1 Node.js（必须 ≥ 22）

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # v22.x 或更高
npm -v
```

用 nvm 也可以，但**systemd 里要用绝对路径**（见 5.1 的 `ExecStart`），
否则开机自启会找不到 `node`。

---

## 3. SQLite 这块到底要装什么

### 3.1 结论先说

- **不需要**安装 MySQL/Postgres 那种服务，也**不需要** `apt install sqlite3` 才能跑应用。
- 应用用的是 `better-sqlite3`（v13），它是**把 SQLite 引擎编译进 Node 原生模块**的，
  不链接系统 libsqlite3。
- `apt install sqlite3` 只是给你一个命令行工具，用来 `sqlite3 blog.db` 体检、
  `.backup` 备份、手工改数据。**强烈建议装**，但不装也能跑。

### 3.2 安装与验证

```bash
cd /srv/gcblog
npm ci                      # 会为 better-sqlite3 拉预编译包或本地编译
node -e "const D=require('better-sqlite3');const d=new D(':memory:');console.log('sqlite',d.prepare('select sqlite_version() v').get())"
```

输出形如 `sqlite 3.5x.x` 即成功。若这一步报 `node-gyp`/`gyp ERR`，
说明没有预编译包（少见，一般是 arm 老平台或 musl）：

```bash
sudo apt install -y build-essential python3 make g++ pkg-config
npm rebuild better-sqlite3 --build-from-source
```

### 3.3 数据库文件与目录

| 路径 | 内容 | 权限 |
|---|---|---|
| `apps/admin/data/blog.db` | 主库 | `gcblog:gcblog 640` |
| `apps/admin/data/blog.db-wal` | WAL 日志 | 同上，**不能删**（未 checkpoint 的数据在里面） |
| `apps/admin/data/blog.db-shm` | 共享内存索引 | 同上 |
| `apps/admin/data/uploads/` | 图片原件 | `gcblog:gcblog 755` |

不要放 `~/` 或 `/tmp`（重启会清）；不要把 db 放 NFS/CIFS（SQLite 锁会出错）。

### 3.4 应用侧的 SQLite 配置（已内置，无需手改）

`apps/admin/app/db.ts` 里已经做了：

```js
db.pragma('journal_mode = WAL')   // 读写并发：读不阻塞写
db.pragma('foreign_keys = ON')    // 外键约束
```

迁移（`apps/admin/db/migrations/*.sql`）在**首次连接时自动执行**，记录在
`_migrations` 表，重复启动是幂等的。所以「建库」这一步不需要你做任何事——
启动 admin 就会建好。

建议补两个 pragma（写进 `apps/admin/app/db.ts`，或先用 SQL 手工设）：

```sql
PRAGMA busy_timeout = 5000;   -- 遇到锁等待 5 秒而不是立刻报 SQLITE_BUSY
PRAGMA synchronous = NORMAL;  -- WAL 下推荐值，崩溃最多丢最后一个事务
```

### 3.5 备份（唯一必须做的事）

WAL 模式下**不要用 `cp blog.db`**（会拿到不一致快照），要用 SQLite 的在线备份：

```bash
sqlite3 /srv/gcblog/apps/admin/data/blog.db ".backup '/srv/gcblog/backups/blog-$(date +%F).db'"
```

仓库自带 `deploy/backup.sh`（库 + uploads + 主题配置 + 保留 14 天），cron：

```bash
sudo -iu gcblog crontab -e
# 每天 03:20 备份
20 3 * * * /srv/gcblog/deploy/backup.sh >> /var/log/gcblog-backup.log 2>&1
```

**恢复**：

```bash
sudo systemctl stop gcblog-admin
cd /srv/gcblog/apps/admin/data
mv blog.db blog.db.bad && rm -f blog.db-wal blog.db-shm
cp /srv/gcblog/backups/blog-2026-12-04.db blog.db
sudo systemctl start gcblog-admin
```

备份验证（每周一次，别等出事才验）：

```bash
sqlite3 /srv/gcblog/backups/blog-2026-12-04.db "PRAGMA integrity_check; select count(*) from posts;"
```

### 3.6 体检 SQL

```bash
sqlite3 apps/admin/data/blog.db <<'SQL'
PRAGMA integrity_check;           -- 期望 ok
select count(*) as posts from posts;
select count(*) as theme_keys from theme_config;
select name, sum(pgsize)/1024/1024 as mb from dbstat group by name order by mb desc limit 5;
SQL

# 碎片整理（先停服；库不大时一般不需要）
sqlite3 apps/admin/data/blog.db "VACUUM;"
```

---

## 4. 首次部署

### 4.1 取代码

```bash
sudo -iu gcblog
cd /srv/gcblog
git clone https://github.com/sunshihao/gcBlog.git .
```

### 4.2 环境变量

```bash
cat > /srv/gcblog/.env.admin <<'EOF'
ADMIN_HOST=127.0.0.1
ADMIN_PORT=3000
ADMIN_PASSWORD=换成你的强口令
TRUST_PROXY=1
EOF
chmod 600 /srv/gcblog/.env.admin
```

| 变量 | 作用 | 生产取值 |
|---|---|---|
| `ADMIN_HOST` | 监听地址 | `127.0.0.1`（只给 nginx 用） |
| `ADMIN_PORT` | 端口 | `3000` |
| `ADMIN_PASSWORD` | 管理端口令 | 强口令，**必须改** |
| `TRUST_PROXY` | 信任 `X-Forwarded-*` | nginx 后面设 `1` |
| `DB_PATH` | 库路径（相对仓库根） | 生产建议 `apps/admin/data/blog.db`（默认） |
| `UPLOAD_DIR` | 图片目录 | 默认 `apps/admin/data/uploads` |
| `ADMIN_ALLOW_RESET` | 允许 `POST /api/theme/reset` 等破坏性端点 | **不要设置**（见下） |

> **生产禁止 reset。** 自 2026-12-08（bead blog-5lp）起，`POST /api/theme/reset`
> 只有同时满足「`ADMIN_ALLOW_RESET=1` 且 `NODE_ENV` 不是 `production`」才执行，
> 否则返回 `403 {"error":"reset_disabled"}` 且库不变。**生产 `.env.admin` 与
> systemd unit 永远不要写 `ADMIN_ALLOW_RESET`**——这是给误指向 live 库的测试
> 准备的最后一道闸（2026-12-08 曾把 24 个主题键清空）。只有 QA 脚本启动的
> `*.test.db` 临时实例才设置它（`scripts/qa/theme-e2e.sh` / `gate.sh` 已内置）。

### 4.3 安装依赖并构建

```bash
cd /srv/gcblog
npm ci
npm run build -w apps/admin                     # 产出 apps/admin/dist/client

# 博客是静态站：构建时要从 API 抓数据，所以先本地起 admin
BLOG_API_URL=http://127.0.0.1:3000 \
PUBLIC_API_URL=https://blog.example.com \
SITE_URL=https://blog.example.com \
npm run build -w apps/blog                     # 产出 apps/blog/dist
```

> **两个 API 变量的区别（很关键）**
> - `BLOG_API_URL`：**构建时** Node 去抓数据用（内网 `127.0.0.1:3000`）。
> - `PUBLIC_API_URL`：**浏览器**调 `/api`、加载 `/uploads` 用的地址。
> 走同源反代就填站点自己的域名（`https://blog.example.com`）；
> 不填会回落到 `BLOG_API_URL`，线上就变成浏览器直连 `127.0.0.1:3000`，全挂。

> **首次部署的已知坑（截至 2026-12-05）**：`/message-board` 的构建期取数目前用的是
> `PUBLIC_API_URL`（bug `blog-ngv`）。在 nginx 尚未就绪时，把 `PUBLIC_API_URL` 临时
> 指到内网 API 即可构建成功：
>
> ```bash
> PUBLIC_API_URL=http://127.0.0.1:3000 npm run build -w apps/blog
> ```
>
> 站点上线、`/api` 反代通了之后，再用公开域名重建一次。bug 修好后这一步不再需要。

### 4.4 首次建库与可选种子

启动 admin 就会自动建库 + 跑迁移。若想要演示数据：

```bash
npm run seed -w apps/admin -- --yes     # 会清空 posts/settings；生产环境不要跑
```

### 4.5 启动（systemd）

先给静态重建准备一份独立环境文件（`deploy/gcblog-rebuild.service` 会读它）：

```bash
cat > /srv/gcblog/.env.blog <<'EOF'
BLOG_API_URL=http://127.0.0.1:3000
PUBLIC_API_URL=https://blog.example.com
SITE_URL=https://blog.example.com
EOF
chmod 600 /srv/gcblog/.env.blog
```

仓库里有现成单元文件，见 `deploy/gcblog-admin.service`：

```bash
sudo cp /srv/gcblog/deploy/gcblog-admin.service /etc/systemd/system/
# 把 ExecStart 里的 npm 路径换成 `which npm` 的输出
sudo systemctl daemon-reload
sudo systemctl enable --now gcblog-admin
systemctl status gcblog-admin --no-pager
curl -s localhost:3000/api/theme | head -c 120
```

---

## 5. nginx

`deploy/nginx-gcblog.conf` 是完整示例，核心是三段：

```nginx
server {
  listen 443 ssl http2;
  server_name blog.example.com;
  root /srv/gcblog/apps/blog/dist;

  location /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }

  location /uploads/ { proxy_pass http://127.0.0.1:3000; expires 30d; }
  location / { try_files $uri $uri/index.html $uri/ =404; }
}

# 管理端：独立子域 + Basic Auth 双保险
server {
  listen 443 ssl http2;
  server_name admin.example.com;
  auth_basic "gcblog admin";
  auth_basic_user_file /etc/nginx/.htpasswd-gcblog;
  location / { proxy_pass http://127.0.0.1:3000; }
}
```

```bash
sudo htpasswd -c /etc/nginx/.htpasswd-gcblog admin   # 第一次
sudo nginx -t && sudo systemctl reload nginx
sudo ufw allow 'Nginx Full' && sudo ufw enable
```

HTTPS 用 `certbot --nginx -d blog.example.com -d admin.example.com`。

---

## 6. 内容更新流程

发文章 → 重建静态 → 前台生效：

```bash
sudo -iu gcblog
cd /srv/gcblog
BLOG_API_URL=http://127.0.0.1:3000 \
PUBLIC_API_URL=https://blog.example.com \
SITE_URL=https://blog.example.com \
npm run build -w apps/blog
# nginx 直接读 dist，不需要 reload
```

懒人版：`deploy/rebuild-if-changed.sh` 比较 `blog.db` 与 `dist/index.html`
的修改时间，只有变更才重建。配 `deploy/gcblog-rebuild.timer` 每 5 分钟跑一次：

```bash
sudo cp /srv/gcblog/deploy/gcblog-rebuild.{service,timer} /etc/systemd/system/
sudo systemctl enable --now gcblog-rebuild.timer
```

---

## 7. 监控与日志

```bash
journalctl -u gcblog-admin -f            # 实时日志
journalctl -u gcblog-admin --since -1h   # 最近一小时
nginx -T | grep -A3 blog.example.com     # 反代配置回看
```

轻量健康检查（cron 每分钟，挂两次就重启）：

```bash
*/1 * * * * curl -fsS -m 5 localhost:3000/api/theme >/dev/null || systemctl restart gcblog-admin
```

磁盘与库大小：

```bash
df -h /srv; du -sh /srv/gcblog/apps/admin/data/*
```

---

## 8. 安全清单

- [ ] `ADMIN_PASSWORD` 改掉（默认是 `admin`）
- [ ] admin 只监听 `127.0.0.1`，公网只暴露 nginx
- [ ] 管理端子域加 Basic Auth / IP 白名单
- [ ] 全站 HTTPS，开 HSTS
- [ ] `blog.db` 与 `.env.admin` 权限 `600`，属主 `gcblog`
- [ ] 备份放**另一块盘或对象存储**，别和库同盘
- [ ] `/uploads` 只允许图片后缀（应用已限制），nginx 侧禁止执行脚本
- [ ] 定期 `npm audit`；升级前先 `sqlite3 .backup`

---

## 9. 故障排查

| 现象 | 原因 | 处理 |
|---|---|---|
| `EADDRINUSE :3000` | 旧进程没退 | `ss -lptn 'sport = :3000'` → `kill <pid>` |
| 博客页 500，文章页正常 | admin 挂了，首页/留言板要实时取 API | `systemctl restart gcblog-admin` |
| 正文图片 404 | 构建前没同步 uploads | 重跑 `npm run build -w apps/blog`（prebuild 会同步） |
| 浏览器请求 `127.0.0.1:3000` | `PUBLIC_API_URL` 没设 | 设成站点域名后重建 |
| `SQLITE_BUSY` | 并发写 + 无 busy_timeout | 加 `PRAGMA busy_timeout=5000` |
| `database disk image is malformed` | 直接 `cp` 拷库 / 盘故障 | 停服用 `.backup` 的快照恢复，`PRAGMA integrity_check` |
| `node-gyp` 编译失败 | 缺工具链或无预编译包 | 见 3.2 |
| 中文乱码 / 时间不对 | 容器或系统时区 | `timedatectl set-timezone Asia/Shanghai` |
| 迁移报错启动失败 | 迁移文件被改过 | 别改已应用的迁移，新增 0008+ |
| 构建报 `/api/guestbook` 404 | `PUBLIC_API_URL` 指向了博客自身（bug blog-ngv） | 构建时把 `PUBLIC_API_URL` 指到内网 API |

---

## 10. 什么时候该换掉 SQLite

单机、单写者、库 < 几 GB 时 SQLite 完全够用（本项目就是按这个设计的）。
出现下面任一情况考虑迁移 Postgres：

- 需要多台应用实例同时写（SQLite 只适合单机单进程写）
- 写入 QPS 长期 > 数百（每事务一次 fsync 是上限）
- 需要跨机读写或读写分离
- 需要在库内做全文检索/复杂分析（可先用 FTS5 顶一顶）

---

## 11. 升级与回滚

```bash
cd /srv/gcblog
sqlite3 apps/admin/data/blog.db ".backup backups/pre-upgrade-$(date +%F-%H%M).db"
git pull --ff-only
npm ci
npm run build -w apps/admin
sudo systemctl restart gcblog-admin        # 启动时自动跑新迁移
npm run build -w apps/blog
# 回滚：git checkout <旧 commit> && npm ci && npm run build && systemctl restart
#      并用 pre-upgrade 的备份覆盖 blog.db（迁移不回退）
```

---

## 附录 A：本机（macOS）开发环境常驻

服务器上用 systemd；本机开发用看护脚本即可：

```bash
# 启动（掉线自动拉起，日志在 ~/HermesWorkspace/state/logs/）
nohup bash /Users/ssh/HermesWorkspace/scripts/gcblog-supervise.sh \
  >/tmp/gcblog-supervise.log 2>&1 &

# 查看
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:4321/
tail -f ~/HermesWorkspace/state/logs/supervise.log
```

`launchctl` 方式在本机被 Hermes 网关限制，别用；服务器上不受影响。

## 附录 B：环境变量总表

| 变量 | 谁读 | 生产值 | 备注 |
|---|---|---|---|
| `ADMIN_HOST` | admin | `127.0.0.1` | 只给 nginx |
| `ADMIN_PORT` | admin | `3000` | |
| `ADMIN_PASSWORD` | admin | 强口令 | 默认 `admin`，必须改 |
| `TRUST_PROXY` | admin | `1` | nginx 后面设，用于取真实 IP |
| `ADMIN_ALLOW_RESET` | admin | **不设** | 破坏性端点开关；生产永远不设，只有 `*.test.db` QA 实例设 `1` |
| `DB_PATH` | admin | 默认 | 相对仓库根；测试用 `data/test.db` |
| `UPLOAD_DIR` | admin | 默认 | 相对仓库根 |
| `BLOG_API_URL` | blog 构建 | `http://127.0.0.1:3000` | 构建期取数 |
| `PUBLIC_API_URL` | blog 构建+运行时 | 站点公开域名 | 浏览器调 API 用 |
| `SITE_URL` | blog 构建 | 站点公开域名 | canonical/RSS/sitemap |
| `SITE_TITLE` / `SITE_AUTHOR` / `SITE_DESCRIPTION` | blog 构建 | 可选 | 不设则读主题配置 |
