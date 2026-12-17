import type { APIRoute } from 'astro';
import { siteUrl } from '../lib/site';

/**
 * robots.txt
 * - 常规爬虫：可抓全站，但 /search 与 /ai/（AI-only 页面）除外
 * - AI 爬虫 / AI 搜索：额外允许 /ai/
 * AI-only 页面的入口登记在 /llms.txt，页面本身带 noindex。
 */
const AI_AGENTS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-User',
  'anthropic-ai',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
  'cohere-ai',
  'meta-externalagent',
  'Amazonbot',
];

export const GET: APIRoute = () => {
  const aiRules = AI_AGENTS.map(
    (ua) => `User-agent: ${ua}\nAllow: /ai/\nAllow: /llms.txt\n`,
  ).join('\n');

  const body = `User-agent: *
Allow: /
Disallow: /search
Disallow: /ai/

${aiRules}
Sitemap: ${siteUrl('/sitemap-index.xml')}
# AI index (pages with no in-site entry): ${siteUrl('/llms.txt')}
`;

  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
};
