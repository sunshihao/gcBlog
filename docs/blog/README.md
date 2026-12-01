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
| `/tags/[slug]` | 标签归档 |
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
- `GET /api/tags` —— 标签云、标签归档与标签名称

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
   ├─ components/        # PostItem、FeaturedCard、Pagination、Comments、PostInteractions
   ├─ layouts/BaseLayout.astro  # head/meta/OG/JSON-LD、导航、主题切换、页脚
   ├─ lib/
   │  ├─ api.ts          # 构建期 API 客户端（fail-fast、缓存）
   │  ├─ markdown.ts     # marked + highlight.js、标题 id/TOC、阅读时长
   │  ├─ site.ts         # 站点配置、媒体 URL、canonical 辅助
   │  ├─ format.ts       # 日期 / 阅读时长格式化
   │  └─ types.ts        # 与 docs/SPEC.md §3 对齐的类型
   ├─ pages/             # 路由 + rss/sitemap/robots/search-index 端点
   └─ styles/global.css  # 设计令牌、明暗主题、排版与组件样式
```

## 实现要点

- **零客户端框架**：页面在构建期全部渲染；交互脚本由 Astro 打包，文章页 JS 远低于 30KB gzip。
- **主题**：跟随系统，`localStorage` 记忆手动切换；`<head>` 内联脚本在首屏前应用，避免闪烁。
- **TOC**：正文 h2/h3 自动注入稳定 id（重复标题自动去重），标题 ≥ 3 个时显示侧栏目录。
- **SEO**：canonical、OG/Twitter、文章 JSON-LD、RSS、sitemap、robots 齐全；搜索页 `noindex`。
- **性能**：无外部字体/UI 依赖；封面图 lazy-load；搜索索引按需 fetch。
- **无障碍**：语义化标签、跳过导航链接、可见焦点、`aria-live` 状态、表单 label。
