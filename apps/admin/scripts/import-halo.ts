/**
 * Halo 2 备份导入（docs/halo-import-plan.md）。
 *
 * 用法（仓库根目录）：
 *   npm run import-halo -w apps/admin -- --data /abs/path/extensions.data [--attachments /abs/path/workdir/attachments] [--dry-run]
 *
 * - `extensions.data` 是 Halo 注册表快照：JSON 数组，每项 `{name, data}`，data 为 base64 资源 JSON。
 * - 正文按 `Post.spec.baseSnapshot` 取基线内容，再应用 `releaseSnapshot` 的 rawPatch
 *   （source = 旧行定位，target = 新行；见 docs/halo-import-plan.md 的实测更正）。
 * - HTML → Markdown：turndown + gfm（表格/删除线），保留代码语言、图片、链接、列表。
 * - 附件复制到 uploads，落 media 表（group_slug=halo），正文/封面里的 /upload/x 改写为 /uploads/y。
 * - 幂等：文章按 slug upsert；分类/标签按 slug 合并；媒体按 original_name + sha256 复用。
 * - 实跑前对已存在的目标库自动生成 `pre-import-halo-<ts>.db` 快照（保留 5 份）。
 * - `--dry-run` 只解析与统计，不写数据库、不复制文件、不写报告。
 *
 * 退出码：0 成功；1 解析/导入失败；2 参数错误。
 */
import fs from 'node:fs/promises'
import path from 'node:path'

import {
  excerptFrom,
  plainText,
  readingTime,
  slugify,
  UNCATEGORIZED_CATEGORY,
} from '@gascity/shared'
import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

import {
  normalizeImageDimension,
  registerSizedImageRule,
  styleProperty,
} from '../client/editor/image-size.ts'
import { getDb, nowIso, repoRoot, uploadDir } from '../app/db.ts'
import { preOpSnapshot } from '../app/snapshots.ts'
import {
  imageExtFor,
  imageSize,
  mediaNameFromUrl,
  mediaUrlForName,
  sanitizeFileName,
  sha256Hex,
  uniqueFileName,
} from '../app/media-files.ts'
import { createMedia } from '../app/repo/media.ts'
import { ensureCategory, uncategorizedCategoryId } from '../app/repo/taxonomy.ts'

const HALO_GROUP_SLUG = 'halo'
const HALO_GROUP_NAME = 'Halo 导入'
const SHORT_POST_CHARS = 50
const REPORT_PATH = path.join(repoRoot, 'docs', 'import-halo-report.md')
/** 写入 posts.slug 的字符集（大小写不敏感：既有随机后缀含大写，保留以保证重跑幂等）。 */
const SLUG_RE = /^[a-z0-9-]+$/i

// ---------------------------------------------------------------------------
// extensions.data 结构
// ---------------------------------------------------------------------------

interface HaloMetadata {
  name: string
  creationTimestamp?: string
  annotations?: Record<string, string>
  labels?: Record<string, string>
}

interface HaloPost {
  metadata: HaloMetadata
  spec: {
    title: string
    slug: string
    baseSnapshot?: string
    releaseSnapshot?: string
    headSnapshot?: string
    deleted?: boolean
    publish?: boolean
    publishTime?: string
    visible?: string
    pinned?: boolean
    owner?: string
    cover?: string
    excerpt?: { raw?: string; autoGenerate?: boolean } | null
    categories?: string[] | null
    tags?: string[] | null
  }
  status?: {
    excerpt?: string
    lastModifyTime?: string
    contributors?: string[]
    permalink?: string
  }
}

interface HaloSnapshot {
  metadata: HaloMetadata
  spec: {
    rawType?: string
    rawPatch?: string
    parentSnapshotName?: string
  }
}

interface HaloCategory {
  metadata: HaloMetadata
  spec: {
    displayName: string
    slug: string
    parent?: string
    priority?: number
  }
}

interface HaloTag {
  metadata: HaloMetadata
  spec: {
    displayName: string
    slug: string
  }
}

interface HaloAttachment {
  metadata: HaloMetadata
  spec: {
    displayName: string
    mediaType?: string
    size?: number
  }
  status?: { permalink?: string }
}

interface HaloSinglePage {
  metadata: HaloMetadata
  spec: { title: string; slug: string; deleted?: boolean }
}

interface HaloBundle {
  posts: HaloPost[]
  snapshots: HaloSnapshot[]
  categories: HaloCategory[]
  tags: HaloTag[]
  attachments: HaloAttachment[]
  singlePages: HaloSinglePage[]
  moments: number
  comments: number
}

interface RawEntry {
  name: string
  data: string
}

async function loadBundle(filePath: string): Promise<HaloBundle> {
  const text = await fs.readFile(filePath, 'utf8')
  const entries = JSON.parse(text) as RawEntry[]
  if (!Array.isArray(entries)) throw new Error('extensions.data 不是 JSON 数组')

  const bundle: HaloBundle = {
    posts: [],
    snapshots: [],
    categories: [],
    tags: [],
    attachments: [],
    singlePages: [],
    moments: 0,
    comments: 0,
  }

  for (const entry of entries) {
    const parts = entry.name.split('/')
    const kind = parts[3] ?? ''
    const json = JSON.parse(Buffer.from(entry.data, 'base64').toString('utf8')) as unknown
    switch (kind) {
      case 'posts':
        bundle.posts.push(json as HaloPost)
        break
      case 'snapshots':
        bundle.snapshots.push(json as HaloSnapshot)
        break
      case 'categories':
        bundle.categories.push(json as HaloCategory)
        break
      case 'tags':
        bundle.tags.push(json as HaloTag)
        break
      case 'attachments':
        bundle.attachments.push(json as HaloAttachment)
        break
      case 'singlepages':
        bundle.singlePages.push(json as HaloSinglePage)
        break
      case 'moments':
        bundle.moments += 1
        break
      case 'comments':
        bundle.comments += 1
        break
      default:
        break
    }
  }

  return bundle
}

// ---------------------------------------------------------------------------
// 快照补丁重建
// ---------------------------------------------------------------------------

interface PatchOp {
  type?: string
  source?: { position?: number; lines?: string[] }
  target?: { position?: number; lines?: string[] }
}

interface PatchStats {
  badPatches: number
  badOps: number
  locateFailures: number
  missingBase: number
}

function applyRawPatch(lines: string[], rawPatch: string, stats: PatchStats): string[] {
  let patch: unknown
  try {
    patch = JSON.parse(rawPatch)
  } catch {
    stats.badPatches += 1
    return lines
  }
  if (!Array.isArray(patch)) {
    stats.badPatches += 1
    return lines
  }

  let delta = 0
  for (const entry of patch) {
    const op = entry as PatchOp
    if (op.type !== undefined && op.type !== 'CHANGE') continue
    const source = op.source
    const target = op.target
    if (
      !source ||
      !target ||
      typeof source.position !== 'number' ||
      !Array.isArray(source.lines) ||
      !Array.isArray(target.lines)
    ) {
      stats.badOps += 1
      continue
    }

    // source.position 相对补丁基线（parent 内容）；delta 补偿同补丁内先前行的增删。
    const position = source.position + delta
    const current = lines.slice(position, position + source.lines.length)
    const locates =
      current.length === source.lines.length &&
      current.every((line, index) => line === source.lines![index])
    if (!locates) {
      stats.locateFailures += 1
      continue
    }

    lines.splice(position, source.lines.length, ...target.lines)
    delta += target.lines.length - source.lines.length
  }
  return lines
}

function reconstructHtml(
  post: HaloPost,
  snapshots: Map<string, HaloSnapshot>,
  stats: PatchStats,
): string {
  const baseName = post.spec.baseSnapshot
  const base = baseName ? snapshots.get(baseName) : undefined
  if (!base) {
    stats.missingBase += 1
    return ''
  }

  let lines = (base.spec.rawPatch ?? '').split('\n')
  const release = post.spec.releaseSnapshot
    ? snapshots.get(post.spec.releaseSnapshot)
    : undefined
  const head = post.spec.headSnapshot ? snapshots.get(post.spec.headSnapshot) : undefined
  const target = release ?? head
  if (target && target.metadata.name !== base.metadata.name) {
    lines = applyRawPatch(lines, target.spec.rawPatch ?? '', stats)
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// HTML → Markdown
// ---------------------------------------------------------------------------

interface CodeLanguageStats {
  /** 代码块总数 */
  total: number
  /** HTML 自带（非 auto）语言类 */
  explicit: number
  /** 从相邻 label（前一段文字/文件名）推断 */
  inferredFromLabel: number
  /** 从代码内容本身推断 */
  inferredFromCode: number
  /** 仍无法判断，保留空语言围栏 */
  unresolved: number
}

interface NormalizeStats {
  tables: number
  /** 首行没有表头、被提升为 `<th>` 的表格数 */
  headerPromoted: number
  cellsFlattened: number
  colgroupsRemoved: number
  code: CodeLanguageStats
}

function emptyNormalizeStats(): NormalizeStats {
  return {
    tables: 0,
    headerPromoted: 0,
    cellsFlattened: 0,
    colgroupsRemoved: 0,
    code: { total: 0, explicit: 0, inferredFromLabel: 0, inferredFromCode: 0, unresolved: 0 },
  }
}

function createTurndown(): TurndownService {
  const service = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
  })
  service.use(gfm)
  service.remove(['script', 'style', 'noscript'])
  // 视频/iframe 播放器原样保留为 HTML（marked 直接透传）。
  service.keep(['iframe', 'video', 'audio'])
  // 带 width/height 的图片输出内联 <img>，与编辑器保存规则一致，尺寸不丢。
  registerSizedImageRule(service)
  return service
}

/** Halo 编辑器把 Tailwind/主题样式内联进 HTML；转换前清洗，避免整段样式进 markdown。 */
const TAG_RE = /<([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g
const SPAN_RE = /<span\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/span>/gi
const DIV_RE = /<div\b([^>]*)>([\s\S]*?)<\/div>/gi
const TABLE_RE = /<table\b[^>]*>[\s\S]*?<\/table>/gi
const ROW_RE = /<tr\b[^>]*>[\s\S]*?<\/tr>/gi
const CELL_RE = /<t([dh])\b[^>]*>[\s\S]*?<\/t\1>/gi
const COLGROUP_RE = /<colgroup\b[^>]*>[\s\S]*?<\/colgroup>/gi
const PRE_RE = /<pre\b[^>]*>[\s\S]*?<\/pre>/gi
const CODE_OPEN_RE = /<code\b([^>]*)>/i
const CLASS_VALUE_RE = /class\s*=\s*(?:"([^"]*)"|'([^']*)')/i
/** 仅代码块的语言类（turndown 靠它输出 ```lang）与高亮器类保留。 */
const KEEP_CLASS_RE = /^(?:language-[\w+.-]+|highlight-(?:text|source)-[\w+.-]+)$/

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** 语言名 → 代码围栏标记（保持常见短名，博客端 marked/highlight 均有别名）。 */
const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  js: 'js',
  mjs: 'js',
  cjs: 'js',
  jsx: 'jsx',
  ts: 'ts',
  mts: 'ts',
  cts: 'ts',
  tsx: 'tsx',
  vue: 'vue',
  svelte: 'svelte',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  svg: 'xml',
  css: 'css',
  scss: 'scss',
  less: 'less',
  md: 'markdown',
  markdown: 'markdown',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  fish: 'bash',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  ini: 'ini',
  conf: 'ini',
  py: 'python',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  php: 'php',
  sql: 'sql',
  nginx: 'nginx',
}

/** 相邻 label 里的自然语言提示（按优先级排列，先匹配先赢）。 */
const LANGUAGE_KEYWORDS: Array<[string, string]> = [
  ['powershell', 'powershell'],
  ['javascript', 'js'],
  ['typescript', 'ts'],
  ['终端', 'bash'],
  ['命令行', 'bash'],
  ['shell', 'bash'],
  ['bash', 'bash'],
  ['zsh', 'bash'],
  ['json', 'json'],
  ['yaml', 'yaml'],
  ['toml', 'toml'],
  ['python', 'python'],
  ['css', 'css'],
  ['html', 'html'],
]

const SHELL_COMMANDS = new Set([
  'sudo', 'npm', 'npx', 'pnpm', 'yarn', 'git', 'cd', 'ls', 'll', 'export', 'curl', 'wget',
  'docker', 'docker-compose', 'kubectl', 'brew', 'apt', 'apt-get', 'yum', 'systemctl', 'node',
  'deno', 'bun', 'pip', 'pip3', 'python', 'python3', 'go', 'cargo', 'gt', 'bd', 'chmod',
  'chown', 'mkdir', 'rm', 'cp', 'mv', 'cat', 'echo', 'source', 'ssh', 'scp', 'rsync', 'open',
  'defaults', 'launchctl', 'nvm', 'volta', 'zsh', 'bash', 'sh', 'tmux', 'code', 'zed', 'vim',
  'nano', 'tar', 'unzip', 'zip', 'claude', 'claude-deepseek', 'codex', 'gemini', 'copilot',
  'netstat', 'route', 'ifconfig', 'ping', 'dig', 'nslookup', 'traceroute', 'xattr', 'spctl',
  'osascript', 'pbcopy', 'pbpaste', 'grep', 'find', 'sed', 'awk', 'head', 'tail', 'jq', 'gh',
])

function isJsonText(text: string): boolean {
  if (!text.startsWith('{') && !text.startsWith('[')) return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** 选择器 + `prop: value;` 声明，且没有 JS 关键词/分号语句，才认定为 CSS。 */
function looksLikeCss(code: string): boolean {
  const head = code.slice(0, 600)
  const braceIndex = head.indexOf('{')
  if (braceIndex < 0) return false
  if (!/\{[^{}]*:[^{}]*;[^{}]*\}/.test(head)) return false
  if (/\b(?:function|const|let|var|import|export|interface)\b/.test(head)) return false
  const selector = head.slice(0, braceIndex).trim()
  return selector.length > 0 && !selector.includes(';')
}

function languageFromLabel(label: string): string | null {
  const text = decodeHtmlEntities(label).toLowerCase()
  // 文件名后缀优先（如「settings.json的设置」）；取最后一个可识别的后缀。
  const extensions = [...text.matchAll(/\.([a-z0-9]{1,12})\b/g)]
  for (let index = extensions.length - 1; index >= 0; index -= 1) {
    const language = LANGUAGE_BY_EXTENSION[extensions[index][1]]
    if (language) return language
  }
  for (const [keyword, language] of LANGUAGE_KEYWORDS) {
    if (text.includes(keyword)) return language
  }
  return null
}

/** 只在证据明确时推断，宁可留空并计数，也不乱贴语言。 */
function languageFromCode(rawCode: string): string | null {
  const code = decodeHtmlEntities(rawCode).trim()
  if (!code) return null

  const shebang = /^#!.*\b(bash|sh|zsh|node|deno|bun|python[\d.]*)\b/.exec(code)
  if (shebang) {
    const interpreter = shebang[1]
    if (interpreter === 'node' || interpreter === 'deno' || interpreter === 'bun') return 'js'
    if (interpreter.startsWith('python')) return 'python'
    return 'bash'
  }

  if (isJsonText(code)) return 'json'
  // JSON 片段（Halo 里常写 settings.json 的一小段）：全是 "key": value 行。
  if (/^\s*"[^"]+"\s*:/m.test(code) && /[{}[\]]/.test(code)) return 'json'
  if (/^\s*\$\s+\S/m.test(code)) return 'bash'

  // Halo 编辑器有时把语言写在第一行注释里（... Context JAVA / KOTLIN）。
  const taggedLanguage = /\b(JAVA|KOTLIN|GROOVY|SCALA|SWIFT|RUBY|PHP)\b/.exec(
    code.split('\n')[0] ?? '',
  )
  if (taggedLanguage) return taggedLanguage[1].toLowerCase()

  const firstLine = code
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith('//') && !line.startsWith('#'))
  const firstToken = firstLine?.split(/\s+/)[0]?.replace(/^['"]|['"]$/g, '') ?? ''
  if (SHELL_COMMANDS.has(firstToken)) return 'bash'

  if (/^<!doctype html/i.test(code) || /^<html[\s>]/i.test(code)) return 'html'
  if (/<template[\s>]/i.test(code) && /<script[\s>]/i.test(code)) return 'vue'
  // 以标签开头的片段（AndroidManifest 等）按 XML 处理。
  if (/^<[a-z][\w:-]*(?:\s|>)/i.test(code)) return 'xml'

  // Python / Java 先于 JS 判断：`from x import y`、`public String foo(...)` 都含 JS 关键词。
  if (
    /^\s*(?:import\s+[\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+)*\s*$|from\s+[\w.]+\s+import\s+\S|def\s+\w+\s*\()/m.test(
      code,
    ) &&
    !/\b(?:const|let|var|function)\b|=>/.test(code)
  ) {
    return 'python'
  }
  if (
    /\bSystem\.out\.print(?:ln)?\s*\(/.test(code) ||
    /^\s*(?:public|private|protected)\s+(?:static\s+)?(?:final\s+)?(?:class|interface|enum|void|String|int|long|boolean|double|float)\b/m.test(
      code,
    )
  ) {
    return 'java'
  }

  if (
    /\b(?:import|export)\b[\s\S]*\bfrom\b/.test(code) ||
    /=>/.test(code) ||
    /\b(?:const|let|var)\s+[\w$]+\s*=/.test(code) ||
    /\bfunction\s+\w*\s*\(/.test(code)
  ) {
    return /(?:interface\s+\w+|:\s*(?:string|number|boolean|void|unknown|any)\b)/.test(code)
      ? 'ts'
      : 'js'
  }

  // Vue 选项对象片段：`computed: { ... }` / `methods: { ... }`。
  if (/^\s*[A-Za-z_$][\w$]*\s*:\s*\{/m.test(code)) return 'js'

  if (/^\[[^\]]+\]\s*$/m.test(code) && /^[\w.-]+\s*=/m.test(code)) return 'toml'
  if (looksLikeCss(code)) return 'css'
  if (/^[\w-]+:\s+\S/m.test(code) && !/[{};]/.test(code)) return 'yaml'

  return null
}

function precedingLabel(html: string, offset: number): string {
  const slice = html.slice(Math.max(0, offset - 600), offset)
  // 只看上一个代码块之后的文字，避免把上一段代码里的文件名/后缀当成 label。
  const lastPreClose = slice.lastIndexOf('</pre>')
  const tail = lastPreClose >= 0 ? slice.slice(lastPreClose + '</pre>'.length) : slice
  const text = decodeHtmlEntities(tail.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
  // 只保留紧邻的最后一句话：更前面的句子可能提到别的文件名，属于噪声。
  const sentence = text.split(/[。；;！!?？]/).filter(Boolean).pop() ?? text
  return sentence.trim().slice(-160)
}

function codeAttributesWithLanguage(attrText: string, language: string | null): string {
  const cleaned = attrText
    .replace(/\s*\bclass\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '')
    .trim()
  if (!language) return cleaned
  return `${cleaned} class="language-${language}"`.trim()
}

/**
 * 为没有语言标记的 `<pre><code>` 推断语言：
 * 1. `class="language-x"` / `class="highlight-source-x"`（`language-auto` 视为未知）；
 * 2. 代码内容本身的保守特征（JSON / shell 命令 / HTML / JS…）；
 * 3. 相邻 label（前一段文字里的文件名后缀或「终端/命令行」等词）；
 * 4. 仍无法判断 → 空语言围栏，并在报告里计数。
 */
function annotateCodeLanguages(html: string, stats: CodeLanguageStats): string {
  return html.replace(PRE_RE, (pre, offset: number) => {
    stats.total += 1
    const codeMatch = CODE_OPEN_RE.exec(pre)
    if (!codeMatch) {
      stats.unresolved += 1
      return pre
    }
    const attrText = codeMatch[1] ?? ''
    const classValue = CLASS_VALUE_RE.exec(attrText)
    const classes = (classValue ? (classValue[1] ?? classValue[2] ?? '') : '')
      .split(/\s+/)
      .filter(Boolean)
    const explicit = classes
      .map(
        (name) =>
          /^language-(.+)$/i.exec(name)?.[1] ??
          /^highlight-(?:text|source)-(.+)$/i.exec(name)?.[1] ??
          null,
      )
      .find((language) => language && !/^(?:auto|plain|plaintext|text|none)$/i.test(language))
    if (explicit) {
      stats.explicit += 1
      return pre
    }

    const label = precedingLabel(html, offset)
    const codeText = decodeHtmlEntities(pre.replace(/<[^>]*>/g, ''))
    // 内容特征比 label 可靠（label 可能顺带提到别的文件名），先内容后 label。
    const codeLanguage = languageFromCode(codeText)
    const labelLanguage = codeLanguage ? null : languageFromLabel(label)
    const language = codeLanguage ?? labelLanguage
    if (!language) {
      stats.unresolved += 1
      const cleaned = codeAttributesWithLanguage(attrText, null)
      return pre.replace(CODE_OPEN_RE, cleaned ? `<code ${cleaned}>` : '<code>')
    }
    if (codeLanguage) stats.inferredFromCode += 1
    else stats.inferredFromLabel += 1
    const attributes = codeAttributesWithLanguage(attrText, language)
    return pre.replace(CODE_OPEN_RE, `<code ${attributes}>`)
  })
}

/** span 是否带语义：非空 color/font-weight 属性，或 style 里真的声明了 color/font-weight。 */
function spanHasSemantics(attrText: string): boolean {
  const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
  let match: RegExpExecArray | null
  while ((match = attrRe.exec(attrText))) {
    const name = match[1].toLowerCase()
    const value = match[2] ?? match[3] ?? match[4] ?? ''
    if ((name === 'color' || name === 'font-weight') && value.trim() !== '') return true
    if (name === 'style' && /(?:^|;)\s*(?:color|font-weight)\s*:\s*[^;]+/i.test(value)) return true
  }
  return false
}

/** 无语义 span（无 color/font-weight）直接解包；数据里没有嵌套 span。 */
function unwrapNoiseSpans(html: string): string {
  let current = html
  let previous = ''
  while (current !== previous) {
    previous = current
    current = current.replace(SPAN_RE, (whole, attrs: string, inner: string) =>
      spanHasSemantics(attrs) ? whole : inner,
    )
  }
  return current
}

/**
 * 解包纯布局 div：Halo 的表格外层 `div.halo-table-wrapper`、`<div align=center>`
 * 以及无 class 的 overflow 包裹层都只是排版噪声。带高亮类（highlight-source-*）的
 * div 保留，交给 turndown 的代码块规则。
 */
function unwrapNoiseDivs(html: string): string {
  let current = html
  for (let pass = 0; pass < 20; pass += 1) {
    const next = current.replace(DIV_RE, (whole: string, attrText: string, inner: string) => {
      const classValue = CLASS_VALUE_RE.exec(attrText)
      const classes = classValue ? (classValue[1] ?? classValue[2] ?? '') : ''
      const bare = !/\bclass\s*=/i.test(attrText)
      const wrapper = /\bhalo-table-wrapper\b/i.test(classes)
      const align = /align\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrText)
      const centered = /^center$/i.test(align ? (align[1] ?? align[2] ?? align[3] ?? '') : '')
      return bare || wrapper || centered ? inner : whole
    })
    if (next === current) return current
    current = next
  }
  return current
}

/** 单元格里不能有块级换行（否则 GFM 表格失效）：p/div/br 一律压平为空格。 */
function flattenCellMarkup(cell: string): string {
  return cell
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(?:p|div)\b[^>]*>/gi, ' ')
    .replace(/\s+/g, ' ')
}

/**
 * 表格规整：
 * - 去掉 colgroup（宽度交给博客 CSS；turndown 见到 colgroup 会放弃转 GFM）；
 * - 压平 td/th 里的 p/div/br，单元格保持单行；
 * - 首行没有 `<th>` 的表格把首行提升为表头，保证输出标准 GFM 表格。
 */
function normalizeTables(html: string, stats: NormalizeStats): string {
  return html.replace(TABLE_RE, (table) => {
    stats.tables += 1
    let normalized = table
    if (/<colgroup\b/i.test(normalized)) {
      stats.colgroupsRemoved += 1
      normalized = normalized.replace(COLGROUP_RE, '')
    }
    normalized = normalized.replace(CELL_RE, (cell) => {
      stats.cellsFlattened += 1
      return flattenCellMarkup(cell)
    })

    let promoted = false
    normalized = normalized.replace(ROW_RE, (row) => {
      if (promoted) return row
      promoted = true
      if (/<th\b/i.test(row)) return row
      stats.headerPromoted += 1
      return row.replace(/<td\b/gi, '<th').replace(/<\/td>/gi, '</th>')
    })
    return normalized
  })
}

function rewriteAttributes(tagName: string, attrText: string): string {
  const tag = tagName.toLowerCase()
  const kept: string[] = []
  let styleText = ''
  const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
  let match: RegExpExecArray | null
  while ((match = attrRe.exec(attrText))) {
    const name = match[1]
    const value = match[2] ?? match[3] ?? match[4]
    const lower = name.toLowerCase()
    if (lower === 'style') {
      styleText = value ?? ''
      continue
    }
    if (lower === 'id' || lower === 'colwidth') continue
    if (lower === 'class') {
      if (value && (tag === 'code' || tag === 'pre')) {
        const parts = value.split(/\s+/).filter((part) => KEEP_CLASS_RE.test(part))
        if (parts.length > 0) kept.push(`class="${parts.join(' ')}"`)
      }
      continue
    }
    if (tag === 'img' && (lower === 'width' || lower === 'height')) {
      const normalized = normalizeImageDimension(value)
      if (normalized) kept.push(`${lower}="${normalized}"`)
      continue
    }
    if (value !== undefined && value === '' && (lower === 'fontsize' || lower === 'color')) continue
    if (value === undefined) kept.push(name)
    else kept.push(`${name}="${value.replace(/"/g, '&quot;')}"`)
  }

  // style 会被丢弃，尺寸提前落到 width/height 属性上（编辑器与博客都按它渲染）。
  if (tag === 'img' && styleText) {
    if (!kept.some((attr) => /^width\s*=/i.test(attr))) {
      const width = normalizeImageDimension(styleProperty(styleText, 'width'))
      if (width) kept.push(`width="${width}"`)
    }
    if (!kept.some((attr) => /^height\s*=/i.test(attr))) {
      const height = normalizeImageDimension(styleProperty(styleText, 'height'))
      if (height) kept.push(`height="${height}"`)
    }
  }

  return kept.length > 0 ? `<${tagName} ${kept.join(' ')}>` : `<${tagName}>`
}

/**
 * 转换前清洗：
 * - 去掉 style / id / 空 class 等噪声（class 只保留代码语言）；
 * - 无 color/font-weight 语义的 span 与纯布局 div 解包；
 * - 表格压平单元格、提升表头、去 colgroup，保证 GFM 表格成立；
 * - 给缺语言的代码块推断语言（label 优先，其次内容特征）。
 */
function preprocessHtml(html: string, stats: NormalizeStats): string {
  const withoutSpans = unwrapNoiseSpans(html)
  const withoutDivs = unwrapNoiseDivs(withoutSpans)
  const withTables = normalizeTables(withoutDivs, stats)
  const withLanguages = annotateCodeLanguages(withTables, stats.code)
  const rewritten = withLanguages.replace(TAG_RE, (whole, tagName: string, attrText: string) =>
    rewriteAttributes(tagName, attrText),
  )
  // 兜底：Halo 原文里的 /upload/x 若没有对应附件（没走映射表），这里统一改写成本站的
  // /uploads/，否则前台会整片 404（2026-12-07 事故：14 篇 17 处）。
  // 只改**站内相对路径**：`https://other.site/api/upload/…` 这类外站热链必须原样保留，
  // 否则会拼出 `api/uploads/` 这种不存在的地址（2026-12-09 实测 2 处）。
  return rewritten.replace(
    /(\b(?:src|href)=["'])(?!\s*(?:https?:)?\/\/)\/upload\//gi,
    '$1/uploads/',
  )
}

// ---------------------------------------------------------------------------
// 附件与 /upload → /uploads 映射
// ---------------------------------------------------------------------------

interface AttachmentPlan {
  displayName: string
  relativePath: string
  sourcePath: string
  exists: boolean
  mime: string
  bytes: number
  sha256: string
  width: number | null
  height: number | null
  buffer: Buffer | null
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  mp4: 'video/mp4',
  webm: 'video/webm',
  woff: 'font/woff',
  woff2: 'font/woff2',
  pdf: 'application/pdf',
}

function resolveMime(attachment: HaloAttachment, ext: string): string {
  const declared = attachment.spec.mediaType ?? ''
  if (declared && declared !== 'application/octet-stream') return declared
  return MIME_BY_EXT[ext] ?? declared ?? 'application/octet-stream'
}

async function planAttachments(
  attachments: HaloAttachment[],
  attachmentsDir: string,
): Promise<AttachmentPlan[]> {
  const plans: AttachmentPlan[] = []
  for (const attachment of attachments) {
    const displayName = attachment.spec.displayName
    const relativePath =
      attachment.metadata.annotations?.['storage.halo.run/local-relative-path'] ??
      `upload/${displayName}`
    const sourcePath = path.join(attachmentsDir, relativePath)
    const ext = path.extname(displayName).slice(1).toLowerCase()

    let buffer: Buffer | null = null
    try {
      buffer = await fs.readFile(sourcePath)
    } catch {
      buffer = null
    }

    if (!buffer) {
      plans.push({
        displayName,
        relativePath,
        sourcePath,
        exists: false,
        mime: resolveMime(attachment, ext),
        bytes: attachment.spec.size ?? 0,
        sha256: '',
        width: null,
        height: null,
        buffer: null,
      })
      continue
    }

    const imageExt = imageExtFor(displayName, attachment.spec.mediaType ?? '')
    const size = imageExt ? imageSize(buffer, imageExt) : null
    plans.push({
      displayName,
      relativePath,
      sourcePath,
      exists: true,
      mime: resolveMime(attachment, ext),
      bytes: buffer.length,
      sha256: sha256Hex(buffer),
      width: size?.width ?? null,
      height: size?.height ?? null,
      buffer,
    })
  }
  return plans
}

interface RewriteResult {
  text: string
  rewrites: number
  unresolved: Set<string>
}

const UPLOAD_URL_RE = /(?:https?:\/\/[^\s)"'<>]+)?\/upload\/([^\s)"'<>]+)/g

function rewriteUploadUrls(text: string, urlMap: Map<string, string>): RewriteResult {
  let rewrites = 0
  const unresolved = new Set<string>()
  const replaced = text.replace(UPLOAD_URL_RE, (whole, rawName: string) => {
    let name = rawName
    try {
      name = decodeURIComponent(rawName)
    } catch {
      // 非法百分号编码：按原样查表
    }
    const clean = name.split('?')[0]
    const mapped = urlMap.get(clean)
    if (mapped) {
      rewrites += 1
      return mapped
    }
    unresolved.add(clean)
    return whole
  })
  return { text: replaced, rewrites, unresolved }
}

// ---------------------------------------------------------------------------
// 时间
// ---------------------------------------------------------------------------

/** Halo 时间带纳秒（2025-08-15T14:12:45.927535153Z），截到毫秒再解析。 */
function normalizeTimestamp(input: string | null | undefined): string | null {
  if (!input) return null
  const trimmed = input.replace(/(\.\d{3})\d+/, '$1')
  const date = new Date(trimmed)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

// ---------------------------------------------------------------------------
// 导入统计与报告
// ---------------------------------------------------------------------------

interface PostReportRow {
  slug: string
  title: string
  status: 'published' | 'draft'
  chars: number
  readingMinutes: number
  category: string
  tags: string[]
  images: number
  rewrites: number
  /** 快照重建后的原始 HTML 字节数 */
  htmlBytes: number
  /** 清洗后（进入 turndown 前）的字节数 */
  cleanedBytes: number
  /** 最终 content_md 字节数 */
  mdBytes: number
  /** 结构对比：HTML → Markdown 的 table/pre/img 计数 */
  tableHtml: number
  tableMd: number
  preHtml: number
  preLangHtml: number
  preMd: number
  preLangMd: number
  imgHtml: number
  imgSizedHtml: number
  imgMd: number
  imgSizedMd: number
  bareHtmlMd: number
}

interface ConversionTotals {
  h2Html: number
  h2Md: number
  h3Html: number
  h3Md: number
  imgHtml: number
  imgMd: number
  linkHtml: number
  linkMd: number
}

interface ImportSummary {
  posts_imported: number
  posts_skipped_empty: Array<{ slug: string; title: string; length: number }>
  slug_rewritten: Array<{ from: string; to: string }>
  html_bytes_before: number
  html_bytes_after: number
  categories: number
  tags: number
  media: number
  link_rewrites: number
  attachments_missing: string[]
  unresolved_upload_refs: string[]
  singlepages_skipped: number
  moments_skipped: number
  comments_skipped: number
  /** 结构对比汇总（HTML → Markdown） */
  tables_html: number
  tables_md: number
  table_header_promoted: number
  code_blocks_html: number
  code_blocks_with_language_md: number
  code_language_inferred_label: number
  code_language_inferred_code: number
  code_language_unresolved: number
  images_html: number
  images_with_size_md: number
  bare_html_md: number
  dry_run: boolean
  report?: string
}

function applyStructure(
  summary: ImportSummary,
  totals: StructureTotals,
  normalize: NormalizeStats,
): void {
  summary.tables_html = totals.tableHtml
  summary.tables_md = totals.tableMd
  summary.table_header_promoted = normalize.headerPromoted
  summary.code_blocks_html = totals.preHtml
  summary.code_blocks_with_language_md = totals.preLangMd
  summary.code_language_inferred_label = normalize.code.inferredFromLabel
  summary.code_language_inferred_code = normalize.code.inferredFromCode
  summary.code_language_unresolved = normalize.code.unresolved
  summary.images_html = totals.imgHtml
  summary.images_with_size_md = totals.imgSizedMd
  summary.bare_html_md = totals.bareHtmlMd
}

function countMatches(text: string, pattern: RegExp): number {
  return (text.match(pattern) ?? []).length
}

/** 统计时剔除代码块/行内代码，避免把示例里的 `[x](y)` 当成真实链接。 */
function stripMarkdownCode(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
}

function countMarkdownHeadings(markdown: string, level: 2 | 3): number {
  const withoutCode = stripMarkdownCode(markdown)
  return countMatches(withoutCode, level === 2 ? /^##\s/gm : /^###\s/gm)
}

function countMarkdownLinks(markdown: string): number {
  const withoutCode = stripMarkdownCode(markdown)
  // 排除图片语法 ![alt](src) 里的 [alt](src)。
  return countMatches(withoutCode, /(?<!!)\[[^\]]*\]\(/g) + countMatches(withoutCode, /<a\b/gi)
}

function countMarkdownImages(markdown: string): number {
  const withoutCode = stripMarkdownCode(markdown)
  return countMatches(withoutCode, /!\[[^\]]*\]\(/g) + countMatches(withoutCode, /<img\b/gi)
}

interface MarkdownStructure {
  tables: number
  fences: number
  fencesWithLanguage: number
  images: number
  sizedImages: number
  bareHtml: number
}

/** 逐行扫描围栏，避免把代码块里的 `|` / `<div>` 当成正文结构。 */
function scanMarkdownStructure(markdown: string): MarkdownStructure {
  let fences = 0
  let fencesWithLanguage = 0
  let inFence = false
  const prose: string[] = []
  for (const line of markdown.split('\n')) {
    const fence = /^```(\S*)\s*$/.exec(line)
    if (fence) {
      if (!inFence) {
        fences += 1
        if (fence[1]) fencesWithLanguage += 1
      }
      inFence = !inFence
      continue
    }
    if (!inFence) prose.push(line)
  }

  // 行内代码里的 `<Script>`、`![x](y)` 是示例，不算正文结构。
  const text = prose.join('\n').replace(/`[^`\n]*`/g, '')
  const lines = text.split('\n')
  const tables = lines.filter((line) => {
    const trimmed = line.trim()
    return trimmed.includes('|') && /^\|?[\s:|-]*-{3,}[\s:|-]*\|?$/.test(trimmed)
  }).length
  return {
    tables,
    fences,
    fencesWithLanguage,
    images: countMatches(text, /!\[[^\]]*\]\(/g) + countMatches(text, /<img\b/gi),
    sizedImages: countMatches(text, /<img\b[^>]*\b(?:width|height)\s*=/gi),
    bareHtml: countMatches(text, /<(?:div|span|script|table|pre|p)\b/gi),
  }
}

interface HtmlStructure {
  tables: number
  codeBlocks: number
  codeBlocksWithLanguage: number
  images: number
  sizedImages: number
}

function scanHtmlStructure(html: string): HtmlStructure {
  let codeBlocks = 0
  let codeBlocksWithLanguage = 0
  for (const match of html.matchAll(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi)) {
    codeBlocks += 1
    const attrs = /<code\b([^>]*)>/i.exec(match[0])?.[1] ?? ''
    const classValue = CLASS_VALUE_RE.exec(attrs)
    const classes = (classValue ? (classValue[1] ?? classValue[2] ?? '') : '').split(/\s+/)
    const hasLanguage = classes.some(
      (name) =>
        /^language-(?!auto$)[\w+.-]+$/i.test(name) ||
        /^highlight-(?:text|source)-[\w+.-]+$/i.test(name),
    )
    if (hasLanguage) codeBlocksWithLanguage += 1
  }
  return {
    tables: countMatches(html, /<table\b/gi),
    codeBlocks,
    codeBlocksWithLanguage,
    images: countMatches(html, /<img\b/gi),
    sizedImages: [...html.matchAll(/<img\b[^>]*>/gi)].filter((match) =>
      /\b(?:width|height)\s*=\s*"[^"]+"/i.test(match[0]),
    ).length,
  }
}

interface StructureTotals {
  tableHtml: number
  tableMd: number
  preHtml: number
  preLangHtml: number
  preMd: number
  preLangMd: number
  imgHtml: number
  imgSizedHtml: number
  imgMd: number
  imgSizedMd: number
  bareHtmlMd: number
}

function emptyStructureTotals(): StructureTotals {
  return {
    tableHtml: 0,
    tableMd: 0,
    preHtml: 0,
    preLangHtml: 0,
    preMd: 0,
    preLangMd: 0,
    imgHtml: 0,
    imgSizedHtml: 0,
    imgMd: 0,
    imgSizedMd: 0,
    bareHtmlMd: 0,
  }
}

function addStructure(
  totals: StructureTotals,
  html: HtmlStructure,
  markdown: MarkdownStructure,
): void {
  totals.tableHtml += html.tables
  totals.tableMd += markdown.tables
  totals.preHtml += html.codeBlocks
  totals.preLangHtml += html.codeBlocksWithLanguage
  totals.preMd += markdown.fences
  totals.preLangMd += markdown.fencesWithLanguage
  totals.imgHtml += html.images
  totals.imgSizedHtml += html.sizedImages
  totals.imgMd += markdown.images
  totals.imgSizedMd += markdown.sizedImages
  totals.bareHtmlMd += markdown.bareHtml
}

// ---------------------------------------------------------------------------
// slug 规范化
// ---------------------------------------------------------------------------

interface SlugPlan {
  /** 写入 posts.slug 的最终值 */
  slug: string
  /** Halo 备份里的原始 slug */
  original: string
  rewritten: boolean
}

/**
 * `.` → `-`：Remix 路由把点号当格式后缀，`/api/posts/:slug` 会 404。
 * 其余非法字符走 slugify 兜底；大小写保留（既有 slug 的随机后缀含大写，
 * 统一小写会让重跑时新旧 slug 并存、破坏幂等）。写入前再用 SLUG_RE 校验。
 */
function normalizeSlug(rawSlug: string, title: string, index: number): SlugPlan {
  const original = (rawSlug ?? '').trim()
  let slug = original.replace(/\./g, '-')
  if (!SLUG_RE.test(slug)) {
    slug = slugify(slug) || slugify(title) || `halo-${index + 1}`
  }
  return { slug, original: original || slug, rewritten: slug !== original }
}

/** 逐篇规划 slug；同一批内撞车时追加 -2、-3（按 bundle 顺序，重跑稳定）。 */
function planSlugs(posts: HaloPost[]): Map<string, SlugPlan> {
  const plans = new Map<string, SlugPlan>()
  const used = new Set<string>()
  posts.forEach((post, index) => {
    const plan = normalizeSlug(post.spec.slug, post.spec.title, index)
    let slug = plan.slug
    let suffix = 2
    while (used.has(slug)) slug = `${plan.slug}-${suffix++}`
    used.add(slug)
    plans.set(post.metadata.name, {
      slug,
      original: plan.original,
      rewritten: slug !== plan.original,
    })
  })
  return plans
}

function slugRewrites(plans: Map<string, SlugPlan>): Array<{ from: string; to: string }> {
  return [...plans.values()]
    .filter((plan) => plan.rewritten)
    .map((plan) => ({ from: plan.original, to: plan.slug }))
    .sort((a, b) => a.from.localeCompare(b.from))
}

// ---------------------------------------------------------------------------
// 导入主体
// ---------------------------------------------------------------------------

interface ImportOptions {
  dataPath: string
  attachmentsDir: string
  dryRun: boolean
}

interface TaxonomyMaps {
  categoryByHaloName: Map<string, number>
  categoryNameById: Map<number, string>
  tagByHaloName: Map<string, number>
  tagNameById: Map<number, string>
}

function importTaxonomy(bundle: HaloBundle, db: ReturnType<typeof getDb>): TaxonomyMaps {
  const maps: TaxonomyMaps = {
    categoryByHaloName: new Map(),
    categoryNameById: new Map(),
    tagByHaloName: new Map(),
    tagNameById: new Map(),
  }

  bundle.categories.forEach((category, index) => {
    const name = category.spec.displayName?.trim() || category.spec.slug || `halo-${index + 1}`
    const slug =
      category.spec.slug?.trim() ||
      slugify(name) ||
      `halo-${index + 1}`
    const id = ensureCategory(slug, name, category.spec.priority ?? index)
    maps.categoryByHaloName.set(category.metadata.name, id)
    maps.categoryNameById.set(id, name)
  })

  const insertTag = db.prepare('INSERT INTO tags (slug, name) VALUES (?, ?)')
  bundle.tags.forEach((tag, index) => {
    const name = tag.spec.displayName?.trim() || tag.spec.slug || `halo-tag-${index + 1}`
    const slug =
      tag.spec.slug?.trim() ||
      slugify(name) ||
      `halo-tag-${index + 1}`
    const bySlug = db.prepare('SELECT id FROM tags WHERE slug = ?').get(slug) as
      | { id: number }
      | undefined
    const byName =
      bySlug ??
      (db.prepare('SELECT id FROM tags WHERE name = ?').get(name) as
        | { id: number }
        | undefined)
    const id = byName ? byName.id : Number(insertTag.run(slug, name).lastInsertRowid)
    maps.tagByHaloName.set(tag.metadata.name, id)
    maps.tagNameById.set(id, name)
  })

  return maps
}

async function importMedia(
  plans: AttachmentPlan[],
  db: ReturnType<typeof getDb>,
): Promise<{ urlMap: Map<string, string>; imported: number; created: number; reused: number }> {
  const urlMap = new Map<string, string>()
  let imported = 0
  let created = 0
  let reused = 0

  db.prepare(
    'INSERT OR IGNORE INTO media_groups (slug, name, sort, created_at) VALUES (?, ?, 0, ?)',
  ).run(HALO_GROUP_SLUG, HALO_GROUP_NAME, nowIso())

  const selectExisting = db.prepare(
    'SELECT url, original_name, mime, bytes, sha256 FROM media WHERE group_slug = ? AND original_name = ?',
  )

  for (const plan of plans) {
    if (!plan.exists || !plan.buffer) continue

    const rows = selectExisting.all(HALO_GROUP_SLUG, plan.displayName) as Array<{
      url: string
      original_name: string
      mime: string
      bytes: number
      sha256: string | null
    }>
    const existing = rows.find(
      (row) => row.sha256 === plan.sha256 && row.bytes === plan.bytes,
    )

    let url: string
    if (existing) {
      url = existing.url
      const fileName = mediaNameFromUrl(existing.url)
      if (fileName) {
        try {
          await fs.access(path.join(uploadDir, fileName))
        } catch {
          await fs.writeFile(path.join(uploadDir, fileName), plan.buffer)
        }
      }
      reused += 1
    } else {
      const desired = sanitizeFileName(plan.displayName) || 'halo-file'
      const fileName = await uniqueFileName(uploadDir, desired)
      await fs.writeFile(path.join(uploadDir, fileName), plan.buffer)
      const media = createMedia({
        url: mediaUrlForName(fileName),
        original_name: plan.displayName,
        mime: plan.mime,
        bytes: plan.bytes,
        width: plan.width,
        height: plan.height,
        sha256: plan.sha256,
        group_slug: HALO_GROUP_SLUG,
      })
      url = media.url
      created += 1
    }

    urlMap.set(plan.displayName, url)
    const relativeName = path.posix.basename(plan.relativePath)
    if (relativeName !== plan.displayName) urlMap.set(relativeName, url)
    imported += 1
  }

  return { urlMap, imported, created, reused }
}

interface PostImportResult {
  summary: ImportSummary
  rows: PostReportRow[]
  conversion: ConversionTotals
  structure: StructureTotals
  normalize: NormalizeStats
}

function importPosts(
  bundle: HaloBundle,
  snapshots: Map<string, HaloSnapshot>,
  maps: TaxonomyMaps,
  urlMap: Map<string, string>,
  db: ReturnType<typeof getDb>,
  patchStats: PatchStats,
): PostImportResult {
  const turndown = createTurndown()
  const uncategorized = uncategorizedCategoryId()
  const alive = bundle.posts.filter((post) => !post.spec.deleted)
  const slugPlans = planSlugs(alive)
  const rows: PostReportRow[] = []
  const skippedEmpty: ImportSummary['posts_skipped_empty'] = []
  const unresolvedRefs = new Set<string>()
  let linkRewrites = 0
  let htmlBytesBefore = 0
  let htmlBytesAfter = 0
  const structure = emptyStructureTotals()
  const normalizeStats = emptyNormalizeStats()
  const conversion: ConversionTotals = {
    h2Html: 0,
    h2Md: 0,
    h3Html: 0,
    h3Md: 0,
    imgHtml: 0,
    imgMd: 0,
    linkHtml: 0,
    linkMd: 0,
  }

  const upsert = db.prepare(
    `INSERT INTO posts
       (slug, title, excerpt, content_md, cover_url, status, featured, author,
        published_at, created_at, updated_at, reading_minutes, category_id)
     VALUES
       (@slug, @title, @excerpt, @content_md, @cover_url, @status, @featured, @author,
        @published_at, @created_at, @updated_at, @reading_minutes, @category_id)
     ON CONFLICT(slug) DO UPDATE SET
       title = excluded.title,
       excerpt = excluded.excerpt,
       content_md = excluded.content_md,
       cover_url = excluded.cover_url,
       status = excluded.status,
       featured = excluded.featured,
       author = excluded.author,
       published_at = COALESCE(excluded.published_at, posts.published_at),
       updated_at = excluded.updated_at,
       reading_minutes = excluded.reading_minutes,
       category_id = excluded.category_id`,
  )
  const findBySlug = db.prepare('SELECT id FROM posts WHERE slug = ?')
  const clearTags = db.prepare('DELETE FROM post_tags WHERE post_id = ?')
  const insertTagLink = db.prepare(
    'INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)',
  )

  const run = db.transaction(() => {
    for (const post of alive) {
      const html = reconstructHtml(post, snapshots, patchStats)
      const cleanedHtml = preprocessHtml(html, normalizeStats)
      const markdown = turndown.turndown(cleanedHtml)
      const rewritten = rewriteUploadUrls(markdown, urlMap)
      htmlBytesBefore += html.length
      htmlBytesAfter += cleanedHtml.length
      for (const ref of rewritten.unresolved) unresolvedRefs.add(ref)
      linkRewrites += rewritten.rewrites

      const slugPlan = slugPlans.get(post.metadata.name)!
      const contentMd = rewritten.text
      const text = plainText(contentMd)
      const short = text.length < SHORT_POST_CHARS
      if (short) {
        skippedEmpty.push({
          slug: slugPlan.slug,
          title: post.spec.title,
          length: text.length,
        })
      }

      const published = post.spec.visible === 'PUBLIC'
      // 原站即短文（<50 字）不直接发布，落草稿待人工补全，避免空页上线。
      const status: 'published' | 'draft' = published && !short ? 'published' : 'draft'
      const publishedAt = status === 'published' ? normalizeTimestamp(post.spec.publishTime) : null
      const createdAt =
        normalizeTimestamp(post.metadata.creationTimestamp) ??
        normalizeTimestamp(post.status?.lastModifyTime) ??
        nowIso()
      const updatedAt =
        normalizeTimestamp(post.status?.lastModifyTime) ??
        normalizeTimestamp(post.metadata.creationTimestamp) ??
        nowIso()

      const categoryRefs = post.spec.categories ?? []
      const categoryId =
        maps.categoryByHaloName.get(categoryRefs[0] ?? '') ?? uncategorized

      const tagIds: number[] = []
      for (const ref of post.spec.tags ?? []) {
        const id = maps.tagByHaloName.get(ref)
        if (id !== undefined && !tagIds.includes(id)) tagIds.push(id)
      }

      const excerpt =
        post.spec.excerpt?.raw?.trim() ||
        post.status?.excerpt?.trim() ||
        excerptFrom(contentMd) ||
        null

      let coverUrl = post.spec.cover?.trim() || null
      if (coverUrl) {
        const cover = rewriteUploadUrls(coverUrl, urlMap)
        linkRewrites += cover.rewrites
        coverUrl = cover.text || null
      }

      upsert.run({
        slug: slugPlan.slug,
        title: post.spec.title,
        excerpt,
        content_md: contentMd,
        cover_url: coverUrl,
        status,
        featured: post.spec.pinned ? 1 : 0,
        author: post.spec.owner ?? post.status?.contributors?.[0] ?? null,
        published_at: publishedAt,
        created_at: createdAt,
        updated_at: updatedAt,
        reading_minutes: readingTime(contentMd),
        category_id: categoryId,
      })
      const row = findBySlug.get(slugPlan.slug) as { id: number }
      clearTags.run(row.id)
      for (const tagId of tagIds) insertTagLink.run(row.id, tagId)

      conversion.h2Html += countMatches(html, /<h2\b/gi)
      conversion.h2Md += countMarkdownHeadings(contentMd, 2)
      conversion.h3Html += countMatches(html, /<h3\b/gi)
      conversion.h3Md += countMarkdownHeadings(contentMd, 3)
      conversion.imgHtml += countMatches(html, /<img\b/gi)
      conversion.imgMd += countMarkdownImages(contentMd)
      conversion.linkHtml += countMatches(html, /<a\b/gi)
      conversion.linkMd += countMarkdownLinks(contentMd)

      const htmlStructure = scanHtmlStructure(html)
      const markdownStructure = scanMarkdownStructure(contentMd)
      addStructure(structure, htmlStructure, markdownStructure)

      rows.push({
        slug: slugPlan.slug,
        title: post.spec.title,
        status,
        chars: text.length,
        readingMinutes: readingTime(contentMd),
        category:
          maps.categoryNameById.get(categoryId) ??
          (categoryId === uncategorized ? '未分类' : UNCATEGORIZED_CATEGORY),
        tags: tagIds.map((id) => maps.tagNameById.get(id) ?? String(id)),
        images: countMatches(contentMd, /!\[[^\]]*\]\(/g) + countMatches(contentMd, /<img\b/gi),
        rewrites: rewritten.rewrites,
        htmlBytes: html.length,
        cleanedBytes: cleanedHtml.length,
        mdBytes: contentMd.length,
        tableHtml: htmlStructure.tables,
        tableMd: markdownStructure.tables,
        preHtml: htmlStructure.codeBlocks,
        preLangHtml: htmlStructure.codeBlocksWithLanguage,
        preMd: markdownStructure.fences,
        preLangMd: markdownStructure.fencesWithLanguage,
        imgHtml: htmlStructure.images,
        imgSizedHtml: htmlStructure.sizedImages,
        imgMd: markdownStructure.images,
        imgSizedMd: markdownStructure.sizedImages,
        bareHtmlMd: markdownStructure.bareHtml,
      })
    }
  })
  run()

  rows.sort((a, b) => a.slug.localeCompare(b.slug))

  const summary: ImportSummary = {
    posts_imported: alive.length,
    posts_skipped_empty: skippedEmpty,
    slug_rewritten: slugRewrites(slugPlans),
    html_bytes_before: htmlBytesBefore,
    html_bytes_after: htmlBytesAfter,
    categories: bundle.categories.length,
    tags: bundle.tags.length,
    media: urlMap.size,
    link_rewrites: linkRewrites,
    attachments_missing: [],
    unresolved_upload_refs: [...unresolvedRefs].sort(),
    singlepages_skipped: bundle.singlePages.filter((page) => !page.spec.deleted).length,
    moments_skipped: bundle.moments,
    comments_skipped: bundle.comments,
    tables_html: 0,
    tables_md: 0,
    table_header_promoted: 0,
    code_blocks_html: 0,
    code_blocks_with_language_md: 0,
    code_language_inferred_label: 0,
    code_language_inferred_code: 0,
    code_language_unresolved: 0,
    images_html: 0,
    images_with_size_md: 0,
    bare_html_md: 0,
    dry_run: false,
  }
  applyStructure(summary, structure, normalizeStats)

  return { summary, rows, conversion, structure, normalize: normalizeStats }
}

// ---------------------------------------------------------------------------
// 统计（dry-run 与报告共用）
// ---------------------------------------------------------------------------

interface Analysis {
  bundle: HaloBundle
  plans: AttachmentPlan[]
  previewUrlMap: Map<string, string>
  preview: {
    posts: number
    short: Array<{ slug: string; title: string; length: number }>
    slugRewrites: Array<{ from: string; to: string }>
    htmlBytesBefore: number
    htmlBytesAfter: number
    rewrites: number
    unresolved: string[]
    conversion: ConversionTotals
    structure: StructureTotals
    normalize: NormalizeStats
  }
}

function analyze(
  bundle: HaloBundle,
  plans: AttachmentPlan[],
  urlMap: Map<string, string>,
  patchStats: PatchStats,
): Analysis {
  const turndown = createTurndown()
  const alive = bundle.posts.filter((post) => !post.spec.deleted)
  const snapshots = new Map(bundle.snapshots.map((snapshot) => [snapshot.metadata.name, snapshot]))
  const slugPlans = planSlugs(alive)
  const short: Analysis['preview']['short'] = []
  const unresolved = new Set<string>()
  let rewrites = 0
  let htmlBytesBefore = 0
  let htmlBytesAfter = 0
  const structure = emptyStructureTotals()
  const normalizeStats = emptyNormalizeStats()
  const conversion: ConversionTotals = {
    h2Html: 0,
    h2Md: 0,
    h3Html: 0,
    h3Md: 0,
    imgHtml: 0,
    imgMd: 0,
    linkHtml: 0,
    linkMd: 0,
  }

  for (const post of alive) {
    const html = reconstructHtml(post, snapshots, patchStats)
    const cleanedHtml = preprocessHtml(html, normalizeStats)
    htmlBytesBefore += html.length
    htmlBytesAfter += cleanedHtml.length
    const markdown = turndown.turndown(cleanedHtml)
    const rewritten = rewriteUploadUrls(markdown, urlMap)
    rewrites += rewritten.rewrites
    for (const ref of rewritten.unresolved) unresolved.add(ref)
    addStructure(structure, scanHtmlStructure(html), scanMarkdownStructure(rewritten.text))

    const text = plainText(rewritten.text)
    if (text.length < SHORT_POST_CHARS) {
      const slugPlan = slugPlans.get(post.metadata.name)!
      short.push({ slug: slugPlan.slug, title: post.spec.title, length: text.length })
    }

    conversion.h2Html += countMatches(html, /<h2\b/gi)
    conversion.h2Md += countMarkdownHeadings(rewritten.text, 2)
    conversion.h3Html += countMatches(html, /<h3\b/gi)
    conversion.h3Md += countMarkdownHeadings(rewritten.text, 3)
    conversion.imgHtml += countMatches(html, /<img\b/gi)
    conversion.imgMd += countMarkdownImages(rewritten.text)
    conversion.linkHtml += countMatches(html, /<a\b/gi)
    conversion.linkMd += countMarkdownLinks(rewritten.text)
  }

  return {
    bundle,
    plans,
    previewUrlMap: urlMap,
    preview: {
      posts: alive.length,
      short,
      slugRewrites: slugRewrites(slugPlans),
      htmlBytesBefore,
      htmlBytesAfter,
      rewrites,
      unresolved: [...unresolved].sort(),
      conversion,
      structure,
      normalize: normalizeStats,
    },
  }
}

/** dry-run：用当前 uploads 目录模拟目标文件名，得到可预估的 /uploads 映射。 */
async function previewUrlMap(plans: AttachmentPlan[]): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  for (const plan of plans) {
    if (!plan.exists) continue
    const desired = sanitizeFileName(plan.displayName) || 'halo-file'
    map.set(plan.displayName, mediaUrlForName(desired))
  }
  return map
}

// ---------------------------------------------------------------------------
// 报告
// ---------------------------------------------------------------------------

function formatPercent(html: number, md: number): string {
  if (html === 0) return md === 0 ? '0%' : '—'
  return `${(((md - html) / html) * 100).toFixed(1)}%`
}

function renderReport(
  options: ImportOptions,
  summary: ImportSummary,
  rows: PostReportRow[],
  conversion: ConversionTotals,
  normalize: NormalizeStats,
  patchStats: PatchStats,
  plans: AttachmentPlan[],
): string {
  const generatedAt = nowIso()
  const missing = plans.filter((plan) => !plan.exists)
  const lines: string[] = []
  lines.push('# Halo 备份导入报告', '')
  lines.push(`- 生成时间：${generatedAt}`)
  lines.push(`- 数据源：\`${options.dataPath}\``)
  lines.push(`- 附件目录：\`${options.attachmentsDir}\``)
  lines.push('', '## 摘要', '', '```json', JSON.stringify(summary, null, 2), '```', '')
  const mdBytes = rows.reduce((sum, row) => sum + row.mdBytes, 0)
  const savedRatio =
    summary.html_bytes_before > 0 ? 1 - summary.html_bytes_after / summary.html_bytes_before : 0
  lines.push('## HTML 清洗', '')
  lines.push(
    `- 清洗前 HTML：${summary.html_bytes_before} bytes → 清洗后：${summary.html_bytes_after} bytes（降幅 ${(savedRatio * 100).toFixed(1)}%）；content_md 合计 ${mdBytes} bytes。`,
  )
  lines.push(
    '- 去掉 style/id/空 class 与无语义 span（保留 color/font-weight 语义），解包纯布局 div（halo-table-wrapper / align=center / 无 class 包裹层）。',
  )
  lines.push(
    '- 表格：移除 colgroup（宽度交给博客 CSS）、压平 td/th 里的 p/div/br、首行无表头时提升为 `<th>`，保证输出标准 GFM 表格；带尺寸图片输出内联 `<img width height>`，裸 div/span/script 混排降为 0。',
  )
  lines.push('')
  lines.push('## 文章', '')
  lines.push(
    '| slug | 标题 | 状态 | 正文字数 | 阅读分钟 | 分类 | 标签 | 图片 | 链接改写 | 原 HTML | 清洗后 | MD |',
  )
  lines.push('|---|---|---|---:|---:|---|---|---:|---:|---:|---:|---:|')
  for (const row of rows) {
    lines.push(
      `| ${row.slug} | ${row.title.replace(/\|/g, '\\|')} | ${row.status} | ${row.chars} | ${row.readingMinutes} | ${row.category} | ${row.tags.join('、') || '—'} | ${row.images} | ${row.rewrites} | ${row.htmlBytes} | ${row.cleanedBytes} | ${row.mdBytes} |`,
    )
  }
  lines.push('')
  lines.push('## slug 规范化（`.` → `-`，其余非法字符按 slugify 兜底）', '')
  lines.push('| 原 slug | 导入 slug |')
  lines.push('|---|---|')
  if (summary.slug_rewritten.length === 0) lines.push('| — | 无（全部合法） |')
  else {
    for (const item of summary.slug_rewritten) {
      lines.push(`| ${item.from} | ${item.to} |`)
    }
  }
  lines.push('')
  lines.push('## 空正文/短文（正文 <50 字，导入为 draft，原站即短文）', '')
  lines.push('| slug | 标题 | 正文字数 | 状态 | 备注 |')
  lines.push('|---|---|---:|---|---|')
  if (summary.posts_skipped_empty.length === 0) lines.push('| — | 无 | 0 | — | — |')
  else {
    for (const item of summary.posts_skipped_empty) {
      lines.push(
        `| ${item.slug} | ${item.title.replace(/\|/g, '\\|')} | ${item.length} | draft | 原站即短文 |`,
      )
    }
  }
  lines.push('')
  lines.push('## 附件', '')
  lines.push(
    `- 备份中附件记录：${plans.length} 条；可用文件：${plans.length - missing.length} 个；缺失：${missing.length} 个。`,
  )
  if (missing.length > 0) {
    lines.push('', '| 文件 | 备份路径 | 记录大小（bytes） |')
    lines.push('|---|---|---:|')
    for (const plan of missing) {
      lines.push(
        `| ${plan.displayName.replace(/\|/g, '\\|')} | \`${plan.relativePath}\` | ${plan.bytes || '未知'} |`,
      )
    }
  }
  if (summary.unresolved_upload_refs.length > 0) {
    lines.push('', '正文中未能映射的 /upload 引用（保持原样）：')
    for (const ref of summary.unresolved_upload_refs) lines.push(`- \`${ref}\``)
  }
  lines.push('')
  lines.push('## 转换抽检（原 HTML vs Markdown）', '')
  lines.push('| 元素 | HTML | Markdown | 偏差 |')
  lines.push('|---|---:|---:|---:|')
  lines.push(`| h2 | ${conversion.h2Html} | ${conversion.h2Md} | ${formatPercent(conversion.h2Html, conversion.h2Md)} |`)
  lines.push(`| h3 | ${conversion.h3Html} | ${conversion.h3Md} | ${formatPercent(conversion.h3Html, conversion.h3Md)} |`)
  lines.push(`| img | ${conversion.imgHtml} | ${conversion.imgMd} | ${formatPercent(conversion.imgHtml, conversion.imgMd)} |`)
  lines.push(`| a | ${conversion.linkHtml} | ${conversion.linkMd} | ${formatPercent(conversion.linkHtml, conversion.linkMd)} |`)
  lines.push('')
  lines.push('## 结构对比（逐篇）', '')
  lines.push('| slug | table HTML→MD | pre HTML→MD（带语言） | img HTML→MD（带尺寸） | 裸 HTML |')
  lines.push('|---|---:|---:|---:|---:|')
  const sum = (pick: (row: PostReportRow) => number): number =>
    rows.reduce((total, row) => total + pick(row), 0)
  for (const row of rows) {
    lines.push(
      `| ${row.slug} | ${row.tableHtml} → ${row.tableMd} | ${row.preHtml} → ${row.preMd}（${row.preLangHtml} → ${row.preLangMd}） | ${row.imgHtml} → ${row.imgMd}（${row.imgSizedHtml} → ${row.imgSizedMd}） | ${row.bareHtmlMd} |`,
    )
  }
  lines.push(
    `| **合计** | ${sum((row) => row.tableHtml)} → ${sum((row) => row.tableMd)} | ${sum((row) => row.preHtml)} → ${sum((row) => row.preMd)}（${sum((row) => row.preLangHtml)} → ${sum((row) => row.preLangMd)}） | ${sum((row) => row.imgHtml)} → ${sum((row) => row.imgMd)}（${sum((row) => row.imgSizedHtml)} → ${sum((row) => row.imgSizedMd)}） | ${sum((row) => row.bareHtmlMd)} |`,
  )
  lines.push('')
  lines.push('## 表格与代码块规整', '')
  lines.push(
    `- 表格 ${normalize.tables} 个；首行无表头、已提升为表头：${normalize.headerPromoted} 个；压平单元格：${normalize.cellsFlattened} 个；移除 colgroup：${normalize.colgroupsRemoved} 个。`,
  )
  lines.push(
    `- 代码块 ${normalize.code.total} 个：HTML 显式语言 ${normalize.code.explicit}；相邻 label 推断 ${normalize.code.inferredFromLabel}；内容特征推断 ${normalize.code.inferredFromCode}；仍无法判断（空围栏）${normalize.code.unresolved}。`,
  )
  lines.push('')
  lines.push('## 快照补丁容错', '')
  lines.push(
    `- 非 JSON rawPatch：${patchStats.badPatches}；无效操作：${patchStats.badOps}；定位失败：${patchStats.locateFailures}；缺失 baseSnapshot：${patchStats.missingBase}`,
  )
  lines.push('')
  lines.push('## 未导入内容', '')
  lines.push(`- 自定义页面（singlepages）：${summary.singlepages_skipped} 个（当前数据模型没有 pages 表）`)
  lines.push(`- 瞬间（moments）：${summary.moments_skipped} 条`)
  lines.push(`- 评论（comments）：${summary.comments_skipped} 条`)
  lines.push('')
  lines.push('> 快照补丁方向以实测为准：`source` 为旧行（定位），`target` 为新行（替换）；')
  lines.push('> 正文 = baseSnapshot 内容 + releaseSnapshot 补丁。详见 docs/halo-import-plan.md。')
  lines.push('')
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function usage(): string {
  return [
    'Usage: npm run import-halo -w apps/admin -- --data <extensions.data> [--attachments <dir>] [--dry-run]',
    '',
    '  --data <path>         Halo 备份的 extensions.data（必填）',
    '  --attachments <dir>   附件根目录（默认：<data 所在目录>/workdir/attachments）',
    '  --dry-run             只解析与统计，不写数据库、不复制文件、不写报告',
    '  --help, -h            显示帮助',
  ].join('\n')
}

function parseArgs(argv: string[]): ImportOptions | null {
  let dataPath: string | null = null
  let attachmentsDir: string | null = null
  let dryRun = false

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--data') {
      dataPath = argv[index + 1] ?? null
      index += 1
    } else if (arg.startsWith('--data=')) {
      dataPath = arg.slice('--data='.length)
    } else if (arg === '--attachments') {
      attachmentsDir = argv[index + 1] ?? null
      index += 1
    } else if (arg.startsWith('--attachments=')) {
      attachmentsDir = arg.slice('--attachments='.length)
    } else if (arg === '--dry-run') {
      dryRun = true
    } else if (arg === '--help' || arg === '-h') {
      console.log(usage())
      process.exit(0)
    } else {
      console.error(`[import-halo] unknown argument: ${arg}\n${usage()}`)
      process.exit(2)
    }
  }

  if (!dataPath) {
    console.error(`[import-halo] --data is required\n${usage()}`)
    process.exit(2)
  }

  const resolvedData = path.resolve(dataPath)
  const resolvedAttachments = attachmentsDir
    ? path.resolve(attachmentsDir)
    : path.join(path.dirname(resolvedData), 'workdir', 'attachments')

  return { dataPath: resolvedData, attachmentsDir: resolvedAttachments, dryRun }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  if (!options) return

  const patchStats: PatchStats = {
    badPatches: 0,
    badOps: 0,
    locateFailures: 0,
    missingBase: 0,
  }

  const bundle = await loadBundle(options.dataPath)
  const plans = await planAttachments(bundle.attachments, options.attachmentsDir)
  const missing = plans.filter((plan) => !plan.exists).map((plan) => plan.displayName)

  if (options.dryRun) {
    const previewMap = await previewUrlMap(plans)
    const analysis = analyze(bundle, plans, previewMap, patchStats)
    const summary: ImportSummary = {
      posts_imported: analysis.preview.posts,
      posts_skipped_empty: analysis.preview.short,
      slug_rewritten: analysis.preview.slugRewrites,
      html_bytes_before: analysis.preview.htmlBytesBefore,
      html_bytes_after: analysis.preview.htmlBytesAfter,
      categories: bundle.categories.length,
      tags: bundle.tags.length,
      media: plans.filter((plan) => plan.exists).length,
      link_rewrites: analysis.preview.rewrites,
      attachments_missing: missing,
      unresolved_upload_refs: analysis.preview.unresolved,
      singlepages_skipped: bundle.singlePages.filter((page) => !page.spec.deleted).length,
      moments_skipped: bundle.moments,
      comments_skipped: bundle.comments,
      tables_html: 0,
      tables_md: 0,
      table_header_promoted: 0,
      code_blocks_html: 0,
      code_blocks_with_language_md: 0,
      code_language_inferred_label: 0,
      code_language_inferred_code: 0,
      code_language_unresolved: 0,
      images_html: 0,
      images_with_size_md: 0,
      bare_html_md: 0,
      dry_run: true,
    }
    applyStructure(summary, analysis.preview.structure, analysis.preview.normalize)
    console.log('[import-halo] dry-run：未写数据库、未复制文件')
    console.log(
      `[import-halo] 文章 ${summary.posts_imported}（短文转草稿 ${summary.posts_skipped_empty.length}）；` +
        `slug 改写 ${summary.slug_rewritten.length}；` +
        `分类 ${summary.categories}；标签 ${summary.tags}；附件 ${summary.media}/${plans.length}；` +
        `链接改写 ${summary.link_rewrites}；缺失附件 ${missing.length}`,
    )
    if (summary.slug_rewritten.length > 0) {
      console.log(
        '[import-halo] slug 改写：' +
          summary.slug_rewritten.map((item) => `${item.from} → ${item.to}`).join('；'),
      )
    }
    if (summary.html_bytes_before > 0) {
      const saved = 1 - summary.html_bytes_after / summary.html_bytes_before
      console.log(
        `[import-halo] HTML 清洗：${summary.html_bytes_before} → ${summary.html_bytes_after} bytes（${(saved * 100).toFixed(1)}%）`,
      )
    }
    console.log(
      `[import-halo] 结构：table ${summary.tables_html} → ${summary.tables_md}；` +
        `pre ${summary.code_blocks_html} → ${summary.code_blocks_with_language_md}（带语言）；` +
        `img ${summary.images_html} → ${summary.images_with_size_md}（带尺寸）；` +
        `裸 HTML ${summary.bare_html_md}；表头提升 ${summary.table_header_promoted}`,
    )
    console.log(
      `[import-halo] 代码语言：显式 ${analysis.preview.normalize.code.explicit}；` +
        `label 推断 ${analysis.preview.normalize.code.inferredFromLabel}；` +
        `内容推断 ${analysis.preview.normalize.code.inferredFromCode}；` +
        `未判定 ${analysis.preview.normalize.code.unresolved}`,
    )
    if (missing.length > 0) console.log(`[import-halo] 缺失附件：${missing.join('、')}`)
    console.log(JSON.stringify(summary))
    return
  }

  // 导入会重写文章正文/标签，先留一份一致快照再打开库。
  const snapshot = await preOpSnapshot('import-halo')
  if (snapshot) console.log(`[import-halo] 快照：${snapshot.file}（${snapshot.bytes} bytes）`)

  const db = getDb()
  const summary: ImportSummary = {
    posts_imported: 0,
    posts_skipped_empty: [],
    slug_rewritten: [],
    html_bytes_before: 0,
    html_bytes_after: 0,
    categories: 0,
    tags: 0,
    media: 0,
    link_rewrites: 0,
    attachments_missing: missing,
    unresolved_upload_refs: [],
    singlepages_skipped: bundle.singlePages.filter((page) => !page.spec.deleted).length,
    moments_skipped: bundle.moments,
    comments_skipped: bundle.comments,
    tables_html: 0,
    tables_md: 0,
    table_header_promoted: 0,
    code_blocks_html: 0,
    code_blocks_with_language_md: 0,
    code_language_inferred_label: 0,
    code_language_inferred_code: 0,
    code_language_unresolved: 0,
    images_html: 0,
    images_with_size_md: 0,
    bare_html_md: 0,
    dry_run: false,
    report: path.relative(repoRoot, REPORT_PATH),
  }

  const maps = importTaxonomy(bundle, db)
  const media = await importMedia(plans, db)
  const imported = importPosts(bundle, new Map(bundle.snapshots.map((s) => [s.metadata.name, s])), maps, media.urlMap, db, patchStats)

  summary.posts_imported = imported.summary.posts_imported
  summary.posts_skipped_empty = imported.summary.posts_skipped_empty
  summary.slug_rewritten = imported.summary.slug_rewritten
  summary.html_bytes_before = imported.summary.html_bytes_before
  summary.html_bytes_after = imported.summary.html_bytes_after
  summary.categories = imported.summary.categories
  summary.tags = imported.summary.tags
  summary.media = media.imported
  summary.link_rewrites = imported.summary.link_rewrites
  summary.unresolved_upload_refs = imported.summary.unresolved_upload_refs
  applyStructure(summary, imported.structure, imported.normalize)

  const report = renderReport(
    options,
    summary,
    imported.rows,
    imported.conversion,
    imported.normalize,
    patchStats,
    plans,
  )
  await fs.writeFile(REPORT_PATH, report, 'utf8')

  const savedRatio =
    summary.html_bytes_before > 0 ? 1 - summary.html_bytes_after / summary.html_bytes_before : 0
  console.log(
    `[import-halo] 完成：文章 ${summary.posts_imported}（短文转草稿 ${summary.posts_skipped_empty.length}）；` +
      `slug 改写 ${summary.slug_rewritten.length}；` +
      `HTML 清洗 ${summary.html_bytes_before} → ${summary.html_bytes_after} bytes（${(savedRatio * 100).toFixed(1)}%）；` +
      `分类 ${summary.categories}；标签 ${summary.tags}；媒体 ${summary.media}（新建 ${media.created}，复用 ${media.reused}）；` +
      `链接改写 ${summary.link_rewrites}；缺失附件 ${missing.length}`,
  )
  console.log(
    `[import-halo] 结构：table ${summary.tables_html} → ${summary.tables_md}；` +
      `pre ${summary.code_blocks_html} → ${summary.code_blocks_with_language_md}（带语言）；` +
      `img ${summary.images_html} → ${summary.images_with_size_md}（带尺寸）；` +
      `裸 HTML ${summary.bare_html_md}；表头提升 ${summary.table_header_promoted}`,
  )
  console.log(
    `[import-halo] 代码语言：显式 ${imported.normalize.code.explicit}；` +
      `label 推断 ${imported.normalize.code.inferredFromLabel}；` +
      `内容推断 ${imported.normalize.code.inferredFromCode}；` +
      `未判定 ${imported.normalize.code.unresolved}`,
  )
  console.log(`[import-halo] 报告：${summary.report}`)
  console.log(JSON.stringify(summary))
}

main().catch((error) => {
  console.error('[import-halo] 导入失败：', error)
  process.exit(1)
})
