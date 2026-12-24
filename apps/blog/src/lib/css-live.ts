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
  if (/\b(?:function|const|let|var|import|export|return|=>)\b/.test(text)) return false;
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
  const textarea = document.createElement('textarea');
  textarea.className = 'css-live__input';
  textarea.value = original;
  textarea.spellcheck = false;
  textarea.wrap = 'off';
  textarea.setAttribute('aria-label', 'CSS 代码，可直接编辑');
  editorPane.appendChild(textarea);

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
  frame.setAttribute('loading', 'lazy');
  frame.srcdoc = buildCssPreviewDocument(original, currentTheme());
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
  const actions = win.querySelector('.code-window__actions');
  if (actions) {
    const copyButton = actions.querySelector('[data-code-copy], .code-window__copy');
    if (copyButton && copyButton.parentNode === actions) {
      copyButton.insertAdjacentElement('afterend', layoutButton);
    } else {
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
