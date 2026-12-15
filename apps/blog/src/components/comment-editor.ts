/**
 * Markdown comment composer (blog-9c1).
 *
 * Wires the toolbar / shortcuts / preview / counter of every
 * `[data-md-editor]` field inside a form, and renders `body_html` comments
 * with a plain-text fallback for legacy rows.
 *
 * The preview renderer is deliberately tiny and local: the input is escaped
 * first, so it can only produce the tags built here — no third-party parser,
 * no `innerHTML` from user input. The backend sanitises `body_html` before it
 * reaches the page; `isUnsafeRichHtml` is only defence in depth.
 */

const TOOLBAR_SNIPPET: Record<string, [before: string, after: string, placeholder: string]> = {
  bold: ['**', '**', '粗体'],
  italic: ['*', '*', '斜体'],
  code: ['`', '`', 'code'],
};

/**
 * 表情面板（2026-12-15）。
 *
 * 用系统 emoji 而不是图片：不占带宽、不增加请求、在深色主题下
 * 也不会出现白色方块（PNG 表情在暗色背景上尤其难看）。
 * 分组是为了让人快速找到想要的，不是为了穷举。
 */
const EMOJI_GROUPS: Array<{ label: string; items: string[] }> = [
  {
    label: '常用',
    items: ['😀', '😄', '😁', '😊', '🙂', '😉', '😍', '🤔', '😅', '😂', '🤣', '😭', '😢', '😮', '😴', '🥹'],
  },
  {
    label: '手势',
    items: ['👍', '👎', '👏', '🙏', '🤝', '💪', '👌', '✌️', '🤞', '👋', '🫡', '🤙'],
  },
  {
    label: '心情',
    items: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🔥', '✨', '🎉', '💯', '⭐', '🌟', '💡', '⚡'],
  },
  {
    label: '其他',
    items: ['🐱', '🐶', '🌱', '🌿', '☕', '🍜', '🎵', '📚', '💻', '🚀', '🌙', '☀️', '🌧️', '❄️'],
  },
];

const UNSAFE_RICH_HTML = /<(?:script|style|iframe|object|embed|form)\b|javascript:|on[a-z]+\s*=/i;

export function isUnsafeRichHtml(html: string): boolean {
  return UNSAFE_RICH_HTML.test(html);
}

/** Fill a comment body: backend-sanitised HTML, else escaped plain text. */
export function renderRichBody(
  el: HTMLElement,
  html: string | null | undefined,
  text: string,
): void {
  if (typeof html === 'string' && html.trim() !== '' && !isUnsafeRichHtml(html)) {
    el.innerHTML = html;
    el.classList.remove('comment-body--text');
  } else {
    el.textContent = text;
    el.classList.add('comment-body--text');
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Inline emphasis on already-escaped text; code spans and links are stashed. */
function renderInline(text: string): string {
  const tokens: string[] = [];
  const stash = (html: string): string => {
    tokens.push(html);
    return `\u0000${tokens.length - 1}\u0000`;
  };

  let out = text.replace(/`([^`\n]+)`/g, (_match, code: string) => stash(`<code>${code}</code>`));
  out = out.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (match, label: string, url: string) =>
    /^(https?:\/\/|mailto:)/i.test(url)
      ? stash(`<a href="${url}" rel="nofollow noopener" target="_blank">${label}</a>`)
      : match,
  );
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  return out.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => tokens[Number(index)] ?? '');
}

/** Tiny Markdown block renderer for the preview pane. */
export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: string[] = [];
  const isFence = (line: string): boolean => /^```/.test(line);
  const isQuote = (line: string): boolean => /^\s*>\s?/.test(line);
  const isList = (line: string): boolean => /^\s*(?:[-*+]|\d+[.)])\s+/.test(line);
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (isFence(line)) {
      const lang = line.slice(3).trim();
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !isFence(lines[index])) body.push(lines[index++]);
      index += 1; // closing fence (or EOF)
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : '';
      blocks.push(`<pre><code${cls}>${escapeHtml(body.join('\n'))}</code></pre>`);
    } else if (isQuote(line)) {
      const body: string[] = [];
      while (index < lines.length && isQuote(lines[index])) {
        body.push(lines[index++].replace(/^\s*>\s?/, ''));
      }
      blocks.push(`<blockquote>${renderMarkdown(body.join('\n'))}</blockquote>`);
    } else if (isList(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (index < lines.length && isList(lines[index])) {
        const match = lines[index++].match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
        items.push(`<li>${renderInline(escapeHtml(match?.[1] ?? ''))}</li>`);
      }
      blocks.push(`<${ordered ? 'ol' : 'ul'}>${items.join('')}</${ordered ? 'ol' : 'ul'}>`);
    } else if (line.trim() === '') {
      index += 1;
    } else {
      const body: string[] = [];
      while (
        index < lines.length &&
        lines[index].trim() !== '' &&
        !isFence(lines[index]) &&
        !isQuote(lines[index]) &&
        !isList(lines[index])
      ) {
        body.push(lines[index++]);
      }
      blocks.push(`<p>${body.map((text) => renderInline(escapeHtml(text))).join('<br>')}</p>`);
    }
  }

  return blocks.join('');
}

function dispatchInput(textarea: HTMLTextAreaElement): void {
  textarea.focus();
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

function insertSnippet(
  textarea: HTMLTextAreaElement,
  before: string,
  after: string,
  placeholder: string,
): void {
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? start;
  const selected = textarea.value.slice(start, end);
  const text = selected || placeholder;
  textarea.setRangeText(before + text + after, start, end, 'end');
  const textStart = start + before.length;
  textarea.setSelectionRange(textStart, textStart + text.length);
  dispatchInput(textarea);
}

function insertLink(textarea: HTMLTextAreaElement): void {
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? start;
  const selected = textarea.value.slice(start, end);
  if (selected) {
    textarea.setRangeText(`[${selected}](url)`, start, end, 'end');
    const urlStart = start + selected.length + 3; // '[' + text + ']('
    textarea.setSelectionRange(urlStart, urlStart + 3);
  } else {
    textarea.setRangeText('[链接文字](url)', start, end, 'end');
    textarea.setSelectionRange(start + 1, start + 5);
  }
  dispatchInput(textarea);
}

/** Toggle a line prefix (`> ` / `- `) over every line touched by the selection. */
function toggleLinePrefix(textarea: HTMLTextAreaElement, prefix: string): void {
  const value = textarea.value;
  const start = textarea.selectionStart ?? value.length;
  const end = textarea.selectionEnd ?? start;
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  let lineEnd = value.indexOf('\n', end);
  if (lineEnd === -1) lineEnd = value.length;

  const lines = value.slice(lineStart, lineEnd).split('\n');
  const hasPrefix = lines.every((line) => line.startsWith(prefix));
  const next = lines.map((line) => (hasPrefix ? line.slice(prefix.length) : prefix + line)).join('\n');
  textarea.setRangeText(next, lineStart, lineEnd, 'select');
  dispatchInput(textarea);
}

/**
 * Build the emoji picker and wire it to the textarea (2026-12-15).
 *
 * 面板是**按需创建**的：点了表情按钮才插入 DOM。首屏有多个回复框，
 * 一次全建出来会让 DOM 变重、也拖慢首屏。
 *
 * 插入用 setRangeText，保留 undo 栈；插完把焦点还给输入框并把光标
 * 移到 emoji 之后，这样连点几个表情是连着的。
 */
function initEmojiPicker(field: HTMLElement, textarea: HTMLTextAreaElement): void {
  const toolbar = field.querySelector<HTMLElement>('.md-toolbar');
  if (!toolbar || toolbar.querySelector('[data-md-emoji-toggle]')) return;

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'md-toolbar__btn';
  toggle.dataset.mdEmojiToggle = '';
  toggle.setAttribute('aria-label', '插入表情');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.title = '插入表情';
  toggle.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="9"></circle>' +
    '<path d="M8.5 14.5a4 4 0 0 0 7 0"></path>' +
    '<path d="M9 9.5h.01M15 9.5h.01"></path></svg>';

  const panel = document.createElement('div');
  panel.className = 'md-emoji';
  panel.hidden = true;
  panel.dataset.mdEmojiPanel = '';

  for (const group of EMOJI_GROUPS) {
    const title = document.createElement('p');
    title.className = 'md-emoji__label';
    title.textContent = group.label;
    panel.append(title);

    const row = document.createElement('div');
    row.className = 'md-emoji__row';
    for (const emoji of group.items) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'md-emoji__btn';
      button.textContent = emoji;
      button.title = emoji;
      button.setAttribute('aria-label', `插入表情 ${emoji}`);
      row.append(button);
    }
    panel.append(row);
  }

  // 表情按钮放在工具栏末尾、预览按钮之前，符合「先排版后修饰」的直觉
  const previewBtn = toolbar.querySelector('[data-md-preview]');
  if (previewBtn) toolbar.insertBefore(toggle, previewBtn);
  else toolbar.append(toggle);

  field.append(panel);

  const setOpen = (open: boolean): void => {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  };

  toggle.addEventListener('click', (event) => {
    event.preventDefault();
    // 必须停在这里：document 上那个「点外面收起」的监听同一次点击
    // 也会跑到，不停传播的话刚打开就被立刻关上（实测踩到）。
    event.stopPropagation();
    setOpen(panel.hidden);
  });

  panel.addEventListener('click', (event) => {
    event.stopPropagation();
    const button = (event.target as Element).closest<HTMLButtonElement>('.md-emoji__btn');
    if (!button) return;
    event.preventDefault();
    const emoji = button.textContent ?? '';
    if (!emoji) return;

    textarea.focus();
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? start;
    textarea.setRangeText(emoji, start, end, 'end');
    dispatchInput(textarea);
  });

  // 点面板外面收起 —— 面板会盖住下面的内容
  document.addEventListener('click', (event) => {
    if (panel.hidden) return;
    const target = event.target as Node;
    if (panel.contains(target) || toggle.contains(target)) return;
    setOpen(false);
  });

  // Esc 收起，和回复框的 Esc 行为保持一致
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) {
      event.stopPropagation();
      setOpen(false);
      toggle.focus();
    }
  });
}

function initEditor(form: HTMLFormElement): void {
  const field = form.querySelector<HTMLElement>('[data-md-editor]');
  const textarea = field?.querySelector<HTMLTextAreaElement>('textarea[name="body"]');
  if (!field || !textarea) return;
  // 幂等：分页/回复渲染会重建 DOM，同一个表单可能被挂两次。
  // 重复绑定会让一次点击插入两个 emoji、预览切换跳两次。
  if (field.dataset.mdReady === 'true') return;
  field.dataset.mdReady = 'true';

  const toolbar = field.querySelector<HTMLElement>('.md-toolbar');
  const previewButton = field.querySelector<HTMLButtonElement>('[data-md-preview]');
  const previewLabel = field.querySelector<HTMLElement>('[data-md-preview-label]');
  const previewPanel = field.querySelector<HTMLElement>('[data-md-preview-panel]');
  const countEl = field.querySelector<HTMLElement>('[data-md-count]');
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const max = Number(textarea.getAttribute('maxlength')) || Number.MAX_SAFE_INTEGER;
  let previewing = false;
  let wasOver = false;

  const syncCount = (): void => {
    const length = textarea.value.length;
    if (countEl) {
      countEl.textContent = `${length}/${max}`;
      countEl.classList.toggle('is-over', length > max);
    }
    const over = length > max;
    if (over !== wasOver) {
      wasOver = over;
      if (submit) submit.disabled = over;
    }
  };

  const updatePreview = (): void => {
    if (!previewPanel) return;
    const rendered = renderMarkdown(textarea.value);
    previewPanel.innerHTML = rendered || '<p class="md-preview__empty">还没有可预览的内容。</p>';
  };

  const setPreview = (next: boolean): void => {
    previewing = next;
    textarea.hidden = next;
    if (previewPanel) previewPanel.hidden = !next;
    if (previewButton) {
      previewButton.setAttribute('aria-pressed', next ? 'true' : 'false');
      previewButton.setAttribute('aria-label', next ? '返回编辑' : '预览');
      previewButton.title = next ? '返回编辑' : '预览 Markdown';
    }
    if (previewLabel) previewLabel.textContent = next ? '编辑' : '预览';
    if (next) updatePreview();
    else textarea.focus();
  };

  toolbar?.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-md-action]');
    if (!button) return;
    const action = button.dataset.mdAction ?? '';
    if (action === 'quote') toggleLinePrefix(textarea, '> ');
    else if (action === 'list') toggleLinePrefix(textarea, '- ');
    else if (action === 'link') insertLink(textarea);
    else {
      const snippet = TOOLBAR_SNIPPET[action];
      if (snippet) insertSnippet(textarea, ...snippet);
    }
  });

  previewButton?.addEventListener('click', () => setPreview(!previewing));

  textarea.addEventListener('keydown', (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
    // Never hijack an input-method composition (IME) session.
    if (event.isComposing || event.keyCode === 229) return;
    const key = event.key.toLowerCase();
    if (key === 'b') {
      event.preventDefault();
      insertSnippet(textarea, ...TOOLBAR_SNIPPET.bold);
    } else if (key === 'i') {
      event.preventDefault();
      insertSnippet(textarea, ...TOOLBAR_SNIPPET.italic);
    } else if (key === 'k') {
      event.preventDefault();
      insertLink(textarea);
    }
  });

  textarea.addEventListener('input', () => {
    syncCount();
    if (previewing) updatePreview();
  });

  form.addEventListener('reset', () => {
    window.setTimeout(() => {
      syncCount();
      if (previewing) updatePreview();
    }, 0);
  });

  initEmojiPicker(field, textarea);

  syncCount();
}

/** Wire every Markdown field on the page. Safe to call repeatedly. */
export function initMarkdownEditors(): void {
  for (const form of document.querySelectorAll('form')) {
    if (form.querySelector('[data-md-editor]')) initEditor(form);
  }
}

/**
 * Wire one form's Markdown field (2026-12-15).
 *
 * 留言板的回复框是**动态渲染**的：翻页、提交后 renderEntries() 会整体
 * 重建 DOM，新节点没被 initMarkdownEditors() 见过。渲染完调一次这个，
 * 回复框才有工具栏和表情。
 */
export function initMarkdownEditor(root: ParentNode): void {
  const form = root instanceof HTMLFormElement ? root : root.querySelector('form');
  if (form && form.querySelector('[data-md-editor]')) initEditor(form);
}
