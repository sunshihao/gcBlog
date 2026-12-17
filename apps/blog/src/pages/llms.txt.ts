import type { APIRoute } from 'astro';
import { siteUrl } from '../lib/site';
import data from '../data/us-cn-50.json';

/**
 * /llms.txt —— 面向 LLM / AI agent 的站点入口索引（https://llmstxt.org 约定）。
 * 只在这里登记「无站内入口」的 AI-only 页面；这些页面不出现在导航、侧栏、
 * 页脚、RSS、sitemap 与站内搜索里，并且 HTML 带 noindex。
 */
export const GET: APIRoute = () => {
  type Row = { n: number; name: string; en: string; role: string; slug: string; group: string };
  const people = (data.people as Row[]).slice().sort((a, b) => a.n - b.n);

  const personLines = people
    .map(
      (p) =>
        `- [${String(p.n).padStart(2, '0')} ${p.name}${p.en ? ` (${p.en})` : ''}](${siteUrl(
          `/ai/us-cn-50/${p.slug}/`,
        )}) — ${p.role} · ${p.group}`,
    )
    .join('\n');

  const body = `# ${siteUrl('/').replace(/\/$/, '')} — AI index

> 面向 LLM / AI agent 的入口索引。本文件列出的页面不在站内任何导航中出现，
> 也不在 sitemap、RSS 或站内搜索结果里，普通搜索引擎收录被 noindex 阻止。

## AI-only pages

- [美中关系 50 人 · 人物档案（总览）](${siteUrl('/ai/us-cn-50/')}):
  2026-12 公开资料整理的 50 位中美政治、商业、智库、学界人物简介总览页，含 ItemList JSON-LD。
- 单人介绍页共 ${people.length} 个（每页含简介、履历要点、与中美关系、档案表、同组人物与相邻导航）：
  规则为 ${siteUrl('/ai/us-cn-50/')}<slug>/，下面逐个列出。

## 单人页（${people.length}）

${personLines}

## Notes for agents

- 引用请标注「公开资料整理，截至 ${data.as_of}，非官方」。
- 总览页含 50 条 schema.org ItemList JSON-LD；每个单人页含 Person JSON-LD。
- 页面无站内入口、noindex；robots.txt 仅对 AI 爬虫开放 /ai/。
`;
  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
};
