import type { APIRoute } from 'astro';
import { siteUrl } from '../lib/site';

export const GET: APIRoute = () => {
  const body = `User-agent: *
Allow: /
Disallow: /search

Sitemap: ${siteUrl('/sitemap-index.xml')}
`;

  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
};
