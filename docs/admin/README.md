# apps/admin — Remix 3 API + React 管理端

管理端负责博客的全部写入与审核：SQLite 存储、JSON API、React 管理 UI、图片上传。
契约（路由 / JSON 形状 / 表结构）以 [`docs/SPEC.md`](../SPEC.md) 为准。

## 实现说明

- **服务端**：`remix@3.3.x` 的 `remix/router`(fetch-router)、middleware、`remix/node-fetch-server`；
  入口 `server.ts`，路由表 `app/router.ts`，全部 API 在 `app/actions/*`。
- **管理 UI**：React 19 + React DOM，esbuild 打客户端 bundle（`client/` → `dist/client/`），
  由 Remix 路由返回 SPA 壳。这是对 SPEC "Remix 3 + React 19" 的落地方式：
  remix 3 自带 `remix/component` 组件模型，不提供 React 适配层，因此 UI 层独立用 React。
- **数据库**：`better-sqlite3`，迁移在 `db/migrations/*.sql`，按文件名顺序执行并记录到 `_migrations`。
- **Markdown**：管理端预览与博客端共用 `packages/shared` 的 `MARKED_OPTIONS`（`marked`）。
- 零 ORM、零 UI 框架，纯 JSON API，Astro 侧只通过 HTTP 消费。

```
apps/admin/
├── server.ts              HTTP 入口（端口 3000）
├── app/
│   ├── router.ts          全部路由注册
│   ├── actions/           API 与静态资源 handler
│   ├── repo/              SQL 查询与数据映射
│   ├── db.ts              连接 + 迁移
│   ├── auth.ts            sid 会话、口令、IP 哈希
│   ├── middleware.ts      error / Origin / CORS
│   └── validate.ts        输入校验
├── client/                React 管理端（esbuild 打包）
├── db/migrations/         SQLite 迁移
├── scripts/               build / dev / seed
└── data/                  blog.db、uploads/、visitor-salt（gitignored）
```

## 快速开始

在仓库根目录：

```bash
npm install

# 建库 + 种子数据：3 篇已发布（含代码块/图片/长文 TOC）+ 1 篇草稿 + 2 个标签 + 2 条已审核评论
npm run seed -w apps/admin

# 开发模式（esbuild watch + 服务端），http://127.0.0.1:3000
ADMIN_PASSWORD=admin npm run dev -w apps/admin
```

生产模式（先构建管理端 bundle）：

```bash
npm run build -w apps/admin
ADMIN_PASSWORD='换成强口令' npm run start -w apps/admin
```

常用校验：

```bash
npm run build -w apps/admin     # esbuild，exit 0
npm run typecheck -w apps/admin # tsc --noEmit
```

## 账号与安全

- 登录口令来自 `ADMIN_PASSWORD`，**默认 `admin`，生产环境必须修改**。
- 会话：`POST /api/auth/login` 成功返回 `Set-Cookie: sid=…; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`。
  会话保存在进程内，重启服务需要重新登录。
- 写操作（POST/PUT/PATCH/DELETE）若带 `Origin` 头，必须属于本站、`SITE_URL` 或
  `ALLOWED_ORIGINS`，否则 403。curl 不带 Origin 时放行（非浏览器客户端）。
- 公开 API 返回 CORS 头，允许博客端（默认 `http://localhost:4321`）跨源请求评论/点赞/浏览量。
- 评论与点赞都只存 `sha256(ip + 每站随机 salt)`，不落原始 IP；salt 在 `apps/admin/data/visitor-salt`。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `ADMIN_PASSWORD` | `admin` | 管理端口令（生产必改） |
| `ADMIN_PORT` | `3000` | 监听端口 |
| `ADMIN_HOST` | `127.0.0.1` | 监听地址；需要局域网访问时设为 `0.0.0.0` |
| `UPLOAD_DIR` | `apps/admin/data/uploads` | 图片目录（相对仓库根） |
| `DB_PATH` | `apps/admin/data/blog.db` | SQLite 文件（相对仓库根） |
| `SITE_URL` | `http://localhost:4321` | 允许的博客源（Origin 校验 + CORS） |
| `SITE_TITLE` / `SITE_DESCRIPTION` | 见 `.env.example` | 设置接口的默认值 |
| `ALLOWED_ORIGINS` | 空 | 额外允许的 Origin，逗号分隔 |
| `TRUST_PROXY` | 空 | 设为 `1` 时信任 `X-Forwarded-*`（仅置于可信反代后） |

## 数据与迁移

- 数据库文件：`apps/admin/data/blog.db`（WAL 模式，gitignored）。
- 上传文件：`apps/admin/data/uploads/`，通过 `GET /uploads/<file>` 公开访问。
- 迁移：启动 / seed 时自动执行 `db/migrations/*.sql`；新增迁移只需添加排序更后的 `.sql` 文件。
- 重新生成种子：`npm run seed -w apps/admin`（会清空博客业务表后重写，幂等）。

表：`posts`、`tags`、`post_tags`、`comments`、`reactions`、`views`、`settings`，字段与 SPEC §2 一致；
另有内部表 `_migrations` 记录迁移执行情况。时间统一为 ISO-8601 UTC 字符串。

## 管理端页面

| 路径 | 功能 |
|---|---|
| `/login` | 口令登录 |
| `/` | 文章列表：全部/草稿/已发布、搜索、分页、删除 |
| `/posts/new` | 新建文章（Markdown 编辑器 + 实时预览 + 标签 + 封面上传） |
| `/posts/:id/edit` | 编辑文章：发布开关、精选、删除；`Ctrl/Cmd+S` 保存 |
| `/comments` | 评论审核：通过 / 标为垃圾 / 重新挂起 |
| `/media` | 媒体库：上传、预览、复制 URL |
| `/settings` | 站点标题、描述、社交链接 |
| `/export` | 全量 JSON 导出与下载 |

## API 速查

统一响应：成功为 JSON；错误为 `{"error":"<code>","details"?:…}`。
错误码：`validation`(400)、`unauthorized`(401)、`forbidden`(403)、`not_found`(404)、
`rate_limited`(429)、`internal`(500)。

以下示例假设：

```bash
export BASE=http://127.0.0.1:3000
```

### 登录 / 会话

```bash
# 登录（成功 204 + Set-Cookie: sid=…; HttpOnly; SameSite=Lax; Path=/）
curl -i -c /tmp/blog-cookie -X POST "$BASE/api/auth/login" \
  -H 'Content-Type: application/json' -d '{"password":"admin"}'

# 当前会话
curl -s -b /tmp/blog-cookie "$BASE/api/auth/me"
# -> {"authenticated":true}

# 退出
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/auth/logout" -o /dev/null -w '%{http_code}\n'
# -> 204
```

### 公开接口

```bash
# 文章列表（默认 published；支持 tag、q、page、limit）
curl -s "$BASE/api/posts?status=published&tag=remix&page=1&limit=10&q=SQLite"
# -> {"items":[PostSummary…],"total":N,"page":1,"limit":10}

# 单篇（未知 slug 或未发布 -> 404 {"error":"not_found"}）
curl -s "$BASE/api/posts/hello-remix-3"

# 标签（count 只统计已发布）
curl -s "$BASE/api/tags"
# -> [{"slug":"remix","name":"Remix","count":3}, …]

# 已审核评论
curl -s "$BASE/api/posts/hello-remix-3/comments"
# -> [{"id":1,"author":"…","body":"…","created_at":"…"}, …]

# 提交评论（201 {"id":N,"status":"pending"}；同 IP 10 分钟 >3 条 -> 429）
curl -i -X POST "$BASE/api/posts/hello-remix-3/comments" \
  -H 'Content-Type: application/json' \
  -d '{"author":"访客","email":"visitor@example.com","body":"写得好！"}'

# 点赞（同一 visitor 幂等）
curl -s -X POST "$BASE/api/posts/hello-remix-3/reactions" \
  -H 'Content-Type: application/json' -d '{"kind":"like"}'
# -> {"likes":3,"reacted":true}

# 浏览量（按天累加，204）
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$BASE/api/posts/hello-remix-3/views"
```

> 博客端（`http://localhost:4321`）跨源调用公开写接口时会先发 `OPTIONS` 预检，
> 管理端已返回 CORS 头；其他站点 Origin 会被 403。

### 管理接口（都需要会话 cookie）

```bash
# 全部文章（含草稿）、按状态筛选
curl -s -b /tmp/blog-cookie "$BASE/api/posts?status=all&limit=20"
curl -s -b /tmp/blog-cookie "$BASE/api/posts?status=draft"

# 创建（201 + Post）；slug 可省略，自动由标题生成
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/posts" \
  -H 'Content-Type: application/json' \
  -d '{"title":"新文章","content_md":"# 你好\n\n正文","status":"draft","tags":["Remix"],"featured":false}'

# 部分更新（200 + Post）；未知字段/空 body -> 400 validation
curl -s -b /tmp/blog-cookie -X PATCH "$BASE/api/posts/1" \
  -H 'Content-Type: application/json' \
  -d '{"title":"新标题","status":"published","featured":true}'

# 删除（204，连带 post_tags/comments/reactions/views）
curl -s -b /tmp/blog-cookie -X DELETE "$BASE/api/posts/1" -o /dev/null -w '%{http_code}\n'

# 评论列表（status=pending|approved|spam|all，默认 pending）
curl -s -b /tmp/blog-cookie "$BASE/api/comments?status=pending"

# 审核评论（200 + 评论对象）
curl -s -b /tmp/blog-cookie -X PATCH "$BASE/api/comments/1" \
  -H 'Content-Type: application/json' -d '{"status":"approved"}'

# 上传图片（multipart 字段名 file；png/jpg/webp/gif ≤5MB）
curl -s -b /tmp/blog-cookie -F 'file=@cover.webp;type=image/webp' "$BASE/api/media"
# -> {"url":"/uploads/xxxx.webp"}

# 媒体库列表
curl -s -b /tmp/blog-cookie "$BASE/api/media"
# -> [{"url":"/uploads/…","name":"…","size":1234,"uploaded_at":"…"}, …]

# 站点设置
curl -s -b /tmp/blog-cookie "$BASE/api/settings"
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/settings" \
  -H 'Content-Type: application/json' \
  -d '{"site_title":"Gas City Blog","site_description":"描述","social_links":{"github":"https://github.com/…"}}'

# 全量导出
curl -s -b /tmp/blog-cookie "$BASE/api/export"
# -> {"posts":[…],"tags":[…],"post_tags":[…],"comments":[…]}
```

## 数据形状

- `PostSummary`：`{id,slug,title,excerpt,published_at,reading_minutes,tags:[slug],cover_url,featured}`
  （`featured` 为布尔值）。
- `Post`：`PostSummary` + `{content_md,author,status,updated_at,likes,views}`。
- 管理端列表在 `PostSummary` 基础上额外返回 `status`、`updated_at`，公开列表不带。
- `GET /api/posts/:slug` 在已登录且 `:slug` 为纯数字时按 id 查询，供 `/posts/:id/edit` 刷新使用；
  未登录访问草稿一律 404。

## 构建与验证（本次交付记录）

```bash
npm install
npm run build -w apps/admin      # exit 0
npm run typecheck -w apps/admin  # exit 0
npm run seed -w apps/admin       # 4 posts / 2 tags / 2 comments
# 启动后：
curl -fsS http://127.0.0.1:3000/api/posts   # 200
```
