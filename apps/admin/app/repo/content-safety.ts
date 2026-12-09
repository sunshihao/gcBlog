/**
 * 正文安全校验（导入用）：把「代码块」与「行内代码」剥掉之后再查注入。
 *
 * 背景：Halo 导入的文章里，```js 代码块里经常出现示例 `<script lang="jsx">`，
 * 那是**要被展示的代码**，不是注入。旧实现拿整篇正则匹配，导致正常文章无法导入
 * （`posts[2].content_md: script_not_allowed`）。真正的注入只可能出现在正文
 * 普通段落里，所以剥掉代码区再判定即可。
 */

/** 围栏代码块：``` 或 ~~~，允许任意语言标记与缩进。 */
const FENCE_RE = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\1[^\n]*$/gm

/** 行内代码：单反引号或双反引号包裹。 */
const INLINE_CODE_RE = /(`+)(?:[^`]|(?!\1)`)*\1/g

/** 把匹配到的片段替换为等长空白（保留换行，行号不乱）。 */
const blank = (match: string): string => match.replace(/[^\n]/g, ' ')

/**
 * 把 Markdown 里的代码区替换为等长空白，保留换行以便按原文件报行号。
 * 未闭合的围栏按「没有代码块」处理（宁可多查，也不放过尾部注入）。
 */
export function stripCodeRegions(markdown: string): string {
  return markdown.replace(FENCE_RE, blank).replace(INLINE_CODE_RE, blank)
}

export type UnsafeRule = 'script' | 'inline_handler' | 'javascript_url'

export interface UnsafeContentHit {
  rule: UnsafeRule
  /** 1 起的行号（相对原始 Markdown）。 */
  line: number
  /** 命中位置前后最多 80 字的片段，便于定位。 */
  snippet: string
  /** 命中位置在原文中的偏移。 */
  index: number
}

const RULES: ReadonlyArray<{ rule: UnsafeRule; re: RegExp }> = [
  { rule: 'script', re: /<\s*script\b/i },
  { rule: 'inline_handler', re: /\son[a-z]+\s*=/i },
  // HTML 属性形式 `href="javascript:…"` 与 Markdown 链接形式 `](javascript:…)` 都要拦。
  { rule: 'javascript_url', re: /(?:href|src)\s*=\s*["']?\s*javascript:|]\(\s*javascript:/i },
]

/**
 * 检查正文是否含真正的注入；返回最靠前的一处命中，安全时返回 null。
 * 代码块与行内代码里的内容一律跳过。
 */
export function findUnsafeContent(markdown: string): UnsafeContentHit | null {
  const stripped = stripCodeRegions(markdown)
  let best: UnsafeContentHit | null = null

  for (const { rule, re } of RULES) {
    const match = re.exec(stripped)
    if (!match) continue
    const index = match.index
    const hit: UnsafeContentHit = {
      rule,
      index,
      line: stripped.slice(0, index).split('\n').length,
      snippet: markdown
        .slice(Math.max(0, index - 40), Math.min(markdown.length, index + 40))
        .replace(/\s+/g, ' ')
        .trim(),
    }
    if (!best || hit.index < best.index) best = hit
  }
  return best
}
