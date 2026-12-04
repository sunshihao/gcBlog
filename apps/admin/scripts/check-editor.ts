/**
 * 校验「Markdown → 编辑器 HTML → Markdown」的语义往返（SPEC 不变：content_md 仍是 Markdown）。
 *
 * 读取数据库中的所有文章，用与管理端编辑器完全相同的转换函数往返一次，
 * 比较标题层级、代码块、表格、链接、图片、列表、引用、分隔线与纯文本。
 *
 * 运行：npm run check:editor -w apps/admin
 * 前置：npm run seed -w apps/admin（或已有 blog.db）
 */
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { plainText } from '@gascity/shared'

import { htmlToMarkdown, markdownToHtml } from '../client/editor/markdown.ts'

interface PostRow {
  slug: string
  content_md: string
}

interface Structure {
  headings: string[]
  fences: string[]
  tables: number
  links: string[]
  images: string[]
  lists: number
  quotes: number
  rules: number
  text: string
}

function scanStructure(markdown: string): Structure {
  const lines = markdown.split('\n')
  const headings: string[] = []
  const fences: string[] = []
  const links: string[] = []
  const images: string[] = []
  let tables = 0
  let lists = 0
  let quotes = 0
  let rules = 0
  let inFence = false
  let fenceLang = ''
  let fenceBody: string[] = []

  for (const line of lines) {
    const fence = /^```(\S*)\s*$/.exec(line)
    if (fence) {
      if (!inFence) {
        inFence = true
        fenceLang = fence[1] ?? ''
        fenceBody = []
      } else {
        inFence = false
        fences.push(`${fenceLang || 'plain'}\n${fenceBody.join('\n').replace(/\s+$/, '')}`)
      }
      continue
    }
    if (inFence) {
      fenceBody.push(line)
      continue
    }

    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line)
    if (heading) headings.push(`${heading[1].length}:${heading[2]}`)

    if (/^\s*>/.test(line)) quotes += 1
    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) lists += 1
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) rules += 1
    if (/^\s*\|?[\s:|-]*-{3,}[\s:|-]*\|?\s*$/.test(line) && line.includes('|')) tables += 1

    for (const match of line.matchAll(/(!?)\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g)) {
      const entry = `${match[2]}=>${match[3]}`
      if (match[1] === '!') images.push(entry)
      else links.push(entry)
    }

    // 带尺寸图片以 `<img width height>` 内联 HTML 存储（见 editor/image-size.ts）。
    for (const match of line.matchAll(/<img\b[^>]*>/gi)) {
      const tag = match[0]
      const attr = (name: string): string =>
        new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag)?.[1] ?? ''
      images.push(`${attr('alt')}=>${attr('src')}@${attr('width')}x${attr('height')}`)
    }
  }

  return {
    headings,
    fences,
    tables,
    links,
    images,
    lists,
    quotes,
    rules,
    text: plainText(markdown).replace(/\s+/g, ' ').trim(),
  }
}

function diff(label: string, before: unknown, after: unknown): string | null {
  const a = JSON.stringify(before)
  const b = JSON.stringify(after)
  if (a === b) return null
  return `${label}\n    before: ${a}\n    after:  ${b}`
}

const adminRoot = fileURLToPath(new URL('..', import.meta.url))
const dbPath = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(adminRoot, 'data', 'blog.db')

if (!fs.existsSync(dbPath)) {
  console.error(`[check-editor] 找不到数据库：${dbPath}，请先运行 npm run seed -w apps/admin`)
  process.exit(1)
}

const db = new Database(dbPath, { readonly: true })
const rows = db.prepare('SELECT slug, content_md FROM posts ORDER BY id').all() as PostRow[]
db.close()

if (rows.length === 0) {
  console.error('[check-editor] 数据库中没有文章，请先运行 npm run seed -w apps/admin')
  process.exit(1)
}

let failures = 0

for (const post of rows) {
  const first = htmlToMarkdown(markdownToHtml(post.content_md))
  const second = htmlToMarkdown(markdownToHtml(first))
  const before = scanStructure(post.content_md)
  const after = scanStructure(first)

  const problems = [
    diff('headings', before.headings, after.headings),
    diff('code fences', before.fences, after.fences),
    diff('tables', before.tables, after.tables),
    diff('links', before.links, after.links),
    diff('images', before.images, after.images),
    diff('list items', before.lists, after.lists),
    diff('blockquotes', before.quotes, after.quotes),
    diff('horizontal rules', before.rules, after.rules),
    diff('plain text', before.text, after.text),
    first === second ? null : '转换不稳定：second pass 与 first pass 不同',
  ].filter((item): item is string => Boolean(item))

  if (problems.length > 0) {
    failures += 1
    console.error(`✗ ${post.slug}`)
    for (const problem of problems) console.error(`  - ${problem}`)
  } else {
    const headings = before.headings.length
    const fences = before.fences.length
    console.log(`✓ ${post.slug}  (${headings} headings, ${fences} code fences, ${before.tables} tables)`)
  }
}

if (failures > 0) {
  console.error(`\n[check-editor] ${failures}/${rows.length} 篇文章往返校验失败`)
  process.exit(1)
}

console.log(`\n[check-editor] ${rows.length} 篇文章 Markdown 往返语义一致`)
