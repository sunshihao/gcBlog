import type { APIRoute } from 'astro';
import { fetchAllSummaries, fetchCategories, fetchTags } from '../lib/api';
import { isoDay } from '../lib/format';
import { siteUrl } from '../lib/site';
import { getTheme } from '../lib/theme';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export const GET: APIRoute = async () => {
  const [posts, tags, categories, theme] = await Promise.all([
    fetchAllSummaries(),
    fetchTags(),
    fetchCategories(),
    getTheme(),
  ]);

  const entries: Array<{ loc: string; lastmod?: string }> = [
    { loc: siteUrl('/') },
    { loc: siteUrl('/archives') },
    { loc: siteUrl('/about') },
    { loc: siteUrl('/tags') },
    ...(theme.page.friends_enabled ? [{ loc: siteUrl('/friends') }] : []),
    ...(categories.length > 0 ? [{ loc: siteUrl('/categories') }] : []),
    ...(theme.page.message_board_enabled
      ? [{ loc: siteUrl('/message-board') }]
      : []),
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

  const totalPages = Math.ceil(posts.length / theme.post.list_page_size);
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
