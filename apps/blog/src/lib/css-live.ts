/**
 * Live CSS previews in article prose.
 *
 * Build-time `enhanceCodeWindows` (and the runtime fallback in BaseLayout)
 * turn fenced code into `.code-window` blocks. This module upgrades blocks
 * whose language is `css` (or untagged fenced blocks that look like CSS)
 * into a small live playground:
 *
 * - the code block becomes an editable textarea;
 * - a sandboxed iframe beside (desktop) / below (mobile) the editor renders
 *   the CSS against a small demo DOM derived from the selectors in the CSS;
 * - typing updates the iframe on the next frame, so edits are reflected
 *   immediately;
 * - a reset button restores the original snippet.
 *
 * No framework and no network requests: everything runs locally.
 */

type PreviewTheme = 'light' | 'dark';

interface DemoPlan {
  classes: string[];
  tags: string[];
  childCount: number;
  hasCanvas: boolean;
  stackBaseline: boolean;
}

const TEXT_TAGS: Record<string, string> = {
  button: '按钮',
  a: '链接',
  p: '这是一段示例文字。',
  h1: '标题一',
  h2: '标题二',
  h3: '标题三',
  h4: '标题四',
  span: '示例文本',
  strong: '加粗文本',
  em: '强调文本',
  label: '标签',
  input: '',
  img: '',
  hr: '',
};

function demoBaseCss(theme: PreviewTheme): string {
  const dark = theme === 'dark';
  const pageBg = dark ? '#10131c' : '#ffffff';
  const pageFg = dark ? '#d9dfe8' : '#1f2937';
  const rootFg = dark ? '#aeb9ca' : '#334155';
  const childBg = dark ? 'rgba(217, 223, 232, 0.09)' : 'rgba(15, 23, 42, 0.06)';
  const childFg = dark ? '#b6c0d0' : '#475569';
  return `
*, *::before, *::after { box-sizing: border-box; }
:where(html) { color-scheme: ${dark ? 'dark' : 'light'}; }
:where(html, body) { margin: 0; }
:where(body) {
  padding: 16px;
  background: ${pageBg};
  color: ${pageFg};
  font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
}
:where(.css-demo) {
  display: flex;
  flex-direction: column;
  gap: 18px;
  align-items: flex-start;
  min-height: 120px;
}
:where(.css-demo-root) {
  display: flex;
  width: 100%;
  gap: 4px;
  align-items: center;
  justify-content: center;
  text-align: center;
  color: ${rootFg};
}
:where(.css-demo-root.css-demo-stack) { flex-direction: column; }
:where([data-demo-child]) {
  display: flex;
  flex: 1 1 0;
  min-height: 2.5rem;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: ${childBg};
  color: ${childFg};
  font-size: 12px;
}
:where(ul, ol) { margin: 0; padding-left: 1.2em; }
:where(li) { padding: 0.15rem 0; }
:where(canvas) { display: block; }
`;
}

function looksLikeCss(source: string): boolean {
  const text = source.trim();
  if (!text || !text.includes('{') || !text.includes('}')) return false;
  if (/<\/?[a-z][^>]*>/i.test(text)) return false;
  // 注意不能把 CSS 的 var(--x) / @import 误判成 JS 关键字。
  if (/\b(?:function|const|let|return)\b|=>|\bvar\s+[A-Za-z_$]/.test(text)) return false;
  if (/^[[{]/.test(text)) return false; // JSON / object literal
  const hasDeclaration = /(?:^|\n)\s*(?:--)?[a-zA-Z-]+\s*:\s*[^;{\n]+;/.test(text);
  const hasRule = /(?:^|\n|})\s*[^\s{}][^{}]*\{/.test(text);
  return hasDeclaration && hasRule;
}

function countTracks(value: string): number {
  const cleaned = value.replace(/\[[^\]]*\]/g, ' ').trim();
  if (!cleaned) return 1;
  let count = 0;
  for (const token of cleaned.split(/\s+/)) {
    const repeat = token.match(/^repeat\(\s*(\d+)/);
    count += repeat ? Math.max(1, Number(repeat[1])) : 1;
  }
  return Math.max(1, count);
}

function planDemo(css: string): DemoPlan {
  const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const classes: string[] = [];
  const tags: string[] = [];
  const seen = new Set<string>();
  const add = (kind: 'class' | 'tag', value: string): void => {
    const key = `${kind}:${value}`;
    if (!value || seen.has(key)) return;
    seen.add(key);
    if (kind === 'class') classes.push(value);
    else tags.push(value);
  };

  const preludeRe = /(?:^|[{};\n])\s*([^{}@;]+?)\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = preludeRe.exec(cleaned)) !== null) {
    const prelude = match[1];
    for (const rawPart of prelude.split(',')) {
      const selector = rawPart
        .replace(/:{1,2}[a-z-]+(?:\([^)]*\))?/gi, '')
        .trim();
      if (!selector) continue;
      const classMatches = selector.match(/\.(-?[_a-zA-Z][\w-]*)/g);
      if (classMatches) {
        for (const cls of classMatches) add('class', cls.slice(1));
        continue;
      }
      const tag = selector.toLowerCase();
      if (tag === 'from' || tag === 'to' || /^\d+(?:\.\d+)?%$/.test(tag)) continue;
      if (/^[a-z][a-z0-9-]*$/.test(tag) && tag !== 'html' && tag !== 'body') {
        add('tag', tag);
      }
    }
  }

  const hasSection = tags.includes('section');
  const hasCanvas = tags.includes('canvas') || /(^|[\s,])canvas(?=[\s,{:.#\[])/.test(cleaned);
  const topTags = tags.filter((tag) => !(tag === 'canvas' && hasSection));

  let gridCount = 0;
  const gridShorthand = cleaned.match(/(?:^|[;{\s])grid\s*:\s*([^;]+);/i);
  const gridColumns = cleaned.match(/grid-template-columns\s*:\s*([^;]+);/i);
  if (gridShorthand) {
    const parts = gridShorthand[1].split('/');
    gridCount = parts.length > 1
      ? countTracks(parts[0]) * countTracks(parts[1])
      : countTracks(parts[0]);
  } else if (gridColumns) {
    gridCount = countTracks(gridColumns[1]);
  }
  const childCount = gridCount >= 2 && gridCount <= 9
    ? gridCount
    : /\brepeat\(/.test(cleaned)
      ? 4
      : 3;

  return {
    classes,
    tags: topTags,
    childCount,
    hasCanvas,
    stackBaseline: /\brow-rule\b/.test(cleaned) && !/\bcolumn-rule\b/.test(cleaned),
  };
}

function childrenHtml(plan: DemoPlan, parentTag: string): string {
  const count = parentTag === 'ul' || parentTag === 'ol' ? 4 : plan.childCount;
  const items: string[] = [];
  for (let i = 0; i < count; i += 1) {
    if (parentTag === 'ul' || parentTag === 'ol') {
      items.push(`<li>项目 ${i + 1}</li>`);
    } else if (plan.hasCanvas) {
      items.push('<canvas width="160" height="160"></canvas>');
    } else {
      items.push(`<div data-demo-child>${i + 1}</div>`);
    }
  }
  return items.join('');
}

function demoRoot(tag: string, attrs: string, inner: string): string {
  const label = TEXT_TAGS[tag];
  if (label !== undefined) {
    if (tag === 'input' || tag === 'img' || tag === 'hr') {
      return `<${tag}${attrs}>`;
    }
    return `<${tag}${attrs}>${label}</${tag}>`;
  }
  return `<${tag}${attrs}>${inner}</${tag}>`;
}

function buildDemoHtml(css: string): string {
  const plan = planDemo(css);
  const roots: string[] = [];
  const rootClass = (extra = ''): string =>
    `css-demo-root${plan.stackBaseline ? ' css-demo-stack' : ''}${extra ? ` ${extra}` : ''}`;

  for (const cls of plan.classes) {
    if (TEXT_TAGS[cls] !== undefined) continue;
    roots.push(
      demoRoot(
        'div',
        ` class="${rootClass(cls).replace(/"/g, '')}" data-css-demo-root`,
        childrenHtml(plan, 'div'),
      ),
    );
  }
  for (const tag of plan.tags) {
    if (tag === 'ul' || tag === 'ol') {
      roots.push(
        `<${tag} class="${rootClass()}" data-css-demo-root>${childrenHtml(plan, tag)}</${tag}>`,
      );
    } else if (TEXT_TAGS[tag] !== undefined) {
      roots.push(demoRoot(tag, ' data-css-demo-root', ''));
    } else {
      roots.push(
        demoRoot(
          tag,
          ` class="${rootClass()}" data-css-demo-root`,
          childrenHtml(plan, tag),
        ),
      );
    }
  }

  if (roots.length === 0) {
    roots.push(
      '<div class="css-demo-root" data-css-demo-root>' +
        '<div data-demo-child>CSS 实时预览</div>' +
        '<div data-demo-child>修改代码试试</div>' +
        '<div data-demo-child>立即生效</div>' +
        '</div>',
    );
  }
  return roots.join('');
}

export function buildCssPreviewDocument(css: string, theme: PreviewTheme = 'dark'): string {
  const safeCss = css.replace(/<\/style/gi, '<\\/style');
  const demo = buildDemoHtml(css);
  return (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<style>${demoBaseCss(theme)}</style>` +
    `<style>${safeCss}</style>` +
    `</head><body><div class="css-demo">${demo}</div></body></html>`
  );
}

function currentTheme(): PreviewTheme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

function escapeCssText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 轻量 CSS 高亮：只负责把语法 token 映射到站点已有的 hljs-* 配色。 */
function highlightCss(source: string): string {
  const out: string[] = [];
  const n = source.length;
  let i = 0;
  let expectDecl = false;
  let inValue = false;
  const emit = (cls: string, text: string): void => {
    out.push(cls ? `<span class="${cls}">${escapeCssText(text)}</span>` : escapeCssText(text));
  };
  while (i < n) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      out.push(escapeCssText(ch));
      i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      let end = source.indexOf('*/', i + 2);
      end = end === -1 ? n : end + 2;
      emit('hljs-comment', source.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let end = i + 1;
      while (end < n && source[end] !== ch) {
        if (source[end] === '\\') end += 1;
        end += 1;
      }
      end = Math.min(n, end + 1);
      emit('hljs-string', source.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '@') {
      const m = source.slice(i).match(/^@[\w-]+/);
      if (m) {
        emit('hljs-keyword', m[0]);
        i += m[0].length;
        continue;
      }
    }
    if (ch === '{') {
      out.push('{');
      expectDecl = true;
      inValue = false;
      i += 1;
      continue;
    }
    if (ch === '}') {
      out.push('}');
      expectDecl = false;
      inValue = false;
      i += 1;
      continue;
    }
    if (ch === ';') {
      out.push(';');
      expectDecl = true;
      inValue = false;
      i += 1;
      continue;
    }
    if (expectDecl && !inValue) {
      const m = source.slice(i).match(/^(--?[a-zA-Z][\w-]*|[a-zA-Z][\w-]*)\s*:/);
      if (m) {
        emit('hljs-attribute', m[1]);
        out.push(escapeCssText(m[0].slice(m[1].length)));
        i += m[0].length;
        expectDecl = false;
        inValue = true;
        continue;
      }
      expectDecl = false;
    }
    if (inValue) {
      const num = source.slice(i).match(/^(?:#[0-9a-fA-F]{3,8}|\d*\.?\d+(?:%|[a-zA-Z]+)?)/);
      if (num) {
        emit('hljs-number', num[0]);
        i += num[0].length;
        continue;
      }
      const fn = source.slice(i).match(/^([a-zA-Z-]+)(?=\()/);
      if (fn) {
        emit('hljs-built_in', fn[1]);
        i += fn[1].length;
        continue;
      }
      const word = source.slice(i).match(/^[a-zA-Z-]+/);
      if (word) {
        out.push(escapeCssText(word[0]));
        i += word[0].length;
        continue;
      }
      out.push(escapeCssText(ch));
      i += 1;
      continue;
    }
    if (ch === '.') {
      const m = source.slice(i).match(/^\.[\w-]+/);
      if (m) {
        emit('hljs-selector-class', m[0]);
        i += m[0].length;
        continue;
      }
    }
    if (ch === '#') {
      const m = source.slice(i).match(/^#[\w-]+/);
      if (m) {
        emit('hljs-selector-id', m[0]);
        i += m[0].length;
        continue;
      }
    }
    if (ch === ':') {
      const m = source.slice(i).match(/^::?[\w-]+(?:\([^)]*\))?/);
      if (m) {
        emit('hljs-selector-pseudo', m[0]);
        i += m[0].length;
        continue;
      }
    }
    const tag = source.slice(i).match(/^[a-zA-Z][\w-]*/);
    if (tag) {
      emit('hljs-selector-tag', tag[0]);
      i += tag[0].length;
      continue;
    }
    const num = source.slice(i).match(/^\d*\.?\d+(?:%|[a-zA-Z]+)?/);
    if (num) {
      emit('hljs-number', num[0]);
      i += num[0].length;
      continue;
    }
    out.push(escapeCssText(ch));
    i += 1;
  }
  return out.join('');
}

interface CssIssue {
  line: number;
  message: string;
  level: 'error' | 'warning';
}

function lineAt(source: string, index: number): number {
  let line = 1;
  const stop = Math.min(index, source.length);
  for (let i = 0; i < stop; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function topLevelColons(text: string): number[] {
  const result: number[] = [];
  let depth = 0;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < n && text[j] !== ch) {
        if (text[j] === '\\') j += 1;
        if (text[j] === '\n') break;
        j += 1;
      }
      i = Math.min(n, j + 1);
      continue;
    }
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    else if (ch === ':' && depth === 0) result.push(i);
    i += 1;
  }
  return result;
}

/**
 * 页面内 CSS 编辑器的语法/取值检查：不依赖外部库，结构错误由状态机发现，
 * 属性/取值合法性交给浏览器原生 CSS.supports()。
 */
function validateCss(source: string): CssIssue[] {
  const issues: CssIssue[] = [];
  const n = source.length;
  let depth = 0;
  let stmtStart = 0;
  const braceStack: number[] = [];
  const blockStack: string[] = [];
  const parenStack: number[] = [];
  const bracketStack: number[] = [];
  const add = (index: number, message: string, level: CssIssue['level'] = 'error'): void => {
    issues.push({ line: lineAt(source, index), message, level });
  };

  const flushDeclaration = (start: number, end: number): void => {
    if (depth <= 0) return;
    const raw = source.slice(start, end);
    const clean = raw.replace(/\/\*[\s\S]*?\*\//g, '');
    const trimmed = clean.trim();
    if (!trimmed) return;
    // 定位首个有效字符，保证报错行号落在声明所在行而不是空白/注释行。
    let k = 0;
    while (k < raw.length) {
      if (/\s/.test(raw[k])) {
        k += 1;
        continue;
      }
      if (raw.startsWith('/*', k)) {
        const commentEnd = raw.indexOf('*/', k + 2);
        if (commentEnd === -1) {
          k = raw.length;
          break;
        }
        k = commentEnd + 2;
        continue;
      }
      break;
    }
    const pos = start + Math.min(k, raw.length);
    const colons = topLevelColons(trimmed);
    if (!colons.length) {
      add(pos, '声明缺少冒号（应为“属性: 值”）');
      return;
    }
    const prop = trimmed.slice(0, colons[0]).trim();
    const value = trimmed.slice(colons[0] + 1).trim();
    if (!prop) {
      add(pos, '缺少属性名');
      return;
    }
    if (!/^(--[\w-]+|-?[a-zA-Z][\w-]*)$/.test(prop)) {
      add(pos, `无效的属性名 “${prop}”`);
      return;
    }
    if (!value) {
      add(pos, `属性 “${prop}” 缺少值`);
      return;
    }
    if (colons.length > 1) {
      add(pos, `可能缺少分号：在 “${prop}” 后检测到多个冒号`);
      return;
    }
    const descriptorBlock = blockStack.some((prelude) =>
      /^@(font-face|page|property|counter-style|font-palette-values)\b/i.test(prelude),
    );
    if (
      !descriptorBlock &&
      !prop.startsWith('--') &&
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function'
    ) {
      const checkValue = value.replace(/!\s*important\s*$/i, '').trim();
      if (checkValue && !CSS.supports(prop, checkValue)) {
        const shown = value.length > 44 ? `${value.slice(0, 44)}…` : value;
        add(
          pos,
          `“${prop}: ${shown}” 可能无效或当前浏览器不支持`,
          'warning',
        );
      }
    }
  };

  let i = 0;
  while (i < n) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end === -1) {
        add(i, '注释 /* 未闭合');
        break;
      }
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      let closed = false;
      while (j < n) {
        if (source[j] === '\\') {
          j += 2;
          continue;
        }
        if (source[j] === ch) {
          closed = true;
          j += 1;
          break;
        }
        if (source[j] === '\n') break;
        j += 1;
      }
      if (!closed) add(i, '字符串未闭合');
      i = j;
      continue;
    }
    if (ch === '(') {
      parenStack.push(i);
      i += 1;
      continue;
    }
    if (ch === ')') {
      if (!parenStack.length) add(i, '多余的 )');
      else parenStack.pop();
      i += 1;
      continue;
    }
    if (ch === '[') {
      bracketStack.push(i);
      i += 1;
      continue;
    }
    if (ch === ']') {
      if (!bracketStack.length) add(i, '多余的 ]');
      else bracketStack.pop();
      i += 1;
      continue;
    }
    if (ch === '{') {
      const prelude = source
        .slice(stmtStart, i)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .trim();
      if (!prelude) add(stmtStart, '缺少选择器或 @ 规则（出现空的规则块）');
      else if (prelude.startsWith('@') && !/^@[\w-]+/.test(prelude)) add(stmtStart, '无效的 @ 规则');
      depth += 1;
      braceStack.push(i);
      blockStack.push(prelude);
      stmtStart = i + 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      if (depth === 0) {
        add(i, '多余的 }');
        i += 1;
        continue;
      }
      flushDeclaration(stmtStart, i);
      depth -= 1;
      braceStack.pop();
      blockStack.pop();
      stmtStart = i + 1;
      i += 1;
      continue;
    }
    if (ch === ';') {
      if (depth > 0) {
        flushDeclaration(stmtStart, i);
      } else {
        const text = source
          .slice(stmtStart, i)
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .trim();
        // @import/@charset/@layer 等顶层 at-rule 以分号结尾是合法的。
        if (text && !text.startsWith('@')) add(stmtStart, '顶层规则缺少 { } 或不完整');
      }
      stmtStart = i + 1;
      i += 1;
      continue;
    }
    i += 1;
  }
  for (const pos of braceStack) add(pos, '缺少匹配的 }');
  for (const pos of parenStack) add(pos, '缺少匹配的 )');
  for (const pos of bracketStack) add(pos, '缺少匹配的 ]');
  return issues.sort((a, b) => a.line - b.line);
}

function codeSource(pre: HTMLElement): string {
  const code = pre.querySelector('code');
  if (!code) return '';
  const lineEls = code.querySelectorAll('.code-line');
  if (lineEls.length) {
    return Array.from(lineEls)
      .map((line) => line.textContent || '')
      .join('\n');
  }
  return code.textContent || '';
}

function languageOf(win: HTMLElement): string {
  const attr = win.getAttribute('data-lang');
  if (attr) return attr.trim().toLowerCase();
  const badge = win.querySelector('.code-window__lang');
  return (badge?.textContent || '').trim().toLowerCase();
}

function upgradeCssWindow(
  win: HTMLElement,
  defaultLayout: 'side' | 'stack',
): (() => void) | null {
  if (win.dataset.cssLive === 'on') return null;
  const pre = win.querySelector('pre');
  if (!pre) return null;
  const language = languageOf(win);
  const original = codeSource(pre).replace(/\s+$/, '');
  if (!original.trim()) return null;
  if (language) {
    if (language !== 'css') return null;
  } else if (!looksLikeCss(original)) {
    return null;
  }

  win.dataset.cssLive = 'on';
  win.classList.add('code-window--live');
  win.classList.remove('is-folded');
  const foldBar = win.querySelector<HTMLElement>('.code-window__foldbar');
  if (foldBar) foldBar.hidden = true;
  const foldButton = win.querySelector<HTMLElement>('[data-code-fold], .code-window__fold');
  if (foldButton) foldButton.hidden = true;

  const codeEl = pre.querySelector('code');

  const live = document.createElement('div');
  live.className = 'css-live';

  const editorPane = document.createElement('div');
  editorPane.className = 'css-live__editor';
  const mirror = document.createElement('pre');
  mirror.className = 'css-live__mirror';
  mirror.setAttribute('aria-hidden', 'true');
  const mirrorCode = document.createElement('code');
  mirrorCode.className = 'css-live__code hljs language-css';
  mirrorCode.innerHTML = highlightCss(original);
  mirror.appendChild(mirrorCode);
  const textarea = document.createElement('textarea');
  textarea.className = 'css-live__input';
  textarea.value = original;
  textarea.spellcheck = false;
  textarea.wrap = 'off';
  textarea.setAttribute('aria-label', 'CSS 代码，可直接编辑');
  const syncMirror = (): void => {
    mirror.scrollTop = textarea.scrollTop;
    mirror.scrollLeft = textarea.scrollLeft;
  };
  textarea.addEventListener('scroll', syncMirror);
  const codeArea = document.createElement('div');
  codeArea.className = 'css-live__code-area';
  codeArea.appendChild(mirror);
  codeArea.appendChild(textarea);
  const status = document.createElement('div');
  status.className = 'css-live__status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  editorPane.appendChild(codeArea);
  editorPane.appendChild(status);

  const previewPane = document.createElement('div');
  previewPane.className = 'css-live__preview';
  const previewBar = document.createElement('div');
  previewBar.className = 'css-live__preview-bar';
  const label = document.createElement('span');
  label.textContent = '实时预览';
  previewBar.appendChild(label);
  const resetButton = document.createElement('button');
  resetButton.type = 'button';
  resetButton.className = 'code-window__button';
  resetButton.textContent = '重置';
  resetButton.hidden = true;
  previewBar.appendChild(resetButton);

  const frame = document.createElement('iframe');
  frame.className = 'css-live__frame';
  frame.setAttribute('sandbox', '');
  frame.setAttribute('title', 'CSS 实时预览');
  // 不能用 loading="lazy"：它与 srcdoc 二次赋值配合时，首屏外的 iframe
  // 会一直保持空白；预览面板很小，直接 eager 加载并在初始化时只赋值一次。
  frame.setAttribute('loading', 'eager');
  previewPane.appendChild(previewBar);
  previewPane.appendChild(frame);

  live.appendChild(editorPane);
  live.appendChild(previewPane);

  pre.parentNode?.insertBefore(live, pre.nextSibling);
  pre.hidden = true;
  pre.style.display = 'none';

  // 默认布局来自系统主题配置；复制按钮旁提供单块的切换按钮。
  let layout: 'side' | 'stack' = defaultLayout;
  const layoutButton = document.createElement('button');
  layoutButton.type = 'button';
  layoutButton.className = 'code-window__button code-window__layout';
  const SIDE_ICON =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" ' +
    'stroke-width="1.4" aria-hidden="true" focusable="false">' +
    '<rect x="2" y="3" width="5" height="10" rx="1"/>' +
    '<rect x="9" y="3" width="5" height="10" rx="1"/></svg>';
  const STACK_ICON =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" ' +
    'stroke-width="1.4" aria-hidden="true" focusable="false">' +
    '<rect x="2" y="2.5" width="12" height="4.5" rx="1"/>' +
    '<rect x="2" y="9" width="12" height="4.5" rx="1"/></svg>';
  const applyLayout = (mode: 'side' | 'stack'): void => {
    layout = mode;
    live.classList.toggle('css-live--side', mode === 'side');
    live.classList.toggle('css-live--stack', mode !== 'side');
    const label = mode === 'side' ? '左右' : '上下';
    layoutButton.innerHTML = mode === 'side' ? SIDE_ICON : STACK_ICON;
    layoutButton.title = `预览布局：${label}（点击切换为${mode === 'side' ? '上下' : '左右'}）`;
    layoutButton.setAttribute('aria-label', `切换预览布局，当前${label}`);
  };
  applyLayout(defaultLayout);
  layoutButton.addEventListener('click', () => {
    applyLayout(layout === 'side' ? 'stack' : 'side');
  });

  const previewToggle = document.createElement('button');
  previewToggle.type = 'button';
  previewToggle.className = 'code-window__button code-window__preview-toggle';
  const eyeIcon =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true" focusable="false">' +
    '<path d="M1.7 8s2.4-4.2 6.3-4.2S14.3 8 14.3 8s-2.4 4.2-6.3 4.2S1.7 8 1.7 8Z"/>' +
    '<circle cx="8" cy="8" r="1.9"/></svg>';
  const eyeOffIcon =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true" focusable="false">' +
    '<path d="M1.7 8s2.4-4.2 6.3-4.2S14.3 8 14.3 8s-2.4 4.2-6.3 4.2S1.7 8 1.7 8Z"/>' +
    '<circle cx="8" cy="8" r="1.9"/><path d="M2.4 2.4l11.3 11.3"/></svg>';
  let previewEnabled = true;
  let lastIssues: CssIssue[] = [];
  const updateStatus = (issues?: CssIssue[]): void => {
    if (issues) lastIssues = issues;
    const errors = lastIssues.filter((issue) => issue.level === 'error').length;
    status.classList.remove(
      'css-live__status--ok',
      'css-live__status--warning',
      'css-live__status--error',
    );
    if (!lastIssues.length) {
      status.classList.add('css-live__status--ok');
      status.innerHTML =
        '<span class="css-live__status-dot"></span>CSS 语法有效 · ' +
        (previewEnabled ? '预览已实时同步' : '预览已关闭');
      status.title = '';
      return;
    }
    status.classList.add(errors > 0 ? 'css-live__status--error' : 'css-live__status--warning');
    const summary =
      `发现 ${lastIssues.length} 处问题` +
      (previewEnabled ? ' · 预览仍按当前内容实时刷新' : ' · 预览已关闭');
    const lines = lastIssues
      .slice(0, 3)
      .map((issue) => `第 ${issue.line} 行：${escapeCssText(issue.message)}`)
      .join('<br>');
    const more = lastIssues.length > 3 ? `<br>…另有 ${lastIssues.length - 3} 处` : '';
    status.innerHTML =
      `<span class="css-live__status-dot"></span>${escapeCssText(summary)}` +
      `<div class="css-live__issues">${lines}${more}</div>`;
    status.title = lastIssues.map((issue) => `第 ${issue.line} 行：${issue.message}`).join('\n');
  };
  const applyPreview = (enabled: boolean): void => {
    previewEnabled = enabled;
    live.classList.toggle('css-live--no-preview', !enabled);
    previewToggle.innerHTML = enabled ? eyeIcon : eyeOffIcon;
    previewToggle.setAttribute('aria-pressed', String(enabled));
    const label = enabled ? '关闭实时预览' : '开启实时预览';
    previewToggle.title = label;
    previewToggle.setAttribute('aria-label', label);
    layoutButton.hidden = !enabled;
    updateStatus();
  };
  applyPreview(true);
  previewToggle.addEventListener('click', () => {
    applyPreview(!previewEnabled);
    syncMirror();
  });

  const actions = win.querySelector('.code-window__actions');
  if (actions) {
    const copyButton = actions.querySelector('[data-code-copy], .code-window__copy');
    if (copyButton && copyButton.parentNode === actions) {
      copyButton.insertAdjacentElement('afterend', previewToggle);
      previewToggle.insertAdjacentElement('afterend', layoutButton);
    } else {
      actions.appendChild(previewToggle);
      actions.appendChild(layoutButton);
    }
  }

  let timer = 0;
  const render = (): void => {
    timer = 0;
    const css = textarea.value;
    // Keep the hidden original block in sync so the existing "复制" button
    // copies the edited CSS, not the build-time snippet.
    if (codeEl) codeEl.textContent = css;
    try {
      mirrorCode.innerHTML = highlightCss(css);
    } catch (error) {
      mirrorCode.textContent = css;
    }
    syncMirror();
    // 即使校验发现问题也始终刷新预览：浏览器会忽略无效规则并渲染其余部分，
    // 状态栏同步告诉用户哪些内容可能不生效。
    updateStatus(validateCss(css));
    frame.srcdoc = buildCssPreviewDocument(css, currentTheme());
    resetButton.hidden = css === original;
  };
  const schedule = (): void => {
    if (timer) return;
    timer = window.setTimeout(render, 80);
  };

  textarea.addEventListener('input', schedule);
  textarea.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    event.preventDefault();
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    textarea.value =
      textarea.value.slice(0, start) + '  ' + textarea.value.slice(end);
    textarea.selectionStart = textarea.selectionEnd = start + 2;
    schedule();
  });
  resetButton.addEventListener('click', () => {
    textarea.value = original;
    render();
  });
  render();

  return render;
}

export function setupCssLivePreviews(): void {
  const root = document.documentElement;
  // `enhance.css_preview` 系统开关：关闭时保留普通代码块，不在页面上生成编辑器/按钮。
  if (root.dataset.cssPreview === 'false') return;
  const prose = document.querySelector('.prose');
  if (!prose) return;
  const defaultLayout: 'side' | 'stack' =
    root.dataset.cssPreviewLayout === 'stack' ? 'stack' : 'side';
  const windows = prose.querySelectorAll<HTMLElement>('.code-window');
  const refresh: Array<() => void> = [];
  for (const win of windows) {
    const renderer = upgradeCssWindow(win, defaultLayout);
    if (renderer) refresh.push(renderer);
  }
  // 深浅主题切换时同步刷新预览画布底色/文字颜色。
  if (refresh.length && 'MutationObserver' in window) {
    const observer = new MutationObserver(() => {
      for (const rerender of refresh) rerender();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }
}

export function initCssLivePreviews(): void {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupCssLivePreviews, {
      once: true,
    });
  } else {
    setupCssLivePreviews();
  }
}
