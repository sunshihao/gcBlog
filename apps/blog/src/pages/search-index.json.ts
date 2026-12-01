import type { APIRoute } from 'astro';
import { fetchAllSummaries, fetchPost } from '../lib/api';
import { stripMarkdown } from '../lib/markdown';

/**
 * Build-time search index consumed by /search. Plain JSON so the client can
 * filter it with a few hundred bytes of vanilla JS.
 */
export const GET: APIRoute = async () => {
  const summaries = await fetchAllSummaries();
  const posts = await Promise.all(summaries.map((summary) => fetchPost(summary.slug)));

  const index = posts.map((post) => ({
    title: post.title,
    url: `/posts/${post.slug}`,
    excerpt: post.excerpt || '',
    tags: post.tags ?? [],
    text: stripMarkdown(post.content_md ?? '').slice(0, 2400),
  }));

  return new Response(JSON.stringify(index), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};
