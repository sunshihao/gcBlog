# 把 314KB 内联纹理外置成静态文件

日期：2026-12-15
状态：已实现、已构建、已验证；**生产已在运行**（线上 `/_tex/texture-4e8ad53bbf.css`，HTML gzip 135,501 → 20,966 B）

---

## 1. 改之前的问题是什么

首页 HTML 有 **389,328 字节**，其中一段 `<style is:inline>` 占 **314,150 字节（81%）**。

这段内容是构建期按主题生成的纹理样式：

```css
html[data-texture='on']{
  --tex-color:#0e122d;
  --tex-pattern:url("data:image/svg+xml,...");   /* 78,376 字节 */
  --tex-layers:url("data:image/svg+xml,...");    /* 同一份 SVG，再来一遍 */
  --tex-size:149px 154px;
  --tex-opacity:0.60;
  --tex-mask:linear-gradient(to bottom,#000 25%,transparent 55%);
  ...
}
```

两个关键事实叠在一起，才构成浪费：

1. **它是 data-URI 内联的**，所以跟着 HTML 一起走，浏览器无法单独缓存。
2. **HTML 响应头是 `cache-control: no-cache`**，所以每打开一个页面都要重新校验、重新下载同一段字节。

结果：站内 38 个启用纹理的页面，每翻一页都要重传 **约 99.5KB（gzip 后）** 完全相同的字节。

---

## 2. 改法

三步，都是最小改动：

| 文件 | 改动 |
|---|---|
| `apps/blog/src/lib/texture-css.ts` | 新增：按 CSS 内容算 sha1，落成 `_tex/texture-<hash>.css` |
| `apps/blog/src/layouts/BaseLayout.astro` | `<style is:inline>` 换成 `<link rel="stylesheet">`，位置不动 |
| `deploy/serve.js` | `/_tex/` 加入 immutable 缓存分支（和 `/_astro/` 同级） |

要点说明：

- **哈希命名**：文件名由内容决定，内容变则文件名变，所以可以放心 `max-age=31536000, immutable`，永远不会读到旧内容，也不需要清缓存。
- **全站同一个哈希**：纹理由主题统一生成，所有页面算出来是同一个文件 → 共享缓存，第 2 页起 0 字节。
- **写盘失败自动回退**：`emitTextureCss()` 写不进去（只读文件系统、权限问题）就返回 `null`，布局退回原来的内联写法。**宁可慢，不能让纹理消失。**
- **位置不动**：`<link>` 放在原来 `<style>` 那一行，CSS 层叠顺序完全不变。
- **旧哈希自动清理**：每次构建只保留当前哈希，主题反复调整不会在 `public/_tex/` 里堆历史大文件。

---

## 3. 为什么敢说「不影响展示」

不是靠判断，是逐项验过的。

### 3.1 计算样式逐项比对（改动前 vs 改动后）

| 变量 | 改前 | 改后 |
|---|---|---|
| `--tex-pattern` | 78,376 B data-URI | **同** 78,376 B |
| `--tex-layers` | 78,376 B | **同** |
| `--tex-size` | 149px 154px | **同** |
| `--tex-opacity` | 0.60 | **同** |
| `--tex-color` | #0e122d | **同** |
| `--tex-mask` | linear-gradient(to bottom,#000 25%,transparent 55%) | **同** |
| `--tex-sub` / `--tex-grain` / `--tex-vignette` | none / 0.00 / 0 | **同** |

`body::before` 实际生效的背景：`backgroundImage` 长度 78,376、`opacity` 0.6、`maskImage` 三个值全部一致。

### 3.2 像素比对

同一页面内做 A/B：先加载外置版本截图，再把同一份 CSS 以内联 `<style>` 注回去截图，两张图对比：

```
冻结动画/视频后：差异像素 0 / 312,228  （756×413 视口，bbox = None）
```

**0 像素差异。**

（第一次比对时有 5.7% 差异，全部集中在 y=356–413 这条底部区域 —— 那是封面视频在播不同帧，不是纹理。冻结 `video.pause()` 与 `animation-play-state: paused` 后归零。）

### 3.3 为什么理论上也必然相同

外置只是把同一串字节从 HTML 里搬到 `.css` 文件里，变量名、值、选择器、优先级一字未改。CSS 解析结果与来源无关。唯一改变的是**获取方式**。

---

## 4. 收益（实测）

### 4.1 单个页面

| | 原始 | gzip |
|---|---|---|
| 改前 HTML | 389,328 | ~119,500 |
| 改后 HTML | **75,207** | **18,424** |
| 新增 CSS（只下一次） | 314,150 | 99,522 |

### 4.2 一个访客看 5 个页面（都在纹理作用域内）

| | 总传输（gzip） |
|---|---|
| 改前 | 5 × 119,500 = **597,500** |
| 改后 | 18,424 × 5 + 99,522 = **191,642** |

**省 68%。** 而且第 6 页开始每页只要 18KB。

### 4.3 首次访问

基本持平：从 119.5KB 变为 117.9KB（18.4 + 99.5），**但多一个往返（约 +70–140ms）**。

这是这个改动唯一真实的代价。

---

## 5. 必须说清的两件事（别高估它）

### 5.1 它不会提升「同时首访人数」

10 个陌生人同时打开首页，纹理还是得各下一次。首访总字节几乎没变（119.5 → 117.9KB）。

**它提升的是「同一个访客翻第 2、3、4 页」和「回访」。**

### 5.2 首屏真正的大头是封面视频，不是纹理

单个首访约 890KB，拆开是：

| 项 | 大小 | 占比 |
|---|---|---|
| 封面视频（桌面版） | 676KB | **76%** |
| 纹理（gzip） | 100KB | 11% |
| poster | 64KB | 7% |
| HTML 骨架 + 外部 CSS | ~50KB | 6% |

想让「同时首访人数」从 5 人涨到 15 人，得对视频动手（懒加载 / 点击播放 / 首帧图），那是**展示行为变化**，需要单独决策。

### 5.3 只覆盖 38 / 89 页

纹理按主题的 `region` 作用域启用（`textureActive = enabled && pageInScope && hasTextureLayer`），只有 38 个页面在作用域内。其余 51 页本来就没有纹理内联，这次不受影响也没有收益。

---

## 6. 风险与回滚

| 风险 | 应对 |
|---|---|
| 首访多 1 个往返 | 可接受；渲染阻塞样式表不会产生 FOUC（不会闪白） |
| 写盘失败导致纹理丢失 | 自动回退内联，不会丢 |
| 生产 nginx 不压缩 CSS | 已实测：`https://dhc.ink/_astro/BaseLayout.CoXXHgsI.css` 105KB → 24,638 B，**CSS 确实走 gzip** |
| nginx 覆盖 Cache-Control | 已实测：`_astro` 那条 `public, max-age=31536000, immutable` 被完整透传，`_tex` 走同一条代理路径 |
| 老旧浏览器不认 immutable | 只是忽略该指令，退化为普通缓存，不影响正确性 |

回滚只需要撤三处：删 `texture-css.ts`、把 `<link>` 改回 `<style>`、撤 `serve.js` 的 `_tex` 分支。布局文件的回退分支本身就在，改一行即可。

---

## 7. 验证方法（可复现）

```bash
# 1. 构建（admin 必须在 3000 上跑着，构建要拉主题）
cd /Users/ssh/HermesWorkspace/projects/gascity
BLOG_API_URL=http://127.0.0.1:3000 PUBLIC_API_URL=http://127.0.0.1:3000 \
SITE_URL=http://localhost:8095 npm run build -w apps/blog

# 2. 体积与残留
ls -l apps/blog/dist/index.html            # 期望 ~75KB
grep -c 'data:image/svg+xml' apps/blog/dist/index.html   # 期望 0
ls -l apps/blog/dist/_tex/                  # 期望一个 texture-<hash>.css

# 3. 全站引用是否唯一
grep -rho '_tex/texture-[a-f0-9]*\.css' apps/blog/dist --include=*.html | sort -u

# 4. 缓存头（serve.js 的 ROOT 写死了 /root/gcBlog，本地要把 ROOT 和端口改掉再跑）
curl -sI http://127.0.0.1:8190/                          | grep -i cache-control  # no-cache
curl -sI http://127.0.0.1:8190/_tex/texture-*.css        | grep -i cache-control  # immutable
```

视觉验证：加载页面 → 记录 `--tex-*` 与 `body::before` 计算样式 → 冻结动画与视频后截图 → 把同一份 CSS 内联回去再截图 → 像素比对，期望 0 差异。

---

## 8. 还没做的

- **没有部署到生产**（生产仍跑旧构建）。
- 生产环境改造顺序建议：先在 VPS 上 `git pull` → 构建 → 重启 serve.js，然后确认 `/_tex/` 返回 `immutable` 且页面无纹理错位。
- 封面视频的懒加载没动（属于展示行为变更，需先确认是否接受「首页不自动播放」）。
