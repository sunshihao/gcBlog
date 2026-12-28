# apps/blog — Astro 7 静态博客

Astro 7 静态站点（`output: 'static'`，零客户端框架），内容在**构建期**通过 HTTP 从 Remix API
拉取，产出纯 HTML。评论、点赞、浏览量、站内搜索是仅有的浏览器侧交互。

## 快速开始

在仓库根目录：

```bash
npm install

# 1. 起 API（另一个终端；先建库 + 种子数据）
npm run seed -w apps/admin
ADMIN_PASSWORD=admin npm run dev -w apps/admin      # http://127.0.0.1:3000

# 2. 构建静态站（默认 BLOG_API_URL=http://127.0.0.1:3000）
npm run build -w apps/blog

# 3. 本地预览（http://localhost:4321）
npm run preview -w apps/blog
```

构建结束后 `apps/blog/dist/` 即可部署到任意静态主机；运行时不再需要 API。

### 正文图片（uploads）

文章正文里的图片是根相对路径 `/uploads/xxx`，文件实际存放在
`apps/admin/data/uploads/`。`npm run build -w apps/blog` / `npm run dev -w apps/blog`
会先执行 `scripts/sync-uploads.mjs`，把该目录增量镜像到 `apps/blog/public/uploads/`
（已存在且大小相同则跳过；源目录缺失时只提示、不阻断构建）——Astro 构建时会把
`public/` 拷进 `dist/`，dev 下也直接由 `/uploads/xxx` 提供，因此静态预览不再 404。
镜像目录已加入 `apps/blog/.gitignore`，不要提交；部署 `dist/` 时需连同 `uploads/` 一起发布。

## 环境变量

| 变量 | 默认值 | 用途 |
|---|---|---|
| `BLOG_API_URL` | `http://127.0.0.1:3000` | 构建期取数；也可写成仓库根 `.env` |
| `SITE_URL` | `http://localhost:4321` | canonical / OG / RSS / sitemap 的站点源 |
| `SITE_TITLE` | `Gas City Blog` | 站点标题 |
| `SITE_DESCRIPTION` | `一个轻量、可交互的个人博客` | 站点描述 |
| `PUBLIC_API_URL` | 回退到 `BLOG_API_URL` | 浏览器侧请求（评论/点赞/浏览量）与封面图使用的 API 源 |
| `SITE_AUTHOR` | `Gas City` | 文章未写作者时的默认作者 |

> 构建期（`getStaticPaths`/frontmatter 里的取数）**只**走 `BLOG_API_URL`
> （代码里的 `serverApiBase`）；`PUBLIC_API_URL` 只用于产物里的
> `data-api-base` 和浏览器 fetch。生产环境可以把 `PUBLIC_API_URL` 指向站点域名，
> 构建机仍能通过内网地址取数，不依赖反向代理先起好。

`.env` 放在仓库根即可（Astro 配置了 `envDir: '../../'`）；也可以直接内联：

```bash
BLOG_API_URL=http://127.0.0.1:3000 SITE_URL=https://example.com npm run build -w apps/blog
```

## 路由

| 路由 | 说明 |
|---|---|
| `/` | 首页：Banner + 通知条 + 首篇按 `top_cover_mode`（封面/左图/纯文字）+ 其余小卡 + 标签云 + 分页 |
| `/posts/[slug]` | 文章页：面包屑、元信息、封面、正文、版权（可配文案）、上下篇、相关、评论、TOC |
| `/archives` | 归档时间轴：按年分组（`page.archives_group=month` 时按月），年份计数 + 月份小节 |
| `/tags` | 标签索引（网格卡片 + 计数） |
| `/tags/[slug]` | 标签归档（复用首页小卡版式） |
| `/categories` | 分类索引（网格卡片 + 计数，分类接口可用时出现在导航） |
| `/categories/[slug]` | 分类归档（一篇文章一个分类，版式同标签页） |
| `/page/[n]` | 分页归档（n ≥ 2，时间轴版式同 `/archives`） |
| `/about` | 关于 |
| `/friends` | 友链页位：`friends_intro` + `friends_apply_url` 按钮（暂无友链数据源） |
| `/message-board` | 留言板（`page.message_board_enabled` 关闭时路由不生成、导航与 sitemap 同步隐藏；构建期渲染第 1 页，`?page=N` 由原生 JS 翻页） |
| `/search` | 站内搜索（构建期 `/search-index.json`，前端纯 JS 过滤；入口受 `search_enabled` 控制） |
| `404` | 未找到 |
| `/rss.xml` | RSS 2.0 |
| `/sitemap-index.xml`、`/sitemap-0.xml` | 站点地图（含 `/archives`、`/friends`、启用的 `/message-board`） |
| `/robots.txt` | 爬虫协议 |

## API 如何被消费

**构建期**（`getStaticPaths` + 页面 frontmatter，见 `src/lib/api.ts`）：

- `GET /api/posts?status=published&page=N&limit=<list_page_size>` —— 首页、分页、全量摘要（用于精选/相关/上下篇；默认 10，可由主题配置为 6–24）
- `GET /api/posts/:slug` —— 每篇文章的完整 markdown，构建时用 `marked` + `highlight.js` 渲染成 HTML
- `GET /api/tags` —— 标签云、标签归档与标签名称（兼容旧的裸数组与 SPEC §7.2 的分页 `{items,…}` 形状）
- `GET /api/categories` —— 分类索引、分类归档、导航「分类」与侧栏分类部件（见下方回退说明）

API 不可达、返回非 2xx 或超时（15s）时，构建会**立即失败**并打印可操作的错误，例如：

```
[blog] Cannot reach the blog API at http://127.0.0.1:3000/api/posts?...
Start apps/admin first (ADMIN_PORT=3000) or point BLOG_API_URL at a running API.
```

绝不会产出空站点。

**浏览器侧**（渐进增强，禁用 JS 时文章仍可正常阅读）：

- `GET/POST /api/posts/:slug/comments` —— 加载已审核评论、提交新评论（进入待审核）；
  评论框带 Markdown 工具栏（粗体/斜体/行内代码/引用/链接/无序列表）、
  Ctrl/Cmd+B/I/K、预览与字数计数（评论 0/5000、留言板 0/2000，超限禁用提交）。
  列表优先渲染后端清洗过的 `body_html`，缺失时回退为转义纯文本（老数据可读）
- `POST /api/posts/:slug/reactions` —— 点赞（`kind: "like"`，服务端按 visitor 幂等；本地 localStorage 记忆状态）
- `POST /api/posts/:slug/views` —— 每次会话记一次浏览
- `GET /api/guestbook?page=N&limit=20` —— 留言板第 2 页起的列表（构建期已渲染第 1 页；翻页走原生 fetch）
- `POST /api/guestbook` —— 提交留言（`author`/`email?`/`body`，隐藏蜜罐 `website`；成功提示「已提交，审核后展示」）
- `/search-index.json` —— 构建期生成的标题/摘要/标签/正文索引，搜索页用原生 JS 过滤

### 分类（SPEC §7）

文章带唯一分类 `category:{id,slug,name}`（可为 `uncategorized`）。博客端：

- 文章页 meta 右侧的分类标签、列表卡片的分类徽标、侧栏「分类」部件（计数）全部读
  `post.category`，链接指向 `/categories/<slug>`；分类每页 `/categories/[slug]` 复用标签页版式。
- `/categories` 索引页由 `GET /api/categories` 驱动，导航项「分类」仅在接口返回非空时出现。
- 分类接口不可用（未升级的后台、404、超时）时构建**不失败**：打印一条警告，分类列表按空处理，
  导航不显示「分类」，文章标签回退到旧的「首个标签即分类」行为（同样只警告一次）。
  这保证后端升级期间博客始终可构建、可阅读。
- `/tags` 索引与 `/tags/[slug]` 保持不变；`fetchTags` 同时接受旧的裸数组和新的 `{items,total,…}`
  分页形状，并在分页时自动取全量，计数与后台一致。
- sitemap 会带上 `/tags`、`/categories`（有分类时）以及每个标签/分类归档。

### 交互与部署形态

浏览器请求的 API 源由 `PUBLIC_API_URL` 决定（构建期注入，默认等于 `BLOG_API_URL`）。
因为评论/点赞是写操作，生产部署建议把博客与 API 放在**同一源**（或用反向代理把
`/api`、`/uploads` 转发到 admin），再把 `PUBLIC_API_URL` 设为站点自身源：

```bash
PUBLIC_API_URL=https://blog.example.com SITE_URL=https://blog.example.com npm run build -w apps/blog
```

若 API 在独立源，需要 admin 侧允许 CORS，否则交互接口会被浏览器拦截——纯静态预览
（`astro preview`）下评论、点赞只能在浏览器里尝试，构建与阅读不受影响。封面图同样通过
`PUBLIC_API_URL`/`BLOG_API_URL` 解析 `/uploads/...` 为绝对地址。

## 冒烟验证

```bash
npm run build -w apps/blog        # 退出码 0，dist/ 生成
npm run preview -w apps/blog &    # http://localhost:4321
curl -fsS http://localhost:4321/ | head -c 400
curl -fsS http://localhost:4321/posts/<slug> | head -c 400
curl -fsS http://localhost:4321/rss.xml | head -c 400
curl -fsS http://localhost:4321/sitemap-index.xml
curl -fsS http://localhost:4321/search-index.json | head -c 300
```

负向验证：停掉 API 再执行 `npm run build -w apps/blog`，应看到上面的清晰报错且退出码非 0。

## 目录

```
apps/blog/
├─ astro.config.mjs      # site、静态输出、envDir/envPrefix
├─ public/favicon.svg
└─ src/
   ├─ components/        # PostItem（cover/small/card）、ArchiveTimeline、Toc、Pagination、Sidebar、Comments、PostInteractions
   ├─ layouts/BaseLayout.astro  # head/meta/OG/JSON-LD、导航、主题切换、页脚、弹窗/注入
   ├─ lib/
   │  ├─ api.ts          # 构建期 API 客户端（fail-fast、缓存）
   │  ├─ theme.ts        # 构建期 GET /api/theme、逐项校验、默认值回落
   │  ├─ markdown.ts     # marked + highlight.js、标题 id/TOC、阅读时长
   │  ├─ site.ts         # 站点配置、媒体 URL、canonical 辅助
   │  ├─ format.ts       # 日期 / 阅读时长格式化
   │  └─ types.ts        # 与 docs/SPEC.md §3 对齐的类型
   ├─ pages/             # 路由 + rss/sitemap/robots/search-index 端点
   └─ styles/global.css  # 设计令牌、明暗主题、排版与组件样式
```

## 实现要点

- **零客户端框架**：页面在构建期全部渲染；交互脚本由 Astro 打包，文章页 JS 远低于 30KB gzip（v1.4 增强脚本实测约 5.6KB）。
- **主题**：深藏青是默认身份；`localStorage` 记忆手动切换出的亮色变体，`<head>` 内联脚本在首屏前应用，避免闪烁。
- **TOC**：正文 h2/h3 自动注入稳定 id（重复标题自动去重），标题 ≥ 3 个时显示侧栏目录。
- **SEO**：canonical、OG/Twitter、文章 JSON-LD、RSS、sitemap、robots 齐全；搜索页 `noindex`。
- **性能**：无外部字体/UI 依赖；封面图 lazy-load；搜索索引按需 fetch。
- **无障碍**：语义化标签、跳过导航链接、可见焦点、`aria-live` 状态、表单 label。

## 主题配置（Theme API）

构建期读取 `GET /api/theme`（`BLOG_API_URL`，默认 `http://127.0.0.1:3000`），对应
`docs/SPEC.md` §6 的 **8 组 92 个键**（v1.4 起新增 41 键，见 §6.5）。请求 5 秒超时；端点不可达、
返回非 2xx 或字段类型/枚举不合法时，`src/lib/theme.ts` **逐项回落内置默认值**并打印一条
`[blog] Theme API unavailable …` 警告——主题接口永远不会中断构建。旧管理端缺少 v1.4 键时同样
逐项回落（例如 `accent_night` 缺省沿用 `accent_color`），因此升级顺序不受限。

落地位置：

| 配置 | 作用 |
|---|---|
| `site_title` / `site_description` | `<title>`、meta description、OG、JSON-LD、RSS |
| `accent_color` / `font_size` / `content_width` | `<html>` 上的 CSS 变量（`--accent-config`、`--reading-max`）与基准字号 |
| `default_dark` / `show_theme_toggle` | 首屏前内联脚本决定默认亮暗；切换按钮可隐藏 |
| `logo` / `logo_night` | 顶栏圆形 logo（暗色用 `logo_night`，缺省双向回退） |
| `hero_image` / `hero_height` / `hero_video_fit` / `hero_title_position` / `site_subtitle` | 首页封面图或视频、高度（70/85/100vh）、视频适配（cover 自适应铺满 / width 横向完整 / height 纵向完整，仅视频生效，手机竖屏固定 cover，纵向完整时标题/波浪限制在视频可见区域内）、标题位置（居中/左下/右下/隐藏）与 hero 文案 |
| `index_notice` | 首页顶部通知条（可关闭，sessionStorage 记忆） |
| `post.list_cover_mode` / `default_cover` | 列表封面：full / left / none |
| `post.meta_*` / `show_toc` / `show_related` / `show_prev_next` | 详情页元信息与区块开关 |
| `sidebar.sidebar_widgets` / `sidebar_sticky` | 侧栏部件顺序（profile/categories/tags/recent/random/notice/music）、吸顶、移动端抽屉 |
| `sidebar.music_*` | 网易云部件（SPEC §6.6 / §6.9.5 / blog-634）：`music_enabled` / `music_type` / `music_id` / `music_autoplay`；`music_dark_fit`（默认开）给跨域 iframe 套 `invert + hue-rotate` 深色滤镜（亮色主题不 invert，只微调对比度），关闭即恢复原始白色播放器；`music_auto_height`（默认开）单曲固定 66px、歌单按 `music_height` 夹在 220–360px 并裁掉底部「网易云音乐」logo（手机 ≤240px）；关闭时按 `music_height` 原样透传。卡片高度在构建期按 30px 行高对齐；屏底是 surface+accent 渐变，`mix-blend-mode:color` 的 tint 把播放器灰拉回卡片暖灰，配合顶部强调色微光与纯 CSS 2px 颗粒（均 `pointer-events:none`），零新增 JS |
| `footer_text` / `icp` / `social_*` | 页脚版权、备案与社交图标 |
| `pop_*` | 弹窗通知：once / session / always + 延迟秒，纯原生 JS |
| `document_hidden_title` / `document_visible_title` | 离屏时修改标签页标题 |
| `basic.favicon` / `time_format` / `referrer_policy` | 自定义 `<link rel=icon>`、全站日期格式（列表/详情/归档/侧栏）、`<meta name=referrer>` |
| `basic.police_icp` / `site_birthday` / `footer_layout` | 页脚公安备案、「已运行 N 天」、simple / two-col 版式 |
| `basic.footer_image` / `footer_image_position` | 页脚背景图片（媒体库选择，留空隐藏）与位置（left / center / right） |
| `basic.copy_notice` | 复制正文时向剪贴板追加的说明（`copy` 事件） |
| `style.accent_night` / `font_family` | 暗色强调色（默认覆盖 `accent_color`）、system / serif / rounded / mono 字体栈 |
| `style.bg_image` / `bg_blur` | 非首页站点背景图与模糊（首页仍用 `hero_image`） |
| `style.banner_hide_mask` / `banner_description` | 首页 Banner 遮罩开关与副文案（优先于 `site_subtitle`） |
| `style.toc_style` / `sidebar_width` / `show_progress` | 目录 aside / drawer / both、桌面侧栏宽度（220–380px）、文章页顶部进度条 |
| `post.top_cover_mode` / `show_breadcrumb` | 首篇封面 full / small / none、详情面包屑开关 |
| `post.show_copyright` / `copyright_text` | 版权块开关；文案支持 `{{author}}` / `{{url}}` 占位符 |
| `post.image_max_height` / `code_fold` / `show_share` | 正文图片最大高度（CSS 变量）、无语言标记兜底代码块的 >20 行折叠（有语言的代码窗恒定默认折叠）、复制链接 / 微博分享 |
| `post.image_max_width` / `image_align` / `image_radius` / `image_shadow` | 正文图片默认展示（SPEC §6.9.3）：100%/720px/560px、center/left/right、0–24px 圆角、轻阴影。构建期把裸 `<img>` 包进 `<figure class="prose-figure">`，样式见 `src/styles/prose-images.css` |
| `post.image_caption` / `image_zoom` | 有 alt 时输出 13px 居中 `figcaption`；点击正文图片打开原生 `<dialog>` 灯箱（Esc/遮罩关闭，焦点回原图）。两者默认开启 |
| `post.list_page_size` | 首页与 `/page/n` 的分页大小（6–24，构建期传给列表 API） |
| `sidebar.widget_categories_limit` / `widget_tags_limit` / `widget_recent_limit` | 侧栏三个部件的条数上限 |
| `page.search_enabled` / `message_board_*` / `friends_apply_url` / `tag_colors` | 搜索入口、`/message-board` 页与说明、友链申请按钮、按 slug 哈希的稳定标签配色 |
| `enhance.*` | 回到顶部、代码复制、图片灯箱、外链新窗口、阅读百分比、锚点平滑滚动（均遵守 `prefers-reduced-motion`） |
| `enhance.cursor_preset` / `cursor_image` / `cursor_hotspot` | 鼠标指针：system / minimal（商务：细描边箭头）/ dot（强调色圆点）/ cartoon（卡通暖色手绘箭头）/ neon（霓虹双层发光）/ pixel（8-bit 硬边）/ crosshair（十字准星）/ custom（上传图 + `x,y` 热点，默认 `4,4`）。内置指针全部是 `src/styles/cursor.css` 里的内联 SVG data-URI，暗色（默认）与 `data-theme="light"` 各一套静态配色；仅在 `(hover:hover) and (pointer:fine)` 且非 `prefers-reduced-motion` 时生效，链接/按钮保持 pointer、输入框/textarea 保持 text 光标；custom 图片加载失败自动回退系统指针。旧 `cursor_style=custom` + `cursor_custom` 自动映射到 custom |
| `enhance.cursor_click_effect` / `cursor_effect_color` / `cursor_trail` | 点击特效 none / ripple / spark / dot（400ms，节点最多 8 个、结束即回收）与短尾（最多保留 6 个点）；`prefers-reduced-motion` 与打印下禁用，样式见 `src/styles/cursor.css` |
| `custom.*` | 自定义 CSS/JS 注入，v1.4 增加 head 内的外链/内联 JS 与 `head_extra_html`（见下方安全提示） |

### 背景质感（SPEC §6.10 / blog-5ov）

`bg_texture_*` / `bg_pattern*` / `bg_color*` / `bg_grain` / `bg_vignette` 共 15 键，图案定义与
data-URI 生成统一来自 `@gascity/shared` 的 `texture.ts`（与管理端实时预览同一份几何，零依赖）。
博客端是**纯 CSS 分层、零 JS、零请求**：

- `<html data-page="home|post|archive|page" data-texture="on">`——`data-page` 构建期由路由推导
  （首页 / 详情 / 归档·分类·标签 / 独立页）；`bg_texture_scope` 含 `site`、对应页型、`body`
  或首页 `hero` 时才输出 `data-texture`。关闭总开关或该页不在范围内：**不输出任何 texture
  属性、样式块和 `--tex-*` 变量**（DOM 干净）。
- `body::before` 图案层（`position:fixed; inset:0; z-index:-1; pointer-events:none`，
  `opacity: var(--tex-opacity)`），`body::after` 颗粒层（常量 feTurbulence tile，仅
  `bg_grain>0` 时输出）；暗角并入 `body` 自身 `background-image` 的 radial-gradient
  （仅 `bg_vignette>0`）。底色 `--tex-color` 落在 `<html>` 背景上。
- 变量：`--tex-pattern` / `--tex-size` / `--tex-opacity` / `--tex-sub` / `--tex-sub-size` /
  `--tex-grain` / `--tex-vignette` / `--tex-color`，由 BaseLayout 在 head 内联 `<style>`
  按构建期主题值输出（单页增量约 1.7KB gzip；图案 SVG 只输出被选中的 1–2 种）。
- `bg_texture_theme_aware`（默认开）：暗色主题（默认身份）用 `bg_color_dark` /
  `bg_line_color_dark`，`data-theme="light"` 时换回亮色两色。
- `bg_texture_fixed=false`：图案层改 `position:absolute`（随页面滚动），颗粒层仍固定。
- 卡片、侧栏、代码块继续用不透明的 `--surface`，纹理只在页面底色层；关闭总开关时行为与
  升级前一致（回落 `noise-overlay`）。

置顶（SPEC §6.9.5）：列表顺序完全以 API 返回为准（后端按 `pinned DESC, published_at DESC`
排序，前端不重排）。置顶卡片右上角显示「置顶」徽标；首页第一篇置顶卡片使用「精选」样式
（更大标题 + 16:9 封面）；文章页标题上方同样显示徽标。纯服务端渲染，零新增 JS，
样式见 `src/styles/pinned.css`。

标题优先级：`/api/theme` 的 `site_title`/`site_description` 覆盖构建环境变量；接口不可用时回落到
`SITE_TITLE`/`SITE_DESCRIPTION`（再回落到内置默认值）。

### 安全提示（必读）

以下字段由管理端设置、构建时**原样**输出到页面，等同于允许站点所有者注入任意样式与脚本。
只把管理端交给可信的人，部署前务必审阅这些配置：

- `external_css` / `inline_css` —— 可覆盖任意样式（包括绕过对比度与无障碍样式）。
- `external_js` / `inline_js` —— 在 `</body>` 前执行任意脚本，可读取访客 localStorage、发起请求。
- `external_js_head` / `inline_js_head` —— 在 `<head>` 内执行任意脚本（v1.4）。
- `head_extra_html` —— 以原始 HTML 追加到 `</head>` 前，可包含任意标记（v1.4）。
- `pop_content` —— 以 HTML（`set:html`）注入弹窗内容，可包含任意标记。

## 视觉设计（Dream2.0 Plus 版面）

基线是 halo-theme-dream2.0-plus（MIT，逐条口径见 `docs/style-restore-dream2.md`）。
所有样式集中在 `src/styles/global.css`，无 Tailwind / UI 库 / 客户端框架，也不加载网络字体。

### 设计令牌

| 令牌 | 深色（默认） | 亮色变体 | 用途 |
|---|---|---|---|
| `--bg` | `#080c28` | `#ffffff` | 页面底色 |
| `--surface` | `rgba(40,44,52,.6)` | `rgba(255,255,255,.94)` | 卡片/面板表面 |
| `--border` | `#414243` | `#ebeef5` | 卡片 1px 描边 |
| `--text` | `#d6d6d6` | `#1f1f1f` | 正文 |
| `--text-strong` | `#e9e9e9` | `#111111` | 标题 |
| `--muted` | `#a6a8ad` | `#4f4f4f` | 摘要/次要信息 |
| `--faint` | `#8e9196` | `#5f5f5f` | 日期、元信息（≥4.5:1） |
| `--accent` | 主题 `accent_color`（默认 `#89a876`） | 向墨色混合的同色（默认约 `#566b51`） | 链接、强调 |
| `--radius-card` | `8px` | `8px` | 卡片圆角 |
| `--radius-inner` | `4px` | `4px` | 内嵌元素 |
| `--radius-img` | `5px` | `5px` | 图片圆角 |
| `--shadow-card` | `1px 1px 3px 1px #1b1b1b` | `0 0 10px -5px #949494` | 卡片阴影 |
| `--header-height` | `49px` | 同左 | 固定顶栏高度 |
| `--page-max` | `1008px` → `1200px` → `1392px` | 同左 | 容器宽（断点 960 / 1152 / 1344；最宽档内容区 1344px） |
| `--rail-left` / `--rail-right` | `280px` / `279px` | 同左 | ≥1344px 三栏骨架的左右栏宽 |
| `--reading-max` | 主题 `content_width`（默认 734px） | 同左 | 正文卡片宽度（两栏档） |
| `--type-body` / `--type-h1` / `--type-h2` / `--type-h3` | `15.5px` / `22px` / `18px` / `16px`（默认字号 17px 时） | 同左 | 第二轮字号阶梯，随 `font_size` 等比缩放 |

亮色是同一套语言的白昼变体：白底、白色卡片、`#ebeef5` 描边、墨色文字；强调色
仍取主题 `accent_color`，亮色下向墨色混合保证 ≥4.5:1。强调色、字号、正文列宽、
默认明暗、颗粒遮罩均来自 `GET /api/theme`（SPEC §6）。

### 版面

- **三栏骨架（第二轮）**：≥1344px 是左栏 280（公告卡 + 站点导航卡）· 中栏
  ≈743（正文/列表）· 右栏 279（TOC + 侧栏部件）；960–1343px 折叠为两栏
  （中栏 + 右栏），<960px 单栏。容器在 960 / 1152 / 1344 三档换宽，1440 视口下
  内容区 1344px、三栏实测 280 / 743 / 279。左栏在 DOM 中排于正文之后（标题层级
  不跳级），由 CSS grid 放到第 1 列。
- **首页**：全屏 Banner（封面、站点标题、副标题、社交/RSS 图标、下箭头）→ 可关闭
  通知条 → 最新文章。列表首个是 `card-cover`（大封面，标题/摘要/元信息压在底部
  渐变上，分类徽标右上角），其余是 `card-small`（左图右文，无图时自动变成整宽
  文字卡）；卡片含分类徽标、日期、阅读量、摘要，底部统一分页；标签云保留。
- **详情**：正文卡 + 右栏（TOC + 部件）。卡内顺序：面包屑 → 标题 → 元信息行
  （作者头像/日期/字数/阅读量/分钟，分类右对齐）→ 封面 → 正文 → 标签 → 版权块
  （作者/链接/许可，文案在 `posts/[slug].astro` 顶部常量里改）→ 点赞/浏览 →
  上下篇 → 相关 → 评论。正文字号 15.5px / 行高 1.75，标题阶梯 22 / 18 / 16px，
  元信息保持 13px。TOC ≥1024px 是 sticky 侧栏，窄屏是左下角「目录」抽屉
  （`<details>`，无 JS 也能开）。
- **代码窗**：构建期（`src/components/code-window.ts`）把
  `pre>code[class*=language-]` 升级为 macOS 窗：红黄绿三点、`language-*` 徽标、
  CSS 计数器行号、复制按钮；超过 20 行默认折叠，底部显示「展开全部 N 行」。
  fence 信息串支持 `{3,5-7}` 行高亮、`diff` 语言 +/- 着色（左侧 2px 条），
  `html … preview` / `js … run` 会在头部加「运行」按钮（sandbox
  `allow-scripts` + `srcdoc`，关闭即销毁）。按钮与行号依赖 JS，未启用时正文
  仍是普通 `<pre>` 可读；无语言标记的 `<pre>` 由运行时兜底改造，其折叠仍受
  `post.code_fold` 控制。
- **目录**：条目带前置小图标（二级=方块、三级=圆点），滚动时由 scroll spy 给
  当前项加实底高亮 + 左侧 2px 强调条（`aria-current="true"`）。
- **归档**：`/archives` 按 `page.archives_group` 分组，年份标签带计数、月份是
  小节；`/page/[n]` 复用同一时间轴组件。
- **分类/标签**：索引页是网格卡片 + 计数徽标；单页复用首页 `card-small` 列表。
- **侧栏**：`sidebar_widgets` 决定 profile / categories / tags / recent / random /
  notice / music 的顺序与子集；≥960px 吸顶（`sidebar_sticky` 控制），窄屏收进右侧抽屉。
  资料卡带封面、文章/浏览/标签三项统计、社交图标行与「关于我」按钮；标签卡是 chip
  网格，超出 `widget_tags_limit` 的部分收进原生 `<details>`「更多」；网易云部件默认
  深色适配并按类型自动定高，底部 logo 由容器裁掉（见主题配置表）。
- **悬浮工具（第二轮）**：≥1024px 右下角竖排圆钮「目录 / 侧栏 / 回顶」；
  目录打开 TOC 浮层，侧栏复用抽屉逻辑，回顶等同回到顶部按钮。手机隐藏，
  继续用底部「目录 / 侧栏」pill。
- **页脚**：版权、备案、社交、RSS/关于/站点地图，右下角「回到顶部」滚动后出现。
- **列表阅读量**：列表接口只返回摘要，首页/标签页/分类页会对可见文章补一次
  `GET /api/posts/:slug`（构建期有缓存）拿 `views`，卡片上的「N 阅读」是真实值。

### 取舍与实现

- **默认深色**：`html` 不设 `data-theme` 时就是夜色；切换按钮写入
  `localStorage.theme`，亮色是同一套语言的白昼变体。
- **卡片**：1px 描边 + 8px 圆角 + 主题的轻阴影；悬停只加深表面并轻微放大图片，
  不做位移动画。
- **封面兜底**：主题没传 `hero_image`、文章也没有封面时，首页 Banner 使用构建期
  生成的内联 SVG 夜空/城市天际线；首页首卡在没有封面时使用 CSS 网格 + 光晕的
  装饰面板（纯装饰、`aria-hidden`、不含文字）。
- **顶栏**：`position: fixed`，首页浮在封面上时透明、白字；滚动 16px 后变为
  半透明藏青 + 模糊。窄屏是汉堡按钮 + 圆形徽标 + 搜索的 49px 三栏布局。
- **TOC**：正文 h2/h3 自动注入稳定 id；宽屏 sticky 侧栏，手机是
  `<details>` 抽屉（默认收起，点击左下角「目录」展开）。浮层的目录只在桌面由
  悬浮工具栏的「目录」按钮拉起，不再自动展开。
- **交互**：评论、点赞、浏览量的挂载点与请求逻辑未改动，只换皮；第二轮加入
  代码窗、scroll spy 与悬浮工具，第三轮加入 Markdown 评论框（共享
  `comment-editor` 块 2.1KB gzip）后，文章页内联 + 打包 JS 合计约 11.4KB gzip
  （预算 30KB）。
- **无障碍**：正文/次要文字/链接两套主题实测 ≥4.5:1；可见焦点环、跳过导航、
  连续标题层级；`prefers-reduced-motion` 下关闭滚动动画与 hover 位移。
