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

## 环境变量

| 变量 | 默认值 | 用途 |
|---|---|---|
| `BLOG_API_URL` | `http://127.0.0.1:3000` | 构建期取数；也可写成仓库根 `.env` |
| `SITE_URL` | `http://localhost:4321` | canonical / OG / RSS / sitemap 的站点源 |
| `SITE_TITLE` | `Gas City Blog` | 站点标题 |
| `SITE_DESCRIPTION` | `一个轻量、可交互的个人博客` | 站点描述 |
| `PUBLIC_API_URL` | 回退到 `BLOG_API_URL` | 浏览器侧请求（评论/点赞/浏览量）与封面图使用的 API 源 |
| `SITE_AUTHOR` | `Gas City` | 文章未写作者时的默认作者 |

`.env` 放在仓库根即可（Astro 配置了 `envDir: '../../'`）；也可以直接内联：

```bash
BLOG_API_URL=http://127.0.0.1:3000 SITE_URL=https://example.com npm run build -w apps/blog
```

## 路由

| 路由 | 说明 |
|---|---|
| `/` | 首页：精选 + 最新 + 标签云 + 分页 |
| `/posts/[slug]` | 文章页：正文、TOC、点赞、评论、上下篇、相关文章 |
| `/tags` | 标签索引（全部标签 + 计数） |
| `/tags/[slug]` | 标签归档 |
| `/categories` | 分类索引（全部分类 + 计数，分类接口可用时出现在导航） |
| `/categories/[slug]` | 分类归档（一篇文章一个分类，版式同标签页） |
| `/page/[n]` | 分页归档（n ≥ 2） |
| `/about` | 关于 |
| `/search` | 站内搜索（构建期 `/search-index.json`，前端纯 JS 过滤） |
| `404` | 未找到 |
| `/rss.xml` | RSS 2.0 |
| `/sitemap-index.xml`、`/sitemap-0.xml` | 站点地图 |
| `/robots.txt` | 爬虫协议 |

## API 如何被消费

**构建期**（`getStaticPaths` + 页面 frontmatter，见 `src/lib/api.ts`）：

- `GET /api/posts?status=published&page=N&limit=10` —— 首页、分页、全量摘要（用于精选/相关/上下篇）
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

- `GET/POST /api/posts/:slug/comments` —— 加载已审核评论、提交新评论（进入待审核）
- `POST /api/posts/:slug/reactions` —— 点赞（`kind: "like"`，服务端按 visitor 幂等；本地 localStorage 记忆状态）
- `POST /api/posts/:slug/views` —— 每次会话记一次浏览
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
   ├─ components/        # PostItem、FeaturedCard、Pagination、Sidebar、Comments、PostInteractions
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

- **零客户端框架**：页面在构建期全部渲染；交互脚本由 Astro 打包，文章页 JS 远低于 30KB gzip（实测约 3KB）。
- **主题**：深藏青是默认身份；`localStorage` 记忆手动切换出的亮色变体，`<head>` 内联脚本在首屏前应用，避免闪烁。
- **TOC**：正文 h2/h3 自动注入稳定 id（重复标题自动去重），标题 ≥ 3 个时显示侧栏目录。
- **SEO**：canonical、OG/Twitter、文章 JSON-LD、RSS、sitemap、robots 齐全；搜索页 `noindex`。
- **性能**：无外部字体/UI 依赖；封面图 lazy-load；搜索索引按需 fetch。
- **无障碍**：语义化标签、跳过导航链接、可见焦点、`aria-live` 状态、表单 label。

## 主题配置（Theme API）

构建期读取 `GET /api/theme`（`BLOG_API_URL`，默认 `http://127.0.0.1:3000`），对应
`docs/SPEC.md` §6 的 7 组约 46 个键。请求 5 秒超时；端点不可达、返回非 2xx 或字段类型/枚举
不合法时，`src/lib/theme.ts` **逐项回落内置默认值**并打印一条
`[blog] Theme API unavailable …` 警告——主题接口永远不会中断构建。

落地位置：

| 配置 | 作用 |
|---|---|
| `site_title` / `site_description` | `<title>`、meta description、OG、JSON-LD、RSS |
| `accent_color` / `font_size` / `content_width` | `<html>` 上的 CSS 变量（`--accent-config`、`--reading-max`）与基准字号 |
| `default_dark` / `show_theme_toggle` | 首屏前内联脚本决定默认亮暗；切换按钮可隐藏 |
| `logo` / `logo_night` | 顶栏圆形 logo（暗色用 `logo_night`，缺省双向回退） |
| `hero_image` / `hero_full` / `site_subtitle` | 首页封面（全屏/紧凑）与 hero 文案 |
| `index_notice` | 首页顶部通知条（可关闭，sessionStorage 记忆） |
| `post.list_cover_mode` / `default_cover` | 列表封面：full / left / none |
| `post.meta_*` / `show_toc` / `show_related` / `show_prev_next` | 详情页元信息与区块开关 |
| `sidebar.sidebar_widgets` / `sidebar_sticky` | 侧栏部件顺序（profile/categories/tags/recent/random/notice）、吸顶、移动端抽屉 |
| `footer_text` / `icp` / `social_*` | 页脚版权、备案与社交图标 |
| `pop_*` | 弹窗通知：once / session / always + 延迟秒，纯原生 JS |
| `document_hidden_title` / `document_visible_title` | 离屏时修改标签页标题 |
| `custom.*` | 自定义 CSS/JS 注入（见下方安全提示） |

标题优先级：`/api/theme` 的 `site_title`/`site_description` 覆盖构建环境变量；接口不可用时回落到
`SITE_TITLE`/`SITE_DESCRIPTION`（再回落到内置默认值）。

### 安全提示（必读）

以下字段由管理端设置、构建时**原样**输出到页面，等同于允许站点所有者注入任意样式与脚本。
只把管理端交给可信的人，部署前务必审阅这些配置：

- `external_css` / `inline_css` —— 可覆盖任意样式（包括绕过对比度与无障碍样式）。
- `external_js` / `inline_js` —— 在 `</body>` 前执行任意脚本，可读取访客 localStorage、发起请求。
- `pop_content` —— 以 HTML（`set:html`）注入弹窗内容，可包含任意标记。

## 视觉设计（dhc.ink 博客观感）

深藏青夜底色、1px 描边卡片、灰绿链接的博客视觉语言。所有样式集中在
`src/styles/global.css`，无 Tailwind / UI 库 / 客户端框架，也不加载网络字体。

### 设计令牌

| 令牌 | 深色（默认） | 亮色变体 | 用途 |
|---|---|---|---|
| `--bg` | `#080c28` | `#f5f4ef` | 页面底色 |
| `--surface` | `rgba(20,26,58,.52)` | `rgba(255,253,248,.74)` | 卡片/面板表面 |
| `--border` | `#414243` | `#c9c3b6` | 卡片 1px 描边 |
| `--text` | `#e8e8ea` | `#232838` | 正文 |
| `--text-strong` | `#ffffff` | `#0f1424` | 标题 |
| `--muted` | `#9aa0b5` | `#545b6e` | 摘要/次要信息 |
| `--faint` | `#7d84a0` | `#646b7e` | 日期、元信息（≥4.5:1） |
| `--accent` | `#89a876` | `#47663a` | 链接、强调 |
| `--header-height` | `49px` | 同左 | 固定顶栏高度 |
| `--page-max` | `67.5rem` (1080px) | 同左 | 列表/归档容器 |
| `--reading-max` | `45.875rem` (734px) | 同左 | 正文卡片宽度 |

圆角 8px（卡片）/ 5px（内嵌元素），不使用阴影——层次来自 1px 描边与
半透明表面色。字体只用系统栈（`PingFang SC` / `Segoe UI` / system-ui），
标题 700、正文行高 1.8–1.9。

### 取舍与实现

- **默认深色**：dhc.ink 的身份就是夜色；`html` 不设 `data-theme` 时为深色，
  切换按钮写入 `localStorage.theme`，亮色是同一套语言的白天变体。
- **首页封面**：优先使用精选文章的上传封面；种子数据没有图片时，回退到构建期
  生成的内联 SVG 夜空/城市天际线（纯装饰、`aria-hidden`、不含文字）。
- **顶栏**：`position: fixed`，首页浮在封面上时透明、白字；滚动 16px 后变为
  半透明藏青 + 模糊。窄屏是汉堡按钮 + 圆形徽标 + 搜索的 49px 三栏布局。
- **文章卡片**：标题 700 白色，meta 行内联 SVG 图标（日期 / 字数 / 浏览 / 分钟），
  分类右对齐；正文卡片内 734px，行高 1.9。
- **目录**：`<details>` 在手机默认折叠，≥1024px 由极小的内联脚本展开为 sticky 侧栏。
- **交互**：评论、点赞、浏览量的挂载点与请求逻辑未改动，只换皮；文章页内联
  JS 合计约 3KB gzip。
- **对比度**：正文 13–15:1、次要文字 ≥4.9:1、绿色链接 ≥5.9:1（两种主题实测）；
  `prefers-reduced-motion` 下关闭滚动动画与 hover 位移。
