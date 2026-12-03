import type { APIRoute } from 'astro';
import { PAGE_SIZE, fetchAllSummaries, fetchCategories, fetchTags } from '../lib/api';
import { isoDay } from '../lib/format';
import { siteUrl } from '../lib/site';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export const GET: APIRoute = async () => {
  const [posts, tags, categories] = await Promise.all([
    fetchAllSummaries(),
    fetchTags(),
    fetchCategories(),
  ]);

  const entries: Array<{ loc: string; lastmod?: string }> = [
    { loc: siteUrl('/') },
    { loc: siteUrl('/archives') },
    { loc: siteUrl('/about') },
    { loc: siteUrl('/tags') },
    ...(categories.length > 0 ? [{ loc: siteUrl('/categories') }] : []),
  ];

  for (const post of posts) {
    entries.push({
      loc: siteUrl(`/posts/${post.slug}`),
      lastmod: isoDay(post.published_at),
    });
  }

  for (const tag of tags) {
    if (tag.slug) entries.push({ loc: siteUrl(`/tags/${tag.slug}`) });
  }

  for (const category of categories) {
    if (category.slug) entries.push({ loc: siteUrl(`/categories/${category.slug}`) });
  }

  const totalPages = Math.ceil(posts.length / PAGE_SIZE);
  for (let page = 2; page <= totalPages; page += 1) {
    entries.push({ loc: siteUrl(`/page/${page}`) });
  }

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries
  .map(
    (entry) =>
      `  <url>\n    <loc>${escapeXml(entry.loc)}</loc>` +
      (entry.lastmod ? `\n    <lastmod>${entry.lastmod}</lastmod>` : '') +
      `\n  </url>`,
  )
  .join('\n')}
</urlset>
`;

  return new Response(body, {
    headers: { 'content-type': 'application/xml; charset=utf-8' },
  });
};
