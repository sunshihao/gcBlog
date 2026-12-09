# 媒体库设计方案（图片 / 视频 / 文档 / 音频）

> 现状诊断 + 演进方案。目标：一个媒体库容纳图片、视频、Word/Excel/PDF、音频等，
> 同时**不破坏现有 121 张图片的数据与前台渲染**。

---

## 零、先回答你的问题：导出的图片是 base64 吗

**是。** `GET /api/export?include=media` 的 `media.files[]` 每项形如：

```json
{
  "url": "/uploads/-0P37TCuImR2Xjvan-0.png",
  "name": "-0P37TCuImR2Xjvan-0.png",
  "mime": "image/png",
  "bytes": 1061,
  "base64": "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAMAAAAo…"
}
```

121 个文件 → 28.8MB JSON（base64 比原始二进制大约 +33%）。

**这个设计只适合"备份/迁移"，不适合当媒体存储格式。** 理由：

| 问题 | 说明 |
|---|---|
| 体积膨胀 | base64 +33%，1GB 视频库导出就是 1.4GB JSON，浏览器会崩 |
| 无法流式 | 整个 JSON 必须在内存里拼完 |
| 无 Range 请求 | 视频不能拖进度条（需要 HTTP `Range` 支持，静态文件才能给） |
| 无法 CDN | 文件在 JSON 里，CDN 无从下手 |
| 无缩略图 | 视频首帧、PDF 首页预览都做不了 |

所以：**磁盘上是原始二进制文件，base64 只出现在导出快照里。**

---

## 一、现状诊断

### 1.1 数据库（`media` 表）

```sql
CREATE TABLE media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT UNIQUE NOT NULL,          -- /uploads/xxx.png
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,                     -- 只有图片有
  height INTEGER,
  sha256 TEXT,                       -- 去重用
  group_slug TEXT NOT NULL,
  caption TEXT, alt TEXT,
  created_at TEXT NOT NULL
);
```

### 1.2 硬编码的"只有图片"假设（5 处）

| 位置 | 现状 | 影响 |
|---|---|---|
| `ALLOWED_IMAGE_EXTS` | 只允许 `png/jpg/jpeg/webp/gif/ico/svg` | 传 mp4/pdf/docx 直接 400 |
| `mediaUrlForName` | 按图片扩展名推断 mime | 非图片拿不到 mime |
| `media` 表 `width/height` | 只有图片有像素概念 | 视频/PDF 需要时长/页数，字段缺失 |
| 上传大小上限 | 硬编码 5MB | 视频基本传不上去 |
| 前台 `mediaUrl()` | 假定是 `<img src>` | 视频要 `<video>`，文档要下载链接 |

### 1.3 现有数据

```
image/jpeg  18
image/png   98
image/webp   3
image/x-icon 2
────────────────
共 121 个（全图片）
```

迁移成本最低的窗口就是现在——还没混入非图片数据。

---

## 二、目标能力

| 类型 | 扩展名 | 前台展示 | 上传上限 |
|---|---|---|---|
| 图片 | png jpg jpeg webp gif avif svg ico | `<img>` / 封面 | 10 MB |
| 视频 | mp4 webm mov m4v | `<video controls preload=metadata>` + 首帧封面 | 200 MB |
| 音频 | mp3 m4a ogg wav flac | `<audio controls>` | 50 MB |
| 文档 | pdf doc docx xls xlsx ppt pptx md txt csv | 卡片 + 下载（PDF 内嵌预览） | 50 MB |
| 压缩包 | zip | 下载链接 | 100 MB |
| 字体 | woff2 woff ttf otf | 下载链接 | 10 MB |

---

## 三、数据模型演进

### 3.1 `media` 表加列（迁移 0009）

```sql
ALTER TABLE media ADD COLUMN kind   TEXT NOT NULL DEFAULT 'image';
  -- image | video | audio | document | archive | font | other
ALTER TABLE media ADD COLUMN duration_ms INTEGER;   -- 音视频时长
ALTER TABLE media ADD COLUMN page_count INTEGER;    -- PDF/文档页数
ALTER TABLE media ADD COLUMN poster_url TEXT;       -- 视频首帧 / 文档封面
ALTER TABLE media ADD COLUMN checksum_algo TEXT DEFAULT 'sha256';
ALTER TABLE media ADD COLUMN storage     TEXT NOT NULL DEFAULT 'local';
  -- local | s3 | oss（为将来对象存储留位）
ALTER TABLE media ADD COLUMN storage_key TEXT;      -- 对象存储的 key，local 时为 NULL
ALTER TABLE media ADD COLUMN visibility  TEXT NOT NULL DEFAULT 'public';
  -- public | private（私有需签名 URL）

CREATE INDEX idx_media_kind ON media (kind, created_at DESC);
```

迁移时 `UPDATE media SET kind = 'image' WHERE mime LIKE 'image/%'`（全是图片，一次搞定）。

**为什么用 kind 而不是只看 mime**：列表要按类型筛选、前台要按类型选渲染器，`kind` 是稳定枚举，比每次 `mime.split('/')[0]` 更可靠（docx 的 mime 是 `application/vnd.openxmlformats-…`，没法靠前缀分）。

### 3.2 目录布局（避免单目录 10 万个文件）

```
apps/admin/data/media/
├── 2026/12/                      ← 按年月分片
│   ├── 0P37TCuImR2Xjvan.png
│   └── a1b2c3d4.mp4
└── posters/
    └── a1b2c3d4.jpg              ← 视频首帧/文档封面
```

数据库 `url` 仍是 `/uploads/…`（对外友好），服务端把 `/uploads/2026/12/xxx` 映射到磁盘路径。
**兼容**：现有 121 个文件平铺在 `uploads/` 根下，读取逻辑先查分片目录、再回落根目录，不需要搬文件。

### 3.3 为什么要 sha256 去重（已经在用）

`idx_media_sha256` 已存在。上传时先算 hash，命中则直接复用已有 URL（前端提示"已存在同名内容"）。视频 200MB 重复上传时这一步能省下大量磁盘。

---

## 四、上传链路

```
浏览器 --POST /api/media--> admin
                            ├─ 流式写入临时文件（不整段进内存）
                            ├─ 算 sha256（边写边算）
                            ├─ 探测元数据
                            │   ├─ 图片：宽高（现有 imageSize）
                            │   ├─ 视频：ffprobe 或 <video> 元数据（见 §六）
                            │   ├─ 音频：时长（ffprobe）
                            │   └─ PDF：页数
                            ├─ 视频/PDF：抽首帧/首页 → posters/
                            └─ 入库 + 移动到分片目录
```

**关键约束**：*不要*把整个文件读进 `Buffer`。现在是 `await request.arrayBuffer()`（5MB 上限时无所谓，200MB 视频会直接 OOM）。改成 `ReadableStream` + `fs.createWriteStream`。

---

## 五、前台渲染

### 5.1 统一的媒体渲染组件

```astro
<!-- components/MediaEmbed.astro -->
<MediaEmbed url={...} kind="video" poster={...} caption={...} />
```

按 `kind` 分支：

| kind | 输出 |
|---|---|
| `image` | 现有 `<figure><img>` + 灯箱 |
| `video` | `<video controls preload="metadata" poster=…>` + 下载链接 |
| `audio` | `<audio controls>` + 标题 |
| `document` | 卡片：图标 + 文件名 + 大小 + 「下载」；PDF 额外给「在线预览」 |
| 其它 | 下载链接 |

### 5.2 Markdown 里怎么引用

沿用图片语法，靠扩展名推断类型：

```md
![](/uploads/2026/12/demo.mp4)        → 视频播放器
![](/uploads/2026/12/report.pdf)      → PDF 预览卡片
[下载报价单](/uploads/2026/12/quote.xlsx)  → 普通链接（保持现状）
```

**为什么复用 `![]()`**：写作者不需要记新语法；现有文章的图片引用不受影响。

### 5.3 性能

- 图片：`loading="lazy"` + `width/height` 占位（已有）
- 视频：`preload="metadata"`，**不自动播放**
- 文档：不预加载，点开才请求
- 大图/视频封面：走 `?w=800` 之类的简单缩放（可用 `sharp`，或在构建期预生成多档）

---

## 六、技术依赖取舍

| 需求 | 方案 A（零依赖） | 方案 B（加依赖） | 建议 |
|---|---|---|---|
| 视频时长/首帧 | 浏览器 `<video>` 读 `duration`，canvas 截帧 | `ffprobe` / `ffmpeg` | **A**：上传时前端读时长与首帧一起提交；服务端只存值。省一个 60MB 的 ffmpeg 依赖 |
| 图片缩放 | CSS `max-width` | `sharp` | 先 A；等真要 CDN 化再上 `sharp` 预生成 |
| PDF 页数 | 前端 pdf.js 读 | `pdf-lib` | 前端读，同上 |
| 大文件上传 | 单请求 | 分片上传 | 先单请求（≤200MB），超过再加分片 |

**结论**：一期零新增服务端依赖，元数据由前端探测后随表单提交，服务端只做校验与存储。

---

## 七、导出/导入怎么调整

### 7.1 现状的问题

28MB JSON（121 张图）。加入视频后：一个 200MB 视频 → 270MB base64 → **JSON 方案不可用**。

### 7.2 新方案：JSON 清单 + 可选归档

```
导出
├── manifest.json          元数据（media、posts、theme…，不含文件本体）
└── files/                 可选，真实文件（tar.gz 打包）
    ├── 2026/12/xxx.png
    └── 2026/12/demo.mp4
```

三种模式（UI 里三选一）：

| 模式 | 产物 | 适用 |
|---|---|---|
| **纯清单**（默认） | `manifest.json`（~1MB） | 换库/换机，文件用 rsync 同步 |
| **清单 + 小文件** | `manifest.json` + base64 内联（仅 ≤2MB 的文件，如图片） | 现在的行为，适合纯图片站 |
| **完整归档** | `backup-2026-12-09.tar.gz`（清单 + 全部文件） | 真正的一键迁移 |

**大文件（>20MB）一律不进 base64**，只在清单里记 `url + sha256 + storage_key`，靠 files/ 或 rsync 补齐。

### 7.3 导入

导入时按 `kind` 决定写盘位置，并对每个文件校验 `sha256`——与数据库记录不符则报警（而非静默覆盖）。这对"备份被篡改/损坏"是个便宜的保险。

---

## 八、实施分期

### 一期（建议先做，1–2 天）
1. 迁移 0009：`kind` / `duration_ms` / `page_count` / `poster_url` / `storage` / `visibility`
2. 扩展名白名单按类型分组，上传上限按类型区分（图片 10MB / 视频 200MB / 文档 50MB）
3. 上传改流式写入（不再 `arrayBuffer()`）
4. 媒体库 UI：类型筛选（全部/图片/视频/文档/音频）、按类型显示占位图标、视频显示时长、文档显示大小
5. 前台 `MediaEmbed` 组件，Markdown 按扩展名推断类型

### 二期（可选）
6. 视频首帧 + 文档封面（前端探测后提交）
7. 目录分片（`2026/12/`）——现有文件不搬，读取双路回落
8. 导出三种模式（纯清单 / 清单+小文件 / 完整归档）

### 三期（按需）
9. 对象存储（`storage=s3`）+ 签名 URL
10. 图片多档缩放、CDN
11. 分片上传（断点续传）

---

## 九、验收清单

- [ ] 上传 mp4 → 媒体库显示时长与首帧，前台文章页能播放，拖进度条正常（Range 请求 206）
- [ ] 上传 xlsx → 媒体库显示文件大小，文章页显示下载卡片
- [ ] 上传 pdf → 文章页可在线预览（或至少下载）
- [ ] 现有 121 张图片：前台、封面、灯箱全部不受影响
- [ ] 上传 150MB 视频时服务端内存峰值 < 100MB（流式写入生效）
- [ ] 导出的纯清单模式 < 2MB；完整归档模式能还原所有类型
- [ ] 媒体库 1000 条时列表翻页 < 300ms（需要 `kind` 索引）

---

## 十、需要你拍板的三个点

1. **视频元数据由谁探测**：前端读（零依赖，但浏览器兼容性有坑）vs 服务端上 ffmpeg（稳，多 60MB 依赖）。我倾向前端，失败就留空。
2. **大文件上限**：视频 200MB 够不够？还是需要 1GB（那必须分片上传）。
3. **是否需要私有文件**（`visibility=private`，比如内部报价单不能公开访问）——影响是否需要签名 URL。
