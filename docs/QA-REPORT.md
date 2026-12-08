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

---

# 主题配置端到端验收 — blog-ag8（SPEC §6，v1.2）

- **日期**：2026-12-02（UTC）
- **被测 commit**：`452ea65ac431acbf95c90cde31e248391d03a29b`（origin/main，含标签/分类 v1.3；主题代码自 `00d2df6` 起仅 dev 模式取数方式变化，构建路径一致）
- **干净克隆**：`/tmp/qa-theme2`（`git clone https://github.com/sunshihao/gcBlog.git`）
- **环境**：macOS (darwin 27.2.0)，Node **v25.9.0**，npm 11.12.1
- **门禁**：`bash scripts/qa/theme-e2e.sh`（install → admin build → 全新 seed → API 套件 → 默认构建 → 自定义主题重建 → reset 重建 → 主题接口不可达构建 ×2 → 收尾构建）
- **结论**：**PASS（7/7 验收项）** — 无产品缺陷；2 个 SPEC 文档一致性问题记录于第四节

## 一、逐项结论（bead blog-ag8）

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| 1 | `GET /api/theme` 默认值齐全（51 键，7 组） | **PASS** | 6/6 API 用例；`values` 键集合与 `/api/theme/schema` 的 51 个字段完全一致，每个值等于 schema `default`；SPEC §6.1 默认值抽查 25 项全中；公开可读、`updated_at=null` |
| 2 | PUT 改 12 键 → 重建 → dist 断言 | **PASS** | PUT 16 值返回 `{"updated":16}`，15 行进库（`pop_mode=once` 等于默认值，按 §6「只存被改过的键」不入库）；重建后每页 `<html style>` 命中 `--accent-config:#7f3ac2` / `--reading-max:812px` / `font-size:18px`；首页命中标题/副标题/通知条/页脚/内联 CSS；侧栏按 `["recent","tags","profile"]` 顺序且不渲染其它部件；长文页无 TOC、浏览量元信息隐藏；弹窗 `data-pop-mode="once"` + 延迟 2s + 标题/正文 |
| 3 | `pop_mode=once` 的 localStorage 行为 | **PASS（静态断言）** | 构建产物含 `gascity:pop-notice` 键、`window.localStorage`（once）与 `window.sessionStorage`（session）分支；Markup 的 `data-pop-mode`/`data-pop-delay` 正确。未做浏览器级点击验证（见 §四） |
| 4 | reset 回到默认且 `theme_config` 清零 | **PASS** | 组重置 `basic_style` 只删 3 行、其它组保留；全量 reset 返回 `reset:8`，GET 回到 51 个默认值、`updated_at=null`，`theme_config` 0 行；重建后的 dist 回到 `#89a876` / `734px` / `17px` / 默认页脚、TOC 与浏览量恢复，全站无 fixture 标记 |
| 5 | 未知键 / 非法类型·枚举·范围 → 400 | **PASS** | `unknown_key`、`expected_one_of:15\|16\|17\|18`、`expected_color`、`too_small`/`too_large`、`expected_boolean`、`expected_array`/`duplicate_item`/`invalid_item`、`unknown_field`、`invalid_json`、未知组 `group:"unknown"` 均 400；混合合法+非法 body 整单拒绝且不写库（原子性） |
| 6 | 主题接口不可达时构建仍成功且回退默认值 | **PASS** | 本地 stub 代理让 `/api/theme` 分别返回 500 与直接断开连接（内容 API 正常）：两次 `npm run build -w apps/blog` 均 exit 0，日志含 `[blog] Theme API unavailable … Building with the built-in theme defaults.`，dist 断言全部使用内置默认值（§四.2 说明字面“死端口”变体） |
| 7 | 全路由 200、内联 JS < 30KB/页 | **PASS** | 14 个 index 路由（含新增 `/categories`、`/tags` 索引）+ 404 = 15 页，逐个 HTTP 200；逐页客户端 JS（gzip，内联+本地 script）：最大 3.82KB（文章页），首页 1.98KB，404/about 1.63KB，预算 30KB |

## 二、原始输出（摘要）

```
PASS  1a. admin boots and answers /api/auth/me
PASS  1b. theme API contract suite (tests/theme.test.mjs)   → tests 6, pass 6, fail 0
PASS  1c. admin login sets a session cookie
PASS  1d. /theme UI shell + media-picker code + media-library data source
PASS  2a. POST /api/theme/reset {} (HTTP 200)
PASS  2b. BLOG_API_URL=<admin> npm run build -w apps/blog (defaults)
PASS  2c. built site serves (scripts/qa/serve-dist.mjs)
PASS  2d. default theme lands in dist                     → tests 6, pass 6, fail 0
PASS  3a. PUT /api/theme with the custom fixture (HTTP 200, {"updated":16})
PASS  3b. theme_config stores the changed keys (15 rows)
PASS  3c. rebuild with the custom theme (exit 0)
PASS  3d. custom theme values land in dist               → tests 7, pass 7, fail 0
PASS  4a. reset restores GET /api/theme defaults (updated_at=null)
PASS  4b. theme_config is emptied by reset (0 rows)
PASS  4c. rebuild after reset (exit 0)
PASS  4d. dist returns to built-in defaults after reset   → tests 6, pass 6, fail 0
PASS  5.500a/b/c. build succeeds + warns + defaults while /api/theme returns 500
PASS  5.reseta/b/c. build succeeds + warns + defaults while /api/theme is unreachable
       [blog] Theme API unavailable at http://127.0.0.1:4511/api/theme (HTTP 500 Internal Server Error). Building with the built-in theme defaults.
       [blog] Theme API unavailable at http://127.0.0.1:4511/api/theme (fetch failed). Building with the built-in theme defaults.
INFO  6a. build with a dead BLOG_API_URL fails on the content API (expected: SPEC §5 needs a healthy API; theme-only fallback is covered by 5.x)
PASS  6b. final default build (exit 0)

[qa] per-page client JS (mode=default):
  404.html: 1.63KB gzip        about/index.html: 1.63KB gzip
  categories/*: 1.98KB gzip    tags/index.html: 1.98KB gzip
  index.html: 1.98KB gzip      page/1/index.html: 1.98KB gzip
  posts/*: 3.82KB gzip         search/index.html: 2.65KB gzip
  tags/remix|sqlite: 1.98KB gzip
dist: 360K, 22 files (15 HTML pages)

THEME GATE: PASS
```

复现：

```bash
rm -rf /tmp/qa-theme2 && git clone https://github.com/sunshihao/gcBlog.git /tmp/qa-theme2
cd /tmp/qa-theme2 && npm install --cache /tmp/qa-npm-cache
cp -r <本仓库>/tests/theme*.mjs <本仓库>/tests/fixtures tests/ \
  && cp <本仓库>/scripts/qa/theme-*.{sh,mjs} scripts/qa/
bash scripts/qa/theme-e2e.sh
```

## 三、新增可重复门禁

| 文件 | 作用 |
|---|---|
| `scripts/qa/theme-e2e.sh` | 主题端到端门禁：API 契约 → 默认/自定义/reset 三次重建 → 接口不可达×2 → 路由与 JS 预算；结果与日志写入 `$TMPDIR/gascity-theme-qa-artifacts/` |
| `scripts/qa/theme-stub.mjs` | 零依赖代理：内容 API 原样转发，`/api/theme` 按模式返回 500 或断开连接 |
| `tests/theme.test.mjs` | SPEC §6.2 契约：51 键/7 组、默认值、鉴权、400 分支、原子性、仅存脏键、组重置与全量 reset（6 用例） |
| `tests/theme-build.test.mjs` | 构建产物：路由 200、逐页 JS 预算、默认/custom 两种模式的 HTML 断言（6/7 用例） |
| `tests/fixtures/theme-custom.json` | 12 个 bead 指定键 + popup 补充键（title/content/mode/delay）的验收 fixture |

环境变量：`QA_THEME_ADMIN_PORT`（默认 3311）、`QA_THEME_SITE_PORT`（默认 4411）、`QA_THEME_PROXY_PORT`（默认 4511）、`QA_SKIP_INSTALL=1`。

## 四、观察与已知限制（非本 bead 失败项）

1. **弹窗 localStorage 行为是静态断言**：门禁确认了 `once` 模式写出的键名、存储分支与 `data-*` 属性，但没有浏览器驱动去实际点击/刷新验证“只弹一次”。当前仓库无 headless 浏览器依赖，保持与既有 QA 口径一致。
2. **字面“BLOG_API_URL 指向不存在端口”不可满足**：主题与内容共用同一个 admin API；`api.ts` 在内容接口不可达时按 SPEC §5 让构建失败（“never emit an empty site”）。因此第 6 项用 stub 精确模拟“仅主题接口不可达”，两种失败形态（500 / 连接断开）均 PASS；死端口构建按预期失败并记录为 INFO。
3. **`PUT` 的 `updated` 计数含“写回默认值”的键**：fixture 16 个值全部合法，`updated:16`，但 `pop_mode` 等于默认值故 `theme_config` 只有 15 行；与 §6「只存被改过的键」一致，`updated` 语义 SPEC 未定义，不算缺陷。
4. **`friends_intro` / `friends_avatar_default` 无消费方**：SPEC §6.1 定义了这两个 `page_config` 键，§6.4 导航提到“友链（页面不存在则隐藏）”，但 §5 路由表没有 `/friends`，博客端也无组件读取它们。已建 P3 bead 交 mayor 决定“补页面”或“删键”。
5. **SPEC 章节号重复**：`docs/SPEC.md` 同时存在「## 6. 环境变量」与「## 6. 主题配置」，本 bead 标题里的“第6节”因此有歧义；已并入上条 P3 bead 交 mayor 订正。
6. **管理端 UI 仅做冒烟**：`/theme` SPA 壳、`/assets/app.js` 内的主题页/MediaPicker 代码、`/api/media` 与 `/api/media/groups` 数据源均验证可用；未做浏览器级表单交互（与既有 QA 口径一致）。
7. **管理端 bundle 未压缩**：`app.js` 4.6MB（未 minify），不影响主题契约与博客端预算；SPEC 未对管理端 JS 设预算。

---

# 媒体 API v1.1 断言更新 + 全量门禁回归 — blog-0k2

- **日期**：2026-12-02（UTC）
- **被测 commit**：`809458e9c843aa32179a4a222da4a0b247c72fc6`（main，包含 QA commit `f0782f5`；干净克隆 `/tmp/qa-0k2`）
- **环境**：macOS (darwin 27.2.0)，Node **v25.9.0**，npm 11.12.1
- **门禁**：`QA_ADMIN_PORT=3001 QA_BLOG_PORT=4322 bash scripts/qa/gate.sh`（install → admin build → 全新 seed → API 套件 → 博客构建 → 博客套件 → 卫生）
- **结论**：**PASS** — API **22/22**，博客 **12/12**；无 `apps/**` 改动

## 一、更新内容

| 文件 | 变更 |
|---|---|
| `tests/api.test.mjs` | `GET /api/media` 改为断言 `{items,total,page,limit}`（默认 limit=48、page=1、`total>=1`、11 字段 `Media` 形状）；新增分组生命周期：列表含 `uncategorized` 且 **count 之和 = 媒体总数**、`POST /api/media/groups` 201 / 重复 400 `slug:taken` / 保留组 400 `reserved`、`PATCH` 改名+排序、`?group=` 过滤、`DELETE` 后组内媒体回落到 `uncategorized`、`uncategorized` 不可改/删；新增媒体 `PATCH`（caption/alt/original_name、未知组 400、空 body 400、未知 id 404）、`DELETE` 204 与重复删除 404、被文章引用 409 `in_use`（details.posts 指向引用文章）、`?force=1` 204 且磁盘文件变 404；未登录 401 列表补入 `GET /api/media`、`GET /api/media/groups`；上传 200 `{url}`、坏类型/空文件 400 原断言保留 |
| `tests/blog.test.mjs` | 跟进主题版面（a3a6626）后的真实标记：`<html lang="zh-CN" …>`（允许属性）、`article-card`/`article-title`、`toc__list`；断言意图不变 |
| `tests/api.test.mjs`（tags） | `GET /api/tags` 跟进 SPEC §7.2 v1.3 分页形状 `{items,total,page,limit}`，计数断言（remix=3、sqlite=1）保留 |
| `scripts/qa/gate.sh` | 博客套件补传 `BLOG_API_URL="$ADMIN_BASE"`；此前用 `QA_ADMIN_PORT` 换端口时 `data-api-base` 断言会误报 3000 |

## 二、原始输出（摘要）

```
PASS  1b. npm run build -w apps/admin (exit 0)
PASS  1c. npm run seed -w apps/admin (fresh DB migrated + seeded)
PASS  2a. admin boots with the README command and answers /api/auth/me
PASS  2b. API contract suite (tests/api.test.mjs)      → tests 22, pass 22, fail 0
PASS  3a. BLOG_API_URL=... npm run build -w apps/blog (exit 0)
PASS  3b. built site serves (scripts/qa/serve-dist.mjs)
PASS  3c. blog output suite (tests/blog.test.mjs)      → tests 12, pass 12, fail 0
PASS  5. repository hygiene (no db/env/dist/secrets tracked)
INFO  dist size: 380K
GATE: PASS
```

覆盖的新断言（节选）：

```
✔ admin media: png upload works; list is {items,total,page,limit}; validation kept
✔ admin media: groups list/CRUD, count invariant, uncategorized fallback
✔ admin media: PATCH fields; DELETE 204; 409 in_use and ?force=1
```

## 三、顺带修复的门禁缺陷

1. **博客套件自主题改版后一直红**：`tests/blog.test.mjs` 仍匹配旧版 `class="post"` / `post-header__title` / `class="toc"` 与 `<html lang="zh-CN">` 精确串，干净克隆上 12 用例中 2 个失败。已按当前构建产物更新（只改断言，不改产品）。
2. **`gate.sh` 换端口误报**：博客套件进程未收到 `BLOG_API_URL`，与 `QA_ADMIN_PORT` 不同步时 `data-api-base` 断言失败；已在调用处传入 `$ADMIN_BASE`。

## 四、环境说明

最终推送窗口 GitHub HTTPS 连接超时（`curl https://github.com` 15s 无响应；09:47–09:55 UTC 多次重试），因此最终门禁在本地新克隆 `/tmp/qa-0k2`（commit `809458e`，无 node_modules/未提交文件）上执行；网络恢复后按契约 `git push origin main` 补推。GitLab 镜像停留在 `1de7bd6`（无主题/标签分类提交），不可作为本宗谱的推送目标。

---

# 标签与分类 v1.3 端到端验收 — blog-bzp（SPEC §7）

- **日期**：2026-12-02（UTC）
- **被测 commit**：`905bb55a020ebfed5fa882dfca1193d7ade82c47`（main，含 `blog-agp` admin 侧与 `blog-cl8` 博客侧）
- **干净克隆**：`/tmp/qa-tax`。开跑时 GitHub HTTPS 不可达，按既有口径从本地仓库 clone 该 commit（`HEAD == origin/main == 905bb55`，克隆不含工作区里其他 worker 的未提交改动）；网络恢复后按契约推送 QA 提交
- **环境**：macOS (darwin 27.2.0)，Node **v25.9.0**，npm 11.12.1
- **门禁**：`QA_SKIP_INSTALL=1 QA_ADMIN_PORT=3001 QA_BLOG_PORT=4322 bash scripts/qa/gate.sh`
  （install 已单独执行 → admin build → 全新 seed → **taxonomy 套件** → API 套件 → 默认博客构建 → 博客套件 → 卫生）
- **结论**：**PASS（verdict: pass）** — taxonomy **16/16**、API **22/22**、博客 **13/13**；无产品缺陷，未建缺陷 bead

## 一、逐项结论（bead blog-bzp）

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| 1 | 干净克隆 + install + build + seed；标签/分类 API 全分支 | **PASS** | 干净克隆 `npm install` exit 0（311 packages）；admin/blog build exit 0；seed 输出 `4 posts, 2 tags, 3 categories, 2 approved comments`。`tests/taxonomy.test.mjs`：标签 create 201 / 重复 slug 409 / PATCH 改名改 slug 后文章 `tags` 跟随 / 占用删除 409 `{error:"in_use",count}` / `?force=1` 204 且文章摘除 / merge `{merged:2}` 且重复引用去重；分类 create 201 / 重复 409 / PATCH / 改 slug 后文章 `category` 跟随 / `?reassign=` 204 / 缺省回落 `uncategorized` / 未知 reassign 400 / `uncategorized` 删除与改 slug 均 400；文章 POST/PATCH 接受 `category`+`tags`，`Post.category={id,slug,name}`，未知分类 400，缺省 `uncategorized`，`?category=` 过滤正确 |
| 2 | 迁移 0004 回填：首个标签→同名分类、无标签→uncategorized、无 NULL `category_id` | **PASS** | 临时库重放 0001→0003、写入 4 篇旧文章（含草稿、无标签、双标签不同顺序）后执行 0004：分类恰为 `sqlite/remix/uncategorized`，名称取自标签；首个标签（`post_tags` 插入顺序）决定分类，草稿同样回填，无标签归「未分类」，`category_id` 无 NULL。种子库只读校验：4 篇文章均有分类，且每篇分类 === 首个标签（§7.5 规则） |
| 3 | 管理页 `/tags`、`/categories`、编辑器分类单选/标签多选（页面壳 + 关键 DOM，不做浏览器自动化） | **PASS** | `/tags`、`/categories`、`/posts/new`、`/posts/1/edit` 均 200 + `#root` + `/assets/app.js`；bundle 命中 `合并到…`、`一篇文章一个分类`、`转移到`、`新建分类名称`、`新建标签名称`、`标签（多选，计数只统计已发布文章）`、`"select"`、`"checkbox"`、`"/api/tags/merge"`（esbuild 的 `\uXXXX` 转义已还原后断言） |
| 4 | 博客端分类页/导航/文章 meta/侧栏计数/列表卡片/tags 索引 | **PASS** | `/categories/`、`/categories/remix/`、`/categories/sqlite/`、`/categories/uncategorized/` 均 200；分类列表区只含该分类文章（Remix 2 篇、SQLite 1 篇；侧栏全局 recent 已排除在断言之外）；导航出现「分类」；文章 meta 分类、列表卡片 `category-chip`、侧栏 categories 计数（Remix 2 / SQLite 1）来自真实分类；`/tags` 索引 remix 3 / sqlite 1 与后台计数一致；sitemap 含全部分类页；无死链 |
| 5 | 断言入库 + QA 报告 + 缺陷回派 | **PASS** | 新增 `tests/taxonomy.test.mjs`（16 用例）并接入 `gate.sh` 为 2b（taxonomy 先于 API 套件、跑在全新 seed 上）；`tests/blog.test.mjs` 新增分类归档用例（13/13）；本报告记录 commit/逐项结果；本轮 **0 缺陷** |

**关键证明（分类不再取首个标签）**：套件临时建一篇 `category=qa-real-category`、首个标签 `qa-first-tag` 的已发布文章并重建博客，断言文章页 `article-meta__category` 指向 `/categories/qa-real-category`、分类标记不指向 `/tags/qa-first-tag`、不生成 `/categories/qa-first-tag` 页、分类归档页只含该分类文章、首页卡片与侧栏均走 `/categories/qa-real-category`。测试在 `finally` 里删除文章/标签/分类，随后 `gate.sh` 用种子数据重建默认站点。

## 二、原始输出（摘要）

```
PASS  1b. npm run build -w apps/admin (exit 0)             client bundle 382.9 KB
PASS  1c. npm run seed -w apps/admin (fresh DB migrated + seeded)
PASS  2a. admin boots with the README command and answers /api/auth/me
PASS  2b. taxonomy contract suite (tests/taxonomy.test.mjs) → tests 16, pass 16, fail 0
PASS  2c. API contract suite (tests/api.test.mjs)           → tests 22, pass 22, fail 0
PASS  3a. BLOG_API_URL=... npm run build -w apps/blog (exit 0) → 16 pages, Complete!
PASS  3b. built site serves (scripts/qa/serve-dist.mjs)
PASS  3c. blog output suite (tests/blog.test.mjs)           → tests 13, pass 13, fail 0
       [qa] article JS payload: 3.82KB gzip（预算 30KB）；dist 23 files / 0.32 MB
PASS  5. repository hygiene (no db/env/dist/secrets tracked)
GATE: PASS
```

复现：

```bash
rm -rf /tmp/qa-tax && git clone <本仓库> /tmp/qa-tax && cd /tmp/qa-tax
npm install --cache /tmp/qa-npm-cache
QA_ADMIN_PORT=3001 QA_BLOG_PORT=4322 bash scripts/qa/gate.sh
```

## 三、新增/更新门禁

| 文件 | 变更 |
|---|---|
| `tests/taxonomy.test.mjs` | 新增：迁移回填（临时库重放 0001→0004）、种子不变量、公开 tags/categories 形状与只统计已发布、401、标签 CRUD/merge、分类 CRUD/reassign/保留分类、文章集成与 `?category=`、草稿不外泄、管理页壳与 bundle 标记、分类≠首个标签时的博客重建证明、收尾复原校验（16 用例） |
| `tests/blog.test.mjs` | 新增分类归档/导航/meta/卡片/侧栏计数用例；sitemap 断言补 `/categories`、`/categories/remix`、`/categories/sqlite`（13 用例） |
| `scripts/qa/gate.sh` | 管理端阶段新增 2b taxonomy 套件（先于 API 套件，使用全新 seed），API 顺延为 2c |

环境变量：沿用 `QA_ADMIN_PORT` / `QA_BLOG_PORT` / `QA_SKIP_INSTALL=1`；taxonomy 套件会额外做一次 fixture 博客构建，随后门禁重建默认站点。

## 四、观察与已知限制（非失败项）

1. **taxonomy 套件依赖全新 seed**：它在 `gate.sh` 中紧跟 seed 运行、先于其它会改库的套件；单独运行前需 `npm run seed -w apps/admin`（与 `tests/api.test.mjs` 的前置条件一致）。
2. **`qa-tag` 测试残留**：`tests/api.test.mjs` 创建文章时隐式建了 `qa-tag`，删文章不会删标签（SPEC 未要求级联删标签），因此门禁用种子构建的 `/tags` 索引还会出现 0 计数的 `QA Tag`。这是测试顺序产生的产物，不是产品缺陷；分类断言不受影响。
3. **端口**：3000/4321 被其它 worker 的 admin/astro 长驻进程占用，本轮门禁改用 3001/4322；`gate.sh` 的 README preview 冒烟仅在 4321 时执行（本项已在历次报告中覆盖）。
4. **公开分类列表包含 0 篇分类**：草稿独占的分类会以 `count:0` 出现在公开列表（`uncategorized` 按 §7.2 必须包含）；已断言草稿不进入计数、列表与 `?category=` 结果。
5. **`GET /api/categories` 返回额外的 `page`/`limit`**：SPEC §7.2 只要求 `{items,total}`；额外字段是向后兼容的扩展，不算违约。
6. **管理端 UI 无浏览器自动化**：按 bead 口径只做页面壳 + bundle 关键标记断言（既有 QA 口径一致）。

---

# Dream2.0 Plus 版面还原验收 — blog-4oa（docs/style-restore-dream2.md §4）

- **日期**：2026-12-05（UTC）
- **被测 commit**：`414ab9e11a5c004d58afa2536fa17922589251f3`（本地 main；另在 `4e9d93f1af4b23b8a3bfd1ff2df139838084f86e` 复跑，结果相同）
- **干净克隆**：`/tmp/qa-dream2b`（本地仓库 clone 该 commit，工作区无 `node_modules/`、无未提交文件；开跑时 GitHub HTTPS 不可达，见「环境说明」）
- **环境**：macOS (darwin 27.2.0)，Node **v25.9.0**，npm 11.12.1
- **门禁**：`QA_SKIP_INSTALL=1 QA_ADMIN_PORT=3001 QA_BLOG_PORT=4322 bash scripts/qa/gate.sh`（install 单独执行：`npm install --no-audit --no-fund --cache /tmp/qa-npm-cache` → exit 0）
- **结论**：**FAIL（verdict: iterate）** — 8 条口径 7 条 PASS；无障碍项因「文章页正文 h1 与页面标题 h1 重复」失败。taxonomy **16/16**、API **22/22**、博客输出 **13/13**、Dream2 套件 **9/10**，仓库卫生 PASS。缺陷已建 bead `blog-mtr` 回派 `gascity/blogteam.astro-dev`。

## 一、逐条验收（文档第 4 节 8 条）

| # | 口径 | 结果 | 证据（`tests/dream2.test.mjs`，默认种子构建 + fixture 重建两层） |
|---|---|---|---|
| 1 | 全部路由 200 | **PASS** | `/`、3 篇文章页、`/archives`、`/page/1/`、`/categories/`、`/categories/remix/`、`/tags/`、`/tags/remix/`、`/about`、`/search` 均 200 + `text/html` + `lang="zh-CN"`；`/404` 为真实页面 200，未知路径真 404；RSS/sitemap 由既有 3c 套件继续覆盖 |
| 2 | 首页 Banner + 通知条 + 首篇 cover 卡 + 其余 small 卡 + 分页 | **PASS** | Banner：`aria-labelledby="hero-title"`、站名/副标题、社交链接（含 `/rss.xml`）、滚动箭头、内置 hero 图；种子 `index_notice` 为空 → 无空通知条（`data-index-notice` 不出现）；首卡 `post-item--cover card-cover`（分类/日期/阅读量/阅读时长/摘要）+ 其余 `post-item--small card-small`（精选徽章/分类 chip/日期/摘要）；`N 篇 · 第 1 / M 页`。fixture 构建写入通知条 + 6 部件顺序 + 默认封面并补 8 篇文章：通知条含关闭按钮、`sessionStorage` 键、10 卡首页 + `/page/2` 分页、small 卡缩略图全部命中 |
| 3 | 详情面包屑 + 元信息行 + 封面 + 版权块 + 上下篇 + 相关 + 评论 | **FAIL（仅 h1）** | 面包屑（首页/分类/当前页 `aria-current`）、`article-title`、元信息（作者/日期/字数/浏览/阅读时长/分类）、`heading-anchor`、版权块（标题/原文链接/作者/CC BY-NC-SA 4.0/转载说明）、上下篇、评论挂载点、相关文章网格、TOC 侧栏 + 移动抽屉、sticky 侧栏均 PASS；fixture 构建给种子文章套默认封面 PASS。**唯一失败**：长文文章页内 `<article class="card article-card">` 有两个 h1（页面 `<h1 class="article-title">` + 正文 Markdown 首行 `<h1>`），见缺陷 `blog-mtr` |
| 4 | `/archives` 年分组时间轴 | **PASS** | `2026 年` + 总数、`11 月` + 月计数、每篇一条 `<article class="media">`、文章/分类链接；草稿不出现在时间轴；`/page/1/` 复用同一时间轴卡片 |
| 5 | 分类/标签网格 + 计数 | **PASS** | `/categories/`：`N 个分类 · M 篇文章`，Remix 2 篇 / SQLite 1 篇网格卡；分类归档页复用首页卡片且只含本分类文章；`/tags/`：`N 个标签 · M 次标记`，Remix 3 / SQLite 1；`/tags/remix/` 计数与列表正确 |
| 6 | 侧栏 6 部件按配置顺序 + sticky + 移动抽屉 | **PASS** | 首页/文章页 DOM 顺序严格跟随 `theme.sidebar_widgets`（过滤无可渲染数据部件）；`site-sidebar--sticky` + 布局包装、`sidebar-toggle`/backdrop/`#sidebar-panels` 抽屉、CSS 断点 1023.98px/1024px、`.is-open` 打开态齐全；fixture 配置 `tags,recent,profile,categories,random,notice` 六部件顺序全部命中（含通知条部件） |
| 7 | 视觉 token + 预算 | **PASS** | 暗色 `#080c28`、卡面 `rgba(40,44,52,.6)`、边框 `#414243`、阴影 `1px 1px 3px 1px #1b1b1b`、`--radius-card: 8px`；亮色 `rgba(255,255,255,.94)` / `#ebeef5`、`data-theme="light"` 手动选择器（非系统媒体查询）；`theme-color` 双主题、暗色默认；`prefers-reduced-motion`、`:focus-visible`、回到顶部控件齐全。`apps/blog/package.json` 运行时依赖未新增；文章页客户端 JS **8.95KB gzip**（预算 30KB） |
| 8 | 无障碍（标题层级连续） | **FAIL** | 首页/归档/关于的标题层级连续 PASS，`main`/`footer`/侧栏 `aria-label` PASS；文章页因正文自带 h1 与页面标题重复，h1 计数为 2 → 文档 §4.8「标题层级连续」不达标（缺陷 `blog-mtr`） |

**亮/暗 DOM/CSS 证据（替代截图）**：

```
dark : --bg #080c28 · card rgba(40,44,52,.6) · border #414243 · --radius-card 8px
       <meta name="theme-color" content="#080c28" media="(prefers-color-scheme: dark)">
       <html … data-default-dark="true">（暗色为默认）
light: card rgba(255,255,255,.94) · border #ebeef5
       :root[data-theme="light"] 选择器存在（手动切换，非 OS 强制）
       <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
```

## 二、原始输出（摘要）

```
PASS  1b. npm run build -w apps/admin (exit 0)
PASS  1c. npm run seed -w apps/admin -- --yes (fresh scratch DB migrated + seeded)
PASS  2a. admin boots with the README command and answers /api/auth/me
PASS  2b. taxonomy contract suite (tests/taxonomy.test.mjs) → tests 16, pass 16, fail 0
PASS  2c. API contract suite (tests/api.test.mjs)           → tests 22, pass 22, fail 0
PASS  3a. BLOG_API_URL=... npm run build -w apps/blog (exit 0)
PASS  3b. built site serves (scripts/qa/serve-dist.mjs)
PASS  3c. blog output suite (tests/blog.test.mjs)           → tests 13, pass 13, fail 0
FAIL  3d. Dream2.0 layout suite (tests/dream2.test.mjs)     → tests 10, pass 9, fail 1
INFO  dist size: 812K (28 files)
PASS  5. repository hygiene (no db/env/dist/secrets tracked)
GATE: FAIL — see $TMPDIR/gascity-qa-artifacts/*.log
```

Dream2 套件逐用例：

```
✔ every route renders (home, post, archives, taxonomy, about, search, 404)
✔ home: banner, cover card, small cards and card meta from seed data
✖ post: breadcrumb, meta row, anchors, copyright, prev/next, related, comments
✔ archives: year-grouped timeline, month headings and reuse by /page/1
✔ taxonomy pages: category/tag grids with counts and card lists
✔ sidebar: widgets render in theme order, sticky aside, mobile drawer
✔ tokens: dark/light Dream2.0 values, radii, reduced motion, focus rings
✔ a11y: heading order, breadcrumb/sidebar labels, single h1
✔ budget: no new runtime dependencies and article JS under 30KB gzip
✔ fixture: notice bar, configured widget order, pagination and post cover

AssertionError [ERR_ASSERTION]: post article: exactly one h1
  2 !== 1
    at assertHeadingOrder (tests/dream2.test.mjs:134:10)
```

复现：

```bash
rm -rf /tmp/qa-dream2b && git clone <本仓库> /tmp/qa-dream2b && cd /tmp/qa-dream2b
npm install --no-audit --no-fund --cache /tmp/qa-npm-cache
QA_SKIP_INSTALL=1 QA_ADMIN_PORT=3001 QA_BLOG_PORT=4322 bash scripts/qa/gate.sh
```

## 三、缺陷与回派

| bead | 严重度 | 属主 | 状态 | 摘要 |
|---|---|---|---|---|
| `blog-mtr` | P1 bug | `gascity/blogteam.astro-dev` | open（已 `gc sling`） | 文章页正文首个 h1 与页面标题重复 → 一页两个 h1 |

- **复现**：`/posts/markdown-longform-guide/`（seed 三篇已发布文章均中招）同时输出 `<h1 class="article-title">…</h1>` 与正文 Markdown 首行的裸 `<h1>…</h1>`（无 id、无锚点、不进 TOC）。
- **根因**：`apps/admin/scripts/seed.ts` 三篇种子文章均以 `# <title>` 开头；`apps/blog/src/lib/markdown.ts` 的 `addHeadingIds` 只处理 h2/h3，正文 h1 原样透传。Halo 导入的 Markdown 若自带 h1 同样触发（`import-halo.ts` 未剥离）。
- **建议修复**：在 markdown 渲染层把正文 h1 降为 h2（页面标题保留唯一 h1），或去掉与文章标题重复的首个 h1；不建议只改 seed 内容，导入内容形态相同。
- **验收线**：文章页 article 内恰有一个 h1、标题层级连续；`tests/dream2.test.mjs` 3d 全绿；`tests/blog.test.mjs` 13/13 无回归。

## 四、门禁改动（本宗提交）

| 文件 | 变更 |
|---|---|
| `tests/dream2.test.mjs` | 新增 Dream2.0 验收套件（10 用例，两层）：默认种子构建逐条断言 §4 结构；fixture 构建临时写入通知条/部件顺序/默认封面并补 8 篇文章 → 断言配置驱动分支与分页，`finally` 恢复主题与文章数 |
| `scripts/qa/gate.sh` | seed 改为 `DB_PATH=apps/admin/data/qa-gate.test.db` + `--yes`（不动共享库）；管理端保持运行贯穿 3d（fixture 需要改主题配置）；新增 3d dream2 套件；EXIT trap 统一收口 |
| `tests/blog.test.mjs` | 标签索引断言放宽为允许 `<a>` 附加属性；dist 体积预算排除 `uploads/`（构建期镜像的环境相关媒体，非站点代码） |
| `tests/taxonomy.test.mjs` | 前置条件注释同步 scratch DB 口径（断言未改） |

## 五、环境说明与已知限制

1. **GitHub HTTPS 不可达**：本轮报告落盘时 `curl https://github.com` 15s 超时、`git fetch` 连不上，因此门禁在本地仓库的干净克隆（`414ab9e`，无 node_modules/未提交文件）上执行；网络恢复后补推 QA 提交。被测 commit 与背景见上。
2. **端口**：3000/4321 被长驻 admin/astro dev 占用，门禁改用 3001/4322；`gate.sh` 的 README preview 冒烟仅在 4321 时执行（既有口径）。
3. **dist 812K（28 files）**：包含 `uploads/` 媒体镜像；站点代码预算单独统计（`tests/blog.test.mjs` 已排除 uploads/），Dream2 的 JS 预算只计文章页脚本（8.95KB gzip）。
4. **`qa-tag` 残留**：沿用既有口径，API 套件隐式创建的 `qa-tag` 会导致 `/tags` 出现 0 计数项；Dream2 分类/标签断言按 API 实时计数，不受影响。
5. **无浏览器级截图**：按 bead 允许的「DOM 证据」口径，亮/暗两套以构建产物 CSS token + `theme-color`/`data-default-dark` HTML 断言之（见 §一第 7 条）。
6. **4oa 状态**：暂留 in_progress 并标注阻塞于 `blog-mtr`；astro-dev 修复后重跑 `bash scripts/qa/gate.sh`，3d 全绿再 close。

---

# Dream2.0 Plus 版面还原验收（复跑收口） — blog-4oa

> 本节为 `blog-mtr` 修复后的复跑记录，取代上文 2026-12-05 `414ab9e` 的 FAIL（9/10）结论。

- **日期**：2026-12-05（UTC）
- **被测 commit**：`120bf710fe3d7b18fbd5c13f9a6f10c1859d61be`（验收时 origin/main；含 `9a373f3` 的 blog-mtr 修复与 `120bf71` 代码窗组件 blog-cbc）
- **干净克隆**：`/tmp/qa-blog`（`git clone /Users/ssh/HermesWorkspace/projects/gascity /tmp/qa-blog`；HEAD=`120bf71`，`git status --porcelain` 为空，无 `node_modules/`。GitHub HTTPS 本轮持续 `SSL connection timeout`，经 mayor 邮件 `ga-wisp-hpmwdz` 确认改用本地仓库干净克隆——只含已提交内容，等价于无 WIP 的干净树）
- **环境**：macOS (darwin 27.2.0)，Node **v25.9.0**，npm 11.12.1
- **安装**：`npm install --no-audit --no-fund --cache /tmp/qa-npm-cache` → exit 0
- **门禁**：`QA_SKIP_INSTALL=1 QA_ADMIN_PORT=3001 QA_BLOG_PORT=4322 bash scripts/qa/gate.sh` → **exit 0 / GATE: PASS**
- **结论**：**PASS** — 文档第 4 节 8 条口径全部通过；taxonomy **16/16**、API **22/22**、博客输出 **13/13**、Dream2 **10/10**；`blog-mtr` 修复经 3d 单 h1 断言验证；本轮无新缺陷。

## 一、逐条验收（文档第 4 节 8 条）

| # | 口径 | 结果 | 证据（`tests/dream2.test.mjs` 10/10，默认种子构建 + fixture 重建两层） |
|---|---|---|---|
| 1 | 全部路由 200 | **PASS** | `/`、3 篇文章页、`/archives`、`/page/1/`、`/categories/`、`/categories/remix/`、`/tags/`、`/tags/remix/`、`/about`、`/search` 均 200 + `text/html` + `lang="zh-CN"`；`/404` 为真实页面 200，未知路径真 404 |
| 2 | 首页 Banner + 通知条 + 首篇 cover 卡 + 其余 small 卡 + 分页 | **PASS** | Banner：`aria-labelledby="hero-title"`、站名/副标题、社交链接（含 `/rss.xml`）、滚动箭头、内置 hero 图；种子 `index_notice` 为空 → 无空通知条；首卡 `post-item--cover card-cover`（分类/日期/阅读量/阅读时长/摘要）+ 其余 `post-item--small card-small`（精选徽章/分类 chip/日期/摘要）；`N 篇 · 第 1 / M 页`。fixture 构建写入通知条 + 6 部件顺序 + 默认封面并补 8 篇文章：通知条含关闭按钮、`sessionStorage` 键、10 卡首页 + `/page/2` 分页、small 卡缩略图全部命中 |
| 3 | 详情面包屑 + 元信息行 + 封面 + 版权块 + 上下篇 + 相关 + 评论 | **PASS** | 面包屑（首页/分类/当前页 `aria-current`）、`article-title`、元信息（作者/日期/字数/浏览/阅读时长/分类）、`heading-anchor`、版权块（标题/原文链接/作者/CC BY-NC-SA 4.0/转载说明）、上下篇、评论挂载点、相关文章网格、TOC 侧栏 + 移动抽屉、sticky 侧栏均 PASS；fixture 构建给种子文章套默认封面 PASS；**正文 h1 已降级，article 内仅 1 个 h1**（见第 8 条） |
| 4 | `/archives` 年分组时间轴 | **PASS** | `2026 年` + 总数、`11 月` + 月计数、每篇一条 `<article class="media">`、文章/分类链接；草稿不出现在时间轴；`/page/1/` 复用同一时间轴卡片 |
| 5 | 分类/标签网格 + 计数 | **PASS** | `/categories/`：`N 个分类 · M 篇文章`，Remix 2 篇 / SQLite 1 篇网格卡；分类归档页复用首页卡片且只含本分类文章；`/tags/`：`N 个标签 · M 次标记`，Remix 3 / SQLite 1；`/tags/remix/` 计数与列表正确 |
| 6 | 侧栏 6 部件按配置顺序 + sticky + 移动抽屉 | **PASS** | 首页/文章页 DOM 顺序严格跟随 `theme.sidebar_widgets`（过滤无可渲染数据部件）；`site-sidebar--sticky` + 布局包装、`sidebar-toggle`/backdrop/`#sidebar-panels` 抽屉、CSS 断点 1023.98px/1024px、`.is-open` 打开态齐全；fixture 配置 `tags,recent,profile,categories,random,notice` 六部件顺序全部命中（含通知条部件） |
| 7 | 视觉 token + 预算 | **PASS** | 暗色 `#080c28`、卡面 `rgba(40,44,52,.6)`、边框 `#414243`、阴影 `1px 1px 3px 1px #1b1b1b`、`--radius-card: 8px`；亮色 `rgba(255,255,255,.94)` / `#ebeef5`、`data-theme="light"` 手动选择器（非系统媒体查询）；`theme-color` 双主题、暗色默认；`prefers-reduced-motion`、`:focus-visible`、回到顶部控件齐全。`apps/blog/package.json` 运行时依赖未新增；文章页客户端 JS **11.31KB gzip**（预算 30KB；`120bf71` 代码窗带来 +2.36KB，较上轮 8.95KB 仍余量充足）；dist 992K / 28 files（含 `uploads/`） |
| 8 | 无障碍（标题层级连续） | **PASS** | 文章页 `<article class="card article-card">` 内恰有 1 个 h1（`用 Markdown 写长文：结构、节奏与可读性`）+ 7 个 h2，正文裸 h1 已由 `9a373f3` 降为 h2；首页/归档/关于标题层级连续 PASS，`main`/`footer`/侧栏 `aria-label` PASS |

**亮/暗 DOM/CSS 证据（替代截图）**：

```
dark : --bg #080c28 · card rgba(40,44,52,.6) · border #414243 · --radius-card 8px
       <meta name="theme-color" content="#080c28" media="(prefers-color-scheme: dark)">
       <html … data-default-dark="true">（暗色为默认）
light: card rgba(255,255,255,.94) · border #ebeef5
       :root[data-theme="light"] 选择器存在（手动切换，非 OS 强制）
       <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
```

## 二、原始输出（摘要）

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
INFO  dist size: 992K (28 files)
PASS  5. repository hygiene (no db/env/dist/secrets tracked)
GATE: PASS
```

Dream2 套件逐用例：

```
✔ dream2: every route renders (home, post, archives, taxonomy, about, search, 404)
✔ dream2 home: banner, cover card, small cards and card meta from seed data
✔ dream2 post: breadcrumb, meta row, anchors, copyright, prev/next, related, comments
✔ dream2 archives: year-grouped timeline, month headings and reuse by /page/1
✔ dream2 taxonomy pages: category/tag grids with counts and card lists
✔ dream2 sidebar: widgets render in theme order, sticky aside, mobile drawer
✔ dream2 tokens: dark/light Dream2.0 values, radii, reduced motion, focus rings
✔ dream2 a11y: heading order, breadcrumb/sidebar labels, single h1
✔ dream2 budget: no new runtime dependencies and article JS under 30KB gzip
✔ dream2 fixture: notice bar, configured widget order, pagination and post cover
```

单 h1 证据（构建产物 `apps/blog/dist/posts/markdown-longform-guide/index.html`）：

```
article: h1=1 ("用 Markdown 写长文：结构、节奏与可读性") · h2=7 · 正文无裸 h1
```

## 三、缺陷状态

| bead | 状态 | 说明 |
|---|---|---|
| `blog-mtr` | 已修复（`9a373f3`） | 正文 Markdown h1 降为 h2，页面标题保留唯一 h1；本轮 3d「exactly one h1」由红转绿，`tests/blog.test.mjs` 13/13 无回归 |

本轮未发现新缺陷。

## 四、环境说明与已知限制

1. **GitHub HTTPS 不可达**：clone 两次 `SSL connection timeout`；按 mayor 邮件 `ga-wisp-hpmwdz` 改用本地仓库干净克隆 `120bf71`（HEAD 一致、无 WIP/无 node_modules），仅记录方法差异。
2. **端口**：3000/4321 被长驻 admin/astro dev 占用，门禁用 3001/4322；`gate.sh` 的 README preview 冒烟（4a）仅在 4321 时执行（既有口径）。
3. **dist 992K（28 files）**：含 `uploads/` 媒体镜像；站点代码预算单独统计（3c 排除 uploads/），Dream2 JS 预算只计文章页脚本（11.31KB gzip）。
4. **`qa-tag` 残留**：沿用既有口径，API 套件隐式创建的 `qa-tag` 会导致 `/tags` 出现 0 计数项；Dream2 分类/标签断言按 API 实时计数，不受影响。
5. **被测目标**：按 mayor 指派以 `120bf71` 为准；其后 origin/main 继续前进（`blog-z4u`/`blog-fng`），不属于本卡验收范围。

---

# 文章页赞赏弹层与喜欢/浏览量回归 — blog-gh6（本地 HEAD 33b8138）

- **日期**：2026-12-08（UTC+8）
- **被测 commit**：`33b8138`（origin/main；含 `8ea3924` 赞赏弹层修复，其后三个提交为音乐部件/notice-nav 等无关改动）
- **验证方式**：本 checkout 的 `astro dev`（127.0.0.1:4321，经 `PUBLIC_API_URL=http://127.0.0.1:4321` 构建的同源代理）＋ live admin `127.0.0.1:3000`；无头 Chrome 经 CDP 真实点击/按键
- **脚本**：`scripts/qa/donate-e2e.mjs`（新增，零依赖，38 项断言，含桌面 1440×900 与手机 390×844）

## 一、逐项结论

| 验收项 | localhost:4321 | 127.0.0.1:4321 |
|---|---|---|
| 弹层初始隐藏；桌面 hover 不自动弹 | PASS | PASS |
| 点击打开；`position:absolute`；位于按钮正上方；完全在视口内；二维码已加载（naturalWidth=1263，150×150） | PASS | PASS |
| 点外部关闭；再次点击打开；Esc 关闭且焦点回到按钮 | PASS | PASS |
| 喜欢：POST `/reactions` 200 → `已喜欢`、`aria-pressed=true`、计数 +1（0→1） | PASS | PASS |
| 首次访问：一次 POST `/views` 204，sessionStorage 标记已浏览 | PASS | PASS |
| 手机 390px：点击打开 `position:fixed` 底部抽屉（left=0，width=390，bottom=844），遮罩显示，点遮罩关闭 | PASS | PASS |
| `npm run build -w apps/blog` | exit 0 | — |

截图（`$TMPDIR/gascity-qa-artifacts/donate-*`）：`desktop-open.png`（弹层在互动条上方、微信二维码可见）、`mobile-open.png`（底部抽屉 + 遮罩）。

## 二、原始输出（摘要）

```
PASS  desktop: hover does NOT auto-open the inline popover
PASS  desktop: popover position is absolute (inside the card)  [absolute]
PASS  desktop: popover sits above the button  [pop.bottom=455.2 btn.top=465.2]
PASS  desktop: popover fully inside the viewport  [rect=373,182..713,455 vp=1440x900]
PASS  desktop: QR image loaded and visible  [natural=1263 css=150x150]
PASS  desktop: Esc closes the popover  [keydowns seen by page=[Escape] page=visible/focus=true]
PASS  desktop: like count increments by 1  [0 -> 1]
PASS  desktop: POST /api/posts/:slug/reactions returned 200  [POST 200]
PASS  desktop: first visit records one POST /views with 204  [POST 204]
PASS  mobile: drawer position is fixed  [fixed]
PASS  mobile: drawer spans the viewport width  [left=0 width=390]
PASS  mobile: drawer hugs the bottom edge  [bottom=844 vp.h=844 page=visible/focus=true]
PASS  mobile: mask tap closes the drawer
RESULT  http://127.0.0.1:4321 -> ALL CHECKS PASSED
```

`localhost:4321` 的同一套断言在 `astro dev` 下不能全绿，原因见第四节，非本轮 feature 缺陷；在 `astro preview`（生产同源形态）下两来源均 ALL CHECKS PASSED。

## 三、门禁改动

- 新增 `scripts/qa/donate-e2e.mjs`：CDP 驱动真实鼠标/键盘，校验弹层几何（absolute/fixed、正上方、视口内、锚点）、二维码加载、Esc/外部点击/遮罩关闭、喜欢 +1 与 `/reactions` 200、`/views` 204。只做一次幂等点赞（visitor 哈希），可选 `--slug`。
- `scripts/qa/gate.sh` 新增 `QA_DONATE_E2E=1` 可选项（4b）：按 `localhost` 与 `127.0.0.1` **各自重建**同源产物（`PUBLIC_API_URL` = 页面自身 origin，`BLOG_API_URL` 只在构建与 preview 进程里指向 admin），用 `astro preview` 代理 `/api`、`/uploads`，两来源分别断言。种子库赞赏默认关闭时记 SKIP。

## 四、观察与已知限制

1. **Astro 7 dev server 的 Sec-Fetch 阻断**：`node_modules/astro/dist/vite-plugin-astro-server/sec-fetch.js` 对 `Sec-Fetch-Site: cross-site/cross-origin` 的子资源请求返回 403（`Cross-origin request blocked`）；仅当 `Origin` 命中 `security.allowedDomains` 才放行，而 `<img>`/`<script>` 的 GET 没有 `Origin`，无法豁免。因此**页面 origin 与 `PUBLIC_API_URL` 必须一致**：`PUBLIC_API_URL=http://127.0.0.1:4321` 而用 `http://localhost:4321` 打开时，图片与 API 写请求全部 403。生产/`astro preview` 无此中间件。
2. **共享 checkout 的 dev daemon 环境**：`gcblog-supervise.sh` 导出 `PUBLIC_API_URL=http://127.0.0.1:3000`，也有人用 `http://127.0.0.1:4321` 启动过；用 `localhost:4321` 打开时即落入第 1 条。按 `docs/blog/README.md` 同源配置即可（`PUBLIC_API_URL` 与页面同 origin）。
3. **dev 进程渲染陈旧**：`apps/blog/src/lib/api.ts:110-116` 的 `postCache` 在长驻 dev 进程里永不失效，点赞后刷新仍显示旧的 `data-like-count`（API 已返回新值）。仅开发环境；静态构建每次重新取数。已建 `blog-918`（P3，`gascity/blogteam.astro-dev`）。
4. **点赞幂等与验证手法**：reaction 以 `sha256(ip+salt)` 去重，本机经代理的请求同哈希，同一篇文章第二次点赞不会 +1。脚本因此自动挑一篇 `likes=0` 的已发布文章；复跑前预点赞会污染「+1」断言（本轮首跑即因手动 curl 预点赞而误报一次）。
5. 验证期间对 live 库执行了幂等点赞/浏览（`gas-town`、`wei-ming-ming-wen-zhang-V00uoWbd` 等，均 +1，无删除/重置）；未运行任何破坏性接口。
