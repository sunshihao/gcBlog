# Blog —— Remix 3 管理端 + Astro 静态博客

轻量、可交互的个人博客：`apps/admin`（Remix 3 + React 管理端 + JSON API + SQLite），`apps/blog`（Astro 7 静态站，构建期从 API 取内容）。

规格（路由 / JSON / 表结构）见 **[docs/SPEC.md](docs/SPEC.md)**，任务归属见 [docs/TASKS.md](docs/TASKS.md)。

## 快速开始

```bash
npm install

# 建库 + 种子数据（3 篇已发布 + 1 篇草稿）
npm run seed -w apps/admin

# 管理端 → http://localhost:3000  （口令默认 admin，生产必改）
ADMIN_PASSWORD=admin npm run dev -w apps/admin

# 博客端 → http://localhost:4321
BLOG_API_URL=http://127.0.0.1:3000 npm run build -w apps/blog
npm run preview -w apps/blog
```

## 结构

```
apps/admin     Remix 3 API + React 管理端（端口 3000）
apps/blog      Astro 7 静态博客（端口 4321，构建期取数）
packages/shared  共享 TS 类型与纯函数
docs/          SPEC（契约）、TASKS（归属）、QA-REPORT
tests/ scripts/qa   可重复的 QA 门禁
```

## 环境变量

见 `.env.example`。至少：`ADMIN_PASSWORD`、`ADMIN_PORT`、`BLOG_API_URL`、`SITE_URL`。

## 谁做的

本仓库由 Gas City `gascity` 城里的三名 agent 协作产出：`blogteam.remix-dev`（admin/API）、`blogteam.astro-dev`（blog）、`blogteam.qa`（验收）。
