#!/usr/bin/env node
/**
 * 媒体完整性核对（docs/media-backup.md §五）。
 *
 * 只读。检查 media 表与 uploads 目录是否一致，输出 artifacts/media-report.md。
 * 退出码：阻断级问题（缺失/大小不符/hash 不符）为 1，仅孤儿/未引用为 0。
 *
 * 检查项：
 *   1. 记录数 vs 磁盘文件数
 *   2. 每条记录的文件存在（**URL 解码后**比对——中文文件名必须 decode）
 *   3. size 与实际字节数
 *   4. sha256 与实际哈希
 *   5. 正文与主题里的 /uploads/ 引用是否都有文件
 *   6. 孤儿文件（磁盘有、记录无）
 *   7. 有记录但从未被引用
 *   8. 正文内联 base64 图片（应为 0）
 *
 * 用法：node scripts/qa/check-media.mjs [--json]
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const dbPath = path.join(root, 'apps/admin/data/blog.db')
const uploadDir = path.join(root, 'apps/admin/data/uploads')
/** 归档但保留证据的目录：不参与孤儿判定。 */
const IGNORED_DIRS = new Set(['_unused'])
const outDir = path.join(root, 'artifacts')

/** 子目录递归列出相对路径（跳过 _unused）。 */
function listFiles(dir, base = dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (base === dir && IGNORED_DIRS.has(entry.name)) continue
      out.push(...listFiles(path.join(dir, entry.name), base))
    } else if (entry.isFile()) {
      out.push(path.relative(base, path.join(dir, entry.name)))
    }
  }
  return out
}

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex')

if (!fs.existsSync(dbPath)) {
  console.error(`[media] 找不到数据库：${dbPath}`)
  process.exit(2)
}

const db = new Database(dbPath, { readonly: true })
// `kind` 由迁移 0009 引入（docs/media-design.md）；未迁移的库照样能核对。
const mediaColumns = db
  .prepare('PRAGMA table_info(media)')
  .all()
  .map((column) => column.name)
const kindSelect = mediaColumns.includes('kind') ? 'kind' : "'image' AS kind"
const rows = db
  .prepare(`SELECT url, original_name, mime, bytes, sha256, ${kindSelect} FROM media`)
  .all()
const posts = db.prepare("select slug, content_md from posts where coalesce(content_md,'') <> ''").all()
let themeRows = []
try {
  themeRows = db.prepare('SELECT key, value FROM theme_config').all()
} catch {
  themeRows = []
}
db.close()

const diskFiles = listFiles(uploadDir)
const diskSet = new Set(diskFiles)

/** DB 里的 url 是 URL 编码的，磁盘是原文——必须 decode 后比较。 */
const decodeName = (url) => {
  const raw = url.replace(/^\/uploads\//, '').split('?')[0]
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

const missing = []
const sizeMismatch = []
const hashMismatch = []
const noHash = []
const referencedNames = new Set()
const inlineBase64 = []

// ---- 记录 → 文件 ----
for (const row of rows) {
  const name = decodeName(row.url)
  referencedNames.add(name)
  const file = path.join(uploadDir, name)
  if (!fs.existsSync(file)) {
    missing.push({ url: row.url, name })
    continue
  }
  const stat = fs.statSync(file)
  if (stat.size !== row.bytes) {
    sizeMismatch.push({ name, db: row.bytes, disk: stat.size })
  }
  if (!row.sha256) {
    noHash.push({ name })
  } else {
    const actual = sha256(fs.readFileSync(file))
    if (actual !== row.sha256) hashMismatch.push({ name, db: row.sha256.slice(0, 12), disk: actual.slice(0, 12) })
  }
}

// ---- 引用 → 文件（正文 + 主题）----
const REF_RE = /\/uploads\/([^\s"')\\\]]+)/g
const referenced = new Map() // name -> Set(来源)

const addRef = (raw, source) => {
  let name
  try {
    name = decodeURIComponent(raw.split('?')[0])
  } catch {
    name = raw.split('?')[0]
  }
  if (!referenced.has(name)) referenced.set(name, new Set())
  referenced.get(name).add(source)
}

for (const post of posts) {
  for (const match of post.content_md.matchAll(REF_RE)) addRef(match[1], `post:${post.slug}`)
  if (/data:image\//i.test(post.content_md)) inlineBase64.push({ where: `post:${post.slug}` })
}

for (const row of themeRows) {
  const value = String(row.value ?? '')
  for (const match of value.matchAll(REF_RE)) addRef(match[1], `theme:${row.key}`)
  if (/data:image\//i.test(value)) inlineBase64.push({ where: `theme:${row.key}` })
}

const brokenRefs = []
for (const [name, sources] of referenced) {
  if (!diskSet.has(name)) brokenRefs.push({ name, sources: [...sources] })
}

// ---- 孤儿与未引用 ----
const recordNames = new Set(rows.map((row) => decodeName(row.url)))
const orphans = diskFiles.filter((name) => !recordNames.has(name))

const unusedRecords = rows
  .filter((row) => {
    const name = decodeName(row.url)
    return !referenced.has(name)
  })
  .map((row) => ({ url: row.url, bytes: row.bytes }))

// ---- 报告 ----
const blocking = missing.length + sizeMismatch.length + hashMismatch.length + brokenRefs.length
const lines = [
  '# 媒体完整性报告',
  '',
  `生成时间：${new Date().toISOString()}`,
  `数据库：\`apps/admin/data/blog.db\`（media ${rows.length} 条）`,
  `磁盘：\`apps/admin/data/uploads\`（${diskFiles.length} 个文件，不含 _unused/）`,
  '',
  '## 汇总',
  '',
  '| 检查项 | 数量 | 判定 |',
  '| --- | --- | --- |',
  `| media 记录 | ${rows.length} | — |`,
  `| 磁盘文件 | ${diskFiles.length} | — |`,
  `| 缺失文件（记录有、磁盘无） | ${missing.length} | ${missing.length ? '❌ 阻断' : '✅'} |`,
  `| 大小不符 | ${sizeMismatch.length} | ${sizeMismatch.length ? '❌ 阻断' : '✅'} |`,
  `| sha256 不符 | ${hashMismatch.length} | ${hashMismatch.length ? '❌ 阻断' : '✅'} |`,
  `| 引用但无文件（正文/主题） | ${brokenRefs.length} | ${brokenRefs.length ? '❌ 阻断' : '✅'} |`,
  `| 无 sha256 的记录 | ${noHash.length} | ${noHash.length ? '⚠️ 建议补' : '✅'} |`,
  `| 孤儿文件（磁盘有、记录无） | ${orphans.length} | ${orphans.length ? '⚠️ 清理或补录' : '✅'} |`,
  `| 有记录但从未被引用 | ${unusedRecords.length} | ℹ️ 可能上传未用 |`,
  `| 正文内联 base64 图片 | ${inlineBase64.length} | ${inlineBase64.length ? '⚠️' : '✅'} |`,
  '',
  blocking === 0 ? '**结论：无阻断级问题。**' : `**结论：${blocking} 个阻断级问题，需修复。**`,
  '',
]

const section = (title, items, render) => {
  if (!items.length) return
  lines.push(`## ${title}`, '')
  for (const item of items.slice(0, 200)) lines.push(`- ${render(item)}`)
  if (items.length > 200) lines.push(`- …另有 ${items.length - 200} 条`)
  lines.push('')
}

section('缺失文件', missing, (item) => `\`${item.url}\``)
section('大小不符', sizeMismatch, (item) => `\`${item.name}\`：DB ${item.db}B → 磁盘 ${item.disk}B`)
section('sha256 不符', hashMismatch, (item) => `\`${item.name}\`：DB ${item.db}… → 实际 ${item.disk}…`)
section('引用但无文件', brokenRefs, (item) => `\`${item.name}\` ← ${item.sources.join(', ')}`)
section('无 sha256', noHash, (item) => `\`${item.name}\``)
section('孤儿文件', orphans, (item) => `\`${item}\``)
section('有记录但未被引用', unusedRecords, (item) => `\`${item.url}\`（${item.bytes}B）`)
section('内联 base64', inlineBase64, (item) => item.where)

fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(outDir, 'media-report.md'), lines.join('\n'))

if (process.argv.includes('--json')) {
  console.log(
    JSON.stringify(
      {
        records: rows.length,
        files: diskFiles.length,
        missing: missing.length,
        sizeMismatch: sizeMismatch.length,
        hashMismatch: hashMismatch.length,
        brokenRefs: brokenRefs.length,
        orphans: orphans.length,
        unused: unusedRecords.length,
        blocking,
      },
      null,
      2,
    ),
  )
} else {
  console.log(
    `[media] 记录 ${rows.length} / 文件 ${diskFiles.length}；` +
      `缺失 ${missing.length}，大小 ${sizeMismatch.length}，hash ${hashMismatch.length}，` +
      `断链 ${brokenRefs.length}，孤儿 ${orphans.length}，未引用 ${unusedRecords.length}`,
  )
  console.log('[media] 报告：artifacts/media-report.md')
}
process.exit(blocking === 0 ? 0 : 1)
