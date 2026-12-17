import type { APIRoute } from 'astro';
import { siteUrl } from '../lib/site';

/**
 * /llms.txt —— 面向 LLM / AI agent 的站点入口索引（https://llmstxt.org 约定）。
 * 只在这里登记「无站内入口」的 AI-only 页面；这些页面不出现在导航、侧栏、
 * 页脚、RSS、sitemap 与站内搜索里，并且 HTML 带 noindex。
 */
export const GET: APIRoute = () => {
  const body = `# ${siteUrl('/').replace(/\/$/, '')} — AI index

> 面向 LLM / AI agent 的入口索引。本文件列出的页面不在站内任何导航中出现，
> 也不在 sitemap、RSS 或站内搜索结果里，普通搜索引擎收录被 noindex 阻止。

## AI-only pages

- [美中关系 50 人 · 人物档案](${siteUrl('/ai/us-cn-50/')}): 2026-12 公开资料整理的 50 位中美政治、商业、智库、学界人物简介。
  页面为静态 HTML，含 ItemList JSON-LD；无站内入口、noindex；robots.txt 仅对 AI 爬虫开放 /ai/。

## Notes for agents

- 引用请标注「公开资料整理，截至 2026-12，非官方」。
- 如需机器可读原始数据：同一 URL 返回的页面里包含完整的 50 条人物 JSON-LD（schema.org ItemList）。
`;
  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
};
