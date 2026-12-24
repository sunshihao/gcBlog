/**
 * Code-window upgrade (blog-cbc) — runs at build time, after `renderMarkdown`
 * has turned fenced blocks into `<pre><code class="hljs language-*">`.
 *
 * It replaces each language-tagged code block with the Dream2 code window:
 * macOS dots, language badge, copy / run buttons, per-line spans for the CSS
 * line-number counter, `{3,5-7}` line highlighting, diff +/- colouring and
 * folding for blocks longer than 20 lines.
 *
 * The fence info string (which marked's HTML no longer carries) is recovered
 * by re-lexing the source with the same `MARKED_OPTIONS`; the Nth code token
 * always corresponds to the Nth `<pre><code>` in the rendered HTML.
 *
 * No new runtime dependencies: marked is already the renderer, the line
 * numbers are a CSS counter, copy uses the clipboard API and run uses a
 * sandboxed iframe (wired in BaseLayout's inline script).
 */

import { MARKED_OPTIONS } from '@gascity/shared';
import { Marked } from 'marked';

export interface CodeWindowOptions {
  /** Render the copy button (theme `enhance.code_copy`). */
  copy?: boolean;
  /** Collapse blocks longer than this many lines (default 20). */
  foldAfter?: number;
}

interface CodeToken {
  lang: string;
  text: string;
}

const CODE_BLOCK_RE = /<pre><code([^>]*)>([\s\S]*?)<\/code><\/pre>/g;
const TAG_RE = /<[^>]+>|[^<]+/g;

const lexer = new Marked();
lexer.setOptions({ ...MARKED_OPTIONS });

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function tagName(tag: string): string {
  const match = tag.match(/^<\/?([a-zA-Z][\w:-]*)/);
  return match ? match[1].toLowerCase() : '';
}

function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, '');
}

/** Every `code` token in document order, including indented code blocks. */
function collectCodeTokens(tokens: unknown[], out: CodeToken[]): void {
  for (const raw of tokens) {
    if (!raw || typeof raw !== 'object') continue;
    const token = raw as Record<string, unknown>;
    if (token.type === 'code') {
      out.push({
        lang: typeof token.lang === 'string' ? token.lang : '',
        text: typeof token.text === 'string' ? token.text : '',
      });
      continue;
    }
    const items = token.items;
    if (Array.isArray(items)) {
      for (const item of items) {
        const children = (item as Record<string, unknown> | null)?.tokens;
        if (Array.isArray(children)) collectCodeTokens(children, out);
      }
      continue;
    }
    if (Array.isArray(token.tokens)) collectCodeTokens(token.tokens, out);
  }
}

/**
 * Split highlight.js markup into balanced per-line snippets. A span that
 * crosses a newline is closed at the end of the line and reopened at the
 * start of the next, mirroring the old runtime splitter.
 */
export function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [];
  const stack: string[] = [];
  let current = '';

  const closeOpen = (): string => {
    let out = '';
    for (let i = stack.length - 1; i >= 0; i -= 1) out += `</${tagName(stack[i])}>`;
    return out;
  };

  const startLine = () => {
    lines.push(current + closeOpen());
    current = stack.join('');
  };

  TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TAG_RE.exec(html)) !== null) {
    const token = match[0];
    if (token.startsWith('<')) {
      if (token.startsWith('</')) {
        const name = tagName(token);
        for (let i = stack.length - 1; i >= 0; i -= 1) {
          if (tagName(stack[i]) === name) {
            stack.splice(i, 1);
            break;
          }
        }
        current += token;
      } else {
        if (!token.endsWith('/>')) stack.push(token);
        current += token;
      }
    } else {
      const parts = token.split('\n');
      for (let i = 0; i < parts.length; i += 1) {
        if (i > 0) startLine();
        current += parts[i];
      }
    }
  }
  lines.push(current + closeOpen());

  // Fenced blocks end with a newline inside <code>; drop the empty tail.
  while (lines.length > 1 && stripTags(lines[lines.length - 1]).length === 0) {
    lines.pop();
  }
  return lines;
}

/** `{2,5-7}` → line numbers (1-based). */
function parseHighlightLines(info: string): Set<number> {
  const lines = new Set<number>();
  const spec = info.match(/\{([0-9\s,-]+)\}/);
  if (!spec) return lines;
  for (const part of spec[1].split(',')) {
    const range = part.trim().match(/^(\d+)\s*(?:-\s*(\d+))?$/);
    if (!range) continue;
    const start = Number(range[1]);
    const end = range[2] ? Number(range[2]) : start;
    if (end < start) continue;
    for (let n = start; n <= end; n += 1) lines.add(n);
  }
  return lines;
}

type RunMode = 'html' | 'js' | null;

/** `html … preview` → html preview; `js … run` → JS runner. */
function parseRunMode(info: string): RunMode {
  const parts = info.trim().split(/\s+/);
  const language = (parts[0] ?? '').toLowerCase();
  const flags = parts.slice(1).map((flag) => flag.toLowerCase());
  if (language === 'html' && flags.includes('preview')) return 'html';
  if (language === 'js' && flags.includes('run')) return 'js';
  return null;
}

function buildWindow(
  attrs: string,
  highlighted: string,
  token: CodeToken,
  options: Required<CodeWindowOptions>,
): string | null {
  const info = token.lang.trim();
  const language = (info.split(/\s+/)[0] ?? '').toLowerCase();
  if (!language) return null;

  const rawLines = token.text.replace(/\n$/, '').split('\n');
  const lines = splitHighlightedLines(highlighted);
  // A mismatch means we cannot trust the line split — keep the plain block
  // rather than rendering wrong line numbers / highlights.
  if (lines.length !== rawLines.length) return null;

  const highlight = parseHighlightLines(info);
  const isDiff = language === 'diff';
  const runMode = parseRunMode(info);
  const lineCount = lines.length;

  const lineHtml = lines
    .map((line, index) => {
      const classes = ['code-line'];
      if (highlight.has(index + 1)) classes.push('is-highlight');
      if (isDiff) {
        const first = rawLines[index]?.[0];
        if (first === '+') classes.push('is-add');
        else if (first === '-') classes.push('is-del');
      }
      return `<span class="${classes.join(' ')}">${line}</span>`;
    })
    .join('');

  const buttons: string[] = [];
  if (runMode) {
    buttons.push(
      `<button type="button" class="code-window__button" data-code-run="${runMode}" hidden>运行</button>`,
    );
  }
  if (options.copy) {
    buttons.push(
      '<button type="button" class="code-window__button code-window__copy" data-code-copy ' +
        'aria-label="复制代码" title="复制代码" hidden>' +
        '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" ' +
        'stroke-width="1.4" aria-hidden="true" focusable="false">' +
        '<rect x="5" y="5" width="8" height="8.5" rx="1.2"/>' +
        '<path d="M3.5 11V3.2A1.2 1.2 0 0 1 4.7 2h6.1"/></svg></button>',
    );
  }

  const foldable = lineCount > options.foldAfter;
  const folded = foldable;
  const foldBar = foldable
    ? `<div class="code-window__foldbar">` +
      `<button type="button" class="code-window__button" data-code-fold ` +
      `aria-expanded="${folded ? 'false' : 'true'}">` +
      `${folded ? `展开全部 ${lineCount} 行` : '折叠代码'}</button></div>`
    : '';

  return (
    `<div class="code-window${folded ? ' is-folded' : ''}" ` +
    `data-lang="${escapeHtml(language)}" data-lines="${lineCount}">` +
    `<div class="code-window__bar">` +
    `<span class="code-window__dots" aria-hidden="true"><i></i><i></i><i></i></span>` +
    `<span class="code-window__lang">${escapeHtml(language)}</span>` +
    `<span class="code-window__actions">${buttons.join('')}</span>` +
    `</div>` +
    `<pre><code${attrs}>${lineHtml}</code></pre>` +
    `<div class="code-window__preview" data-code-preview hidden></div>` +
    foldBar +
    `</div>`
  );
}

/**
 * Upgrade language-tagged fenced code blocks in `html` to code windows.
 * `markdown` must be the source that produced `html` (fence info recovery).
 */
export function enhanceCodeWindows(
  html: string,
  markdown: string,
  options: CodeWindowOptions = {},
): string {
  if (!markdown.includes('```') && !markdown.includes('~~~')) return html;

  const tokens: CodeToken[] = [];
  collectCodeTokens(lexer.lexer(markdown), tokens);
  if (tokens.length === 0) return html;

  const resolved: Required<CodeWindowOptions> = {
    copy: options.copy ?? true,
    foldAfter: options.foldAfter ?? 20,
  };

  const blocks = Array.from(html.matchAll(CODE_BLOCK_RE));
  // Raw HTML in the markdown can add <pre><code> pairs of its own; if the
  // counts disagree the token↔block mapping is unsafe, so leave it alone.
  if (blocks.length !== tokens.length) return html;

  let cursor = 0;
  let changed = false;
  const output = html.replace(
    CODE_BLOCK_RE,
    (block: string, attrs: string, inner: string) => {
      const token = tokens[cursor];
      cursor += 1;
      if (!token || !/language-/.test(attrs)) return block;
      const windowHtml = buildWindow(attrs, inner, token, resolved);
      if (!windowHtml) return block;
      changed = true;
      return windowHtml;
    },
  );

  return changed ? output : html;
}
