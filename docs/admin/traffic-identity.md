# 访客身份与 AI 识别（访问统计扩展）

2026-12-17 设计并实现。目标：管理端「访问」页不仅看 PV/UV，还能知道**谁来的**——
人类、AI（搜索/用户抓取/训练）、普通爬虫、脚本、监控、链接预览，或者未识别。

## 为什么需要两张表

`pageviews` 只由浏览器 JS 信标（`POST /api/pageviews`）写入。GPTBot / ClaudeBot / CCBot
这类 AI 爬虫**不执行 JS**，永远不会出现在 `pageviews` 里。因此增加第二来源：

| 表 | 写入方 | 覆盖 |
| --- | --- | --- |
| `pageviews` | 浏览器信标 | 人类 + 会跑 JS 的少数脚本 |
| `edge_hits` | `deploy/serve.js` → `POST /api/internal/hits` | 不跑 JS 的爬虫 / 脚本 / 监控 / 预览 / 未识别 |
| `visitors` | 上述两者 upsert | 访客档案（kind/agent/vendor/geo/浏览器/首末时间/PV） |

查询侧统一 `UNION`（`repo/pageviews.ts` 的 `SRC`）。人类只走 `pageviews`；
边缘侧在 admin 里分类后直接把 `human` 丢掉，避免双算。

## kind 分类

分类器：`packages/shared/src/ua.ts`（纯字符串规则，admin 与任何 Node 端共用）。

- `human`：像浏览器的 UA（且 webdriver=false）；置信度受 `sec-ch-ua` / `Sec-Fetch-Mode` / `Accept-Language` 影响
- `ai_search`：OAI-SearchBot、Claude-SearchBot、PerplexityBot、YouBot、DuckAssistBot
- `ai_user`：ChatGPT-User、Claude-User、Perplexity-User、MistralAI-User、Meta-ExternalFetcher
- `ai_training`：GPTBot、ClaudeBot、anthropic-ai、CCBot、Applebot-Extended、Bytespider、Meta-ExternalAgent、cohere-ai、AI2Bot、Diffbot…
- `bot_crawler`：Googlebot / Bingbot / Baiduspider / SemrushBot / AhrefsBot / RSS 阅读器…
- `preview`：Twitterbot / facebookexternalhit / Slackbot / TelegramBot / Discordbot…
- `monitoring`：UptimeRobot / Pingdom / StatusCake / Better Stack…
- `script`：curl / wget / python-requests / Go-http-client / HeadlessChrome / Playwright / Puppeteer…
- `unknown`：空 UA 或未匹配规则（不硬判 human）

管理端查询分组（`?kind=`）：`all | human | ai | bot | unknown`。

## 采集链路

- **前端**（`apps/blog/src/layouts/BaseLayout.astro`）：beacon body = `{path, cid, ref, wd}`
  - `cid`：`localStorage['gc_cid']` 随机 uuid（非指纹，清缓存即换新）
  - `ref`：`document.referrer`（截 300 字）
  - `wd`：`navigator.webdriver` → 1 时判 `script`
- **网关**（`deploy/serve.js`）：只跟踪 GET/HEAD 的文本型路径（无扩展名、`.html/.xml/.txt`，排除
  `/api`、`/uploads`、`/_astro/`、`/_tex/`）；UA 像正常浏览器且不带 bot 关键字时**不送** admin。
  事件先入内存队列，默认 20s / 300 条批量 POST `/api/internal/hits`（失败丢弃不重试）。
- **admin**（`POST /api/internal/hits`）：分类、`hashVisitorIp(ip)`、`lookupGeo(ip)`、写 `edge_hits` + `visitors`。
  - 鉴权：设置了 `GC_INTERNAL_TOKEN` 时校验 `x-internal-token`；未设置时仅允许回环地址（serve.js 与本机 admin 同机，够用）。
  - 可选环境变量：`GC_INTERNAL_TOKEN`、`GC_HIT_FLUSH_MS`（默认 20000）、`GC_HIT_MAX_BATCH`（默认 300）。
- `serve.js` 支持环境变量 `GCBLOG_ROOT`、`GCBLOG_ADMIN_PORT` 便于本地联调（默认 `/root/gcBlog`、`3000`）。

## 管理端接口

- `GET /api/stats/pages?window=7&kind=all`
  返回：`totals`、`kindTotals`、`agents`（非人类按 agent：请求/UV/页面数/`llms_reads`/最近）、
  `pages`（带 `human_views` / `ai_views`）、`regions`、`geo`、`series`（按天 human/ai/bot/unknown 堆叠）、
  `visitors`（分页 `visitorPage`/`visitorLimit`）、`visitorsTotal`
- `GET /api/stats/visitors/:hash?window=7`：单个访客档案 + 访问过的路径
- `/stats` 页面：类型筛选、两行 KPI（总量 + 人类/AI/爬虫/未识别）、堆叠趋势、构成表、
  「AI 抓取与爬虫」表、「页面排行」构成条、「访客档案」列表（可展开明细）。

## 迁移

- `0015_traffic_identity.sql`：`pageviews` 加 kind/agent/vendor/confidence/evidence/client_id/referrer/source；
  新建 `edge_hits`、`visitors`；历史 pageviews 标为 human（`evidence='migration:pre-0015-js-only'`），
  并从 pageviews 回填一份 visitors。

## 已知边界

- UA 可以伪造；AI/爬虫判定是「按 UA + 头 + JS 信号」的启发式，置信度随规则降低。
- 不存原始 IP（只存 `sha256(ip + salt)`）；geo 查完即丢；`client_id` 只是本地随机 uuid。
- 历史数据（0015 之前）没有 UA/llms 抓取记录，无法补分类。
- 文章阅读数（`views` 表，卡片「N 阅读」）暂未接入 kind 分类。
