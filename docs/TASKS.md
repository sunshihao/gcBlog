# 任务与归属（ownership map）

| 目录 | 归属 | 说明 |
|---|---|---|
| `apps/admin/**` | `gascity/blogteam.remix-dev` | Remix 3 API + React 管理端 |
| `packages/**` | `gascity/blogteam.remix-dev` | 共享类型/纯函数（只由 admin 侧改） |
| `apps/blog/**` | `gascity/blogteam.astro-dev` | Astro 博客站点 |
| `apps/admin/db/**`, `data/**` | `gascity/blogteam.remix-dev` | 迁移与种子 |
| `tests/**`, `scripts/qa/**`, `docs/QA-REPORT.md` | `gascity/blogteam.qa` | 测试与验收报告 |
| `docs/SPEC.md` | mayor（人类/协调者） | 契约，agent 不改 |

## 工作项（beads）

1. `blog-admin-api` → remix-dev：monorepo 骨架 + SQLite 迁移 + 全部 API + 管理端 UI + 种子
2. `blog-astro-site` → astro-dev：Astro 站点全部路由 + SEO/RSS/sitemap + 搜索 + 交互挂 API
3. `blog-qa-gate` → qa（依赖上面两条）：干净克隆验收 + 缺陷 bead 回派
4. `blog-release` → qa（依赖 3）：`docs/RELEASE.md` 验收结论 + 已知问题清单

## 分支与提交

- 只推 `main`；每完成一块就 `pull --rebase` 再推
- 每个 agent 只 `git add` 自己目录下的路径，禁止 `git add -A`
- 禁止 `--force` / 重写历史 / 提交构建产物与数据库
