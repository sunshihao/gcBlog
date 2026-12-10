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
- **Markdown / 富文本**：编辑页是所见即所得（原生 `contenteditable`，无编辑器框架），
  加载时用与博客端同一份 `MARKED_OPTIONS`（`marked`）把 `content_md` 渲染成 HTML；
  保存时用 Turndown + GFM 把 DOM 序列化回 Markdown。**存储契约不变：仍是 `content_md`。**
  表格单元格保存时压平为单行（保证 GFM 成立）；带 `width/height` 的图片保存为内联
  `<img>`（与 Halo 导入共用 `client/editor/image-size.ts`）。保存时若正文仍含裸
  `<div>`/`<script>`，界面给 warning 但不阻断。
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
│   └── editor/            富文本编辑器：contenteditable + Markdown 序列化
├── db/migrations/         SQLite 迁移
├── scripts/               build / dev / seed / check-editor
└── data/                  blog.db、uploads/、visitor-salt（gitignored）
```

## 快速开始

在仓库根目录：

```bash
npm install

# 建库 + 种子数据：首次初始化（库不存在或业务表全空）直接跑，无需 --yes：
#   npm run seed -w apps/admin          # 等价于 README 快速开始的原样命令
# 3 篇已发布（含代码块/图片/长文 TOC）+ 1 篇草稿 + 2 个标签 + 3 个分类 + 2 条已审核评论
# 已有数据的库必须 --yes，且只允许 *.test.db 测试库（生产库需再加 --force-prod）。
DB_PATH=apps/admin/data/dev.test.db npm run seed -w apps/admin -- --yes

# 开发模式（esbuild watch + 服务端），http://127.0.0.1:3000
DB_PATH=apps/admin/data/dev.test.db ADMIN_PASSWORD=admin npm run dev -w apps/admin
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
npm run test -w apps/admin      # 预览与博客端 marked 配置一致性回归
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
  启动时会扫描 uploads 目录，把尚未登记的图片回填为 `uncategorized`（幂等）。
- 重新生成种子（仅测试库）：`DB_PATH=apps/admin/data/scratch.test.db npm run seed -w apps/admin -- --yes`
  （会清空博客业务表后重写，幂等；目标库不以 `.test.db` 结尾会直接 exit 2）。
- 启动日志会打印 `[admin] DB: <绝对路径>` 与 `[admin] data: posts=N published=M`；
  posts 数异常（例如骤降）时先停服，按下方三条铁律恢复。

表：`posts`、`tags`、`post_tags`、`categories`、`comments`、`guestbook`、`reactions`、`views`、`settings`、
`media_groups`、`media`、`theme_config`，字段与 SPEC §2 / §6 / §7 / §8 一致；
另有内部表 `_migrations` 记录迁移执行情况。时间统一为 ISO-8601 UTC 字符串。

## 三条铁律（2026-12-05 数据丢失事故复盘）

1. **生产库禁跑 seed。** `npm run seed` 只接受以 `.test.db` 结尾的库；对默认库
   `apps/admin/data/blog.db` 会直接 exit 2，且不会打开数据库。确需覆盖生产库时必须
   `--yes --force-prod` **同时**给出（危险，先确认 `backups/history/` 刚有一份快照）。
2. **破坏性验证必须 `DB_PATH=*.test.db`。** seed、Halo 导入重跑、`POST /api/theme/reset`
   的测试一律指向独立测试库 + 独立端口；门禁 `qa-gate.test.db` 与主题端到端
   `theme-e2e.test.db` 就是模板。测试的存储层断言默认跳过，不再回落到生产库。
   2026-12-08 起还有两道代码防线：`POST /api/theme/reset` 未设 `ADMIN_ALLOW_RESET=1`
   时返回 `403 reset_disabled`（库不变）；`tests/helpers.mjs` 没有 `ADMIN_BASE_URL`
   直接退出，指向 3000 且未设 `ALLOW_LIVE_DB=1` 也直接退出（一个 HTTP 请求都不发）。
3. **出现数据异常先用 `backups/history/` 里最近的快照恢复。** 本机看护脚本每 10 分钟
   对生产库做在线快照（`backups/history/blog-YYYYMMDD-HHMM.db`，保留 72 份，状态见
   `snapshot.log`）；部署机见 [`docs/DEPLOY.md`](../DEPLOY.md) §3.5。此外每次
   seed / import-halo / theme reset 前都会自动写 `apps/admin/data/pre-<op>-<ts>.db`
   （每种操作保留 5 份）——恢复前先停写并保留现场，步骤见
   [`docs/admin/MONITORING.md`](MONITORING.md)。

### 破坏性操作前的自动快照

| 操作 | 自动快照 | 保留 |
|---|---|---|
| `npm run seed -w apps/admin` | `apps/admin/data/pre-seed-<ts>.db` | 5 份 |
| `npm run import-halo -w apps/admin` | `apps/admin/data/pre-import-halo-<ts>.db` | 5 份 |
| `POST /api/theme/reset` | `apps/admin/data/pre-theme-reset-<ts>.db` | 5 份 |
| `POST /api/theme/reset`（主题 JSON） | `apps/admin/data/theme-backup-<ISO>.json` | 10 份 |

快照使用 SQLite 在线备份 API（等价 `sqlite3 .backup`），WAL 下也是一致副本；
目标库尚不存在（全新测试库）时不生成快照。

### 测试库示例

```bash
# 独立库 + 独立上传目录 + 独立端口（推荐；测试完删除整个目录）
rm -rf /tmp/gascity-test
DB_PATH=/tmp/gascity-test/blog.test.db \
UPLOAD_DIR=/tmp/gascity-test/uploads \
ADMIN_PORT=3101 ADMIN_HOST=127.0.0.1 \
ADMIN_PASSWORD=admin npm run start -w apps/admin

# 或使用仓库内相对路径（apps/admin/data/ 已 gitignore；必须以 .test.db 结尾）
DB_PATH=apps/admin/data/scratch.test.db UPLOAD_DIR=apps/admin/data/test-uploads \
ADMIN_PORT=3101 npm run start -w apps/admin
```

- `POST /api/theme/reset` 必须带确认：body `{"confirm":true}` 或 query `?confirm=1`，否则
  `400 {"error":"confirm_required"}`。重置前自动生成整库快照 `pre-theme-reset-*.db`
  （保留 5 份），并把当前 `theme_config` 全量导出到数据库文件同目录的
  `theme-backup-<ISO>.json`（响应里带 `backup` 路径，保留 10 份）。
- **reset 还有环境守卫（2026-12-08 事故，bead blog-5lp）**：未设置 `ADMIN_ALLOW_RESET=1`
  时一律 `403 {"error":"reset_disabled"}`，库不变；`NODE_ENV=production` 下永久禁用
  （即使设了变量）。`.env.admin` 与 systemd unit **不要**设置该变量；只有 QA 脚本启动的
  `*.test.db` 临时实例才设 `ADMIN_ALLOW_RESET=1`（`scripts/qa/theme-e2e.sh` 已内置）。
  本地临时验证：`ADMIN_ALLOW_RESET=1 DB_PATH=…/x.test.db npm run start -w apps/admin`。
- `npm run seed` 默认拒绝执行（不带 `--yes` exit 1）；目标库不以 `.test.db` 结尾且没有
  `--force-prod` 时 exit 2（两道检查都在打开数据库之前）。示例：
  `DB_PATH=apps/admin/data/scratch.test.db npm run seed -w apps/admin -- --yes`。
- `npm run import-halo` 实跑（非 `--dry-run`）前自动生成 `pre-import-halo-*.db` 快照。
- 测试结束后删除测试库（含 `-wal` / `-shm`）与测试上传目录；生产数据只通过复制备份操作。
- 契约测试（`tests/*.mjs`）必须显式指定 `ADMIN_BASE_URL`，否则 `tests/helpers.mjs` 直接
  exit 1（一个请求都不发）；端口是 3000（live 默认端口）时还要 `ALLOW_LIVE_DB=1` 才放行。
  模板：

  ```bash
  # 临时实例（3311 + *.test.db），theme reset 类套件需要 ADMIN_ALLOW_RESET=1
  DB_PATH=apps/admin/data/scratch.test.db UPLOAD_DIR=apps/admin/data/test-uploads \
  ADMIN_PORT=3311 ADMIN_ALLOW_RESET=1 npm run start -w apps/admin &

  ADMIN_BASE_URL=http://127.0.0.1:3311 QA_DB_PATH="$PWD/apps/admin/data/scratch.test.db" \
    node --test tests/theme.test.mjs tests/reset-guard.test.mjs
  ```

  门禁 `bash scripts/qa/gate.sh` / 主题端到端 `bash scripts/qa/theme-e2e.sh` 会自动完成
  这套配置（包括 `ADMIN_ALLOW_RESET=1` 与 1e 的「关闭时 403」探针），手动跑套件时才需要照抄。

## 管理端页面

信息架构固定：顶部只有 **文章 / 评论 / 媒体 / 主题 / 设置** 5 个 tab（SPEC §4）。
「文章」下是二级导航（文章列表 / 标签 / 分类），「设置」下分「站点设置 / 导出」两个分区；
`/tags`、`/categories` 高亮顶部「文章」，`/export` 归入「设置」并在直达时重定向到
`/settings#export`。

| 路径 | 功能 |
|---|---|
| `/login` | 口令登录 |
| `/` | 文章列表：全部/草稿/已发布、搜索、分页、删除、封面缩略图（点击进编辑器）、行内「设置封面」（「文章」二级导航：文章列表） |
| `/posts/new` | 新建文章（富文本所见即所得 + 源码/预览切换 + 分类单选 + 标签多选 + 封面上传/从媒体库选择） |
| `/posts/:id/edit` | 编辑文章：富文本编辑、发布开关、精选、封面（上传 / 媒体库选择 / 移除）、删除；`Ctrl/Cmd+S` 保存 |
| `/tags` | 标签管理：「文章」二级导航；新建、行内改名/改 slug、多选合并、删除（占用提示 + 强制摘除） |
| `/categories` | 分类管理：「文章」二级导航；新建/编辑、删除时选择文章转移目标（默认未分类）；未分类不可删 |
| `/comments` | 评论：二级 tab「文章评论 / 留言板」；正文按清洗后的 `body_html` 渲染（长文折叠为 80 字摘要，可展开）；通过 / 标为垃圾 / 重新挂起；留言板筛选、删除、内联回复（分页每页 20） |
| `/media` | 媒体库：分组（新建/改名/删除）、搜索、分页、多选、拖拽批量上传、移动、改名、caption/alt、复制 URL/Markdown、删除（引用检测） |
| `/theme` | 主题配置：9 组表单（含「背景质感」缩略图网格 + 实时预览）、媒体库选图（attachment）、保存 / 恢复本组默认 |
| `/settings` | 「设置」分区：站点设置（标题、描述、社交链接）/ 导出（全量 JSON 导出与下载） |
| `/export` | 保留入口，直达时重定向到 `/settings#export`（顶部仍高亮「设置」） |

## 富文本编辑器

编辑页 `/posts/new`、`/posts/:id/edit` 使用所见即所得编辑器，底层仍只存 Markdown。

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ H1 H2 H3 │ B I S │ ` </> │ • 1. ❝ │ 🔗 🖼 ▦ — │ ↶ ↷        1,234 字·约 6 分钟 │
│                                                        富文本│Markdown│预览    │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│  用 Markdown 写长文：结构、节奏与可读性                                        │
│                                                                              │
│  长文难写，往往不是因为没有内容，而是因为结构松散。                              │
│                                                                              │
│  ## 一、先搭骨架，再填血肉                                                     │
│  ┌────────────────────────────────────────────────────────┐                  │
│  │ export function readingTime(contentMd: string) {       │  ← 代码块可直接编辑 │
│  └────────────────────────────────────────────────────────┘                  │
│                                                                              │
├──────────────────────────────────────────────────────────────────────────────┤
│ 保存时序列化为 Markdown，契约不变。      ⌘/Ctrl+S 保存 · ⌘B 粗体 · ⌘K 链接      │
└──────────────────────────────────────────────────────────────────────────────┘
```

实现要点：

- **内核**：浏览器原生 `contenteditable`，不引入 ProseMirror/Tiptap 等编辑器框架。
- **加载**：`content_md` → `marked`（共享 `MARKED_OPTIONS`）→ 编辑器 HTML，与博客端渲染一致。
- **保存**：`editor.getMarkdown()` → `Turndown + turndown-plugin-gfm` → 标准 Markdown；
  代码块语言、表格、链接、图片、列表、引用、分隔线都会保留。
- **粘贴**：清洗剪贴板 HTML（保留标题/列表/表格/链接/图片，去掉样式与脚本），再转成 Markdown；
  从 Word/网页粘贴不会被拍成一坨纯文本。
- **粘贴图片自动入库（blog-ffh8）**：`onPaste` 先处理图片再处理 HTML，三类图片全部收敛到媒体库：

  | 剪贴板来源 | 处理 |
  |---|---|
  | 真实文件（截图 / 复制的本地图） | 直接 `POST /api/media`，插入 `/uploads/…` 的 `<img>`（带原始宽高） |
  | 富文本里的 `data:image/…;base64` | 解码 → 上传 → `src` 换成 `/uploads/…`；转存失败则丢弃该图（正文不允许残留 base64） |
  | 富文本里的 `https?://` 外站图 | `fetch` 抓取（5s 超时 / 10MB 上限）→ 上传 → 替换；CORS/超时/过大/非图片时**保留原外链**并在提示条说明 |

  约束：一次粘贴最多 10 张图（防误粘整个文件夹）；并发上传但按原顺序插入；单张失败不阻断其余；
  上传期间编辑器 busy 并拒绝重复粘贴；外站 SVG 不自动转存（同源 /uploads 下有脚本执行风险）。
  暴露的 SVG/ICO 外链与超过 5MB 的内联图按失败处理。
  `sanitizePastedHtml` 的 `img src` 白名单已不再放行 `data:`（见 `client/editor/paste.ts`）。
  服务端 `POST /api/media` 按 `sha256` 去重：同一字节内容的图片重复粘贴只入库一次，直接复用已有 URL。
  工具条「⤓ 转存外链图片」按钮（`client/editor/paste-images.ts` 的 `convertRemoteImage`）
  可对正文里已有外链图批量转存，完成后提示「已转存 N 张，M 张失败」。
- **模式**：`富文本`（默认 WYSIWYG）、`Markdown`（源码编辑，即原来的 textarea）、`预览`（与博客端同样的 HTML）。
- **依赖**：`turndown@7`、`turndown-plugin-gfm@1`（仅这两个运行时新增包）。

### 工具条与快捷键

| 工具 | 说明 |
|---|---|
| H1 / H2 / H3 | 标题（再次点击同级别回到正文） |
| B / I / S | 粗体、斜体、删除线 |
| `` ` `` / `</>` | 行内代码 / 代码块 |
| • / 1. / ❝ | 无序列表、有序列表、引用 |
| 🔗 / 🖼 / ⤓ / ▦ / — | 链接、上传图片（`POST /api/media`）、转存外链图片到媒体库、插入表格、分隔线 |
| ↶ / ↷ | 撤销 / 重做（自定义历史栈，工具条操作也可撤销） |

| 快捷键 | 行为 |
|---|---|
| `Ctrl/Cmd+S` | 保存文章 |
| `Ctrl/Cmd+B` / `I` | 粗体 / 斜体（浏览器原生 contenteditable） |
| `Ctrl/Cmd+K` | 插入或编辑链接（留空移除） |
| `Ctrl/Cmd+Z` / `Shift+Ctrl/Cmd+Z` | 撤销 / 重做 |
| `Ctrl/Cmd+Enter`（代码块内） | 跳出代码块 |
| `Tab` / `Shift+Tab`（表格内） | 跳到下/上一个单元格 |
| `Tab`（代码块内） | 插入两个空格 |

顶部右侧实时显示「字数（不含空白）· 预计阅读分钟」，使用 `packages/shared` 的
`plainText` / `readingTime`，与 API 保存时计算的 `reading_minutes` 同一套逻辑。

### 往返校验（契约不变）

`npm run check:editor -w apps/admin` 读取 SQLite 中的全部文章，用与浏览器**完全相同**的
`markdownToHtml` / `htmlToMarkdown` 做「Markdown → HTML → Markdown」往返，并比较
标题层级、代码块、表格、链接、图片、列表、引用、分隔线与纯文本：

```text
✓ hello-remix-3  (4 headings, 1 code fences, 0 tables)
✓ sqlite-is-enough  (4 headings, 1 code fences, 0 tables)
✓ markdown-longform-guide  (11 headings, 1 code fences, 0 tables)
✓ draft-next-post  (2 headings, 0 code fences, 0 tables)

[check-editor] 4 篇文章 Markdown 往返语义一致
```

> 说明：`PATCH /api/posts/:id` 会对 `content_md` 做 `trim()`（原有校验逻辑），
> 因此接口往返可能少一个末尾换行，语义不受影响。

### 打包体积

```bash
npm run build -w apps/admin
gzip -9 -c apps/admin/dist/client/app.js | wc -c
```

本次改动前后：`94,023 B` → `105,025 B` gzip，**新增约 10.7KB**（预算 ≤150KB）。
工具条用内联 SVG，无 UI 组件库。

## 媒体库与分组（v1.1）

契约见 SPEC §2 / §3 / §4.1；表为 `media_groups` + `media`。

- **保留组**：`uncategorized`（显示为「未分组」）不写入 `media_groups`，不可删、不可改名；
  删除普通分组时组内媒体自动回落到 `uncategorized`，**不删文件**。
- **允许类型**：png / jpg / jpeg / webp / gif / ico / svg，单个 ≤5MB。
  ico / svg 按原文件名保存（重名自动加 `-2`）；其他类型使用内容随机文件名。
- **尺寸**：上传/导入时用内置解析器读取 PNG/JPEG/GIF/WebP/ICO/SVG 宽高（无第三方依赖）。
- **sha256 去重（blog-ffh8）**：`POST /api/media` 按内容哈希判重，同一字节的图片重复上传
  直接返回已有 `{url}`，不落新文件、不新增记录（重复粘贴截图 / 页面里同一张图出现两次）。
  想保留另一份分组归属时，请用 PATCH 移动已有条目。
- **引用检测**：删除媒体时检查所有文章的 `cover_url` / `content_md`，被引用返回
  `409 {"error":"in_use","details":{"posts":[…]}}`；`?force=1` 强制执行。
- **引用计数**：`GET /api/media/references?urls=/uploads/a.png&urls=/uploads/b.png`
  → `{ "<url>": [{id,slug,title}] }`（单次 ≤200 个 URL，管理端鉴权）；
  `/media` 页每张被引用的图显示「引用 N 篇」徽标，悬停列出文章标题，
  强制删除的确认弹窗会逐张列出「文件名（《文章标题》…）」。
- **列表**：`GET /api/media?group=&q=&page=&limit=`，默认每页 48；`group=uncategorized`
  同时覆盖指向已删除分组的历史行，保证分组计数之和 == 媒体总数。
- **启动回填**：每次启动扫描 `uploads/`，未登记的图片自动入库为 `uncategorized`（幂等）。

### 批量导入

```bash
# 默认：第一级子目录 → 分组（目录名转 slug，目录名作显示名），根目录文件进未分组
npm run import-media -w apps/admin -- --dir /absolute/path/to/photos

# 全部进未分组
npm run import-media -w apps/admin -- --dir /absolute/path/to/photos --flat

# 只报告：不复制文件、不写数据库
npm run import-media -w apps/admin -- --dir /absolute/path/to/photos --dry-run
```

规则（SPEC §4.1）：

- 按 sha256 与库内已有媒体 + 本次已导入文件去重，重复文件跳过并在报告中列出；
- 跳过 `.DS_Store` / 隐藏文件与目录；超过 5MB 的图片跳过并列出；非图片文件也会列出；
- `--group-map` 是默认行为的显式写法（兼容 SPEC 命令示例），可不传；
- 末尾打印一行 JSON：
  `{"imported":33,"skipped_dup":1,"skipped_size":1,"groups":{"food":9,"travel":19,"uncategorized":5}}`。

### Halo 2 备份导入

```bash
# 先统计（不写数据库、不复制文件、不写报告）
npm run import-halo -w apps/admin -- \
  --data /absolute/path/halo-backup/extensions.data --dry-run

# 实跑；--attachments 缺省为 <data 所在目录>/workdir/attachments
npm run import-halo -w apps/admin -- \
  --data /absolute/path/halo-backup/extensions.data
```

规则（实现见 `apps/admin/scripts/import-halo.ts`，调研见 `docs/halo-import-plan.md`）：

- 数据源是 Halo 注册表快照 `extensions.data`（JSON 数组，`data` 为 base64 资源 JSON）；
  `--attachments` 需指向包含 `upload/` 子目录的附件根目录（默认 `<data 目录>/workdir/attachments`）；
  若解压不完整，可从原始备份 zip 重新解出；
- 正文 = `baseSnapshot` 内容 + `releaseSnapshot` 的 rawPatch。补丁方向以实测为准：
  `source` 是旧行（定位），`target` 是新行（替换）；容错非 JSON 补丁并计数；
- HTML → Markdown 使用 turndown + turndown-plugin-gfm，保留标题层级、链接、列表；
  视频/iframe 原样保留为 HTML；
- 表格：去掉 colgroup（宽度交给博客 CSS）、压平 td/th 内的 p/div/br、首行无表头时
  提升为 `<th>`，保证输出标准 GFM 表格（不再出现裸 `<table>`）；
- 代码块：`language-*` / `highlight-source-*` 直接使用；`language-auto` 与无语言块
  先按内容特征（JSON / shell 命令 / CSS / Vue / Python / Java…）再按相邻 label 的
  文件名后缀推断；仍无法判断则保留空语言围栏并在报告里计数；
- 图片：带 width/height（含 style）的图片输出内联 `<img src alt width height>`，
  无尺寸的仍输出 `![alt](src)`；编辑器保存复用同一规则，尺寸不丢；
- 裸 div（halo-table-wrapper / align=center / 无 class 包裹层）与无语义 span 解包，
  正文里裸 div/span/script 为 0；报告逐篇记录「原 HTML / 清洗后 / content_md」
  字节数并汇总降幅；
- 附件复制到 `uploads/`，落 `media` 表且 `group_slug=halo`，正文/封面里的
  `/upload/x` 自动改写为 `/uploads/y`；
- slug 规范化：`.` → `-`（Remix 路由会把点号当格式后缀，否则 `/api/posts/:slug` 404），
  其余非法字符按 `slugify` 兜底，写入前校验 `[a-z0-9-]`（大小写不敏感，既有随机后缀的
  大写保留以维持幂等）；同批撞车追加 `-2`、`-3`；
- 正文纯文本 <50 字视为「原站即短文」，一律导入为 `draft`（不静默丢弃，报告逐篇标注）；
- 幂等：文章按 slug upsert，分类/标签按 slug 合并，媒体按 `original_name + sha256` 复用；
- 每次实跑重写 `docs/import-halo-report.md`（逐篇字数/状态/分类/标签 + 「空正文 /
  slug 被改写 / 缺失附件」三张表 + 转换抽检 + **逐篇结构对比**：table/pre/img
  在 HTML 与 Markdown 中的计数，以及代码语言推断统计）；末尾打印一行 JSON 摘要，
  `--dry-run` 会先打印 slug 改写数与结构计数。

### 页面 `/media`

左侧分组栏（全部 / 各组 / 未分组 + 数量，新建/改名/删除）；右侧网格显示缩略图、文件名、
尺寸与体积。支持多选、拖拽或选择文件批量上传到当前分组、批量移动、批量删除、单张改名/
分组/caption/alt、复制 URL / Markdown；删除被引用图片时提示占用并可选强制删除。

## 主题配置（v1.2 / v1.4 / v1.6 / v1.7 / v1.8 / v1.9 / v1.10）

契约见 SPEC §6；表为 `theme_config(id, key UNIQUE, value TEXT, updated_at TEXT)`。
schema（`apps/admin/app/theme/schema.ts`）是唯一事实来源：**9 组、138 个键**
（SPEC §6.1 的 51 键 + §6.5 的 41 键 + §6.6 的 6 键 + §6.7 的 9 键 + §6.9 的 14 键
+ §6.10 的 15 键；SPEC 引言的「约 46」是约数）。
每个字段带 `key / label / type / default / options? / help? / min? / max?`。
数据库只存**被改过**的键，`value` 统一 `JSON.stringify`；GET `/api/theme` 时在默认值上合并。
保存的值与默认值相同会删除该行（回落到 schema 默认值）。

- **公开读**：`GET /api/theme` → `{version, values:{key:value}, updated_at, widget_status}`。
  `values` 已合并默认值（138 个键齐全）。`version` 是配置 revision：首次为 1，
  每次成功保存/重置 +1，存于 `settings` 的保留键 `_theme_version`（`/api/settings` 会忽略 `_` 前缀）。
  `updated_at` 为最近一次写入时间，从未改过任何键时为 `null`。
  `widget_status` 是侧栏部件内容自检（blog-z4u）：`{<部件 id>: {hasContent, reason}}`，
  `reason` 在 `hasContent=false` 时给出缺什么（公告文案 / 音乐开关与 ID / 分类、标签、
  已发布文章数），供管理端每行渲染状态点；判定口径与博客端 `Sidebar.astro` 的
  `widgetHasContent` 一致。
- **管理员**：`GET /api/theme/schema`、`PUT /api/theme`、`POST /api/theme/reset`（见下方 curl）。
  `PUT /api/theme` 成功响应为 `{updated:n}`；若保存后的 `sidebar_widgets` 里有显式
  `@left` / `@right` 的部件没有内容，会额外返回 `warnings: string[]`（不阻断保存；
  无警告时该字段省略），文案形如「公告部件已放在左栏，但「公告内容」(basic.index_notice)
  为空，前台不会显示该部件」。
- **校验**：未知键 400；类型不符 400（`switch` 必须布尔；`number/range` 必须在 `min–max`；
  `color` 必须是 `#RGB` / `#RRGGBB` / `#RRGGBBAA`；`date` 必须是 `YYYY-MM-DD` 或空串；
  `select` 必须命中 `options`；`list` 必须是字符串数组，条目命中 `options`；带 `itemSides`
  的 list（目前只有 `sidebar_widgets`）允许 `id@left` / `id@right`，非法后缀 400
  `invalid_side`，重复 id 取后出现条目的值，不报错）。
  错误统一 `{error:"validation",details:{<key>:"<code>"}}`；数字型 select 接受 `"17"` 并归一化为 `17`。
  `music_id` 额外校验：纯数字或含 `id=<数字>` 的链接，保存时归一化为纯数字 ID，否则 400
  `{"details":{"music_id":"expected_music_id"}}`；空串表示未设置。
- **reset**：body `{"group":"basic_info"}` 只重置该组；`{}` 或空 body 重置全部；未知组 400。响应 `{reset:n}`。
  服务端需 `ADMIN_ALLOW_RESET=1`（且非 `NODE_ENV=production`），否则未登录 401 之后一律
  `403 {"error":"reset_disabled"}`；生产部署不要设置该变量。

v1.4 扩展（SPEC §6.5）在原 7 组上补 41 键，并新增 `enhance`（「增强」）组：
basic_info 补 favicon / time_format / police_icp / site_birthday / copy_notice /
footer_layout / referrer_policy；basic_style 补 accent_night / font_family / bg_image /
bg_blur / banner_hide_mask / banner_description / toc_style / sidebar_width / show_progress；
post 补 top_cover_mode / show_breadcrumb / show_copyright / copyright_text / image_max_height /
code_fold / show_share / list_page_size；sidebar 补三个部件条数上限；page_config 补
search_enabled / message_board_enabled / message_board_intro / friends_apply_url / tag_colors；
custom 补 external_js_head / inline_js_head / head_extra_html；enhance 组 6 个开关
（back_to_top / code_copy / lightbox / external_new_tab / reading_progress / smooth_scroll）。
新增 `date` 字段类型（HTML date input，存 ISO 日期字符串，空串表示未设置）。
`copyright_text` 里的 `{{author}}` / `{{url}}` 只做存储，由博客端替换。

v1.6 扩展（SPEC §6.6）在 `sidebar` 组补 6 键，合计 98 键：
`sidebar_position`（select left/right，默认 right，管理端用分段选择器）、
`music_enabled`（switch false）、`music_type`（select song/playlist）、
`music_id`（text；纯数字或含 `id=` 的网易云链接，保存时归一化为纯数字，非法 400）、
`music_autoplay`（switch false）、`music_height`（number 66–430，默认 66）。
`sidebar_widgets` 的 options 增加 `music`；顺序即数组顺序，管理端支持拖拽与 ↑/↓ 调整，
点「保存」时随数组顺序一并提交（从数组里移除某项即不渲染该部件）。
`music_enabled=false` 时即使 `sidebar_widgets` 含 `music`，博客端也不渲染、不占位（渲染属博客端职责）。

v1.7 扩展（SPEC §6.7）补 9 键，合计 107 键：
- `basic_info`：`police_icp_url`（text，默认 `https://beian.mps.gov.cn/`，页脚公安备案号的
  跳转地址；留空则纯文本）；`police_icp` 的 help 补充格式示例与官方查询链接。
- `post`：`donate_enabled`（switch false，全局默认）、`donate_title`（默认「赞赏」）、
  `donate_note`（textarea，默认「如果这篇文章对你有帮助，可以请作者喝杯咖啡。」）、
  `donate_wechat` / `donate_alipay`（attachment，收款二维码，缺图渠道不渲染）。
- `enhance`：`cursor_style`（select none/custom，默认 none）、`cursor_custom`（attachment）、
  `cursor_click_effect`（select none/ripple，默认 none）。
  （v1.9 起 `cursor_style` / `cursor_custom` 已由 `cursor_preset` / `cursor_image` /
  `cursor_hotspot` 取代，见 SPEC §6.9.7 与下文 blog-0re 说明。）

v1.9 扩展（SPEC §6.9）补 14 键，合计 121 键（blog-0re 换成 3 个鼠标键后为 122）：
- `page_config`：`nav_items`（list，默认 `home,archives,tags,categories,about,guestbook,friends`；
  可选再加上 `search`/`rss`，顺序即显示顺序，空数组/缺失时前台回退默认顺序；
  未知条目 400 `{"details":{"nav_items":"invalid_nav_item"}}`）、
  `friends_enabled`（switch true；关闭后前台不显示友链入口、`/friends` 404）。
- `post`：`image_max_width`（select 100%/720px/560px，默认 100%）、`image_align`
  （select center/left/right，默认 center）、`image_radius`（number 0–24，默认 8）、
  `image_shadow`（switch false）、`image_zoom`（switch true）、`image_caption`（switch true）。
- `basic_style`：`wave_enabled`（switch true）、`wave_height`（number 24–160，默认 60）、
  `wave_speed`（number 0–3，默认 1）、`wave_opacity`（number 0–1，默认 1）。
- `sidebar`：`music_dark_fit`（switch true，播放器外框深色适配）、
  `music_auto_height`（switch true，按类型自动高度：单曲 66px；歌单按曲目数计算，见下方 blog-a23，忽略 `music_height`）。
- `sidebar_sticky` 默认值改为 `false`（左右侧栏默认不吸顶）；旧配置显式存 `true` 的仍为 `true`。
- 管理端 `/theme` 的导航列表用带中文名的排序控件（首页/归档/标签/分类/关于/留言板/友链/搜索/RSS），
  支持拖拽、↑/↓ 与移除/添加；`friends_enabled` 为普通开关。

blog-0re（SPEC §6.9.7）把 v1.7 的鼠标样式升级为预设：`cursor_preset`（select 8 值，默认
`system`）、`cursor_image`（attachment，`custom` 用）、`cursor_hotspot`（text，默认 `4,4`，
支持 `4,4` / `4 4` 写法，保存归一化为 `x,y`，非法 400 `expected_hotspot`）；schema 键数变为
122。`custom` 缺图不再 400，改为保存成功并在 `warnings` 里提示前台回退系统指针。管理端
`/theme` 用 8 张预览卡片（内联 data-URI SVG，无外链）替代普通下拉，`custom` 卡片带上传
按钮，选中后展开光标图与热点输入。

v1.8（SPEC §6.8）不新增键：`sidebar_widgets` 条目支持可选方向后缀 `id` / `id@left` /
`id@right`，无后缀跟随 `sidebar_position`（旧数组无需迁移）。校验：id 必须命中白名单，
后缀只支持 `left` / `right`（否则 400 `invalid_side`）；同一部件重复出现时按 id 去重、
以靠后条目的值为准。`GET /api/theme` 原样返回带后缀数组；`/api/theme/schema` 的该字段
带 `itemSides:["left","right"]`，管理端据此在每行渲染「默认 / 左 / 右」下拉。
博客端按后缀决定部件所在侧（渲染属博客端职责）。

侧栏部件内容自检（blog-z4u）：当某部件被显式放到左/右栏、但本身没有内容时
（notice 的 `index_notice` 为空；music 未开启或 `music_id` 为空；分类 / 标签 /
已发布文章数为 0），博客端会跳过该部件，某一侧全部被跳过时整列不渲染，
很容易被误认为「侧栏方向设置没生效」。管理端把这件事显式化：
`PUT /api/theme` 返回 `warnings`，`GET /api/theme` 返回 `widget_status`；
`/theme` 的侧栏部件每一行带状态点（绿=有内容、灰=无内容/缺配置，hover 显示原因），
保存后若仍有被跳过的部件，页面顶部显示一条可关闭的黄色提示条。
`sidebar_position` 的 help 也补了「部件本身没有内容时，即使指定了方向也不会显示」。

公告+导航部件（blog-dix 的 admin 半边，blog-8u0）：`sidebar_widgets` 的可选值新增
`notice-nav`，管理端 `/theme` 显示为「公告+导航」（列表行、添加下拉与提示文案同步）。
该部件总是 `hasContent: true`（导航项始终存在，公告为空时只渲染导航），不会进
`warnings`；`PUT/GET` 往返原样保留，未知 token 仍按既有规则 400 `invalid_item`。
博客端渲染（左栏公告卡 + 站点导航）属 astro-dev（blog-dix）。

文章级赞赏三态（迁移 `0006_post_donate.sql`）：`posts.donate_enabled INTEGER NULL`，
NULL=跟随全局、0=隐藏、1=显示；`Post` 返回布尔或 `null`，`POST/PATCH /api/posts`
接受 `donate_enabled: true|false|null`（省略按 null）。编辑器「发布」卡片提供
「跟随全局 / 显示 / 隐藏」下拉。

文章精选置顶（v1.10，迁移 `0008_post_pinned.sql`）：`posts.pinned INTEGER NOT NULL DEFAULT 0`，
索引 `idx_posts_pinned (pinned DESC, published_at DESC)`。列表排序统一为
`pinned DESC, COALESCE(published_at, updated_at) DESC, id DESC`（公开列表与后台列表一致）；
`PostSummary` / `Post` 增加 `pinned: boolean`，`POST/PATCH /api/posts` 接受 `pinned`
（布尔或 `0/1/true/false`），`GET /api/posts?pinned=1` 只取置顶，导出 JSON 含 `pinned`。
文章列表每行有图钉按钮（点击即 PATCH，乐观更新、失败回滚，置顶项排到最前并显示
「置顶」徽标）；编辑器「发布」卡片有「置顶（列表最前）」开关。

网易云元数据代理（blog-a23）：`GET /api/music/meta?type=playlist|song&id=<纯数字>`，
公开只读、无密钥。服务端请求网易云公开接口（歌单 `/api/v6/playlist/detail?id=`、
单曲 `/api/song/detail?ids=[id]`），返回 `{trackCount, name}`；只接受纯数字 id
（非法 400 `expected_numeric_id`，type 非法 400 `expected_one_of:playlist|song`）；
进程内缓存，成功 1 小时、失败 5 分钟，响应头 `X-Music-Cache: hit|miss`。
上游失败或歌单不存在返回 200 `{trackCount:null,name:null}`，不阻断博客构建。
博客端构建期据此算歌单高度（头部 + min(trackCount, 12)×32 + 尾部，clamp [160,420]；
拿不到 trackCount 时回退旧的 clamp 220–360），`music_auto_height=false` 时仍按
`music_height` 透传（渲染属博客端职责）。

blog-lex（SPEC §6.10）新增第 9 个分组 `texture`（「背景质感」，放在「文章」之后、
「侧栏」之前），共 15 键，schema 键数变为 138：`bg_texture_enabled`（switch false）、
`bg_texture_scope`（multi，默认 `["home","post"]`；可选 home/post/archive/page/site/body/hero，
保存时归一化：含 `site` 忽略其它，`body` 与 `hero` 同时选中保留 `hero`，非法条目 400
`invalid_item`）、`bg_pattern` / `bg_pattern_sub`（select none/floral/daisy/badge/deco/argyle/
star/chevron/sunburst，中文名：无/复古花卉/小碎花/复古徽章/装饰艺术/菱格/星芒/山形纹/日芒，
非法值 400 `expected_one_of:…`）、`bg_pattern_opacity`（range 0–100，默认 100）、
`bg_pattern_sub_opacity`（range 0–100，默认 45）、`bg_grain`（range 0–100，默认 60）、
`bg_vignette`（range 0–100，默认 50）、`bg_pattern_scale`（range 50–200，默认 100）、
`bg_color`（#1f3b31）/ `bg_line_color`（#e9d8a6）/ `bg_color_dark`（#1c1b1a）/
`bg_line_color_dark`（#f4efe3）、`bg_texture_fixed`（switch true）、
`bg_texture_theme_aware`（switch true）。主、副图案透明度同时 > 70 时 `PUT /api/theme`
返回对比度 `warnings`（不阻断保存）。管理端 `texture` 组用自定义渲染：主/副图案各 9 张
48×48 缩略图卡片（内联 data-URI SVG，与博客端同一份图案定义，位于
`packages/shared/src/texture.ts` 的 `texturePatternUrl()`）、滑杆、scope chip、亮/暗两套
颜色与 320×200 实时预览；关闭总开关时其余控件置灰。博客端渲染属 astro-dev。

### 页面 `/theme`

左侧 9 个分组（字段数 + 「已改 n/m」徽标：与默认值不同的字段数 / 字段总数）；右侧按 `type` 渲染控件：
text / textarea / switch / select / color（取色器 + 文本）/ number / range / date（HTML 日期选择器）/
attachment / code（等宽字体）/ list（可拖动排序，也可用 ↑/↓ 按钮）。
`sidebar_position` 虽然也是 `select`，但用两段式选择器（左 / 右）渲染；侧栏部件列表可把
「网易云音乐」加入 `sidebar_widgets`，音乐字段的 help 提示需在网易云网页版复制歌曲/歌单链接。
部件列表每行还带「默认 / 左 / 右」下拉：选「默认」写回纯 id，选左/右写回 `id@left` /
`id@right`；排序仍用拖拽或 ↑/↓，方向选择不改变顺序。
部件行首的状态点来自 `GET /api/theme` 的 `widget_status`：绿色表示前台会显示，
灰色表示缺内容/缺配置，hover 可看到具体原因。保存后若有显式指定方向却没有内容的
部件，页面顶部出现黄色提示条（列出每个会被跳过的部件，可关闭）。
attachment 支持直接粘贴 URL、缩略图预览，或点「媒体库」从 `/api/media` 选图（分组筛选 + 搜索）。
底部固定「保存」「恢复本组默认」；保存只提交相对上次加载/保存有变化的键，成功显示 toast，
校验失败按字段标红并给出错误。页头同时显示当前配置版本与未保存数量。
分组与控件全部由 schema 驱动：新增键不需要改前端代码。

attachment 与媒体库联动：存的是图片 URL（`/uploads/...` 或外链），与文章封面同一套媒体；
媒体删除的引用检测仍只覆盖文章（SPEC §3），删除主题正在使用的图片前请先在 `/theme` 更换。

## 标签与分类（v1.3）

契约见 SPEC §7；表为 `tags` / `post_tags` / `categories`，`posts.category_id` 指向分类。
一篇文章一个分类（单选）+ 任意多个标签；`uncategorized`（名称「未分类」）是保留分类，
不可删、slug 不可改，删除分类时文章默认落到它。

- **迁移 0004**：建 `categories` + `posts.category_id`；回填时每篇文章按其**第一个标签**
  （`post_tags` 插入顺序）建同名同 slug 的分类并归入，无标签的归 `uncategorized`；
  回填后 `posts.category_id` 不再有 NULL。种子数据按同一规则生成 3 个分类。
- **计数口径**：`GET /api/tags` 与 `GET /api/categories` 的 `count` 只统计已发布文章；
  删除标签的占用检查统计全部文章（草稿也会被摘除，必须提示）。
- **标签删除**：被文章使用返回 `409 {"error":"in_use","count":N}`；`?force=1` 从所有
  文章摘除后删除。`POST /api/tags/merge` 把多个标签并入目标标签，重复引用自动去重，
  返回 `{merged:n}`（被删除的标签数）。
- **分类删除**：`DELETE /api/categories/:id?reassign=<slug>` 把文章转移到 `reassign`，
  缺省或未提供时落到 `uncategorized`；未知 `reassign` 返回 400；保留分类不可删。
- **文章接口**：`POST/PATCH /api/posts` 接受 `category`（分类 slug，缺省 `uncategorized`）
  与 `tags`（slug 数组）；`Post`/`PostSummary` 增加 `category:{id,slug,name}`；
  `GET /api/posts?category=<slug>` 过滤，`?tag=` 语义不变。
- **页面 `/tags`**：表格（名称、slug、已发布文章数）、新建、行内改名/改 slug、
  多选 → 「合并到…」、删除（占用时提示 N 篇在用并强制摘除）。
- **页面 `/categories`**：列表（名称、slug、描述、排序、文章数）、新建/行内编辑、
  删除时选择转移目标（默认未分类）；未分类行不可删、slug 不可编辑。
- **文章编辑器**：分类为单选下拉（可现场新建），标签为多选复选框（显示每项计数，可现场新建，
  输入框回车添加）；两页均有空态、搜索与每页 50 条分页。

## 留言板（v1.5）

契约见 SPEC §8；表为 `guestbook`（迁移 `0005_guestbook.sql`）。
与文章评论分开：留言不属于任何文章，按 `created_at` 倒序展示，管理员可回复。

- **公开读**：`GET /api/guestbook?page=1&limit=20` 只返回 `approved`，
  shape `{items:[{id,author,body,body_html,created_at,reply_body,reply_at}],total,page,limit}`，**不含 email**。
- **公开写**：`POST /api/guestbook`，body `{author,email?,body,website?}`：
  `author` 1–30 字、`body` 2–2000 字、`email` 可选但须合法；`website` 是隐藏蜜罐，
  非空直接 400 `{"error":"validation","details":{"website":"spam"}}`；
  同 IP 10 分钟最多 3 条，超限 429 `rate_limited`；成功 201 `{id,status:"pending"}`。
  与评论一样只存 `sha256(ip + 每站 salt)`（`ip_hash`），不落原始 IP。
- **管理员**：`GET /api/guestbook?status=pending|approved|spam|all`（默认 `pending`）含
  `email`、`status`、`ip_hash`，分页同公开。`PATCH /api/guestbook/:id` 接受
  `{status?,reply_body?}`：`reply_body` 非空时写 `reply_at`，显式清空（`""`/`null`）
  同时清掉 `reply_at`；`DELETE /api/guestbook/:id` 204（未知 id 404）。
- **页面 `/comments`**：顶部二级 tab「文章评论 / 留言板」（不新增顶部 tab，地址分别为
  `/comments` 与 `/comments#guestbook`）。留言板 tab 支持待审核/已通过/垃圾/全部筛选、
  每页 20 条分页；列表显示作者、邮箱、IP 哈希前 8 位、时间、内容与管理员回复；
  操作有通过 / 标为垃圾 / 重新挂起 / 删除，每条留言下方是内联回复框，
  保存后立即写回 `reply_body` / `reply_at`。
- **种子**：`npm run seed -w apps/admin` 会一并清空 `guestbook`（与其他业务表一致），
  不写入示例留言。

## 评论与留言的 Markdown（v1.9 / blog-sp0）

文章评论和留言板共用同一套写入管线（`app/richtext.ts`），安全边界在**写入时**：

- `body` 仍保存用户提交的原始 Markdown；`body_html` 保存清洗后的安全 HTML。
- 渲染顺序：**整体 HTML 转义**（`&`、`<`）→ `marked`（与博客端同一套 `MARKED_OPTIONS`）
  → 白名单清洗。用户无法注入任何标签。
- 白名单：`p br strong em code pre blockquote ul ol li a`；其余标签（`img`、`h1-h6`、
  `table`、`iframe`、`style` 等）连标签一起丢弃、保留内部文本；所有属性只保留 `a[href]`。
- 链接只允许 `http:` / `https:`，其余（`javascript:`、`data:`、相对地址）退化为纯文本；
  合法链接强制 `rel="nofollow ugc noopener noreferrer" target="_blank"`。
- 上限：单条内容最多 **3 个链接**，超限 400 `{"error":"too_many_links"}`；
  清洗后 HTML 最多 **20000 字符**，超限 400 `{"error":"html_too_long"}`。
- 原始正文长度沿用各自契约：文章评论 1–5000 字（SPEC §3），留言 2–2000 字（SPEC §8）。
- 迁移 `0007_comments_richtext.sql`：给 `comments` / `guestbook` 加 `body_html`，
  旧数据按 HTML 转义 → 空行分段 `<p>` → 换行 `<br>` 回填。新写入一律走上面的管线。
- 返回形状：公开评论、管理端评论、公开/管理端留言都同时带 `body` 与 `body_html`；
  `GET /api/export` 的 `comments` 逐行包含 `body_html`。
- 管理端 `/comments`：卡片渲染清洗后的 `body_html`（`.comment-body` 作用域）；
  超过 80 字的正文默认折叠为纯文本摘要，展开查看完整富文本。留言板回复仍按纯文本显示。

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
# 文章列表（默认 published；支持 tag、q、page、limit；pinned DESC 排最前）
curl -s "$BASE/api/posts?status=published&tag=remix&page=1&limit=10&q=SQLite"
# -> {"items":[PostSummary…],"total":N,"page":1,"limit":10}

# 只取置顶文章（v1.10）
curl -s "$BASE/api/posts?status=published&pinned=1"

# 单篇（未知 slug 或未发布 -> 404 {"error":"not_found"}）
curl -s "$BASE/api/posts/hello-remix-3"

# 标签（分页；count 只统计已发布）
curl -s "$BASE/api/tags?q=&page=1&limit=50"
# -> {"items":[{"id":1,"slug":"remix","name":"Remix","count":3}, …],"total":2,"page":1,"limit":50}

# 分类（分页；count 只统计已发布）
curl -s "$BASE/api/categories?page=1&limit=50"
# -> {"items":[{"id":2,"slug":"remix","name":"Remix","description":null,"sort":0,"count":2}, …],"total":3,"page":1,"limit":50}

# 按分类过滤文章
curl -s "$BASE/api/posts?status=published&category=remix"

# 已审核评论（body 为原始 Markdown，body_html 为清洗后的安全 HTML）
curl -s "$BASE/api/posts/hello-remix-3/comments"
# -> [{"id":1,"author":"…","body":"…","body_html":"<p>…</p>","created_at":"…"}, …]

# 提交评论（201 {"id":N,"status":"pending"}；同 IP 10 分钟 >3 条 -> 429）
curl -i -X POST "$BASE/api/posts/hello-remix-3/comments" \
  -H 'Content-Type: application/json' \
  -d '{"author":"访客","email":"visitor@example.com","body":"写得好！"}'

# 留言板：公开列表（仅 approved、倒序分页，不回 email；body_html 已清洗）
curl -s "$BASE/api/guestbook?page=1&limit=20"
# -> {"items":[{"id":1,"author":"…","body":"…","body_html":"<p>…</p>","created_at":"…","reply_body":null,"reply_at":null}],"total":N,"page":1,"limit":20}

# 留言板：投稿（201 {"id":N,"status":"pending"}；website 蜜罐非空 -> 400；同 IP 10 分钟 >3 条 -> 429）
curl -i -X POST "$BASE/api/guestbook" \
  -H 'Content-Type: application/json' \
  -d '{"author":"访客","email":"visitor@example.com","body":"你好，留言板！"}'

# 点赞（同一 visitor 幂等）
curl -s -X POST "$BASE/api/posts/hello-remix-3/reactions" \
  -H 'Content-Type: application/json' -d '{"kind":"like"}'
# -> {"likes":3,"reacted":true}

# 浏览量（按天累加，204）
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$BASE/api/posts/hello-remix-3/views"

# 网易云元数据（blog-a23）：只读代理，返回曲目数与名称；博客构建期据此算音乐部件高度。
# type=playlist|song，id 只接受纯数字；进程内缓存（成功 1h、失败 5min），
# 上游失败/歌单不存在时返回 trackCount:null（200，不报错）。
curl -s "$BASE/api/music/meta?type=playlist&id=8807916034"
# -> {"trackCount":4,"name":"blog"}            （X-Music-Cache: miss/hit）
curl -s "$BASE/api/music/meta?type=song&id=1824045033"
# -> {"trackCount":1,"name":"再见莫妮卡"}
curl -s "$BASE/api/music/meta?type=playlist&id=abc"
# -> 400 {"error":"validation","details":{"id":"expected_numeric_id"}}
curl -s "$BASE/api/music/meta?type=playlist&id=999999999999999"
# -> {"trackCount":null,"name":null}（歌单不存在）
```

> 博客端（`http://localhost:4321`）跨源调用公开写接口时会先发 `OPTIONS` 预检，
> 管理端已返回 CORS 头；其他站点 Origin 会被 403。

### 管理接口（都需要会话 cookie）

```bash
# 全部文章（含草稿）、按状态筛选
curl -s -b /tmp/blog-cookie "$BASE/api/posts?status=all&limit=20"
curl -s -b /tmp/blog-cookie "$BASE/api/posts?status=draft"

# 创建（201 + Post）；slug 可省略，自动由标题生成；category 缺省 uncategorized
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/posts" \
  -H 'Content-Type: application/json' \
  -d '{"title":"新文章","content_md":"# 你好\n\n正文","status":"draft","category":"remix","tags":["Remix"],"featured":false}'

# 部分更新（200 + Post）；未知字段/空 body -> 400 validation
curl -s -b /tmp/blog-cookie -X PATCH "$BASE/api/posts/1" \
  -H 'Content-Type: application/json' \
  -d '{"title":"新标题","status":"published","featured":true}'

# 置顶 / 取消置顶（v1.10；布尔或 0/1，GET 回读 pinned）
curl -s -b /tmp/blog-cookie -X PATCH "$BASE/api/posts/1" \
  -H 'Content-Type: application/json' -d '{"pinned":true}'
curl -s -b /tmp/blog-cookie "$BASE/api/posts/1" | jq -r '.pinned'   # true
curl -s -b /tmp/blog-cookie -X PATCH "$BASE/api/posts/1" \
  -H 'Content-Type: application/json' -d '{"pinned":0}'

# 赞赏三态：true=显示，false=隐藏，null=跟随主题全局（GET 回读 donate_enabled）
curl -s -b /tmp/blog-cookie -X PATCH "$BASE/api/posts/1" \
  -H 'Content-Type: application/json' -d '{"donate_enabled":false}'
curl -s -b /tmp/blog-cookie "$BASE/api/posts/1" | jq -r '.donate_enabled'   # false
curl -s -b /tmp/blog-cookie -X PATCH "$BASE/api/posts/1" \
  -H 'Content-Type: application/json' -d '{"donate_enabled":null}'
curl -s -b /tmp/blog-cookie "$BASE/api/posts/1" | jq -r '.donate_enabled'   # null

# 删除（204，连带 post_tags/comments/reactions/views）
curl -s -b /tmp/blog-cookie -X DELETE "$BASE/api/posts/1" -o /dev/null -w '%{http_code}\n'

# 标签：新建 / 改名改 slug / 删除（占用 409，?force=1 摘除）
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/tags" \
  -H 'Content-Type: application/json' -d '{"name":"笔记"}'
# -> 201 {"id":3,"slug":"笔记","name":"笔记","count":0}；slug 冲突 -> 409 conflict
curl -s -b /tmp/blog-cookie -X PATCH "$BASE/api/tags/3" \
  -H 'Content-Type: application/json' -d '{"name":"随笔","slug":"essay"}'
# -> 200 {"id":3,"slug":"essay","name":"随笔","count":0}
curl -s -b /tmp/blog-cookie -X DELETE "$BASE/api/tags/3"
# -> 409 {"error":"in_use","count":1}（被文章使用）
curl -s -b /tmp/blog-cookie -X DELETE "$BASE/api/tags/3?force=1" -o /dev/null -w '%{http_code}\n'
# -> 204（从所有文章摘除后删除）

# 标签合并：from 的引用并入 to，重复引用去重
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/tags/merge" \
  -H 'Content-Type: application/json' -d '{"from":["remix","sqlite"],"to":"notes"}'
# -> {"merged":2}

# 分类：新建 / 编辑 / 删除（文章转移到 reassign，缺省 uncategorized）
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/categories" \
  -H 'Content-Type: application/json' \
  -d '{"name":"技术","slug":"tech","description":"工程笔记","sort":1}'
# -> 201 {"id":4,"slug":"tech","name":"技术","description":"工程笔记","sort":1,"count":0}
curl -s -b /tmp/blog-cookie -X PATCH "$BASE/api/categories/4" \
  -H 'Content-Type: application/json' -d '{"name":"技术笔记","slug":"tech-notes"}'
# -> 200 Category；改 slug 后文章通过 category_id 自动跟随
curl -s -b /tmp/blog-cookie -X DELETE "$BASE/api/categories/4?reassign=uncategorized" \
  -o /dev/null -w '%{http_code}\n'
# -> 204；DELETE /api/categories/1（uncategorized）-> 400 validation {category:"reserved"}

# 评论列表（status=pending|approved|spam|all，默认 pending）
curl -s -b /tmp/blog-cookie "$BASE/api/comments?status=pending"

# 审核评论（200 + 评论对象）
curl -s -b /tmp/blog-cookie -X PATCH "$BASE/api/comments/1" \
  -H 'Content-Type: application/json' -d '{"status":"approved"}'

# 留言板管理：列表含 email / ip_hash（status=pending|approved|spam|all，默认 pending）
curl -s -b /tmp/blog-cookie "$BASE/api/guestbook?status=pending&page=1&limit=20"

# 留言审核 / 回复（200 + 留言对象；reply_body 非空写 reply_at，空串清除回复）
curl -s -b /tmp/blog-cookie -X PATCH "$BASE/api/guestbook/1" \
  -H 'Content-Type: application/json' -d '{"status":"approved","reply_body":"谢谢留言！"}'

# 删除留言（204；未知 id -> 404）
curl -s -b /tmp/blog-cookie -X DELETE "$BASE/api/guestbook/1" -o /dev/null -w '%{http_code}\n'

# 上传图片（multipart 字段 file，可选 group；png/jpg/jpeg/webp/gif/ico/svg ≤5MB）
curl -s -b /tmp/blog-cookie -F 'file=@cover.webp;type=image/webp' "$BASE/api/media"
# -> {"url":"/uploads/xxxx.webp"}（保留旧返回形状；相同 sha256 的图直接复用已有 url）

curl -s -b /tmp/blog-cookie -F 'file=@cover.webp;type=image/webp' -F 'group=travel' "$BASE/api/media"

# 媒体列表（分页；group 过滤、q 搜索 original_name/caption/alt/url）
curl -s -b /tmp/blog-cookie "$BASE/api/media?group=travel&q=cover&page=1&limit=48"
# -> {"items":[Media…],"total":N,"page":1,"limit":48}

# 引用计数（管理端「引用它的文章」，单次 ≤200 个 urls）
curl -s -b /tmp/blog-cookie --get \
  --data-urlencode 'urls=/uploads/a.png' --data-urlencode 'urls=/uploads/b.png' \
  "$BASE/api/media/references"
# -> {"/uploads/a.png":[{id,slug,title}], "/uploads/b.png":[]}

# 修改媒体：分组 / 文件名 / caption / alt
curl -s -b /tmp/blog-cookie -X PATCH "$BASE/api/media/12" \
  -H 'Content-Type: application/json' \
  -d '{"group":"food","original_name":"封面.webp","caption":"封面","alt":"餐桌"}'

# 删除媒体（204，同时删磁盘文件）；被文章引用时 409 {"error":"in_use","details":{"posts":[…]}}
curl -s -b /tmp/blog-cookie -X DELETE "$BASE/api/media/12" -o /dev/null -w '%{http_code}\n'
curl -s -b /tmp/blog-cookie -X DELETE "$BASE/api/media/12?force=1" -o /dev/null -w '%{http_code}\n'

# 分组：列表（含 uncategorized）/ 新建 / 改名 / 删除（组内媒体回落 uncategorized）
curl -s -b /tmp/blog-cookie "$BASE/api/media/groups"
# -> [{"slug":"food","name":"美食","count":9,"sort":1},{"slug":"uncategorized","name":"未分组","count":8,"sort":1000000}]
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/media/groups" \
  -H 'Content-Type: application/json' -d '{"slug":"travel","name":"旅行","sort":0}'
# -> 201 {"slug":"travel","name":"旅行","count":0,"sort":0}
curl -s -b /tmp/blog-cookie -X PATCH "$BASE/api/media/groups/travel" \
  -H 'Content-Type: application/json' -d '{"name":"旅途","sort":2}'
curl -s -b /tmp/blog-cookie -X DELETE "$BASE/api/media/groups/travel" -o /dev/null -w '%{http_code}\n'
# -> 204

# 站点设置
curl -s -b /tmp/blog-cookie "$BASE/api/settings"
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/settings" \
  -H 'Content-Type: application/json' \
  -d '{"site_title":"Gas City Blog","site_description":"描述","social_links":{"github":"https://github.com/…"}}'

# 主题：公开读取（合并默认值；无需 cookie）
curl -s "$BASE/api/theme"
# -> {"version":1,"values":{"site_title":"Gas City Blog",…},"updated_at":null}

# 主题：schema（管理员）
curl -s -b /tmp/blog-cookie "$BASE/api/theme/schema"
# -> {"groups":[{"id":"basic_info","label":"基础信息","fields":[{"key":"site_title","type":"text","default":"Gas City Blog",…]},…]}

# 主题：保存（部分更新；未知键/类型/枚举错 -> 400 validation + details）
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"site_title":"Gas City Blog","accent_color":"#89a876","default_dark":true}}'
# -> {"updated":3}

# 主题 v1.4：enhance 组、date 与新增 select；非法枚举/日期 -> 400 validation
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"back_to_top":false,"site_birthday":"2026-12-03","time_format":"YYYY年M月D日"}}'
# -> {"updated":3}
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"toc_style":"sideways"}}'
# -> 400 {"error":"validation","details":{"toc_style":"expected_one_of:aside|drawer|both"}}

# 主题 v1.6：侧栏位置 + 网易云音乐；music_id 接受完整链接，保存时归一化为纯数字
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"sidebar_position":"left","music_enabled":true,"music_type":"song","music_id":"https://music.163.com/song?id=1824045033","music_height":66}}'
# -> {"updated":5}
curl -s "$BASE/api/theme" | jq -r '.values.music_id'   # 1824045033
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"sidebar_position":"middle"}}'
# -> 400 {"error":"validation","details":{"sidebar_position":"expected_one_of:left|right"}}
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"music_id":"https://music.163.com/song?id=abc"}}'
# -> 400 {"error":"validation","details":{"music_id":"expected_music_id"}}
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"music_height":500}}'
# -> 400 {"error":"validation","details":{"music_height":"too_large"}}

# 主题 v1.7：公安备案链接、文章赞赏、鼠标指针（鼠标键见下方 blog-0re）
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"police_icp":"粤公网安备 44030502001234号","police_icp_url":"https://beian.mps.gov.cn/","donate_enabled":true,"donate_title":"赞赏","donate_wechat":"/uploads/wechat.png"}}'
# -> {"updated":5}
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"cursor_click_effect":"ripple"}}'
# -> {"updated":1}

# 主题 blog-0re（SPEC §6.9.7）：鼠标预设 8 值；非法值 400；custom 缺图只给 warning
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"cursor_preset":"cartoon"}}'
# -> {"updated":1}
curl -s "$BASE/api/theme" | jq -r '.values.cursor_preset'   # cartoon
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"cursor_preset":"foo"}}'
# -> 400 {"error":"validation","details":{"cursor_preset":"expected_one_of:system|minimal|dot|cartoon|neon|pixel|crosshair|custom"}}
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"cursor_preset":"custom"}}'
# -> {"updated":1,"warnings":["「鼠标样式」选择了「自定义上传」，但没有上传光标图；前台会回退系统指针"]}
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"cursor_preset":"custom","cursor_image":"/uploads/cursor.png","cursor_hotspot":"4 4"}}'
# -> {"updated":3}
curl -s "$BASE/api/theme" | jq -r '.values.cursor_hotspot'   # 4,4
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"cursor_hotspot":"middle"}}'
# -> 400 {"error":"validation","details":{"cursor_hotspot":"expected_hotspot"}}

# 主题 v1.8：侧栏部件单独指定左/右（无后缀跟随 sidebar_position；旧数组照常可用）
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"sidebar_widgets":["profile@left","categories","tags@right","recent","random","notice"]}}'
# -> {"updated":1}
curl -s "$BASE/api/theme" | jq -c '.values.sidebar_widgets'
# -> ["profile@left","categories","tags@right","recent","random","notice"]
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"sidebar_widgets":["profile@up"]}}'
# -> 400 {"error":"validation","details":{"sidebar_widgets":"invalid_side"}}

# 主题 blog-z4u：部件内容自检。显式放到左/右栏却缺内容的部件会在 PUT 响应的
# warnings 里逐条说明（不阻断保存）；没有警告时该字段省略。
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"sidebar_widgets":["notice@left","music@left","profile@right"]}}'
# -> {"updated":1,"warnings":["公告部件已放在左栏，但「公告内容」(basic.index_notice) 为空，前台不会显示该部件","网易云音乐部件已放在左栏，但音乐部件未开启（sidebar.music_enabled=false）且「网易云歌曲/歌单 ID」(sidebar.music_id) 为空，前台不会显示该部件"]}
curl -s "$BASE/api/theme" | jq -c '.widget_status | {notice, music}'
# -> {"notice":{"hasContent":false,"reason":"「公告内容」(basic.index_notice) 为空"},"music":{"hasContent":false,"reason":"…"}}
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' \
  -d '{"values":{"index_notice":"欢迎","music_enabled":true,"music_id":"1824045033"}}'
# -> {"updated":3}（无 warnings = 当前配置下所有显式定侧的部件都能显示）
curl -s "$BASE/api/theme" | jq -c '.widget_status | {notice, music}'
# -> {"notice":{"hasContent":true,"reason":null},"music":{"hasContent":true,"reason":null}}

# 主题：恢复某一组 / 全部默认（响应 {reset:n,backup:"…"}；enhance 组同样支持）
# 破坏性操作必须确认：body confirm:true 或 query ?confirm=1，否则 400 confirm_required
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/theme/reset" \
  -H 'Content-Type: application/json' -d '{"group":"basic_info"}'
# -> 400 {"error":"confirm_required"}
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/theme/reset" \
  -H 'Content-Type: application/json' -d '{"group":"basic_info","confirm":true}'
# -> {"reset":n,"backup":"…/data/theme-backup-2026-12-04T…Z.json"}
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/theme/reset?confirm=1"
# -> 全部重置（query 确认，空 body）

# 全量导出（SPEC §6.11，bead blog-7p4）
curl -s -b /tmp/blog-cookie "$BASE/api/export"
# -> {"posts":[…],"tags":[…],"post_tags":[…],"comments":[…],
#     "theme":{version,values},"categories":[…],"media":{items,groups},
#     "guestbook":[…],"settings":{…},"site":{schema,exported_at,software}}
# 内联上传文件（体积大；默认只导元数据）
curl -s -b /tmp/blog-cookie "$BASE/api/export?include=media" > backup.json

# 导入：合并（默认；按 slug upsert，评论/留言追加为 pending）
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/import" \
  -H 'Content-Type: application/json' --data-binary @backup.json
# -> 400 {"error":"confirm_required"}（必须显式确认）
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/import?confirm=1" \
  -H 'Content-Type: application/json' --data-binary @backup.json
# -> {"posts":{"created":0,"updated":4},"tags":0,"categories":0,"media":0,
#     "comments":2,"guestbook":0,"settings":0,"theme":{"updated":138,"skipped":0},
#     "replaced":false,"snapshot":"…/pre-import-… .db"}

# 导入：整库替换（危险，需服务端 ADMIN_ALLOW_RESET=1，否则 403 reset_disabled）
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/import?confirm=1" \
  -H 'Content-Type: application/json' \
  -d '{"mode":"replace","confirm":true,"posts":[]}'   # 清空示例
```

备份与恢复（SPEC §6.11，2026-12-09，bead blog-7p4）：
`GET /api/export` 在 v1 的 `posts/tags/post_tags/comments` 四表（形状不变）之上增加
`theme`（合并默认值后的全量配置，含 15 个背景质感键）、`categories`、`media`
（`items` + `groups`，`?include=media` 时另带 base64 `files`）、`guestbook`、
`settings`（保留键 `_` 前缀不导）与 `site`（导出格式版本 1 / 时间 / 软件标识）。
`POST /api/import` 接受同构 JSON：必须 `?confirm=1` 或 body `{confirm:true}`（否则
400 `confirm_required`）；`mode=merge`（默认）按 slug upsert 文章、标签按 name 去重、
主题只覆盖提供的键、评论与留言追加为 pending；`mode=replace` 先清空再写入，需服务端
`ADMIN_ALLOW_RESET=1`，否则 403 `reset_disabled`。任意层级 `__proto__` 键、`<script>`
内容、非 `/uploads/` 或 `http(s)` 的 URL 一律 400；每类行数上限 10 000；写入事务失败
整体回滚，导入前自动整库快照 `pre-import-<ts>.db`。测试见 `tests/import-export.test.mjs`
（gate.sh 步骤 2e，实例已开 `ADMIN_ALLOW_RESET=1`，replace 路径真实执行）。

## 数据形状

- `PostSummary`：`{id,slug,title,excerpt,published_at,reading_minutes,tags:[slug],cover_url,featured,pinned}`
  （`featured` / `pinned` 为布尔值；v1.10 起 `pinned` 参与排序）。
- `Post`：`PostSummary` + `{content_md,author,status,updated_at,likes,views,donate_enabled}`
  （`donate_enabled` 为 `true | false | null`，`null` 表示跟随主题全局设置）。
- 管理端列表在 `PostSummary` 基础上额外返回 `status`、`updated_at`，公开列表不带。
- `GET /api/posts/:slug` 在已登录且 `:slug` 为纯数字时按 id 查询，供 `/posts/:id/edit` 刷新使用；
  未登录访问草稿一律 404。
- `PublicComment`：`{id,author,body,body_html,created_at}`（公开评论；`body_html` 为清洗后的 HTML）。
- `PublicGuestbookEntry`：`{id,author,body,body_html,created_at,reply_body,reply_at}`（公开，不含 email）。
- `AdminGuestbookEntry`：上面 + `{email,status,ip_hash}`（管理端列表）。

## 构建与验证（本次交付记录）

```bash
npm install
npm run build -w apps/admin      # exit 0
npm run typecheck -w apps/admin  # exit 0
npm run seed -w apps/admin       # 4 posts / 2 tags / 2 comments
npm run check:editor -w apps/admin  # 4 篇文章 Markdown 往返语义一致
# 启动后：
curl -fsS http://127.0.0.1:3000/api/posts   # 200
```

主题配置（2026-12-01）自测：

```bash
# PUT 改 site_title -> GET 看到新值 -> reset -> 回到默认
curl -s -b /tmp/blog-cookie -X PUT "$BASE/api/theme" \
  -H 'Content-Type: application/json' -d '{"values":{"site_title":"Theme Test"}}'
# -> {"updated":1}
curl -s "$BASE/api/theme" | jq -r '.values.site_title'   # Theme Test
curl -s -b /tmp/blog-cookie -X POST "$BASE/api/theme/reset" \
  -H 'Content-Type: application/json' -d '{"group":"basic_info"}'
# -> {"reset":1}
curl -s "$BASE/api/theme" | jq -r '.values.site_title'   # Gas City Blog
```

留言板（2026-12-03，SPEC v1.5）自测（临时库 + 独立端口）：

```bash
npm run build -w apps/admin      # exit 0
npm run typecheck -w apps/admin  # exit 0
# 公开投稿 -> 201 {"id":1,"status":"pending"}；公开列表 total 0（待审不可见）
# 未登录 GET /api/guestbook?status=pending -> 401 unauthorized
# 登录 -> PATCH approved -> 公开列表 total 1，且响应不含 email/status
# PATCH {"reply_body":"…"} -> 公开条目带 reply_body + reply_at
# website 蜜罐 / author 31 字 / 非法 email / body 1 字 -> 400 validation（字段级 details）
# 同 IP 连续第 4 条 -> 429 rate_limited；PATCH/DELETE 未登录 -> 401；未知 id -> 404
# 删除 -> 204，再删同一条 -> 404
```

富文本编辑器（2026-12-01）另做了 headless Chromium 端到端检查，覆盖：
长文加载（11 个标题、代码块 `language-ts`）、无修改保存往返、输入后撤销/重做、
富文本粘贴（H2/粗体/链接/列表/表格）、源码模式与预览模式、工具栏插入表格、
`Cmd+K` 链接、`Cmd+S` 保存后 `GET /api/posts/3` 的 `content_md` 含全部结构，且页面无 JS 错误。

### 媒体库分组（2026-12-01，SPEC v1.1）

```bash
npm run build -w apps/admin      # exit 0
npm run typecheck -w apps/admin  # exit 0
npm run import-media -w apps/admin -- --dir /tmp/media-import-test
# {"imported":33,"skipped_dup":1,"skipped_size":1,"groups":{"food":9,"travel":19,"uncategorized":5}}
npm run import-media -w apps/admin -- --dir /tmp/media-import-test
# {"imported":0,"skipped_dup":34,"skipped_size":1,"groups":{}}
```

启动后 curl 验证（均符合 SPEC §3）：

- 迁移 0002 自动应用，uploads 中已有 2 个文件回填为 `uncategorized`；
- 建组 → `POST /api/media -F group=travel` 上传（PNG 尺寸解析为 1×1，SVG 保留原名）→
  `GET /api/media?group=travel` 过滤 → `PATCH` 移动/改名/caption/alt → `DELETE` 分组后媒体回落；
- 文章引用图片时 `DELETE /api/media/:id` 返回 409 `in_use`（details 含文章），`?force=1` 返回 204；
- `uncategorized` 的改名/删除/新建均返回 400 `reserved`；未登录访问媒体接口返回 401；
- 33 张真实 PNG 导入后：`GET /api/media` 的 `total` 与 `GET /api/media/groups`
  的 count 之和均为 36（含导入前的 3 张）；重复导入全部按 sha256 跳过。
