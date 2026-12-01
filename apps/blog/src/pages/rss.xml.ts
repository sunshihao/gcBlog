import rss from '@astrojs/rss';
import type { APIRoute } from 'astro';
import { fetchAllSummaries, fetchPost } from '../lib/api';
import { site } from '../lib/site';
import { getTheme } from '../lib/theme';

export const GET: APIRoute = async (context) => {
  const [summaries, theme] = await Promise.all([fetchAllSummaries(), getTheme()]);
  const posts = await Promise.all(
    summaries.slice(0, 30).map((summary) => fetchPost(summary.slug)),
  );

  return rss({
    title: theme.basic.site_title,
    description: theme.basic.site_description,
    site: context.site ?? site.url,
    customData: '<language>zh-CN</language>',
    items: posts.map((post) => ({
      title: post.title,
      link: `/posts/${post.slug}`,
      pubDate: new Date(post.published_at ?? post.updated_at ?? Date.now()),
      description: post.excerpt || '',
      categories: post.tags,
      author: post.author || undefined,
    })),
  });
};
