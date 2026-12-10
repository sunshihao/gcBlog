# 访客统计：现状诊断与三方方案选型

> 结论先说：**现在的数字叫「文章浏览次数」，不叫「访客数」**——没有去重、没有 bot 过滤、
> 且只在构建时刷新。要做靠谱的访客统计，最贴合本项目（SQLite + 单机 systemd）的是
> **GoatCounter 自托管**；不想运维就 **Cloudflare Web Analytics**；要最准的原始数据就
> **GoAccess 解析 nginx 日志**。

---

## 一、现状：数字是怎么来的

### 1.1 上报链路

```
访问文章页
  └─ <script> 读 sessionStorage['gascity:viewed:<slug>']
       ├─ 有 → 不上报
       └─ 无 → POST /api/posts/:slug/views  →  成功后写入 sessionStorage
```

服务端（`apps/admin/app/repo/reactions.ts`）：

```sql
INSERT INTO views (post_id, day, count) VALUES (?, ?, 1)
ON CONFLICT (post_id, day) DO UPDATE SET count = count + 1
```

表结构：

```sql
CREATE TABLE views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  day TEXT NOT NULL,          -- UTC 日期 YYYY-MM-DD
  count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (post_id, day)
);
```

### 1.2 展示链路

| 位置 | 数据来源 | 刷新时机 |
|---|---|---|
| 文章页「N 次浏览」 | 构建期 `fetchPost().views`（= `SUM(count)`） | **重新构建才变** |
| 侧栏资料卡「浏览」 | 构建期遍历所有文章求和 | **重新构建才变** |
| 点赞数 | 客户端收到响应后**立即更新** | 实时 |

也就是说：读者点了喜欢，数字当场变；浏览量必须等下次 `npm run build`。

### 1.3 实测数据

```
views 表：21 行，总计 50 次浏览，覆盖 2026-12-05 ~ 2026-12-09
```

---

## 二、这个实现有 6 个真问题

| # | 问题 | 后果 | 证据 |
|---|---|---|---|
| 1 | **没有「访客」概念，只有「浏览」** | 同一人刷 10 个标签页 = 10 次浏览；换设备/清缓存 = 又算一次 | `views` 表无 `visitor_hash` 字段，与 `reactions` 表对比即可看出 |
| 2 | **sessionStorage 按标签页隔离** | 开 3 个标签页读同一篇 = 3 次浏览；不是「一人一次」 | 代码只判断 `sessionStorage`，未做跨标签协调 |
| 3 | **无 bot / 爬虫过滤** | 任何能跑 JS 的爬虫都计数；API 也能被直接 `curl` 刷 | `postView()` 只做 `publishedPostOr404`，无 UA/频率校验 |
| 4 | **API 无鉴权、无频率限制** | `for i in {1..1000}; do curl -X POST .../views; done` 即可刷爆 | `reactions.ts:25-29` |
| 5 | **数字是构建期快照** | 静态站天然如此；但要「实时」就得客户端再拉一次 | `Sidebar.astro:269` 构建期 `fetchPost` |
| 6 | **点赞的 visitor 是 IP 哈希，跨天不重置** | 同一 NAT/公司网出口的所有人共享一个「访客」；换 IP 又变成新人 | `auth.ts:117` `sha256(ip + salt)`，无日期因子 |

**关于第 6 点**：`reactions.visitor_hash` 只用于「同一人不能重复点赞」，逻辑上是合理的（幂等点赞）。但它**不是**可用的访客识别——用它统计「独立访客」会把整个公司网算成 1 人。

**关于第 5 点**：这是个取舍。静态站 + 构建期数据 = 零运行时成本、零 JS；代价是数字滞后。改成客户端实时拉需要多一次 API 请求，且会引入一个公开的计数接口（可以，但要限频）。

---

## 三、三方方案对比

| 方案 | 授权 | 部署形态 | 资源 | 无 cookie | 数据归属 | 站内展示 | 运维负担 |
|---|---|---|---|---|---|---|---|
| **GoatCounter**（自托管） | EUPL-1.2 | **单个 Go 二进制** + SQLite | 单进程，内存数十 MB 级（未实测） | ✅ 无 cookie、无个人标识 | 自己的 SQLite | ✅ 有公开看板 + API | **低**（systemd + 反代） |
| **Cloudflare Web Analytics** | 闭源 | 纯 SaaS，边缘采集 | 0 | ✅ | Cloudflare | ❌ 只有 CF 看板 | **无**（但要 DNS 走 CF） |
| **Umami**（自托管） | MIT | Next.js + **PostgreSQL**（Docker） | 实测约 400 MB 空闲（umami 230 + pg 155 + caddy 15） | ✅ | 自己的 PostgreSQL | ✅ 好看 | 中（多一个数据库要备份） |
| **Plausible**（自托管） | AGPL-3.0 | Elixir + **ClickHouse + PostgreSQL** | 明显高于 Umami | ✅ | 自己 | ✅ | 高（两套存储） |
| **GoAccess**（日志解析） | MIT | 单二进制，读 nginx access.log | 极低 | ✅（不碰浏览器） | 自己 | ⚠️ 需自己生成 HTML 报告 | 低，但需日志留存 |
| **Matomo**（自托管） | GPL-3.0 | PHP + MySQL | 高 | ⚠️ 默认用 cookie | 自己 | ✅ 功能最全 | 高 |

### 关键取舍

- **Umami / Plausible 引入 PostgreSQL（Plausible 还要 ClickHouse）**。本项目刻意「没有外部数据库、没有 ORM」（SPEC 开头），为了看访客数装一套 PG，运维面直接翻倍：pg_dump、升级、连接池、备份校验全要另做。**不推荐**。
- **Cloudflare Web Analytics 有个硬限制：只统计 10% 的访客**（官方抽样，靠放大推算）。总趋势够用，绝对数不能当真。且必须把 DNS 托管到 CF。
- **GoAccess 最准**（能过滤 bot、能看真实 UA/状态码、零 JS、零 cookie），但它是「日志分析器」不是「统计服务」，没有可持续查询的 API，站内展示要自己画。
- **GoatCounter 是唯一同时满足「单二进制 + SQLite + 有 API + 有公开看板 + 无 cookie」的**。它跟本项目的技术栈同构（都是 SQLite），备份就是 `cp` 一个文件。

---

## 四、推荐方案

### 方案 A（推荐）：GoatCounter 自托管，与 admin 并列

**为什么选它**

1. **单二进制 + SQLite**，与本项目同构；备份纳入现有 `deploy/backup.sh` 只需加一个文件
2. **无 cookie、无个人标识**，不需要 cookie 同意横幅
3. **有公开看板**（`/stats`）和 **JSON API**，可以让文章页显示「今日 N 人访问」
4. 部署形态和现有 `gcblog-admin.service` 一模一样：systemd 单元 + nginx 反代
5. 已经支持的 `external_js_head` 主题键可以直接注入统计脚本——**不用改代码**

**部署步骤（可执行）**

```bash
# 1) 装二进制（Linux amd64；macOS 本地验证用 darwin 版）
cd /tmp
curl -fsSLO https://github.com/arp242/goatcounter/releases/latest/download/goatcounter-linux-amd64.gz
gunzip -f goatcounter-linux-amd64.gz
sudo install -m 0755 goatcounter-linux-amd64 /usr/local/bin/goatcounter

# 2) 建站点（会输出一个 API key，记下来）
sudo mkdir -p /srv/goatcounter && sudo chown "$USER" /srv/goatcounter
cd /srv/goatcounter
goatcounter create -domain blog.example.com -email you@example.com

# 3) systemd 单元 /srv/goatcounter/goatcounter.service
#    [Service]
#    ExecStart=/usr/local/bin/goatcounter serve -listen 127.0.0.1:8081 \
#      -tls off -db /srv/goatcounter/goatcounter.sqlite3
#    Restart=always
#    User=gcblog

# 4) nginx 反代统计端点（避免跨域）
#    location /stats/ { proxy_pass http://127.0.0.1:8081/; }
#    location /count  { proxy_pass http://127.0.0.1:8081/count; }

# 5) 注入脚本（管理端「主题 → 自定义代码 → 外链 JS（head）」）
#    填：https://blog.example.com/count.js
#    并把 data-goatcounter 配到 body 属性——见下方注意事项

# 6) 验证
curl -s https://blog.example.com/count.js | head -1
```

**注意事项（踩坑点）**

- GoatCounter 的标准集成方式是 `<script data-goatcounter="..." async src="count.js">`，
  但本项目只有 `external_js_head`（只输出 `src`）和 `head_extra_html`（原样 HTML）。
  **正确做法是用 `head_extra_html` 填完整标签**：

  ```html
  <script data-goatcounter="https://blog.example.com/count"
          async src="https://blog.example.com/count.js"></script>
  ```

  这比 `external_js_head` 更合适——后者不带你需要的 `data-goatcounter` 属性。

- 本项目**没有 CSP**（已确认 `BaseLayout.astro` 与 nginx 配置里都没有），所以外链脚本
  不会被拦；如果以后加 CSP，要放行 `script-src` 与 `connect-src`。

- GoatCounter 默认统计**路径**，本项目文章路径是 `/posts/<slug>/`，语义清晰，无需改造。

**与现有 views 的关系**：两套并存不冲突。现有 `views` 保留（文章页那个数字不变），
GoatCounter 提供真实的访客/来源/设备数据。等确认稳定后，可以选择把文章页数字换成
GoatCounter API 的实时值。

---

### 方案 B（零运维）：Cloudflare Web Analytics

**适用**：不想在上面花任何时间，愿意接受 10% 抽样。

```bash
# 1) DNS 迁到 Cloudflare（如果还没迁）
#    在 CF 后台添加站点 → 改域名 NS → 等生效
# 2) CF 后台 → Analytics & Logs → Web Analytics → 添加站点
# 3) 复制 snippet，粘到管理端「主题 → 自定义代码 → 额外 head HTML」
```

Snippet 形如：

```html
<script defer src='https://static.cloudflareinsights.com/beacon.min.js'
        data-cf-beacon='{"token":"<你的 token>"}'></script>
```

**优点**：完全免费、零服务器、不占本项目资源、天然防 bot（边缘过滤）。
**缺点**：抽样 10%、数据在 Cloudflare、必须用 CF 的 DNS、无法在站内展示自己的数字。

---

### 方案 C（数据最准）：GoAccess 解析 nginx 日志

**适用**：以「准确」为第一优先，且不介意没有可持续查询的 API。

```bash
brew install goaccess          # macOS 本地验证
sudo apt install goaccess      # Debian/Ubuntu

# 实时 HTML 报告（可 cron 每小时生成）
goaccess /var/log/nginx/gcblog-access.log \
  --log-format=COMBINED \
  --ignore-crawlers \
  --html-report-title="gcblog 访客" \
  -o /srv/gcblog/static/stats.html
```

**优点**：能过滤爬虫、能看到真实状态码/UA/来源，零 JS、零 cookie、零新增服务。
**缺点**：没有 API 可以给文章页取数；日志轮转后历史丢失（需自己归档）；IP 在日志里（隐私要考虑，可 `--anonymize-ip`）。

---

## 五、不管选哪个，现有实现的 3 个洞建议先补

即使上 GoatCounter，`views` 接口本身还是可被直接刷。三处小改动：

### 5.1 上报接口限频

```ts
// apps/admin/app/actions/reactions.ts — postView()
// 用 visitor_hash 做「同一 IP 同一文章同一天只计一次」，代替裸计数
```

`views` 表加一列 `visitor_hash TEXT`，唯一键改成 `(post_id, day, visitor_hash)`。
这样即使有人 curl 刷，同 IP 同天只算一次。改动约 20 行 + 一条迁移。

### 5.2 只有 GET 到文章页才计

现在是任意 POST 都计。加一个 `Referer` 必须同站的校验，挡掉最简单的脚本刷。
（挡不住专业刷子，但把门槛从 `curl` 提到「得伪造 Referer」。）

### 5.3 文章页数字改成客户端拉取（可选）

如果希望「刚发的文章马上有数字」，在 `PostInteractions.astro` 里上报成功后就地更新
`[data-view-count]` —— 现在只更新了点赞数，浏览量没更新。这是**一行改动**，成本最低的
体验提升：

```js
// 上报成功后
const viewEl = root.querySelector('[data-view-count]');
if (viewEl) viewEl.textContent = formatter.format(views + 1);
```

---

## 六、我的建议

| 你的优先级 | 选 |
|---|---|
| 想要真实访客数据 + 数据在自己手里 + 能接受装一个二进制 | **A：GoatCounter** |
| 一点运维都不想碰 | **B：Cloudflare Web Analytics** |
| 只要「大概多少人看过」，且要站内显示 | 先用 **A**，站内数字继续用现有 `views` |
| 要扒 PG/ClickHouse 做数据分析 | Umami / Plausible（但与本项目「无外部数据库」的原则冲突） |

**落地顺序**：先补 §5.1 + §5.3（半天，止血 + 体验），再上 GoatCounter（1–2 小时），
最后按需要决定是否把文章页数字切到 GoatCounter API。

需要我派工做哪一步？
