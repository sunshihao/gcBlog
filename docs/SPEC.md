# Blog 产品规格 v1（binding contract）

目标：一个轻量、可交互的个人博客 —— Remix 3 提供 API + React 管理端，Astro 7 提供静态博客站点，SQLite 存全部数据。没有外部数据库、没有 ORM、没有 UI 框架。

本文件是**契约**：路由、JSON 形状、表名、端口都以这里为准。三方（admin / blog / qa）各自独立实现，不靠互相读代码对齐。

> **章节编号说明**：1–5 为核心契约；6–8 是随版本追加的主题配置 / 标签分类 / 留言板（内部 `6.x` 子编号承载历次版本演进，引用最多，保持稳定）；9–12 是环境变量、种子数据、验收与协作纪律。三者互不重复。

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
| GET | `/api/export` | 全量 dump `{posts,tags,post_tags,comments,theme,categories,media,guestbook,settings,site}`；`?include=media` 内联上传文件（base64） |
| POST | `/api/import` | 导入导出同构 JSON（`?confirm=1` 或 body `{confirm:true}`，否则 400；`mode:merge|replace`，replace 需 `ADMIN_ALLOW_RESET=1`，见 §6.11） |

错误统一 `{error:"<code>", details?:any}`；未知资源 404，非法输入 400，未登录 401，限流 429。
所有写操作校验 `Origin` 头与本站一致（CSRF 基本防护）。

`PostSummary` = `{id,slug,title,excerpt,published_at,reading_minutes,tags:[slug],cover_url,featured}`；
`Post` = 上面 + `content_md,author,status,updated_at,likes,views`。

`Media` = `{id,url,original_name,mime,bytes,width,height,group_slug,caption,alt,created_at}`；
`group_slug` 缺省为 `uncategorized`，`uncategorized` 是保留组（不可删、不可改名）。

## 4. 管理端 UI（React）

**信息架构（固定）**：顶部只有 5 个 tab —— **文章 / 评论 / 媒体 / 主题 / 设置**。新增能力一律挂到既有 tab 下的二级导航或分区，**不要新增顶部 tab**。

- 「文章」下的二级导航：**文章列表 / 标签 / 分类**（`/`、`/tags`、`/categories` 都高亮「文章」）
- 「设置」下的分区：**站点设置 / 备份与恢复**（`/export` 归这里，直达时重定向到设置页备份分区；备份分区内含「导出 / 导入」两个 tab，见 §6.11）
- 其余：评论（`/comments`）、媒体（`/media`）、主题（`/theme`）各自单页

`/login` → `/`（列表：草稿/已发布/搜索/分页）→ `/posts/new`、`/posts/:id/edit`（markdown 编辑器 + 实时预览 + 标签输入 + 封面上传 + 发布开关 + 删除）→ `/comments`（审核：通过/垃圾）→ `/media` → `/settings` → `/export`。
预览必须与博客端渲染一致（同一个 `marked` 配置）。`Ctrl/Cmd+S` 保存。

### 4.1 媒体库（`/media`）

- 左侧分组栏：全部 / 各分组 / `uncategorized`，显示每组的数量；可新建、改名、删除分组（删除后组内图片回到 `uncategorized`）
- 右侧网格：缩略图 + 文件名 + 尺寸/体积，支持多选
- 操作：拖拽或选择文件批量上传（可指定目标分组）、批量移动到分组、改名、填 caption/alt、复制 Markdown / 复制 URL、删除（被文章引用时提示占用）
- 导入：`npm run import-media -w apps/admin -- --dir <绝对路径> [--group-map] `，按子目录建组（目录名→组名，`--flat` 时全部进 `uncategorized`），按 sha256 去重，跳过 `.DS_Store`/隐藏文件，超过 5MB 的跳过并汇总报告

## 5. 博客端（Astro）

路由：`/`、`/posts/[slug]`、`/page/[n]`、`/archives`、`/tags/[slug]`、`/categories/[slug]`、`/categories`、`/about`、`/friends`、`/message-board`、`/search`、`404`、`/rss.xml`、`/sitemap-index.xml`、`/robots.txt`、`/search-index.json`。

两个可由主题开关关闭的路由：`/friends`（`page_config.friends_enabled=false` 时不产出）、`/message-board`（留言板关闭时同）。静态构建下「关闭」= `getStaticPaths()` 返回 `[]`，因此不生成 HTML，静态主机自然 404。

- 首页：精选区 + 最新列表 + 标签云 + 分页
- 文章页：标题/日期/作者/阅读时长/封面/TOC/正文 HTML/标签/点赞/评论区/上下篇/同标签相关
- 搜索：构建期生成 `/search-index.json`，前端纯 JS 过滤
- 主题：跟随系统 + 手动切换（localStorage）
- 性能：文章页客户端 JS < 30KB gzip；无客户端框架
- 无障碍：语义标签、可见焦点、alt、aria-label

## 9. 环境变量

| 变量 | 默认 | 用途 |
|---|---|---|
| `ADMIN_PASSWORD` | `admin`（README 必须警告生产必改） | 登录口令 |
| `ADMIN_PORT` | `3000` | admin 端口 |
| `BLOG_API_URL` | `http://127.0.0.1:3000` | 构建期取内容 |
| `SITE_URL` | `http://localhost:4321` | canonical / RSS / sitemap |
| `SITE_TITLE` / `SITE_DESCRIPTION` | 见 `.env.example` | 站点元信息 |
| `UPLOAD_DIR` | `apps/admin/data/uploads` | 媒体目录 |

仓库根要有 `.env.example`，README 的快速开始必须与原样命令一致可跑。

## 10. 种子数据

`npm run seed -w apps/admin`：3 篇已发布文章（含代码块、图片、长文一篇带 TOC）+ 1 篇草稿 + 2 个标签 + 2 条已审核评论。博客端必须能只靠种子数据完成构建。

## 11. 验收（QA gate）

1. 全新 `git clone` → `npm install` → `npm run build -w apps/admin` 和 `-w apps/blog` 均 exit 0
2. 第 3 节每个端点：状态码、JSON 形状、错误分支都符合
3. 未登录的写操作 401；登录 cookie 为 HttpOnly
4. 种子数据下博客 10 个路由均渲染真实内容；RSS/sitemap 为合法 XML；无死链
5. 评论、点赞、浏览量端到端可用；空/恶意 payload 被拒
6. 仓库不含 `node_modules/`、`*.db`、`.env`、`dist/`、密钥
7. README 命令逐字可用

## 12. 协作纪律

- 只改自己目录；只 `git add` 自己的路径；提交小步、信息有意义
- 推送前 `git pull --rebase --autostash origin main`；禁止 `--force`、禁止重写历史
- 不改本文件；有异议发 `gc mail send mayor`

## 6. 主题配置（Theme Config，v1.2）

参考实现：`halo-theme-dream2.0-plus`（MIT，Nineya / 宏尘极客）——它的 10 组 180 个字段里，我们只取**博客真的会用到**的 7 组 51 个键；其余（安全链接、PWA、鼠标特效、PJAX、Console 按钮、友链交换信息）v1 不做。

存储：`theme_config(id INTEGER PK, key TEXT UNIQUE, value TEXT, updated_at TEXT)`，`value` 存 JSON 标量（字符串/布尔/数字/数组都先 `JSON.stringify`）。缺省值来自代码里的 schema（`apps/admin/app/theme/schema.ts"`），库里只存被改过的键。

### 6.1 键列表（v1）

| 组 | 键 | 类型 | 默认 | 含义 |
|---|---|---|---|---|
| basic_info | site_title | text | Gas City Blog | 站点标题 |
| | site_subtitle | text | 记录、思考与折腾 | 副标题（hero 下方） |
| | site_description | textarea | 一个轻量、可交互的个人博客 | SEO 描述 |
| | author_name | text | Gas City | 作者 |
| | author_avatar | attachment | "" | 头像 URL |
| | logo | attachment | "" | 站点头像/圆标 |
| | logo_night | attachment | "" | 暗色 logo |
| | footer_text | text | © 2026 Gas City Blog | 页脚版权 |
| | footer_image | attachment | "" | 页脚背景图片（媒体库选择，留空隐藏） |
| | footer_image_position | select(left / center / right) | center | 页脚背景图片位置 |
| | icp | text | "" | 备案号 |
| | social_github / social_x / social_email | text | "" | 社交链接 |
| | index_notice | text | "" | 首页顶部通知条 |
| | document_hidden_title / document_visible_title | text | "" | 离屏时标题文案 |
| basic_style | accent_color | color | #89a876 | 强调色 |
| | font_size | select(15/16/17/18) | 17 | 正文基准字号 |
| | content_width | number(640-900) | 734 | 正文列宽 px |
| | default_dark | switch | true | 默认暗色 |
| | show_theme_toggle | switch | true | 显示亮暗切换 |
| | hero_image | attachment | "" | 首页封面图 |
| | hero_height | select | '70' | 封面高度：70 / 85 / 100（vh，100 为整屏） |
| | hero_video_fit | select(cover/width/height) | 'cover' | 封面视频适配：cover 自适应铺满 / width 横向完整（宽度不裁）/ height 纵向完整（高度不裁）；仅对视频生效，手机竖屏固定自适应铺满；纵向完整时标题/波浪限制在视频可见区域内 |
| | hero_title_position | select | 'center' | 首页标题位置：center / bottom-left / bottom-right / hidden |
| | noise_overlay | switch | true | 颗粒遮罩 |
| post | default_cover | attachment | "" | 默认文章封面 |
| | list_cover_mode | select(full/left/none) | left | 列表封面模式 |
| | meta_author / meta_date / meta_category / meta_tags / meta_views / meta_reading | switch | 见默认 | 详情页元信息开关 |
| | show_toc | switch | true | 目录 |
| | show_related | switch | true | 相关文章 |
| | show_prev_next | switch | true | 上下篇 |
| sidebar | sidebar_widgets | list | ["profile","categories","tags","recent","random","notice"] | 展示哪些部件及顺序 |
| | sidebar_sticky | switch | true | 侧栏吸顶 |
| | profile_location | text | "" | 资料卡位置文案 |
| | profile_stats | select(posts/visits/none) | posts | 资料卡统计 |
| page_config | friends_intro | textarea | "" | 友链页说明 |
| | friends_avatar_default | attachment | "" | 友链默认头像 |
| | archives_group | select(year/month) | year | 归档分组方式 |
| pop_notice | pop_enabled | switch | false | 弹窗通知开关 |
| | pop_title | text | "" | 标题 |
| | pop_content | textarea | "" | 内容（允许 HTML） |
| | pop_button | text | 我知道了 | 按钮文案 |
| | pop_mode | select(once/session/always) | once | 频率 |
| | pop_delay | number(0-30) | 1 | 延迟秒 |
| custom | external_css | text | "" | 外链 CSS |
| | inline_css | code | "" | 内联 CSS |
| | external_js | text | "" | 外链 JS（body 尾部） |
| | inline_js | code | "" | 内联 JS（body 尾部） |

### 6.2 接口

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/theme` | 公开 | `{version, values:{key:value}, updated_at}`，已合并默认值 |
| GET | `/api/theme/schema` | 管理员 | `{groups:[{id,label,fields:[{key,label,type,default,options?,help?,min?,max?}]}]}` |
| PUT | `/api/theme` | 管理员 | body `{values:{k:v}}` → `{updated:n}`；未知键 400、类型/枚举不符 400 |
| POST | `/api/theme/reset` | 管理员 | body `{group?}` → 200；缺省重置全部 |

### 6.3 管理端 UI

`/theme`：左侧 7 个分组（含字段数与「已改」标记），右侧表单按 `type` 渲染控件（text / textarea / switch / select / color / number / range / attachment（URL 输入 + 从媒体库选择）/ code 等宽字体 / list（可拖动排序）），每字段带 label + help；底部「保存」「恢复本组默认」；保存成功 toast，失败列出字段级错误。

### 6.4 博客端消费

构建期 `GET /api/theme`（不可达时用内置默认值并打印警告，不阻断构建），落地：
- `<head>`：title / description / 强调色 CSS 变量 / 自定义 CSS（inline 与 external）
- header：logo、导航（首页/归档/标签/分类/关于/友链，页面不存在则隐藏）
- 首页：hero（图片、标题、副标题、全屏开关）、通知条
- 列表/详情：封面模式、元信息开关、目录、相关、上下篇
- 侧栏：按 `sidebar_widgets` 顺序渲染 profile / categories / tags / recent / random / notice，移动端收进抽屉
- 页脚：版权、备案、社交链接
- 弹窗通知与离屏标题脚本（`pop_mode`/`pop_delay` 生效）
- 自定义 JS 注入仅限站点所有者，构建时原样输出并在 README 标注风险

## 7. 标签与分类（v1.3）

博客的常识结构：**一篇文章一个分类（单选，可为未分类）+ 任意多个标签**。分类有层级概念但 v1 只做单层；标签是扁平集合。

### 7.1 数据模型

```sql
categories(id INTEGER PK, slug TEXT UNIQUE, name TEXT, description TEXT,
           sort INTEGER DEFAULT 0, created_at TEXT)
-- posts 增加一列
ALTER TABLE posts ADD COLUMN category_id INTEGER REFERENCES categories(id);
```
`uncategorized`（名称「未分类」）为保留分类：不可删、不可改 slug，文章删除分类时默认落到它。

### 7.2 接口

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/tags?q=&page=&limit=` | 公开 | `{items:[{id,slug,name,count}],total,page,limit}`，`count` 只统计已发布 |
| POST | `/api/tags` | 管理员 | `{name,slug?}` → 201；slug 冲突 409 |
| PATCH | `/api/tags/:id` | 管理员 | `{name?,slug?}` → 200；改 slug 连带更新引用 |
| DELETE | `/api/tags/:id` | 管理员 | 204；被文章使用返回 409 `{error:"in_use",count}`，`?force=1` 从文章上摘除后删除 |
| POST | `/api/tags/merge` | 管理员 | `{from:[slug],to:slug}` → `{merged:n}`，重复引用去重 |
| GET | `/api/categories` | 公开 | `{items:[{id,slug,name,description,count,sort}],total}` |
| POST | `/api/categories` | 管理员 | `{name,slug?,description?,sort?}` → 201 |
| PATCH | `/api/categories/:id` | 管理员 | `{name?,slug?,description?,sort?}` → 200；改 slug 连带更新文章 |
| DELETE | `/api/categories/:id?reassign=<slug>` | 管理员 | 204；文章默认转移到 `reassign` 或 `uncategorized`；`uncategorized` 本身不可删 |

文章接口补充：
- `POST/PATCH /api/posts` 接受 `category`（分类 slug，缺省 `uncategorized`）与 `tags`（标签 slug 数组，缺省 `[]`）
- `Post` 形状新增 `category:{id,slug,name}`；`tags` 仍是 slug 数组
- `GET /api/posts?category=<slug>` 过滤；`GET /api/posts?tag=<slug>` 保持原语义
- 公开列表/详情里出现的分类必须只来自已发布文章（分类计数同理）

### 7.3 管理端 UI

- `/tags`：表格（名称、slug、已发布文章数、操作）；新建；行内改名/改 slug；多选 → 「合并到…」选择目标标签；删除（占用时提示「还有 N 篇在用」，提供强制摘除）
- `/categories`：列表（名称、slug、描述、排序、文章数）；新建/编辑/删除；删除时选择「转移到哪个分类」，默认「未分类」；`未分类` 行不可删、slug 不可改
- 文章编辑器：分类改为**单选下拉**（可现场新建），标签保持多选（可现场新建、显示每项文章数）
- 两页都有空态、搜索、分页（每页 50）

### 7.4 博客端

- 新增 `/categories/[slug]` 列表页（复用归档/标签页版式）与导航项「分类」
- 文章页的分类标签、侧栏「分类」部件、列表卡片上的分类，全部改用真实 `category`（不再取首个标签）
- 标签页 `/tags/[slug]`、`/tags` 索引保持，计数与后台一致

### 7.5 迁移与回填

`0004_tags_categories.sql`：建表 → `posts.category_id` → 回填：每篇文章若其**第一个标签**存在，则按该标签建同名同 slug 的分类并归入；无标签的归 `uncategorized`。回填后 `posts` 里不再有 NULL 分类。

### 6.5 v1.4 扩展（对齐 Dream2.0 Plus 的 settings）

在既有 7 组 51 键基础上补 41 键，并新增 1 个分组 `enhance`（增强）。合计 **8 组 92 键**。命名尽量贴主题原字段，便于对照。

| 组 | 键 | 类型 | 默认 | 含义 |
|---|---|---|---|---|
| basic_info | favicon | attachment | "" | 站点图标（`<link rel=icon>`） |
| | time_format | select(YYYY-MM-DD / YYYY年M月D日 / MMM D, YYYY) | YYYY-MM-DD | 全站日期格式 |
| | police_icp | text | "" | 公安备案号（页脚） |
| | site_birthday | date | "" | 建站日期（用于「已运行 N 天」） |
| | copy_notice | text | "" | 复制正文时追加的说明 |
| | footer_layout | select(simple / two-col) | simple | 页脚版式 |
| | referrer_policy | select(no-referrer / strict-origin-when-cross-origin / 空) | strict-origin-when-cross-origin | 外链 referrer 策略 |
| basic_style | accent_night | color | #cbba7d | 暗色强调色 |
| | font_family | select(system / serif / rounded / mono) | system | 正文字体族 |
| | bg_image | attachment | "" | 站点背景图（非首页） |
| | bg_blur | switch | true | 背景图模糊 |
| | banner_hide_mask | switch | false | 隐藏 Banner 遮罩 |
| | banner_description | text | "" | Banner 副文案（优先于 site_subtitle） |
| | toc_style | select(aside / drawer / both) | both | 目录形态 |
| | sidebar_width | number(220-380) | 300 | 侧栏宽度 px |
| | show_progress | switch | true | 顶部阅读进度条 |
| post | top_cover_mode | select(full / small / none) | full | 置顶文章封面模式 |
| | show_breadcrumb | switch | true | 详情页面包屑 |
| | show_copyright | switch | true | 版权声明块 |
| | copyright_text | textarea | "本文作者：{{author}}，转载请注明出处。" | 版权文案，支持 `{{author}}` `{{url}}` |
| | image_max_height | number(200-800) | 480 | 正文图片最大高度 px |
| | code_fold | switch | false | 超过 20 行的代码块默认折叠 |
| | show_share | switch | false | 分享按钮（复制链接/微博） |
| | list_page_size | number(6-24) | 10 | 首页每页文章数 |
| sidebar | widget_categories_limit | number(3-20) | 8 | 分类部件条数上限 |
| | widget_tags_limit | number(3-30) | 15 | 标签部件条数上限 |
| | widget_recent_limit | number(3-10) | 5 | 最新文章条数上限 |
| page_config | search_enabled | switch | true | 站内搜索入口 |
| | message_board_enabled | switch | false | 留言板页开关 |
| | message_board_intro | textarea | "" | 留言板说明 |
| | friends_apply_url | text | "" | 友链申请地址 |
| | tag_colors | switch | false | 标签随机配色徽标 |
| enhance | back_to_top | switch | true | 回到顶部按钮 |
| | code_copy | switch | true | 代码块复制按钮 |
| | css_preview | switch | true | CSS 代码块实时预览（可编辑源码 + 沙盒预览） |
| | css_preview_layout | select(side/stack) | side | CSS 预览默认布局：左右并排 / 上下堆叠 |
| | lightbox | switch | true | 图片点击放大 |
| | external_new_tab | switch | true | 外链新窗口打开 |
| | reading_progress | switch | true | 段落阅读进度（与 show_progress 独立，按滚动比例显示） |
| | smooth_scroll | switch | true | 锚点平滑滚动 |
| custom | external_js_head | text | "" | 外链 JS（head） |
| | inline_js_head | code | "" | 内联 JS（head） |
| | head_extra_html | code | "" | 追加到 `</head>` 前的原始 HTML（如统计脚本） |

约束：新增键必须由 schema 驱动（`/api/theme/schema` 自动带出，管理端零硬编码）；非法枚举值 400；`enhance` 组在管理端显示为「增强」。

## 8. 留言板（Guestbook，v1.5）

与文章评论分开：留言不属于任何文章，按时间倒序展示，管理员可回复。

### 8.1 数据模型

```sql
guestbook(id INTEGER PK, author TEXT, email TEXT, body TEXT,
          status TEXT CHECK(status IN ('pending','approved','spam')) DEFAULT 'pending',
          created_at TEXT, ip_hash TEXT, reply_body TEXT, reply_at TEXT)
```

### 8.2 接口

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/guestbook?page=1&limit=20` | 公开 | 仅 `approved`，按 `created_at DESC` → `{items:[{id,author,body,created_at,reply_body,reply_at}],total,page,limit}`（**不回 email**） |
| POST | `/api/guestbook` | 公开 | `{author,email?,body,website?}` → 201 `{id,status:"pending"}`；`website` 是蜜罐，非空直接 400；同 IP 10 分钟 > 3 条 → 429 |
| GET | `/api/guestbook?status=pending\|approved\|spam\|all` | 管理员 | 含 `email`，分页同公开 |
| PATCH | `/api/guestbook/:id` | 管理员 | `{status?, reply_body?}` → 200；`reply_body` 非空时写 `reply_at` |
| DELETE | `/api/guestbook/:id` | 管理员 | 204 |

校验：`author` 1–30 字、`body` 2–2000 字、`email` 可选但格式要合法；错误统一 `{error,details}`。

### 8.3 管理端

评论页（`/comments`）加二级 tab：**文章评论 / 留言板**（不新增顶部 tab）。留言板 tab：待审核/已通过/垃圾筛选、列表显示作者+email+内容+时间、通过/拒绝、回复输入框（内联保存）、删除。

### 8.4 博客端

`/message-board`（受主题键 `page_config.message_board_enabled` 控制；关闭时该路由 404 且导航不显示）：
- 顶部说明 `message_board_intro`（支持纯文本换行）
- 表单：昵称、邮箱（可不填）、内容、隐藏蜜罐 `website`；提交成功提示「已提交，审核后展示」
- 列表：倒序分页（每页 20）、显示管理员回复块、相对时间
- 空态、加载态、错误态齐全；不引入客户端框架

### 6.6 v1.6：侧栏位置/排序 + 网易云音乐部件

在 `sidebar` 组补 6 个键，并把 `music` 加入部件白名单。合计 **8 组 98 键**。

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `sidebar_position` | select(left / right) | right | 部件侧栏停靠在哪一侧；`left` 时与左栏导航同列，TOC 仍留在右侧 |
| `sidebar_order_hint` | — | — | 顺序由既有 `sidebar_widgets` 数组决定（前端按数组顺序渲染，管理端支持上移/下移/拖拽） |
| `music_enabled` | switch | false | 是否显示音乐部件 |
| `music_type` | select(song / playlist) | song | 单曲或歌单 |
| `music_id` | text | "" | 网易云 ID；也接受完整链接（`id=123456` 自动提取） |
| `music_autoplay` | switch | false | 自动播放（浏览器通常拦截，仅作尝试） |
| `music_height` | number(66-430) | 66 | 播放器高度 px（单曲 66，歌单建议 430） |

实现约定：
- 渲染：`<iframe src="https://music.163.com/outchain/player?type=<2|0>&id=<id>&auto=<0|1>&height=<h>" loading="lazy" allow="autoplay">`，`type=2` 单曲、`type=0` 歌单；宽度 100%。
- 部件白名单：`sidebar_widgets` 的 options 增加 `music`；顺序即数组顺序。
- 校验：`music_id` 必须能解析出纯数字（URL 里取 `id=`），否则 400；`music_height` 越界 400。
- 管理端：`list` 字段提供上移/下移（可选拖拽），改动即保存；`sidebar_position` 用分段选择器。
- 关闭时（`music_enabled=false`）即使 `music` 在数组里也不渲染，且不占位。

### 6.7 v1.7：公安备案 / 文章赞赏 / 鼠标样式

参考主题的对应实现：`templates/footer/security.html`（公安备案行）、`templates/main/admire.html` + `settings.yaml` 的 `enable_post_donate / post_donate_style / donate_wechat / donate_alipay`（赞赏块）、`src/css/cursor.less` + `cursor_style/cursor_move/cursor_click`（光标）。我们只取**能落地且不背资源包**的部分。

#### 6.7.1 公安备案（basic_info）

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `police_icp` | text | "" | 已有键，内容为「粤公网安备 44030502001234号」这种整串文本 |
| `police_icp_url` | text | https://beian.mps.gov.cn/ | 点击跳转的备案查询地址（可留空则纯文本） |

页脚渲染：内联盾牌 SVG（14px）+ 文本 + 可选链接，紧跟在 ICP 行同一排；`police_icp` 为空则整块不渲染。管理端该字段 help 提示格式与官方查询链接。

#### 6.7.2 文章赞赏（post 组 + posts 表）

主题键（`post` 组，+5）：

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `donate_enabled` | switch | false | 全局默认：文章底部是否显示赞赏块 |
| `donate_title` | text | 赞赏 | 区块标题 |
| `donate_note` | text | 如果这篇文章对你有帮助，可以请作者喝杯咖啡。 | 说明文案 |
| `donate_wechat` | attachment | "" | 微信收款二维码 |
| `donate_alipay` | attachment | "" | 支付宝收款二维码 |

数据层：`posts` 增加 `donate_enabled INTEGER NULL`（NULL=跟随全局，0=关闭，1=开启）。
接口：`Post` 增加 `donate_enabled: boolean|null`；`POST/PATCH /api/posts` 接受该字段（三态）。
管理端：文章编辑器加「赞赏」三态选择（跟随全局 / 显示 / 隐藏）。
博客端：文章页底部渲染赞赏块——标题 + 说明 + 两个二维码（各 160px，圆角 8px，悬停放大 1.03），缺图的渠道不渲染；全局关且文章为 NULL 时整块不出现；两图都缺时即使开启也隐藏整块。

#### 6.7.3 鼠标样式（enhance 组，+3；v1.9 起由 §6.9.7 取代）

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `cursor_style` | select(none / custom) | none | none=系统指针；custom=用 `cursor_custom` 作为全局指针 |
| `cursor_custom` | attachment | "" | 32×32 PNG/`cur` 的指针图，`cursor: url(...) 0 0, auto` |
| `cursor_click_effect` | select(none / ripple) | none | ripple=点击处扩散一圈强调色波纹（纯 CSS 动画，≤20 行 JS） |

明确不做：主题那 12 套预设光标资源（OwO/UwU/breeze/mellow…）——体积与授权都不合适；鼠标拖尾/跟随特效同样不做（吃性能）。`cursor_click_effect` 必须在 `prefers-reduced-motion` 下自动关闭。

### 6.8 v1.8：侧栏部件单独指定左/右

在不新增键的前提下，`sidebar_widgets` 数组的条目支持可选方向后缀：

```json
["profile", "categories@left", "music@right"]
```

- 条目语法：`id` / `id@left` / `id@right`。
  - 无后缀 = 跟随 `sidebar_position`（现有行为不变；已存库的旧数组无需迁移）。
  - `@left` / `@right` = 该部件固定停靠在该侧；同侧内部顺序仍按数组顺序。
- 白名单不变（profile / categories / tags / recent / random / notice / music）；`@` 前的 id 必须命中 `options`，否则 400 `invalid_item`。
- 非法后缀（如 `profile@up`、`profile@`）→ 400 `{error:"validation",details:{sidebar_widgets:"invalid_side"}}`，不静默丢弃。
- 去重按 id：同一部件以不同后缀出现两次时，保留首次出现的位置、取后出现条目的值（`["tags@left","tags@right"]` → `["tags@right"]`）。
- `GET /api/theme` 原样返回带后缀的字符串数组；`PUT /api/theme` 接受同样形状，`GET /api/theme/schema` 的该字段带 `itemSides:["left","right"]`。
- 管理端 `/theme` 侧栏部件列表每行提供「默认 / 左 / 右」下拉（另有拖拽与 ↑/↓ 排序）；选「默认」写回纯 id。`sidebar_position` 的 help 文案：「未单独指定方向的部件默认停靠在这侧」。
- 博客端：按条目的后缀决定渲染在哪一侧；无后缀部件落在 `sidebar_position` 指定的一侧。

### 6.9 v1.9：导航 / 友链 / 文章图片 / 顶部波浪 / 音乐开关

#### 6.9.1 顶部导航（page_config 组，+1）

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `nav_items` | list | `["home","archives","tags","categories","about","guestbook","friends"]` | 顶部导航项与顺序 |

- 可选值：`home`、`archives`、`tags`、`categories`、`about`、`guestbook`、`friends`、`search`、`rss`。
- 顺序即显示顺序；不在列表中的不显示；数组为空或键缺失时前台回退默认顺序（home, archives, tags, categories, about, guestbook, friends）。
- 管理端 `/theme` 用带中文名的排序控件（首页/归档/标签/分类/关于/留言板/友链/搜索/RSS），支持 ↑/↓ 排序与勾选显隐（从列表移除即隐藏）。
- 校验：未知条目 → 400 `{error:"validation",details:{nav_items:"invalid_nav_item"}}`。

#### 6.9.2 友链开关（page_config 组，+1）

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `friends_enabled` | switch | true | 关闭后前台导航不显示友链入口、`/friends` 返回 404 |

#### 6.9.3 文章图片默认展示（post 组，+6）

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `image_max_width` | select(100% / 720px / 560px) | 100% | 正文图片最大宽度 |
| `image_align` | select(center / left / right) | center | 正文图片水平对齐 |
| `image_radius` | number(0–24) | 8 | 正文图片圆角（px） |
| `image_shadow` | switch | false | 正文图片轻量阴影 |
| `image_zoom` | switch | true | 点击图片灯箱放大 |
| `image_caption` | switch | true | 用图片 alt 作为 figcaption 图注 |

#### 6.9.4 顶部波浪（basic_style 组，+4）

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `wave_enabled` | switch | true | 首页顶部装饰波浪 |
| `wave_height` | number(24–160) | 60 | 波浪高度（px） |
| `wave_speed` | number(0–3) | 1 | 动画速度倍率，0 表示静止 |
| `wave_opacity` | number(0–1) | 1 | 波浪不透明度 |

#### 6.9.5 音乐播放器开关（sidebar 组，+2）

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `music_dark_fit` | switch | true | 播放器外框深色适配：开启时外框使用深色衬底，与深色主题融合；关闭时跟随页面主题的浅色外观 |
| `music_auto_height` | switch | true | 播放器高度自适应：开启时按类型自动取高度（单曲 66px、歌单 430px），忽略 `music_height`；关闭时按 `music_height` 渲染 |

附：本版把 `sidebar_sticky` 的默认值从 `true` 改为 `false`（左右侧栏默认不吸顶滚动）；老配置里显式存了 `true` 的仍按 `true` 渲染，无需迁移。文章置顶见 6.9.6。

#### 6.9.7 鼠标样式预设（v1.9 增补，blog-0re）

v1.7 的 `cursor_style` / `cursor_custom`（§6.7.3）由 `enhance` 组的三个新键取代（净 +1 键）：

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `cursor_preset` | select(system / minimal / dot / cartoon / neon / pixel / crosshair / custom) | system | 全局指针风格；中文名：系统默认 / 商务 / 极简圆点 / 卡通 / 霓虹 / 像素 / 准星 / 自定义上传 |
| `cursor_image` | attachment | "" | `custom` 使用的 32×32 PNG / `.cur` 光标图；缺图时前台回退系统指针 |
| `cursor_hotspot` | text | `4,4` | 指针热点 `x,y`（0–64，逗号或空格分隔），保存时归一化为 `x,y` |

- 校验：`cursor_preset` 只接受上表 8 个值，其它 400 `{error:"validation"}`（`expected_one_of:…`）；
  `cursor_hotspot` 非法 400 `{"details":{"cursor_hotspot":"expected_hotspot"}}`。
- `cursor_preset=custom` 而 `cursor_image` 为空时**不阻断保存**：`PUT /api/theme` 照常成功，
  并在响应的 `warnings` 里提示「前台会回退系统指针」（与侧栏部件警告同一个字段）。
- 管理端 `/theme` 的「鼠标指针」渲染为 8 张预览卡片（32px 内联 data-URI 光标图 + 中文名，
  选中高亮）；`custom` 卡片带「上传」按钮，选中后在下方展开光标图（媒体库/上传）与热点输入。
- 实现约束（博客端）：仅 `@media (hover: hover) and (pointer: fine)` 生效；输入框 / `textarea`
  保持 `text` 光标，触摸设备保持系统样式；光标图加载失败回退 `auto`；点击特效在
  `prefers-reduced-motion` 下自动关闭。
- 兼容：旧 `cursor_style` / `cursor_custom` 键为 v1.7 遗留，管理端不再下发；博客端仍按
  `custom` + 非空图片自动映射到新预设。

#### 6.10 v1.10：「背景质感」组（blog-lex，+15 键）

新增分组 `texture`（「背景质感」，放在「文章」之后、「侧栏」之前），共 15 键。
参考页：`docs/reference/texture-background.html`，移植说明：`docs/texture-background-port.md`。

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `bg_texture_enabled` | switch | false | 总开关；关闭时前台不输出纹理节点与 CSS 变量 |
| `bg_texture_scope` | multi(home / post / archive / page / site / body / hero) | `["home","post"]` | 生效范围（多选） |
| `bg_pattern` | select(none / floral / daisy / badge / deco / argyle / star / chevron / sunburst) | none | 主图案；中文名：无 / 复古花卉 / 小碎花 / 复古徽章 / 装饰艺术 / 菱格 / 星芒 / 山形纹 / 日芒 |
| `bg_pattern_sub` | 同上 | none | 副图案；平铺尺寸为主图案的 1.8 倍 |
| `bg_pattern_opacity` | range(0–100) | 100 | 主图案图层透明度（%） |
| `bg_pattern_sub_opacity` | range(0–100) | 45 | 副图案图层透明度（%） |
| `bg_grain` | range(0–100) | 60 | 纸张颗粒强度（%），0 不输出颗粒层 |
| `bg_vignette` | range(0–100) | 50 | 暗角强度（%），0 不输出暗角层 |
| `bg_pattern_scale` | range(50–200) | 100 | 图案平铺尺寸倍率 |
| `bg_color` | color | #1f3b31 | 亮色主题底色 |
| `bg_line_color` | color | #e9d8a6 | 亮色主题线色 |
| `bg_color_dark` | color | #1c1b1a | 暗色主题底色（「按主题区分」关闭时不生效） |
| `bg_line_color_dark` | color | #f4efe3 | 暗色主题线色（同上） |
| `bg_texture_fixed` | switch | true | `background-attachment: fixed` |
| `bg_texture_theme_aware` | switch | true | 亮/暗主题分别使用两套底色与线色 |

- **生效范围**：`site` 选中时忽略其它选项（保存序列化为 `["site"]`）；`body` 与 `hero`
  互斥，同时选中时保留 `hero`（`normalizeTextureScope`，`packages/shared/src/texture.ts`）。
  归一化在服务端保存时执行，`GET /api/theme` 返回归一化后的值。
- **校验**：图案值不在上表 → 400 `{"details":{"bg_pattern":"expected_one_of:…"}}`；
  scope 条目非法 → 400 `invalid_item`；所有 range 越界 → 400 `too_small` / `too_large`
  （沿用既有 number/range 规则）；颜色必须是 `#rgb` / `#rrggbb`（沿用 color 规则）。
- **对比度提示**：主、副图案透明度同时 > 70 时，`PUT /api/theme` 照常成功，但在
  `warnings` 里提示暗色主题下可能压低正文对比度（与侧栏部件警告同一字段，不阻断保存）。
- **管理端** `/theme` 的 `texture` 组用自定义渲染：主/副图案各 9 张 48×48 缩略图卡片
  （内联 data-URI SVG，与博客端同一份图案定义，抽在 `packages/shared/src/texture.ts`）、
  5 个滑杆（range + 数值输出）、scope 多选 chip（site 与 body/hero 的互斥关系在 UI 上
  置灰可见）、亮/暗两套颜色、两个开关；右侧固定 320×200 实时预览（亮/暗切换），
  关闭总开关时其余控件置灰；「恢复默认」把整组键重置为默认值（本地修改，需保存）。
- **博客端**（渲染属 astro-dev）：图案为内联 SVG data-URI，透明度走独立的 `::before` /
  `::after` 图层 + CSS 变量（`--tex-pattern` / `--tex-opacity` / `--tex-grain` 等，
  见共享模块 `textureCssVariables()`）；构建期按 scope 输出 `data-texture-scope`；
  `bg_texture_enabled=false` 时不输出任何纹理节点。

### 6.11 v1.11：备份与恢复（导出 / 导入，blog-7p4）

「设置 → 备份与恢复」是整站迁移入口，API 见 §3 的 `/api/export` 与 `/api/import`。

**导出**（`GET /api/export`，管理员）在 v1 的
`posts / tags / post_tags / comments` 四表（原形状不变）之上增加：

| 字段 | 形状 | 说明 |
|---|---|---|
| `theme` | `{version, values}` | 合并默认值后的全量主题配置（含 §6.10 的 15 个背景质感键） |
| `categories` | 表行数组 | `categories` 全量 |
| `media` | `{items, groups, files?}` | `media` 与 `media_groups` 表行；`files` 仅在 `?include=media` 时出现（base64 内联 `{url,name,mime,bytes,base64}`） |
| `guestbook` | 表行数组 | 留言板全量 |
| `settings` | 对象 | 站点设置（保留键 `_` 前缀不导出） |
| `site` | `{schema, exported_at, software}` | 导出格式版本（当前 1）、时间、软件标识 |

上传文件本体默认不内联（体积大）；迁移文件推荐 `rsync apps/admin/data/uploads/`，
或 `?include=media` 一次性打包（导入时配合 `?include=media` 落盘）。

**导入**（`POST /api/import`，管理员）接受与导出同构的 JSON：

- 确认：body `{confirm:true}` 或 query `?confirm=1`，否则 400 `{error:"confirm_required"}`；
  非法 JSON 400 `{details:{body:"invalid_json"}}`。
- 模式（`mode`，缺省 `merge`）：
  - `merge`：文章按 slug 更新/新增；标签按 name 去重（slug 冲突复用现有行）；
    分类按 slug；主题只覆盖文件里提供的键（未知键计入 `theme.skipped`，不报错）；
    媒体只登记不存在的 url；评论与留言追加且 `status='pending'`；设置覆盖同名键。
    带 `posts[].id` / `categories[].id` / `tags[].id` 与 `post_tags` 的导出文件也能正确
    映射（导入端把所有原始 id 换成 slug 再关联，本库 id 不必与导出文件一致）。
  - `replace`：先清空 posts/tags/post_tags/comments/reactions/views/categories（保留
    `uncategorized`）/media/media_groups/guestbook/theme_config/settings，再写入。
    **危险**：需要 `mode:'replace'` 且服务端 `ADMIN_ALLOW_RESET=1`（复用 theme reset
    守卫），否则 403 `{error:"reset_disabled"}`。
- 安全：任意层级出现 `__proto__` / `constructor` / `prototype` 键 → 400；
  `content_md` / 评论 / 留言里出现 `<script` → 400 `script_not_allowed`；
  `cover_url` / 媒体 `url` 必须以 `/uploads/` 或 `http(s)://` 开头（`javascript:` 等
  400 `unsafe_url`）；单类行数上限 10 000（`too_many_rows`）。
- 事务：写入包在 SQLite 事务里，失败整体回滚；导入前自动生成整库快照
  `pre-import-<ts>.db`（保留 5 份，路径在响应的 `snapshot` 里）。
- 响应：`{posts:{created,updated}, tags, categories, media, comments, guestbook,
  settings, theme:{updated,skipped}, replaced, snapshot}`。
- 管理端 `/settings#export` 为「备份与恢复」：导出 tab 展示各表条数与「包含主题 N 键」，
  提供「下载完整 JSON」「仅下载文章」；导入 tab 支持选择文件、预览计数、合并/替换
  单选、替换需输入 `REPLACE` 二次确认，完成后展示 affected counts。

### 6.12 v1.12：导出三档 + 友链数据源（blog-1tnx）

**导出三档**（`GET /api/export?mode=…`，缺省 `manifest`；旧参数 `?include=media` 等价 `inline`）：

| mode | Content-Type | 内容 |
|---|---|---|
| `manifest` | `application/json` | 只有元数据；`media.files=[]`，全部文件进 `media.omitted`（`reason:"not_included"`） |
| `inline` | `application/json` | `media.files[]` 内联 ≤2 MiB 的文件（`limit_bytes=2097152`），更大的进 `omitted`（`reason:"too_large"`） |
| `archive` | `application/gzip` | tar.gz：`manifest.json` + `files/<原文件名>`，`Content-Disposition: attachment` |

- tar 用**自写 ustar 写入器**（`app/repo/tar.ts`），不引 `tar` 依赖；gzip 用 `node:zlib`。
- `POST /api/import` 接受 `application/gzip` 与裸 tar（按 `1f 8b` / `ustar` 判定），
  解出 `manifest.json` 与 `files/` 后走同一套导入逻辑；响应多一个
  `archive:{files_written:n}`。
- 导入的 `comments` / `guestbook` 按**自然键去重**（`post_id+author+body+created_at` /
  `author+body+created_at`），重复导入同一份备份不会翻倍。

**友链**（替代 Halo link 插件的数据源）：

- 表：`friend_links(id, name, url, avatar, description, sort, visible, created_at)`，
  索引 `(visible, sort, id)`。迁移 `0009_friend_links.sql`。
- 接口：`GET /api/friend-links`（公开，仅 `visible=1`，按 `sort,id` 升序）、
  `GET /api/friend-links?all=1`（需登录）、`POST` / `PATCH /:id` / `DELETE /:id`（需登录，未登录 401）。
- 校验：`name` 1–60；`url` / `avatar` 必须 `http(s)://` 或站内 `/` 开头（`javascript:` 400）；`description` ≤200；`sort` −9999..9999。
- 管理端 `/friends`（左侧导航「友链」，在「分类」之后）：
  列表 + 上移/下移 + 显示开关 + 编辑 + 删除。
- 博客端 `/friends` 读同一接口，头像三级回退：
  `friend_link.avatar` → `page_config.friends_avatar_default` → 首字母圆形占位。

### 6.13 v1.13：背景质感 v2（纹样整批替换 + 区域遮罩）

**纹样集合**（`bg_pattern` / `bg_pattern_sub` 共用）：

| 分组 | 数量 | 说明 |
|---|---|---|
| 经典图案 | 8 | floral/daisy/badge/deco/argyle/star/chevron/sunburst，未变 |
| 中国传统纹样 | 18 | **整批替换**：保留 10 种，移除 8 种（万字纹/万字不到头/八卦纹/八宝纹/卷草纹/团花纹/联珠纹/龟背纹），新增 8 种（蝙蝠纹/莲花纹/梅花纹/海棠纹/鱼鳞纹/蝴蝶纹/竹叶纹/葫芦纹） |
| 图片纹样 | 9 | 云雷纹/唐草纹/凤鸟纹/祥云纹/忍冬纹/环带纹/如意纹(图)/方胜纹(图)/饕餮纹，整幅 path 数据 |

**旧 id 兜底**：`LEGACY_CN_PATTERN_IDS` 登记的 8 个旧 id，`textureCnPatternSvg()` 返回空串，
管理端解析时归为 `none` —— 历史 `theme_config` 里残留这些值不会报错，前台静默不显示图案。

**新增 7 键**：

| 键 | 类型 | 默认 | 作用 |
|---|---|---|---|
| `bg_pattern_density` | range 0–100 | 55 | 仅图片纹样：平铺疏密（越小越密） |
| `bg_pattern_offset` | range 0–100 | 0 | 叠加副本：1–50 只横向错半格，51–100 再加纵向 |
| `bg_pattern_layout` | select grid/stagger | stagger | 平铺排列 |
| `bg_texture_region` | select 11 值 | all | 页面内生效区域（all/edge/border/center/top/bottom/left/right/corners/diagonal/band） |
| `bg_region_range` | range 10–90 | 50 | 区域范围（%），`all` 时不生效 |
| `bg_region_fade` | range 0–60 | 25 | 边缘柔化宽度（%） |
| `bg_region_layers` | range 1–6 | 1 | 仅 `border`：边框圈数，每圈折 6% |

**与 `bg_texture_scope` 的关系**：`scope` 决定「哪些页面」有纹理（home/post/archive/page/site/body/hero），
`region` 决定「页面内哪些区域」可见，两者叠加生效。

**关键实现约束（踩过的坑）**：
- `border` 区域的 mask 厚度必须用**百分比**，不能用像素。服务端渲染时不知道视口高，
  用整数瓦片算出的 px（实测 1138px）常大于视口高度，会让 mask 变成「全黑 = 全显示」。
- 多层 `mask-image` 默认按 **union** 合成，所以不能用 `linear-gradient(#000,#000)` 打底——
  那等于「全部显示」，会把其它层全盖掉。四条边各自一条硬渐变才正确。
