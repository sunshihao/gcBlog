# Halo 备份导入调研（2026-12-04 备份）

来源：`/Users/ssh/Home/时间机器/Blog/25-12-04/20261204112454-backup-pkyaicvd.zip`（59MB）
已解到：`/Users/ssh/HermesWorkspace/sandbox/halo-backup/`（只解 `extensions.data` + `workdir/attachments`，**未解 `workdir/keys`**——里面有 `halo.keystore`、`pat_id_rsa`，属于凭据，不要碰）

## 1. 包里有什么

| 内容 | 数量 | 说明 |
|---|---|---|
| `extensions.data` | 13.5MB | **真正的数据源**：Halo 资源快照，JSON 数组，每项 `{name, data}`，`data` 是 base64 后的资源 JSON |
| `workdir/attachments/upload/` | 55 个文件 | 图片（png/jpg/webp）、微信公众号二维码等 |
| `workdir/static/tools/` | 281 个文件 | 一个静态"工具箱"站点的构建产物（与我们无关） |
| `workdir/keys/` | 3 个 | **凭据，跳过** |

`extensions.data` 里的资源分布：

```
posts 50 · snapshots 211 · categories 17 · tags 19 · singlepages 3 · attachments 57 · moments 1 · comments 1
```

## 2. 内容存在哪（关键）

Halo 2 的 `Post.spec` **不含正文**，只有 `headSnapshot` / `releaseSnapshot` 两个指针；正文在 `snapshots/*` 里，且是**行级增量补丁**：

```json
[{"type":"CHANGE",
  "target":{"position":17,"lines":["旧的第17行"]},
  "source":{"position":17,"lines":["新的第17行"]}}]
```

重建算法：从快照沿 `parentSnapshotName` 回溯到根 → 反转成链 → 依序对 `lines` 数组执行 `lines[position : position+len(target.lines)] = source.lines` → `join('\n')`。
`rawType` 全部是 `HTML`（211/211），所以正文是 HTML，不是 Markdown。

实测重建结果（46 篇未删除）：
- **23 篇有像样正文**（中位 138 字，最长 74,554 字，样例《研究即闲暇的失落艺术》12,419 字）
- **23 篇内容 <50 字**（其中部分为 0）——需要在导入时逐篇判定：是"链接型短文"，还是补丁链没取到（部分快照的 `rawPatch` 不是合法 JSON，需容错解析）

## 3. 导入方案

1. **脚本**：`apps/admin/scripts/import-halo.ts`，参数 `--data <extensions.data 路径> --attachments <dir> [--dry-run]`。
2. **顺序**：
   1. `categories`（17）→ 我们的 `categories`（name/slug 同名映射，冲突则加后缀）
   2. `tags`（19）→ `tags`
   3. `attachments`（57）→ 复制进 `data/uploads/`，落 `media` 表，分组 `halo`
   4. `posts`（50，`deleted=true` 跳过）→ 重建正文 → HTML→Markdown → 写 `posts`
   5. `singlepages`（3）→ 作为页面草稿（我们的 pages 还没有表，v1 可先导入成「关于」等内容，或跳过）
3. **转换**：HTML → Markdown 用 `turndown` + `turndown-plugin-gfm`（表格/删除线），去掉空 `style=""` 属性，`<img src="/upload/x">` → `/uploads/x`（导入后文件名可能重命名，需按映射回写）。
4. **幂等**：以 `slug` 为准 upsert；`publishTime` → `published_at`；`visible=PUBLIC` → `status=published`，否则 `draft`；`spec.cover` 有值则映射 media。
5. **报告**：结束时打印 `{posts_imported, posts_skipped_empty, categories, tags, media, rewrites}` 并写 `docs/import-halo-report.md`。

## 4. 已知风险

- 23 篇短文/空文：需要在导入时把「空正文」单独列出来，不要静默丢；链接型短文保留标题+摘要+原文链接。
- HTML 里的内联样式（`style="..."`、`<span color=...>`）在转 Markdown 时会丢，结构（标题/列表/表格/代码/图片/链接）必须保留；导入后抽 5 篇人工对比。
- 附件名含中文/特殊字符（解压时已见 warning），导入前要 `sanitizeFileName` 并保留原文件名到 `original_name`。
- Halo 的 `moments`（1 条）和 `comments`（1）暂不导入（我们没有对应模型），记录在报告里。
