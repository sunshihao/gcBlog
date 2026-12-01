/**
 * 回归测试：管理端实时预览与博客端构建产物的 Markdown 渲染必须一致（SPEC §4）。
 *
 * blog-r3l：博客端曾私自 `breaks:false`，而管理端预览使用 `packages/shared`
 * 的 `MARKED_OPTIONS`（`breaks:true`），导致同一篇草稿在两侧换行表现不同。
 * 现在博客端也复用同一份 `MARKED_OPTIONS`，本脚本用同一 fixture（单换行 +
 * 代码块）分别跑管理端预览渲染与博客端渲染，比较 HTML 语义。
 *
 * 差异只允许出现在「展示增强」上：highlight.js 的 span 包装、heading id 与
 * 锚点由博客端构建期注入，管理端预览不注入。比较前会把它们归一化掉。
 *
 * 运行：npm run test -w apps/admin
 */
import assert from 'node:assert/strict'

import { MARKED_OPTIONS } from '@gascity/shared'

import { markdownToHtml } from '../client/editor/markdown.ts'
import { renderMarkdown } from '../../blog/src/lib/markdown.ts'

const FIXTURE = ['第一行', '第二行', '', '## 小节', '', '```ts', 'const ok = a < b', '```'].join('\n') + '\n'

/** 去掉博客端独有的展示增强，只保留 HTML 语义。 */
function normalizeBlogHtml(html: string): string {
  let out = html

  // 拆掉 highlight.js 的 span 包装（可能嵌套），保留代码文本。
  let previous = ''
  while (out !== previous) {
    previous = out
    out = out.replace(/<span class="hljs[^"]*">([\s\S]*?)<\/span>/g, '$1')
  }

  return out
    .replace(/\sclass="hljs (language-[^"]+)"/g, ' class="$1"')
    .replace(/<h([2-3]) id="[^"]*"/g, '<h$1')
    .replace(/<a class="heading-anchor"[^>]*>#<\/a>/g, '')
}

assert.ok(FIXTURE.includes('第一行\n第二行'), 'fixture must contain a single newline inside a paragraph')

const adminHtml = markdownToHtml(FIXTURE)
const blogHtml = renderMarkdown(FIXTURE).html
// 块级元素末尾的换行只是序列化细节，不参与语义比较。
const normalizedBlogHtml = normalizeBlogHtml(blogHtml).trimEnd()

assert.match(
  adminHtml,
  /<p>第一行<br>第二行<\/p>/,
  `管理端预览应把单换行渲染为 <br>（当前：${JSON.stringify(adminHtml)}）`,
)
assert.match(
  blogHtml,
  /<p>第一行<br>第二行<\/p>/,
  `博客端必须复用共享 MARKED_OPTIONS 的 breaks 行为（当前：${JSON.stringify(blogHtml)}）`,
)

assert.equal(
  normalizedBlogHtml,
  adminHtml.trimEnd(),
  [
    '管理端预览与博客端渲染语义不一致：',
    `  admin: ${JSON.stringify(adminHtml)}`,
    `  blog:  ${JSON.stringify(normalizedBlogHtml)}`,
  ].join('\n'),
)

console.log(`✓ markdown parity: admin preview === blog render (breaks=${MARKED_OPTIONS.breaks})`)
