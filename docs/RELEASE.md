# gcBlog v0.1.0 — 发布验收结论与已知问题

- **日期**：2026-12-05（UTC）
- **验收基线**：`5563dd62605904db306288c6839a6cb8f62d55c7`（origin/main）
  - 产品代码与门禁：`e6c10a0`（含 `9a373f3` blog-mtr 修复、`120bf71` 代码窗、`4fbd853`/`e6c10a0` 侧栏与音乐部件）；`5563dd6` 仅新增 `docs/QA-REPORT.md` 验收章节
- **验收环境**：macOS (darwin 27.2.0)，Node **v25.9.0**，npm 11.12.1（`engines` 要求 Node ≥ 22）
- **门禁命令**：`bash scripts/qa/gate.sh`（本机端口 3001/4322）→ **GATE: PASS**
- **结论**：**有条件通过（verdict: iterate）** — SPEC §8 第 1–6 项 PASS；第 7 项「README 命令逐字可用」FAIL：全新克隆下 `npm run seed -w apps/admin` 被种子保护拦下（缺陷 `blog-tfm`，P1，已回派 `gascity/blogteam.remix-dev`）。修复 `blog-tfm` 并重跑门禁后可发布 v0.1.0。

## 1. 实现清单

### 1.1 apps/admin（Remix 3.3 + React 19 + SQLite）

- **认证**：`/api/auth/login|logout|me`；HttpOnly + SameSite=Lax cookie 会话；未登录管理端点 401；写操作校验 `Origin`（CSRF 基本防护）。
- **公开 API**：文章列表/详情（`status/tag/category/page/limit/q`）、标签、分类、已审核评论、评论提交（限流 429）、点赞（按 visitor 幂等）、浏览量（按天累加）、留言板（蜜罐 + 限流）、主题配置（合并默认值）。
- **管理 API**：文章 CRUD（草稿/发布/精选/封面/分类/标签/赞赏三态）、评论审核、留言板审核与回复、标签 CRUD + 合并、分类 CRUD + 转移/重指派、媒体上传/分组/编辑/删除（被引用 409 + `?force=1`）、站点设置、主题 schema/PUT/reset、全量导出。
- **管理端 UI**：顶部固定 5 个 tab（文章 / 评论 / 媒体 / 主题 / 设置）；文章列表与编辑器（富文本，落 Markdown；预览与博客端同 marked 配置）、标签页、分类页；评论页含「文章评论 / 留言板」二级 tab；媒体库支持分组、批量上传、移动、改名、caption/alt、复制 Markdown/URL、占用提示；主题页按 schema 渲染 8 组（basic_info / basic_style / post / sidebar / page_config / pop_notice / enhance / custom）全部控件，字段级校验、保存/恢复默认；设置页含导出分区。
- **数据层**：`better-sqlite3` + `apps/admin/db/migrations/0001–0006`；种子（3 已发布 + 1 草稿 + 标签/分类/评论）；`import-media`、`import-halo`；破坏性操作前自动快照，seed 对非测试库强制保护。

### 1.2 apps/blog（Astro 7 静态站）

- **路由**：`/`、`/posts/[slug]`、`/tags/[slug]`、`/tags`、`/categories/[slug]`、`/categories`、`/archives`、`/page/[n]`、`/about`、`/search`、`/friends`、`/message-board`（受主题开关控制，关闭时 404）、`404`、`/rss.xml`、`/sitemap-index.xml`、`/robots.txt`。
- **Dream2.0 Plus 版面**：首页 Banner（封面/标题/副标题/社交/通知条/封面卡+small 卡/分页）、详情（面包屑/元信息/封面/TOC/版权/上下篇/相关/评论）、归档年-月时间轴、分类/标签网格、6 部件侧栏（顺序 + sticky + 移动抽屉）、暗色默认 + 亮色手动切换、回到顶部。
- **主题消费**：构建期 `GET /api/theme`（不可达时回退默认值并告警，不阻断构建）；head/导航/hero/列表/详情/侧栏/页脚/弹窗/离屏标题/自定义 CSS/JS 全部落到 SPEC §6 定义的键。
- **内容能力**：构建期搜索索引 + 纯前端过滤、RSS/sitemap/robots、OG/JSON-LD/canonical、代码高亮 + 构建期代码窗（行号/复制/折叠/行高亮/diff/沙箱运行）、图片懒加载与 16:9 占位、评论/点赞/浏览量渐进增强、留言板、网易云音乐部件、赞赏块、公安备案、光标样式。
- **性能**：无客户端框架；文章页内联 JS **11.31KB gzip**（预算 30KB）；`prefers-reduced-motion` 关闭动效；可见焦点与语义标签。

### 1.3 packages/shared

- 仅 TS 类型（`PostSummary`/`Post`/`Comment`/`Tag`/`Category` 等）与纯函数（slugify、readingTime、日期格式化），零运行时依赖。

### 1.4 可重复门禁

| 文件 | 作用 |
|---|---|
| `scripts/qa/gate.sh` | 全流程门禁：install → 双端 build → scratch DB seed → admin 启动 → taxonomy/API → 博客构建 → 静态站点/博客输出 → Dream2 → 卫生检查 |
| `scripts/qa/hygiene.sh` | tracked 文件卫生 + 密钥启发式扫描 |
| `scripts/qa/serve-dist.mjs` | 零依赖静态服务器（目录 index / 404.html 回退） |
| `scripts/qa/theme-e2e.sh`、`scripts/qa/theme-stub.mjs` | 主题配置端到端（改设置 → 重建 → 断言） |
| `tests/api.test.mjs` | SPEC §3 契约 + 认证 + CRUD + 限流 + 级联（22 用例） |
| `tests/taxonomy.test.mjs` | 标签/分类 v1.3 契约（16 用例） |
| `tests/blog.test.mjs` | SPEC §5 输出：路由/SEO/RSS/sitemap/搜索索引/死链/JS 预算（13 用例） |
| `tests/dream2.test.mjs` | Dream2.0 版面 8 条口径 + fixture 重建（10 用例） |

## 2. 验收结论（SPEC §8）

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| 1 | 全新 clone → `npm install` → admin/blog build 均 exit 0 | **PASS** | `e6c10a0` 干净树（无 WIP/无 node_modules）；`npm install --no-audit --no-fund` exit 0；1b/3a 均 exit 0 |
| 2 | SPEC §3 每个端点：状态码 / JSON 形状 / 错误分支 | **PASS** | `tests/api.test.mjs` 22/22；`tests/taxonomy.test.mjs` 16/16 |
| 3 | 未登录写操作 401；登录 cookie HttpOnly | **PASS** | API 套件逐端点断言；`Set-Cookie: sid=…; HttpOnly; SameSite=Lax; Path=/`；登出失效 |
| 4 | 种子数据下博客路由渲染真实内容；RSS/sitemap 合法；无死链；搜索索引/OG/JS 预算 | **PASS** | `tests/blog.test.mjs` 13/13；`tests/dream2.test.mjs` 路由/结构 10/10；文章页 JS 11.31KB gzip |
| 5 | 评论 / 点赞 / 浏览量端到端；空/恶意 payload 被拒 | **PASS** | API 套件覆盖：评论 201→pending→审核→公开；同 IP 10 分钟第 4 条 429；无效 payload 400；点赞幂等；views 204 累加 |
| 6 | 仓库不含 `node_modules/`、`*.db`、`.env`、`dist/`、密钥 | **PASS** | `scripts/qa/hygiene.sh` PASS；关键词命中均为变量名/文案/文档 |
| 7 | README 命令逐字可用 | **FAIL** | `npm install`、`npm run dev -w apps/admin`、`npm run build -w apps/blog`、`npm run preview -w apps/blog` 均可用；**`npm run seed -w apps/admin` 在全新克隆 exit 1**（种子保护要求 `--yes` 且库名 `.test.db`，见 `blog-tfm`） |

**补充门禁（各专属 bead 已验收）**：主题配置端到端 `blog-ag8`（GET/PUT/schema/reset + 构建消费）；标签/分类 v1.3 `blog-bzp`；媒体 API v1.1 `blog-0k2`；Dream2.0 版面 `blog-4oa`（文档第 4 节 8/8，复跑 10/10）。

**本轮原始输出（摘要）**：

```
PASS  1b. npm run build -w apps/admin (exit 0)
PASS  1c. npm run seed -w apps/admin -- --yes (fresh scratch DB migrated + seeded)
PASS  2a. admin boots with the README command and answers /api/auth/me
PASS  2b. taxonomy contract suite (tests/taxonomy.test.mjs) → tests 16, pass 16, fail 0
PASS  2c. API contract suite (tests/api.test.mjs)           → tests 22, pass 22, fail 0
PASS  3a. BLOG_API_URL=... npm run build -w apps/blog (exit 0)
PASS  3b. built site serves (scripts/qa/serve-dist.mjs)
PASS  3c. blog output suite (tests/blog.test.mjs)           → tests 13, pass 13, fail 0
PASS  3d. Dream2.0 layout suite (tests/dream2.test.mjs)     → tests 10, pass 10, fail 0
       [dream2] article JS: 11.31KB gzip
INFO  dist size: 1.0M (28 files)
PASS  5. repository hygiene (no db/env/dist/secrets tracked)
GATE: PASS
```

## 3. 已知问题与风险

| 项 | 级别 | 状态 | 说明 / 建议 |
|---|---|---|---|
| `blog-tfm`：README seed 命令被破坏 | **P1** | open（已回派 remix-dev） | 全新克隆 `npm run seed -w apps/admin` exit 1；SPEC §6/§8.7 不达标。建议空库首次初始化放行，或更新 README 为逐字可跑命令，并补门禁回归 |
| 管理端无浏览器级 E2E | P2 | 已知限制 | 门禁覆盖 SPA 壳、bundle 关键标记与全部 API；编辑器的 Ctrl/Cmd+S、拖拽上传、富文本交互未自动化，建议补 Playwright 冒烟 |
| 会话为进程内存储 | P2 | 已知限制 | 重启 admin 需重新登录；多实例部署不共享会话（当前按单实例设计） |
| 评论/留言限流依赖客户端 IP 头 | P2 | 风险 | `clientIp` 依次信任 `x-gc-client-ip` / `x-real-ip` / `x-forwarded-for`；反向代理必须覆写这些头，且 admin 不应直接暴露公网，否则可伪造 IP 绕过 429 |
| 主题自定义 CSS/JS 原样注入 | P2 | 设计取舍 | `custom.*` 与 `head_extra_html` 属站点所有者能力，构建期原样输出；仅部署者可信，README 已标注风险 |
| SVG 上传 | P2 | 设计取舍 | 媒体白名单含 `svg`，同源提供可能携带脚本；建议对 SVG 做清洗、以 `Content-Disposition: attachment` 提供，或仅允许可信作者上传 |
| 代码窗「运行」沙箱 | P3 | 设计取舍 | `iframe sandbox="allow-scripts"`（无 `allow-same-origin`）运行作者代码；不支持 `srcdoc` 的旧浏览器会自动隐藏按钮 |
| 静态构建才更新内容 | P3 | 架构约束 | 发文章/改主题/改设置后需重新 `npm run build -w apps/blog`；搜索索引同源 |
| SQLite 单写者 | P3 | 架构约束 | 单机单实例形态；备份/迁移/扩展路径见 `docs/DEPLOY.md` |
| 门禁用 `npm install` 而非 `npm ci` | P3 | 流程 | lockfile 已跟踪（2026-12-05），建议 CI 改用 `npm ci` 以获得可复现安装 |
| 验收期间 GitHub HTTPS 中断 | — | 环境 | `e6c10a0` 经本地干净克隆门禁；恢复后已推送 origin/main=`5563dd6`（仅文档差异） |
| `qa-tag` 测试残留 | — | 测试产物 | API 套件隐式创建的标签只在 scratch DB 中出现 0 计数项，不影响生产 |

## 4. 复现与启动

```bash
# 1. 安装（Node >= 22）
npm install

# 2. 建库 + 种子数据（当前需显式确认；见已知问题 blog-tfm）
DB_PATH=apps/admin/data/scratch.test.db npm run seed -w apps/admin -- --yes

# 3. 管理端 → http://localhost:3000（默认口令 admin，生产必须改）
ADMIN_PASSWORD=admin npm run dev -w apps/admin

# 4. 博客端构建与预览 → http://localhost:4321
BLOG_API_URL=http://127.0.0.1:3000 npm run build -w apps/blog
npm run preview -w apps/blog

# 5. 完整 QA 门禁（含安装、双端构建、种子、API/博客/Dream2 套件、卫生检查）
bash scripts/qa/gate.sh
```

环境变量：`ADMIN_PASSWORD`（默认 `admin`）、`ADMIN_PORT`（3000）、`BLOG_API_URL`（`http://127.0.0.1:3000`）、`SITE_URL`（`http://localhost:4321`）、`SITE_TITLE`/`SITE_DESCRIPTION`、`UPLOAD_DIR`；完整示例见 `.env.example`。门禁可用 `QA_SKIP_INSTALL=1`、`QA_ADMIN_PORT`、`QA_BLOG_PORT` 覆盖。

生产部署（nginx、systemd、备份、SQLite 何时换 Postgres）见 `docs/DEPLOY.md`；管理端运维见 `docs/admin/MONITORING.md`。

## 5. 后续建议

1. **发布前**：修复 `blog-tfm`（README 逐字命令），在修复 commit 上重跑 `bash scripts/qa/gate.sh`，全绿后打 `v0.1.0` tag。
2. **CI**：GitHub Actions 上跑 `npm ci && bash scripts/qa/gate.sh`，上传 `$TMPDIR/gascity-qa-artifacts` 日志；PR 与 main 各一条流水线。
3. **浏览器级 E2E**：Playwright 覆盖登录、文章编辑与预览一致性、媒体上传/分组、主题保存/恢复、评论审核；可选截图回归。
4. **安全加固**：反向代理覆写 IP 头并限制 admin 暴露面；SVG 清洗或降级为下载；生产强制 `ADMIN_PASSWORD` 非默认；为 `/uploads` 增加 CSP/`X-Content-Type-Options`。
5. **备份演练**：把自动快照 + `/api/export` 纳入定期备份，并实际做一次恢复演练（见 `docs/DEPLOY.md`）。
6. **体积看护**：文章页 JS 预算 30KB gzip，当前 11.31KB；新增交互时保持预算检查常绿。
