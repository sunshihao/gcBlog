/**
 * Markdown → HTML at build time. Reuses `MARKED_OPTIONS` from `@gascity/shared`
 * so the admin preview and the blog build share one `marked` configuration
 * (SPEC §4). highlight.js adds fenced-code highlighting; heading ids are
 * injected here so the post page can render a table of contents.
 */

import { MARKED_OPTIONS } from '@gascity/shared';
import { Marked } from 'marked';
import { markedHighlight } from 'marked-highlight';
import hljs from 'highlight.js/lib/common';

export interface Heading {
  id: string;
  text: string;
  level: number;
}

export interface RenderedMarkdown {
  html: string;
  headings: Heading[];
}

const LANGUAGE_ALIASES: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  html: 'xml',
  vue: 'xml',
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function slugify(text: string): string {
  const slug = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'section';
}

function highlightCode(code: string, lang: string | undefined): string {
  const requested = (lang ?? '').trim().split(/\s+/)[0].toLowerCase();
  if (!requested) {
    // 未标语言的代码块按常见语言自动识别，避免整块退化为纯文本。
    return hljs.highlightAuto(code, [
      'css',
      'javascript',
      'typescript',
      'java',
      'kotlin',
      'json',
      'bash',
      'xml',
    ]).value;
  }
  const language = LANGUAGE_ALIASES[requested] || requested;
  const resolved = language && hljs.getLanguage(language) ? language : 'plaintext';
  return hljs.highlight(code, { language: resolved }).value;
}

const marked = new Marked(
  markedHighlight({
    langPrefix: 'hljs language-',
    highlight: highlightCode,
  }),
);
// SPEC §4：管理端实时预览与博客端构建必须共用同一份 marked 配置。
marked.setOptions({ ...MARKED_OPTIONS });

function addHeadingIds(html: string): { html: string; headings: Heading[] } {
  const headings: Heading[] = [];
  const seen = new Map<string, number>();

  const withIds = html.replace(
    /<h([1-3])([^>]*)>([\s\S]*?)<\/h\1>/g,
    (_match, levelText: string, rawAttrs: string, inner: string) => {
      // The post page renders the article title as the page's only <h1>.
      // Seed and Halo-imported markdown often repeats the title as a leading
      // `# heading`, so body h1s are demoted to h2 (they keep an id and join
      // the TOC) instead of leaking a second h1 into the article.
      const level = Math.max(2, Number(levelText));
      const text = decodeEntities(inner.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
      if (!text) return `<h${level}${rawAttrs}>${inner}</h${level}>`;

      const base = slugify(text);
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      const id = count === 0 ? base : `${base}-${count}`;

      headings.push({ id, text, level });
      const attrs = rawAttrs.replace(/\sid="[^"]*"/g, '').trim();
      return (
        `<h${level} id="${escapeHtml(id)}"${attrs ? ` ${attrs}` : ''}>` +
        `${inner}<a class="heading-anchor" href="#${escapeHtml(id)}" aria-hidden="true" tabindex="-1">#</a>` +
        `</h${level}>`
      );
    },
  );

  return { html: withIds, headings };
}

export function renderMarkdown(markdown: string): RenderedMarkdown {
  const html = marked.parse(markdown ?? '', { async: false }) as string;
  return addHeadingIds(html);
}

/** Plain text used by the search index and reading-time estimate. */
export function stripMarkdown(markdown: string): string {
  return (markdown ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/[*_~]{1,3}/g, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function estimateReadingMinutes(markdown: string): number {
  const text = stripMarkdown(markdown);
  const cjkPattern = /[\u3400-\u9fff\uf900-\ufaff]/g;
  const cjk = (text.match(cjkPattern) ?? []).length;
  const words = (
    text.replace(cjkPattern, ' ').match(/[A-Za-z0-9]+/g) ?? []
  ).length;
  return Math.max(1, Math.round(cjk / 300 + words / 200));
}
