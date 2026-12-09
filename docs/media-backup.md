# 图片与附件备份方案

> 参照 `图片及附件备份说明.md`（Halo 2.x 备份解析，57 个附件）的三层模型，结合本项目的
> SQLite + 本地磁盘架构，给出可执行的备份与恢复方案。文中的数字均为对本项目**实测**结果。

---

## 一、先看结论：我们的现状比 Halo 备份更强，但有 3 个洞

| 维度 | Halo 备份 | 本项目现状 | 评价 |
|---|---|---|---|
| 实体文件位置 | `workdir/attachments/upload/` 扁平 57 个 | `apps/admin/data/uploads/` 扁平 124 个 | 同级 |
| 元数据 | `extensions.data` 里的 Attachment 记录 | `media` 表 121 条 | **更简单**（关系库 vs base64 JSON） |
| 正文引用 | HTML 里 `/upload/xxx` | Markdown 里 `/uploads/xxx` | 同级 |
| 完整性校验 | **无校验和**，只能比 size | **121/121 有 sha256** | ✅ **我们更强** |
| 缩略图 | 不落盘，`?width=` 实时生成 | 未实现 | ❌ 我们缺 |
| 孤儿文件检测 | 报告里做了核对（0 个） | **未做，实测 3 个** | ❌ 我们缺 |
| 视频/字体支持 | 有（2 个 mp4 + 1 个 woff2） | **可拷贝进来但不在白名单** | ❌ 我们缺 |

### 实测核对结果（刚跑）

```
记录 121 条 / 磁盘 124 个
缺失文件（URL 解码后）: 0        ✅
大小不符: 0                      ✅
sha256 覆盖: 121/121             ✅
孤儿文件（磁盘有、记录无）: 3    ❌
  ├── new2.mp4
  ├── new3.mp4
  └── PingFangSC-Regular.woff2
```

这 3 个孤儿正是从 Halo 备份里 **手动拷进来但没走导入流程** 的文件（Halo 那份里有 2 个 mp4 + 1 个 woff2，数量完全对上）。它们不会在前台显示，但占磁盘、且导出时不含——**迁移时必丢**。

---

## 二、三层模型照搬，但每层都升级

### 第①层：实体文件

| 项 | Halo | 本项目 | 我们的规则 |
|---|---|---|---|
| 目录 | `upload/` 扁平 | `uploads/` 扁平 | **保持扁平**，但预留 `2026/12/` 分片（读取双路回落） |
| 命名 | 原样保留，不可改 | `image-XXXX.png` / 原名 | **同 Halo**：URL 即身份，禁止重命名 |
| 中文文件名 | 存在（`扫码_...png`），元数据用 URL 编码 | 存在同名文件 | 数据库 `url` 存 URL 编码，磁盘存原文，**比较前必须 decode** |
| 附加物 | 无 | 无 | 增加 `posters/`（视频首帧、PDF 封面），**可重建，不进必备备份** |

**关于中文文件名**：实测 DB 里存的是 `%E6%89%AB%E7%A0%81_...png`，磁盘是 `扫码_...png`。任何核对脚本必须 `unquote()` 后再比对——我第一次核对误报"缺失 1 个"就是这个原因。这条要写进核对脚本。

### 第②层：元数据

Halo 用 base64 编码的 JSON 资源；我们用 SQLite 表。**我们的优势**：可以直接 `SELECT` 出可读清单，不需要解码。

补充字段（对应媒体设计方案的迁移 0009）：

```sql
ALTER TABLE media ADD COLUMN kind TEXT NOT NULL DEFAULT 'image';   -- image/video/audio/document/font/other
ALTER TABLE media ADD COLUMN duration_ms INTEGER;   -- 视频/音频
ALTER TABLE media ADD COLUMN page_count INTEGER;    -- PDF
ALTER TABLE media ADD COLUMN poster_url TEXT;       -- 首帧/封面
ALTER TABLE media ADD COLUMN origin TEXT;           -- halo-import / upload / recovered
```

`origin` 是新增的关键字段：能区分「正常上传」「Halo 导入」和「从备份恢复」，排查孤儿文件时有据可查。

### 第③层：引用

| 项 | 规则 |
|---|---|
| 文章正文 | Markdown `![](/uploads/xxx)`，**只认路径** |
| 站点配置 | `theme_config` 里的 `logo`、`favicon`、`hero_image`、`donate_wechat`、`author_avatar` 等 |
| 文章封面 | `posts.cover_url` |
| 校验方式 | 导出时把所有 `/uploads/...` 引用抓出来，与 `media` 表比对，**输出「被引用但无文件」和「有文件但无引用」两张清单** |

这是 Halo 报告里做得最好的一节（"59 个引用路径 / 57 个有文件 / 2 个外站"），我们直接照抄这个检查维度。

---

## 三、备份方案：三档可选

### 档位 1：纯清单（默认，< 2MB）

```bash
bash scripts/backup-all.sh              # 已实现
```

产物：
```
backups/backup-20261209-1701/
├── blog.db                 1.0M   含 media 表 121 条
├── uploads/                 34M   124 个文件（含孤儿）
├── theme.json               16K   138 键
├── export.json             728K   46 篇文章全文
├── media.json              12K    元数据清单
├── categories.json / tags.json / settings.json / guestbook.json
└── MANIFEST.md             清单 + 恢复命令
```

**适合**：本机定期快照、同机器恢复。

### 档位 2：清单 + 小文件 base64（现在管理端的行为，28MB）

```
GET /api/export?include=media   → 121 个文件 base64 内联
```

**适合**：纯图片站（当前就是）。**不适合**加入视频后（1 个 200MB 视频 → 270MB JSON）。

### 档位 3：完整归档（补齐视频/文档后必须用）

```bash
bash scripts/backup-archive.sh     # 待实现
# → backups/blog-full-20261209.tar.gz
#    ├── manifest.json     元数据（不含文件本体）
#    └── files/2026/12/…    真实文件
```

**规则**：
- 单文件 > 20MB **永不进 base64**，只记 `url + sha256 + bytes`
- 打包前先跑完整性核对（见 §五），有任何 `缺失/大小不符` 直接中止
- 解包导入时逐文件校验 sha256，不符则报警（不静默覆盖）

---

## 四、恢复流程（照 Halo 那份的思路，但更严）

### 4.1 全量恢复

```bash
# 1) 停服务
# 2) 还原库（保留 media 表 121 条记录）
cp backups/<ts>/blog.db apps/admin/data/blog.db
rm -f apps/admin/data/blog.db-wal apps/admin/data/blog.db-shm

# 3) 还原文件（必须保持文件名不变，URL 即身份）
rsync -a backups/<ts>/uploads/ apps/admin/data/uploads/

# 4) 权限修正（教训：历史文件有 444 只读，导入会 EACCES）
find apps/admin/data/uploads -type f ! -perm -u+w -exec chmod u+w {} +

# 5) 校验（见 §五脚本）
# 6) 起服务，抽查 3 篇含图文章 + 媒体库
```

### 4.2 只恢复图片（文章已在）

```bash
rsync -a backups/<ts>/uploads/ apps/admin/data/uploads/
# media 表已存在记录 → 文件回来即可访问，无需重新登记
```

### 4.3 从 Halo 备份再导入

```bash
npm run import-halo -w apps/admin -- --data /path/extensions.data
```
**已知问题**：这条路径会把 `/upload/` 归一到 `/uploads/`（已修），但**不会**收录 mp4/woff2（因为白名单只有图片）。所以那 3 个孤儿文件需要手工拷贝 + 补记录，见 §六。

---

## 五、完整性核对脚本（必做）

`scripts/qa/check-media.mjs`，产物 `artifacts/media-report.md`：

| 检查项 | 通过标准 |
|---|---|
| media 记录数 vs 磁盘文件数 | 应相等（允许多 0 个孤儿） |
| 每条记录的文件存在（**URL 解码后比**） | 缺失 = 0 |
| `size` 与实际字节数 | 全部一致 |
| `sha256` 与文件实际哈希 | 全部一致 |
| 正文 `/uploads/` 引用 → 有对应文件 | 缺失 = 0（外链除外） |
| 有文件但无记录（孤儿） | 报告列出，人工决定删/补 |
| 有记录但从未被引用 | 报告列出（可能是上传后没用） |
| `data:image/` 内联 base64 | 应为 0（当前是 0） |

**这个脚本必须比 Halo 那份更强的一点**：Halo 只能比 size，我们能比 sha256。所以"文件被替换成另一张图但大小碰巧相同"这种情况，Halo 查不出来，我们能。

已实现的部分：`scripts/qa/check-images.mjs`（只查图片，51 张正文图）。
待扩展：覆盖全部 media 记录 + 孤儿检测 + sha256 校验。

---

## 六、3 个孤儿文件的处理（现在就能做）

| 文件 | 大小 | 判断 | 处理 |
|---|---|---|---|
| `new2.mp4` | 见下 | Halo 横幅视频 | 若前台不用 → 移入 `uploads/_unused/`；要用 → 补 media 记录 |
| `new3.mp4` | 同上 | 同上 | 同上 |
| `PingFangSC-Regular.woff2` | 5.0M | 自定义字体，Halo 主题用 | 本主题未使用 → 移入 `_unused/` 或删除 |

**建议**：先统一移到 `apps/admin/data/uploads/_unused/`（不删，留证据），并在 MANIFEST 里记一笔。等媒体设计一期做完（支持 video/font），再决定是否正式收录。

---

## 七、与媒体设计方案的关系

本方案只管**备份/恢复**，媒体设计管**存储与展示**。两者接口：

| 本方案依赖 | 来自媒体设计 |
|---|---|
| `kind` 字段 | 迁移 0009 |
| 按类型打包（视频单独归档） | 支持视频后必需 |
| `posters/` 可重建 | 视频首帧 |
| 归档模式（> 20MB 不进 base64） | 支持大文件后必需 |

**顺序建议**：先做本方案的 §五核对脚本 + §六孤儿清理（半天），再做媒体设计一期（1–2 天），最后补档位 3 完整归档。

---

## 八、立即可执行的三件事

1. **跑一次全量核对**，把 §一里那三个孤儿列进 MANIFEST 的「已知问题」
2. **清理孤儿**：移到 `uploads/_unused/`，避免下次导出体积虚高、也避免误判
3. **把核对脚本接进 `gate.sh`**，每次构建前跑，防止再出现孤儿或缺失

要不要我现在就执行这三件？
