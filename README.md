# gcBlog —— Remix 3 管理端 + Astro 静态博客

一个轻量、可交互的个人博客：`apps/admin` 提供 JSON API 与 React 管理端（**富文本编辑器**），`apps/blog` 是 Astro 7 静态站，构建期从 API 取内容。

规格（路由 / JSON 形状 / 表结构）见 **[docs/SPEC.md](docs/SPEC.md)**，任务归属见 [docs/TASKS.md](docs/TASKS.md)。

---

## 中文

### 功能

**管理端（`apps/admin`，Remix 3 + React 19 + SQLite）**

- 登录（cookie 会话，HttpOnly）、文章列表（全部 / 已发布 / 草稿 + 搜索 + 分页）
- **富文本编辑**：所见即所得（WYSIWYG），支持标题、粗斜体、列表、引用、代码块、链接、图片、表格，粘贴保留格式；保存时落为 Markdown，保证前台构建、目录（TOC）与搜索索引不变
- 文章元信息：标题、slug、摘要、封面、标签、作者、精选、发布 / 草稿
- 评论审核（待审核 / 已通过 / 垃圾）、媒体上传、站点设置、全量导出（JSON）

**博客端（`apps/blog`，Astro 7 静态）**

- 首页（精选 + 最新 + 标签云 + 分页）、文章页（TOC、阅读时长、代码高亮、上下篇、相关推荐）
- 标签归档、搜索（构建期索引，纯前端）、关于页、404
- RSS、sitemap、robots.txt、OG / JSON-LD、亮暗主题
- 互动：评论、点赞、浏览量（走 API，逐步增强，无 JS 也能读）

### 快速开始

```bash
npm install

# 建库 + 种子数据（3 篇已发布 + 1 篇草稿）
npm run seed -w apps/admin

# 管理端 → http://localhost:3000 （口令默认 admin，生产必改）
ADMIN_PASSWORD=admin npm run dev -w apps/admin

# 博客端 → http://localhost:4321
BLOG_API_URL=http://127.0.0.1:3000 npm run build -w apps/blog
npm run preview -w apps/blog
```

### 结构

```
apps/admin       Remix 3 JSON API + React 管理端（端口 3000，富文本编辑）
apps/blog        Astro 7 静态博客（端口 4321，构建期取数）
packages/shared  共享 TS 类型与纯函数
docs/            SPEC（契约）、TASKS（归属）、QA-REPORT
tests/ scripts/qa  可重复的 QA 门禁
```

### 环境变量

见 `.env.example`。至少：`ADMIN_PASSWORD`、`ADMIN_PORT`、`BLOG_API_URL`、`SITE_URL`。

### 谁做的

本仓库由 Gas City `gascity` 城里的三名 agent 协作产出：`blogteam.remix-dev`（admin/API）、`blogteam.astro-dev`（blog）、`blogteam.qa`（验收）。

### 致谢

视觉与主题配置项参考 [halo-theme-dream2.0-plus](https://github.com/hcjike/halo-theme-dream2.0-plus)（MIT © Nineya / 宏尘极客），拆解说明见 [docs/theme-reference.md](docs/theme-reference.md)。

---

## English

A deliberately lightweight, interactive personal blog. `apps/admin` serves a JSON API plus a React admin console with a **rich-text (WYSIWYG) editor**; `apps/blog` is a static Astro 7 site that pulls content at build time.

### Features

**Admin (`apps/admin` — Remix 3 API, React 19, SQLite)**

- Cookie-session login, post list (all / published / draft, search, pagination)
- **Rich-text editing**: WYSIWYG for headings, bold/italic, lists, quotes, code blocks, links, images and tables, with paste-keeps-formatting; the editor serialises to Markdown on save so the static build, table of contents and search index stay unchanged
- Post metadata: title, slug, excerpt, cover, tags, author, featured flag, publish/draft
- Comment moderation (pending / approved / spam), media upload, site settings, full JSON export

**Blog (`apps/blog` — Astro 7, static)**

- Home (featured + latest + tag cloud + pagination) and post pages with TOC, reading time, syntax highlighting, prev/next and related posts
- Tag archives, build-time search index with a tiny client-side filter, about page, 404
- RSS, sitemap, robots.txt, Open Graph / JSON-LD, light and dark themes
- Interactions (comments, likes, view counts) call the API with progressive enhancement — the site still reads fine without JavaScript

### Quick start

```bash
npm install
npm run seed -w apps/admin                                     # SQLite schema + seed data
ADMIN_PASSWORD=admin npm run dev -w apps/admin                 # admin on :3000
BLOG_API_URL=http://127.0.0.1:3000 npm run build -w apps/blog  # static site
npm run preview -w apps/blog                                   # preview on :4321
```

Default admin password is `admin`; change `ADMIN_PASSWORD` before any real deployment.

### Layout

```
apps/admin       Remix 3 JSON API + React admin console (port 3000, rich-text editor)
apps/blog        Astro 7 static blog (port 4321, API-driven build)
packages/shared  Shared TypeScript types and helpers
docs/            SPEC (binding contract), TASKS (ownership), QA report
tests/ scripts/qa  Repeatable QA gate
```

### Design notes

- No ORM, no UI kit, no client-side framework on the blog: SQLite via `better-sqlite3`, Markdown rendered with `marked`, hand-written CSS.
- The contract lives in `docs/SPEC.md`: routes, JSON shapes and table names are fixed there so the admin and the blog can be built independently.
- The blog is fully static; publishing a post invalidates nothing automatically, so rebuild `apps/blog` after content changes.

### Built by

Three agents in the Gas City `gascity` city: `blogteam.remix-dev` (admin/API), `blogteam.astro-dev` (blog), `blogteam.qa` (acceptance).

### Acknowledgements

The visual language and the theme-setting model are based on [halo-theme-dream2.0-plus](https://github.com/hcjike/halo-theme-dream2.0-plus) (MIT © Nineya / 宏尘极客). See [docs/theme-reference.md](docs/theme-reference.md) for what was adopted and what was deliberately left out.
