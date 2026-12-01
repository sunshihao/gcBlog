/**
 * Build-time client for the Remix JSON API (docs/SPEC.md §3).
 *
 * Every page fetches its content here during `astro build`; the produced
 * static site never needs the API at runtime. Failures throw with a message
 * that tells the operator how to fix the environment — we never emit an
 * empty site.
 */

import type { Post, PostListResponse, PostSummary, Tag } from './types';

export const PAGE_SIZE = 10;

const API_BASE = (
  process.env.BLOG_API_URL ||
  import.meta.env.BLOG_API_URL ||
  'http://127.0.0.1:3000'
).replace(/\/+$/, '');

async function request<T>(path: string): Promise<T> {
  const url = `${API_BASE}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (cause) {
    throw new Error(
      `[blog] Cannot reach the blog API at ${url}.\n` +
        `Start apps/admin first (ADMIN_PORT=3000) or point BLOG_API_URL at a running API.\n` +
        `Cause: ${(cause as Error).message}`,
    );
  }
  if (!response.ok) {
    throw new Error(
      `[blog] Blog API request failed: GET ${url} → HTTP ${response.status} ${response.statusText}.\n` +
        `The static build needs a healthy API; check the admin server and BLOG_API_URL.`,
    );
  }
  return (await response.json()) as T;
}

function normalizePage(data: PostListResponse): PostListResponse {
  const items = Array.isArray(data.items) ? data.items : [];
  return {
    items,
    total: Number.isFinite(data.total) ? data.total : items.length,
    page: Number.isFinite(data.page) ? data.page : 1,
    limit: Number.isFinite(data.limit) && data.limit > 0 ? data.limit : PAGE_SIZE,
  };
}

export async function fetchPostPage(
  page = 1,
  limit = PAGE_SIZE,
  tag?: string,
): Promise<PostListResponse> {
  const params = new URLSearchParams({
    status: 'published',
    page: String(page),
    limit: String(limit),
  });
  if (tag) params.set('tag', tag);
  return normalizePage(await request<PostListResponse>(`/api/posts?${params}`));
}

function byPublishedDesc(a: PostSummary, b: PostSummary): number {
  return Date.parse(b.published_at ?? '') - Date.parse(a.published_at ?? '');
}

let summariesPromise: Promise<PostSummary[]> | null = null;

/** Every published post summary, ordered newest first. Cached per build. */
export function fetchAllSummaries(): Promise<PostSummary[]> {
  summariesPromise ??= (async () => {
    const first = await fetchPostPage(1, 100);
    const limit = first.limit;
    const items = [...first.items];
    let guard = 0;
    while (items.length < first.total && guard < 100) {
      guard += 1;
      const next = await fetchPostPage(Math.floor(items.length / limit) + 1, limit);
      if (next.items.length === 0) break;
      items.push(...next.items);
    }
    const unique = new Map(items.map((post) => [post.slug, post]));
    return [...unique.values()].sort(byPublishedDesc);
  })();
  return summariesPromise;
}

const postCache = new Map<string, Promise<Post>>();

/** Full post by slug. Cached per build. */
export function fetchPost(slug: string): Promise<Post> {
  let promise = postCache.get(slug);
  if (!promise) {
    promise = request<Post>(`/api/posts/${encodeURIComponent(slug)}`);
    postCache.set(slug, promise);
  }
  return promise;
}

let tagsPromise: Promise<Tag[]> | null = null;

export function fetchTags(): Promise<Tag[]> {
  tagsPromise ??= request<Tag[]>('/api/tags');
  return tagsPromise;
}

/** Posts sharing at least one tag with `post`, best match first. */
export function relatedPosts(
  post: PostSummary,
  all: PostSummary[],
  limit = 3,
): PostSummary[] {
  const tags = new Set(post.tags ?? []);
  return all
    .filter((candidate) => candidate.slug !== post.slug)
    .map((candidate) => ({
      candidate,
      score: (candidate.tags ?? []).filter((tag) => tags.has(tag)).length,
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || byPublishedDesc(a.candidate, b.candidate))
    .slice(0, limit)
    .map((entry) => entry.candidate);
}
