# Plausible 集成评估

> **结论**：技术上能集成，只要在主题里填一段脚本，**不动任何代码**。
> 但 Plausible CE 自托管要 Elixir + PostgreSQL + ClickHouse 三件套、4–5GB 内存起，
> 与「无外部数据库、单机 SQLite」的项目定位正面冲突。**不推荐自托管。**
> 若确实要 Plausible，走 Cloud（$9/月起），代价是数据在第三方。

查证时间：2026-12-10。价格与版本以当日官网为准。

---

## 一、部署成本

### 1.1 CE 自托管的真实门槛

Plausible Community Edition 不是「一个二进制」，是**三个必须同时存活的服务**：

| 组件 | 作用 | 是否可省 |
|---|---|---|
| `plausible`（Elixir/Phoenix） | 应用本体、Web 界面、API | 否 |
| `postgres` | 用户、站点、会话、元数据 | 否 |
| `clickhouse` | 事件表（pageview 原始数据） | 否（v2 起硬依赖） |

社区实测的最低可用配置：

```
内存  4 GB 起（低于此 ClickHouse 会 OOM 或查询超时）
CPU   2 核
磁盘  20 GB 起（ClickHouse 的日志与 part 合并很吃盘）
```

对比本项目现状：

```
gcblog-admin   SQLite     ~80 MB RSS
goatcounter    单二进制   ~50 MB RSS   ← 若选它
plausible CE   3 服务     4–5 GB       ← 20~100 倍
```

### 1.2 ClickHouse 在这个量级是明显的过度配置

ClickHouse 是列式 OLAP 数据库，为「每秒百万行写入 + 十亿行聚合查询」设计的。
本项目当前数据量：

```
views 表        21 行    累计 50 次浏览
posts 表        47 行
月 PV 预估      < 1 万
```

**ClickHouse 在这里的唯一作用是「证明它能跑」。** 一个月的 PV 还不够它一次
后台 merge 处理的行数。

### 1.3 备份面从「1 个文件」变成「2 套数据库」

现状（`deploy/backup.sh`）：

```bash
sqlite3 "$DB" ".backup '$OUT/blog.db'"   # 一行搞定
```

加上 Plausible CE 之后：

```bash
pg_dump -Fc plausible > plausible.pgdump                  # 逻辑备份
clickhouse-backup create                                  # 需要额外工具
# 还要考虑：两个备份的一致性（事件与元数据的对应关系）
```

ClickHouse 的备份不能简单 `cp`（数据在 part 目录里，需 `ALTER TABLE ... FREEZE`
或 `clickhouse-backup` 工具）。**运维复杂度不是线性增加，是乘以 2.5。**

### 1.4 值不值

**不值。** 一个 50 次浏览的博客，为统计功能引入两套需要独立备份、
独立升级、独立监控的数据库，收益（多几个图表）远小于成本。

---

## 二、与项目约束的冲突

| 约束 | 来源 | Plausible CE | 判定 |
|---|---|---|---|
| 无外部数据库、无 ORM | `docs/SPEC.md` 开篇 | 需要 PostgreSQL + ClickHouse | ❌ **直接冲突** |
| 客户端 JS < 30KB gzip | `docs/SPEC.md:120` | 脚本约 1KB gzip | ✅ 不冲突 |
| 零客户端框架 | 同上 | 纯 JS 脚本，无框架 | ✅ 不冲突 |
| 静态构建 + 单机部署 | `docs/DEPLOY.md` | 可单机，但需 Docker Compose 或手工装 3 个服务 | ⚠️ 有条件 |
| 不改 admin 代码 | 本次任务约束 | 纯脚本注入即可 | ✅ 不冲突 |

**唯一硬冲突是数据库。** 其余都能满足。

### 2.1 集成方式（若确定要上）

主题已有三个注入点，`BaseLayout.astro:450-457` 原样输出：

| 主题键 | 输出形式 | 适用 |
|---|---|---|
| `external_js_head` | `<script src="...">` | Plausible 官方推荐的写法 |
| `inline_js_head` | 内联 `<script>` | 需要自定义初始化时 |
| `head_extra_html` | 任意 HTML | 需要额外属性/多标签时 |

Plausible 标准片段：

```html
<script defer data-domain="blog.example.com"
        src="https://plausible.io/js/script.js"></script>
```

**填 `external_js_head` 即可**（它只输出 `src`，正好够用；`data-domain` 需要
`head_extra_html`）。这是唯一一处需要注意的地方——`external_js_head` 带不了
自定义属性，所以实际要用 `head_extra_html` 填完整标签。

本项目**无 CSP**（已确认 `BaseLayout.astro` 与 `nginx-gcblog.conf` 都没有），
外链脚本不会被拦。

---

## 三、功能清单

### 3.1 Plausible 能给这个博客加什么

| 能力 | 支持 | 怎么用 | 现有 `views` 表 |
|---|---|---|---|
| 页面浏览量 PV | ✅ | 自动 | ✅ 已有 |
| 独立访客 UV | ✅ | 日盐哈希，24h 轮换 | ❌ 无 `visitor_hash` |
| 来源/引荐 | ✅ | 自动读 Referer | ❌ |
| 入口页 / 退出页 | ✅ | 自动 | ❌ |
| 设备类型 | ✅ | UA 解析 | ❌ |
| 浏览器 / OS | ✅ | UA 解析 | ❌ |
| 国家 / 省 / **城市** | ✅ 三级 | IP 内存查表，不落库 | ❌ |
| 自定义事件 | ✅ | `plausible('event')` | ❌ |
| 目标转化 | ✅ | 事件 + URL 匹配 | ❌ |
| 漏斗 | ✅（$39 档） | 多步事件序列 | ❌ |
| 实时在线 | ✅（约 5 秒刷新） | 看板 | ❌ |
| 外链点击 / 下载 | ✅ 自动 | 自动标记 | ❌ |
| 跳出率 / 停留时长 | ✅ | 自动 | ❌ |
| 数据导出 | ✅ CSV + Stats API | — | ✅ `/api/export` |
| 公开看板 | ✅ 分享链接 | — | ❌ |
| Bot 过滤 | ✅ IAB bot list | 默认开 | ❌ |

### 3.2 四个关键问题的具体答案

**① 能不能把数据反向喂给文章页？**

能，但**不能直接从前端调**——Plausible 的 Stats API 需要 API key，
放前端等于公开密钥。必须自建代理：

```
浏览器 → /api/stats-proxy?path=/posts/xxx → (服务端带 key) → Plausible Stats API
```

也就是说**要改 admin 代码**加一个代理端点。这与「纯注入不改代码」的前提冲突。
若只是想在管理端看数据，直接开 Plausible 面板即可，不需要代理。

**② 能不能统计「阅读完成度」（滚到 80% 算读完）？**

能，但要自己写。Plausible 没有内置的滚动深度追踪，需要：

```js
// 手写，约 30 行
let fired = false;
addEventListener('scroll', () => {
  if (fired) return;
  const pct = (scrollY + innerHeight) / document.body.scrollHeight;
  if (pct >= 0.8) {
    fired = true;
    plausible('read-complete', { props: { slug: location.pathname } });
  }
}, { passive: true });
```

这 30 行要进你的 JS 预算（当前首页 7KB gzip，再加约 0.3KB）。

**③ 能不能区分「访客」和「浏览」？**

靠**每日轮换的盐哈希**：`sha256(IP + UserAgent + 当日盐)`。
同一天同一设备访问 10 次 = 1 个 UV；第二天盐变了，同一个人算新 UV。

这是「日活」口径，不是「月活」或「唯一人」。要算 30 天去重，Plausible 不支持
（它刻意不存长期标识符，这是隐私设计的必然代价）。

**④ 能否过滤 bot？**

能。Plausible 用 IAB bot list + UA 启发式，默认开启。比 GoatCounter 强
（后者创始人明确拒绝实现 bot 过滤）。

---

## 四、三方对比

| 维度 | Plausible CE | GoatCounter | 现有 `views` 表 |
|---|---|---|---|
| 依赖 | Elixir + PG + ClickHouse | 单 Go 二进制 + SQLite | 无 |
| 内存占用 | **4–5 GB** | **约 50 MB** | 0（嵌在 admin 里） |
| 部署工时 | 半天到一天 | 1–2 小时 | 0 |
| 备份复杂度 | 2 套数据库，工具不同 | `cp` 一个文件 | 已在现有备份里 |
| UV 准确度 | 日盐哈希，24h | 日盐哈希，**8h** | 无 |
| 城市级地理 | ✅ | ❌（只有国家） | ❌ |
| 实时在线 | ✅ | ❌ | ❌ |
| Bot 过滤 | ✅ | ❌ | ❌ |
| 自定义事件 | ✅ 带属性 | ⚠️ 无属性 | ❌ |
| 漏斗 | ✅ | ❌ 明确不做 | ❌ |
| 脚本体积 | 约 1 KB gzip | 3.2 KB gzip | 0 |
| 站内展示 | 需自建代理 | 有 REST API | ✅ 已有 |
| 许可 | AGPL-3.0 | EUPL-1.2 | 自有 |

### 4.1 明确推荐

**GoatCounter 自托管**，理由：

1. 与本项目同构（SQLite），备份只是 `cp` 一个文件
2. 50MB vs 4.5GB，差 90 倍，不是优化能弥补的
3. 有 REST API，可以自建「今日 N 人访问」而不用装额外代理层
4. 3.2KB 脚本，符合 30KB 预算

**什么情况下选 Plausible**：

- 必须要**城市级**来源数据（GoatCounter 只有国家级）
- 必须要**实时在线人数**
- 必须要**转化漏斗**
- 且愿意为它加 4GB 内存 + 接受两套数据库的运维

按当前规模（47 篇文章、views 累计 50 次），**这三个「必须」目前都不成立**。

---

## 五、Cloud 版成本

查证日期 2026-12-10，来源 <https://plausible.io/#pricing>。

| 档位 | 价格 | PV / 月 | 站点数 | 关键限制 |
|---|---|---|---|---|
| Starter | $9/月 | 10k | 1 | 无漏斗 |
| Starter | $19/月 | 100k | 1 | 无漏斗 |
| Business | $39/月 | 100k | 10 | 含漏斗、自定义属性 |
| Business | $69/月 | 1M | 10 | 同上 |

年付约省 2 个月。有 30 天免费试用。

**自托管 vs Cloud 的临界点**：

```
Cloud $9/月 = $108/年
CE 自托管  = 0 授权费 + 4GB 内存的服务器成本
```

一台 4GB VPS 约 $12–20/月，已超过 Cloud 的 $9。**除非你已经有富余内存，
否则 Cloud 反而更便宜。**

### 5.1 数据主权

Cloud 版数据在 Plausible 的服务器（欧盟 Hetzner）。对本项目而言这不是
敏感问题（只有访问统计），但意味着：导出能力受限于其 API，账户停用即失联。

---

## 六、推荐方案与前置条件

### 推荐：不上 Plausible，先上 GoatCounter

见 `docs/analytics.md` 第四节，已有可执行部署步骤。

### 前置条件（无论选哪个，都该先修现有实现）

| # | 事项 | 说明 |
|---|---|---|
| 1 | `views` 表加 `visitor_hash` | 唯一键改 `(post_id, day, visitor_hash)` |
| 2 | `postView()` 校验 Referer 同站 | 挡住 `curl` 刷量 |
| 3 | 上报成功后更新 `[data-view-count]` | 现在数字要重新 build 才变，点赞却实时 |

第 3 条成本最低（改一行），体验提升最明显。

### 如果仍要上 Plausible

最小路径是 **Cloud 版**，因为：

- 免运维（CE 的 4GB + ClickHouse 对这个项目是负担）
- $9/月 低于自托管所需 VPS 成本
- 注入方式同样是 `head_extra_html` 填一行

---

## 七、参考链接

- Plausible 功能页 <https://plausible.io/features>（查证 2026-12-10）
- Plausible 定价 <https://plausible.io/#pricing>（查证 2026-12-10）
- Plausible CE 仓库 <https://github.com/plausible/analytics>
- Plausible 自托管文档 <https://github.com/plausible/analytics/blob/master/README.md>
- GoatCounter 源码 <https://github.com/arp242/goatcounter>
- GoatCounter JSON 导出格式 <https://www.goatcounter.com/help/export-json>
- 三方对比数据 <https://analytics-alternatives.com/compare/goatcounter-vs-plausible>

> 说明：`4–5 GB 内存`、`Elixir + PG + ClickHouse` 来自上列对比页与 Plausible 官方
> 仓库的部署说明；未在本机实测 CE。若要做最终决策前的确认，应在目标服务器上
> 用 `docker compose up` 跑一次并测实际 RSS。
