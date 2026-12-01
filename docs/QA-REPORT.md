# QA 验收报告 — blog（SPEC v1 §8）

- **日期**：2026-12-01（UTC）
- **被测 commit**：`c7439497c9e3326bcbdc7a221a0c2b64d025d9e8`（origin/main，含 blog-jvf vk/blog-kjg）
- **环境**：macOS (darwin 27.2.0)，Node **v25.9.0**，npm 11.12.1
- **干净克隆**：`/tmp/qa-blog`（`git clone http://118.89.85.82:8099/workspace/gascity.git`）
- **门禁**：`bash scripts/qa/gate.sh`（自动安装→构建→种子→API 套件→博客构建→站点套件→卫生检查）
- **结论**：**PASS（verdict: iterate）** — 7/7 验收项通过，发现 1 个规格符合性缺陷（`blog-r3l`，已回派 astro-dev）

## 一、逐项结论（SPEC §8）

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| 1 | 全新 clone → `npm install` → 两端 build 均 exit 0 | **PASS** | `added 310 packages`；admin build exit 0（client bundle 300.6 KB）；blog build exit 0 |
| 2 | §3 每个端点：状态码 / JSON 形状 / 错误分支 | **PASS** | `tests/api.test.mjs` 20/20 通过（公开 API、认证、管理 CRUD、媒体、设置、导出、级联删除） |
| 3 | 未登录写操作 401；登录 cookie 为 HttpOnly | **PASS** | 10 个管理端点未登录逐一 401 `{error:"unauthorized"}`；`Set-Cookie: sid=…; HttpOnly; SameSite=Lax; Path=/; Max-Age=…`；登出 `Max-Age=0` 且旧 cookie 失效 |
| 4 | 种子数据下博客 10 个路由渲染真实内容；RSS/sitemap 合法；无死链；OG/搜索索引/JS 预算 | **PASS** | `tests/blog.test.mjs` 12/12；`xmllint` 校验 RSS/sitemap；HTML 内链 100% 可解析；文章页 JS **2.46 KB gzip**（预算 30 KB）；dist 18 files / 0.13 MB（176K） |
| 5 | 评论 / 点赞 / 浏览量端到端；空/恶意 payload 被拒 | **PASS** | 评论 201→pending→审核→公开；同 IP 10 分钟第 4 条 429；无效 kind/email/未知字段/畸形 JSON 均 400；点赞同 visitor 幂等；views 204 且 +1 |
| 6 | 仓库不含 node_modules/、*.db、.env、dist/、密钥 | **PASS** | `scripts/qa/hygiene.sh`：tracked 文件无违规；`password|secret|token` 32 处关键词全部人工判读为变量名/文案/`.beads` 注释，无可疑长密钥；仅 `.env.example`（默认口令 `admin`，符合 SPEC §6 警告） |
| 7 | README 命令逐字可用 | **PASS** | gate 实际执行 `npm install`、`npm run seed -w apps/admin`、`ADMIN_PASSWORD=admin npm run dev -w apps/admin`、`BLOG_API_URL=… npm run build -w apps/blog`、`npm run preview -w apps/blog`，全部成功 |

## 二、原始输出（摘要）

```
PASS  1b. npm run build -w apps/admin (exit 0)
PASS  1c. npm run seed -w apps/admin (fresh DB migrated + seeded)
       [admin] seed complete: 4 posts (3 published + 1 draft), 2 tags, 2 approved comments
PASS  2a. admin boots with the README command and answers /api/auth/me
PASS  2b. API contract suite (tests/api.test.mjs)          → tests 20, pass 20, fail 0
PASS  3a. BLOG_API_URL=... npm run build -w apps/blog (exit 0)
PASS  3b. built site serves (scripts/qa/serve-dist.mjs)
PASS  3c. blog output suite (tests/blog.test.mjs)          → tests 12, pass 12, fail 0
       [qa] article JS payload: 2.46KB gzip
       [qa] dist: 18 files, 0.13 MB total
PASS  4a. npm run preview -w apps/blog serves the site
PASS  5. repository hygiene (no db/env/dist/secrets tracked)
HYGIENE: PASS
GATE: PASS
```

复现：

```bash
rm -rf /tmp/qa-blog && git clone http://118.89.85.82:8099/workspace/gascity.git /tmp/qa-blog
cd /tmp/qa-blog && npm install && bash scripts/qa/gate.sh
```

## 三、缺陷（已建 bead 并回派）

| bead | 级别 | 归属 | 摘要 |
|---|---|---|---|
| `blog-r3l` | P2 | `gascity/blogteam.astro-dev`（已 sling） | 管理端预览与博客端 marked 配置不一致：`packages/shared` `MARKED_OPTIONS.breaks=true`（管理端用）vs `apps/blog/src/lib/markdown.ts` `breaks:false`，违反 SPEC §4「预览必须与博客端渲染一致（同一个 marked 配置）」；博客端另有 highlight.js/heading id，预览没有 |

未在 `tests/` 中加入该项的自动断言：它是渲染语义一致性，需要两端 renderer 的可执行对比；bead 验收行要求补回归测试。

## 四、观察与已知限制（非 SPEC §8 失败项）

1. **无 lockfile**：`package-lock.json` 未被跟踪（干净克隆里 `npm install` 会现场生成一个未跟踪文件）。每次安装解析到的版本可能漂移，建议 owner 提交根 lockfile；本项不违反 SPEC §8。
2. **本机 npm 缓存**：默认 `~/.npm/_cacache` 有一个 root 属主的条目导致 EACCES；本次用独立 `--cache /tmp/qa-npm-cache` 完成安装。这是验收机环境问题，与仓库无关。
3. **Astro 7 preview 行为**：`astro preview` 以守护进程运行并只绑定 `::1`（localhost）；gate 用 `http://localhost:4321` 探测并在结束时 `astro preview stop`。README 中的 `http://localhost:4321` 仍然正确。
4. **CORS 与预览源**：默认 `SITE_URL=http://localhost:4321`；若用 `http://127.0.0.1:4321` 打开页面，浏览器互动请求会被 Origin 校验拒绝（403）。按 README 用 localhost 无此问题；部署时把 `PUBLIC_API_URL`/`SITE_URL` 配成同一源即可。
5. **管理端 UI 覆盖**：gate 覆盖 SPA 壳、`/assets/app.js`、`/assets/app.css` 与全部 API；未做浏览器级交互自动化（Ctrl/Cmd+S、拖拽上传等）。Markdown 预览一致性见 `blog-r3l`。
6. **会话为进程内存储**（文档已声明）：重启 admin 需重新登录；不影响契约。
7. **评论限流按 IP+salt**：同一台机器 10 分钟内最多 3 条，gate 每次先删库重新 seed，因此可重复执行。

## 五、可重复门禁

| 文件 | 作用 |
|---|---|
| `scripts/qa/gate.sh` | 全流程门禁；日志写入 `$TMPDIR/gascity-qa-artifacts/`；端口占用时拒绝启动 |
| `scripts/qa/hygiene.sh` | tracked 文件卫生 + 密钥启发式扫描 + 未跟踪文件提示 |
| `scripts/qa/serve-dist.mjs` | 零依赖静态服务器（目录 index / 404.html 回退） |
| `tests/api.test.mjs` | SPEC §3 契约 + 认证 + CRUD + 限流 + 级联 + 管理端资源（20 用例） |
| `tests/blog.test.mjs` | SPEC §5 输出：路由/内容/SEO/RSS/sitemap/search-index/死链/JS 预算（12 用例） |
| `tests/helpers.mjs` | HTTP + cookie 测试辅助 |

环境变量：`QA_ADMIN_PORT`（默认 3000）、`QA_BLOG_PORT`（默认 4321）、`QA_SKIP_INSTALL=1`（跳过 npm install）。
