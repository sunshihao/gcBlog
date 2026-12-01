# Blog 产品规格 v1（binding contract）

目标：一个轻量、可交互的个人博客 —— Remix 3 提供 API + React 管理端，Astro 7 提供静态博客站点，SQLite 存全部数据。没有外部数据库、没有 ORM、没有 UI 框架。

本文件是**契约**：路由、JSON 形状、表名、端口都以这里为准。三方（admin / blog / qa）各自独立实现，不靠互相读代码对齐。

## 1. 技术栈与仓库结构

- Node ≥ 22，npm workspaces（不要 pnpm/yarn）
- `apps/admin` — Remix **3.3.x**（npm `remix@3`）+ React 19 管理端与 JSON API；`better-sqlite3`；`marked` 渲染 markdown；cookie session；手写 CSS
- `apps/blog` — Astro **7.x**，`output: 'static'`；构建时通过 HTTP 从 admin 取内容；交互部分（评论/点赞/搜索）才用浏览器 JS
- `packages/shared` — 只有 TS 类型（`PostSummary`/`Post`/`Comment`/`Tag` 等）+ 纯函数（slugify、readingTime、格式化日期），零运行时依赖
- `apps/admin/db/migrations/*.sql` — SQLite 迁移，按文件名顺序执行；库文件 `apps/admin/data/blog.db`（gitignored）
- `apps/admin/data/uploads/` — 上传的图片，通过 `/uploads/<file>` 提供（gitignored）

## 2. 数据模型（表名、字段名必须一致）

```sql
posts(id INTEGER PK, slug TEXT UNIQUE, title TEXT, excerpt TEXT, content_md TEXT,
      cover_url TEXT, status TEXT CHECK(status IN ('draft','published')),
      featured INTEGER DEFAULT 0, author TEXT, published_at TEXT, created_at TEXT,
      updated_at TEXT, reading_minutes INTEGER)
tags(id INTEGER PK, slug TEXT UNIQUE, name TEXT)
post_tags(post_id INTEGER, tag_id INTEGER, PRIMARY KEY(post_id, tag_id))
comments(id INTEGER PK, post_id INTEGER, author TEXT, email TEXT, body TEXT,
         status TEXT CHECK(status IN ('pending','approved','spam')),
         created_at TEXT, ip_hash TEXT)
reactions(id INTEGER PK, post_id INTEGER, kind TEXT, visitor_hash TEXT, created_at TEXT,
          UNIQUE(post_id, kind, visitor_hash))
views(id INTEGER PK, post_id INTEGER, day TEXT, count INTEGER, UNIQUE(post_id, day))
settings(key TEXT PK, value TEXT)

-- 媒体库（v1.1）
media_groups(id INTEGER PK, slug TEXT UNIQUE, name TEXT, sort INTEGER DEFAULT 0, created_at TEXT)
media(id INTEGER PK, url TEXT UNIQUE, original_name TEXT, mime TEXT, bytes INTEGER,
      width INTEGER, height INTEGER, sha256 TEXT, group_slug TEXT DEFAULT 'uncategorized',
      caption TEXT, alt TEXT, created_at TEXT)
```

时间一律 ISO-8601 UTC 字符串。`visitor_hash`/`ip_hash` = sha256(ip + 每站随机 salt)，不存原始 IP。

## 3. API 契约（JSON，前缀 `/api`）

公开（无需登录）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/posts?status=published&tag=<slug>&page=1&limit=10&q=<kw>` | → `{items:[PostSummary], total, page, limit}` |
| GET | `/api/posts/:slug` | → `Post`；未知 slug → 404 `{error:"not_found"}` |
| GET | `/api/tags` | → `[{slug,name,count}]`（只统计已发布） |
| GET | `/api/posts/:slug/comments` | → 已审核评论 `[{id,author,body,created_at}]` |
| POST | `/api/posts/:slug/comments` | body `{author,email?,body}` → 201 `{id,status:"pending"}`；校验失败 400；同一 IP 10 分钟内 >3 条 → 429 |
| POST | `/api/posts/:slug/reactions` | body `{kind:"like"}` → `{likes:N,reacted:true}`，同一 visitor 幂等 |
| POST | `/api/posts/:slug/views` | → 204，按天累加 |

管理端（除 login 外都必须带会话 cookie，否则 401 `{error:"unauthorized"}`）：

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/auth/login` | `{password}` → 204 + `Set-Cookie: sid=...; HttpOnly; SameSite=Lax; Path=/`；错 401 |
| POST | `/api/auth/logout` | → 204 |
| GET | `/api/auth/me` | → `{authenticated:boolean}` |
| GET | `/api/posts?status=all` | 含草稿 → `{items,total,page,limit}` |
| POST | `/api/posts` | `{title,slug?,excerpt?,content_md,cover_url?,tags?:[],status,featured?,author?}` → 201 `Post` |
| PATCH | `/api/posts/:id` | 部分更新 → 200 `Post`；空 body 或非法字段 → 400 `{error:"validation",details}` |
| DELETE | `/api/posts/:id` | → 204（连带 post_tags/comments/reactions） |
| GET | `/api/comments?status=pending\|approved\|spam\|all` | → `[{id,post_id,post_slug,author,body,status,created_at}]` |
| PATCH | `/api/comments/:id` | `{status}` → 200 |
| POST | `/api/media` | multipart `file`（+ 可选 `group`），png/jpg/jpeg/webp/gif/ico/svg ≤5MB → `{url:"/uploads/xxx.webp"}`（保留旧返回形状） |
| GET | `/api/media?group=<slug>&q=<kw>&page=1&limit=48` | → `{items:[Media], total, page, limit}` |
| PATCH | `/api/media/:id` | `{group?,caption?,alt?,original_name?}` → 200 `Media` |
| DELETE | `/api/media/:id` | → 204（同时删磁盘文件；被文章引用时先返回 409 `{error:"in_use"}`，除非 `?force=1`） |
| GET | `/api/media/groups` | → `[{slug,name,count,sort}]`（含 `uncategorized`） |
| POST | `/api/media/groups` | `{slug,name?,sort?}` → 201 |
| PATCH | `/api/media/groups/:slug` | `{name?,sort?}` → 200 |
| DELETE | `/api/media/groups/:slug` | → 204；组内媒体回落到 `uncategorized`（不删文件） |
| GET | `/api/settings` / PUT `/api/settings` | `{site_title,site_description,social_links{},…}` |
| GET | `/api/export` | 全量 dump `{posts,tags,post_tags,comments}` |

错误统一 `{error:"<code>", details?:any}`；未知资源 404，非法输入 400，未登录 401，限流 429。
所有写操作校验 `Origin` 头与本站一致（CSRF 基本防护）。

`PostSummary` = `{id,slug,title,excerpt,published_at,reading_minutes,tags:[slug],cover_url,featured}`；
`Post` = 上面 + `content_md,author,status,updated_at,likes,views`。

`Media` = `{id,url,original_name,mime,bytes,width,height,group_slug,caption,alt,created_at}`；
`group_slug` 缺省为 `uncategorized`，`uncategorized` 是保留组（不可删、不可改名）。

## 4. 管理端 UI（React）

`/login` → `/`（列表：草稿/已发布/搜索/分页）→ `/posts/new`、`/posts/:id/edit`（markdown 编辑器 + 实时预览 + 标签输入 + 封面上传 + 发布开关 + 删除）→ `/comments`（审核：通过/垃圾）→ `/media` → `/settings` → `/export`。
预览必须与博客端渲染一致（同一个 `marked` 配置）。`Ctrl/Cmd+S` 保存。

### 4.1 媒体库（`/media`）

- 左侧分组栏：全部 / 各分组 / `uncategorized`，显示每组的数量；可新建、改名、删除分组（删除后组内图片回到 `uncategorized`）
- 右侧网格：缩略图 + 文件名 + 尺寸/体积，支持多选
- 操作：拖拽或选择文件批量上传（可指定目标分组）、批量移动到分组、改名、填 caption/alt、复制 Markdown / 复制 URL、删除（被文章引用时提示占用）
- 导入：`npm run import-media -w apps/admin -- --dir <绝对路径> [--group-map] `，按子目录建组（目录名→组名，`--flat` 时全部进 `uncategorized`），按 sha256 去重，跳过 `.DS_Store`/隐藏文件，超过 5MB 的跳过并汇总报告

## 5. 博客端（Astro）

路由：`/`、`/posts/[slug]`、`/tags/[slug]`、`/page/[n]`、`/about`、`/search`、`404`、`/rss.xml`、`/sitemap-index.xml`、`/robots.txt`。

- 首页：精选区 + 最新列表 + 标签云 + 分页
- 文章页：标题/日期/作者/阅读时长/封面/TOC/正文 HTML/标签/点赞/评论区/上下篇/同标签相关
- 搜索：构建期生成 `/search-index.json`，前端纯 JS 过滤
- 主题：跟随系统 + 手动切换（localStorage）
- 性能：文章页客户端 JS < 30KB gzip；无客户端框架
- 无障碍：语义标签、可见焦点、alt、aria-label

## 6. 环境变量

| 变量 | 默认 | 用途 |
|---|---|---|
| `ADMIN_PASSWORD` | `admin`（README 必须警告生产必改） | 登录口令 |
| `ADMIN_PORT` | `3000` | admin 端口 |
| `BLOG_API_URL` | `http://127.0.0.1:3000` | 构建期取内容 |
| `SITE_URL` | `http://localhost:4321` | canonical / RSS / sitemap |
| `SITE_TITLE` / `SITE_DESCRIPTION` | 见 `.env.example` | 站点元信息 |
| `UPLOAD_DIR` | `apps/admin/data/uploads` | 媒体目录 |

仓库根要有 `.env.example`，README 的快速开始必须与原样命令一致可跑。

## 7. 种子数据

`npm run seed -w apps/admin`：3 篇已发布文章（含代码块、图片、长文一篇带 TOC）+ 1 篇草稿 + 2 个标签 + 2 条已审核评论。博客端必须能只靠种子数据完成构建。

## 8. 验收（QA gate）

1. 全新 `git clone` → `npm install` → `npm run build -w apps/admin` 和 `-w apps/blog` 均 exit 0
2. 第 3 节每个端点：状态码、JSON 形状、错误分支都符合
3. 未登录的写操作 401；登录 cookie 为 HttpOnly
4. 种子数据下博客 10 个路由均渲染真实内容；RSS/sitemap 为合法 XML；无死链
5. 评论、点赞、浏览量端到端可用；空/恶意 payload 被拒
6. 仓库不含 `node_modules/`、`*.db`、`.env`、`dist/`、密钥
7. README 命令逐字可用

## 9. 协作纪律

- 只改自己目录；只 `git add` 自己的路径；提交小步、信息有意义
- 推送前 `git pull --rebase --autostash origin main`；禁止 `--force`、禁止重写历史
- 不改本文件；有异议发 `gc mail send mayor`
