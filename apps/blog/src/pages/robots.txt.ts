import type { APIRoute } from 'astro';
import { siteUrl } from '../lib/site';

/**
 * robots.txt
 * - 常规爬虫：可抓全站，但 /search 与 /ai/ 除外
 * - AI 爬虫 / AI 搜索 / 训练采集：一律 Disallow: /（2026-12-18 用户要求）
 *
 * 注意 robots.txt 只是协议、不是防火墙：不遵守的爬虫仍然会抓，
 * 真要拦只能靠网关（serve.js）或防火墙按 UA / IP 拦。
 */
const AI_AGENTS = [
  // OpenAI
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  // Anthropic
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'anthropic-ai',
  // Perplexity
  'PerplexityBot',
  'Perplexity-User',
  // Google / Apple / Meta / Amazon / Cohere / Common Crawl
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
  'cohere-ai',
  'Meta-ExternalAgent',
  'Meta-ExternalFetcher',
  'Amazonbot',
  // 其他 AI / 数据集采集
  'Bytespider',
  'YouBot',
  'DuckAssistBot',
  'MistralAI-User',
  'AI2Bot',
  'Diffbot',
  'Omgilibot',
  'ImagesiftBot',
  'PanguBot',
];

export const GET: APIRoute = () => {
  const aiBlock = [...AI_AGENTS.map((ua) => `User-agent: ${ua}`), 'Disallow: /'].join('\n');

  const body = `${aiBlock}

User-agent: *
Allow: /
Disallow: /search
Disallow: /ai/
Disallow: /api/

Sitemap: ${siteUrl('/sitemap-index.xml')}
`;

  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
};
