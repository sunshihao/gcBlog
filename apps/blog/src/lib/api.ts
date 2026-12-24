/**
 * Build-time client for the Remix JSON API (docs/SPEC.md §3).
 *
 * Every page fetches its content here during `astro build`; the produced
 * static site never needs the API at runtime. Failures throw with a message
 * that tells the operator how to fix the environment — we never emit an
 * empty site.
 */

import type { Category, Post, PostListResponse, PostSummary, Tag } from './types';

export const PAGE_SIZE = 10;

/**
 * Origin used for every build-time (SSR) fetch. This must stay the internal
 * address of the admin API (`BLOG_API_URL`), never the public origin the
 * browser uses — during a production deploy the public origin may not be
 * reachable yet while the static site is being generated. Browser-facing URLs
 * go through `publicApiBase` in `lib/site.ts` instead.
 */
export const serverApiBase = (
  process.env.BLOG_API_URL ||
  import.meta.env.BLOG_API_URL ||
  'http://127.0.0.1:3000'
).replace(/\/+$/, '');

/** 构建期调用完整正文接口的令牌（admin 的 GC_BUILD_TOKEN）。 */
function buildHeaders(): Record<string, string> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const token = (process.env.BLOG_API_TOKEN || process.env.GC_BUILD_TOKEN || '').trim();
  if (token) headers['x-gc-build-token'] = token;
  return headers;
}

async function request<T>(path: string): Promise<T> {
  const url = `${serverApiBase}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: buildHeaders(),
      signal: AbortSignal.timeout(15_000),
      // Node 的 fetch 默认会缓存响应。dev 下 admin 新增/改名文章后，
      // getStaticPaths 必须立刻看到新列表，否则新文章 404
      // （"no matching static path was found"，2026-12-10 实测）。
      cache: 'no-store',
    });
  } catch (cause) {
    throw new Error(
      `[blog] Cannot reach the blog API at ${url}.\n` +
        `Start apps/admin first (ADMIN_PORT=3000) or point BLOG_API_URL at a running API.\n` +
        `Cause: ${(cause as Error).message}`,
    );
  }
  if (!response.ok) {
    // 带上 status，调用方（如 [slug].astro）才能区分「文章不存在」和「API 挂了」。
    const error = Object.assign(
      new Error(
        `[blog] Blog API request failed: GET ${url} → HTTP ${response.status} ${response.statusText}.\n` +
          `The static build needs a healthy API; check the admin server and BLOG_API_URL.`,
      ),
      { status: response.status },
    );
    throw error;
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
  category?: string,
): Promise<PostListResponse> {
  const params = new URLSearchParams({
    status: 'published',
    page: String(page),
    limit: String(limit),
  });
  if (tag) params.set('tag', tag);
  if (category) params.set('category', category);
  return normalizePage(await request<PostListResponse>(`/api/posts?${params}`));
}

function byPublishedDesc(a: PostSummary, b: PostSummary): number {
  return Date.parse(b.published_at ?? '') - Date.parse(a.published_at ?? '');
}

/** 置顶判定（SPEC §6.9.5）：API 可能返回 bool、0/1 或旧版的缺省字段。 */
export function isPinned(post: PostSummary): boolean {
  return post.pinned === true || post.pinned === 1;
}

let summariesPromise: Promise<PostSummary[]> | null = null;

/**
 * Every published post summary in API order. The backend already sorts
 * pinned DESC, published_at DESC (SPEC §6.9.5), so the blog must not
 * re-sort here: home/archive/category/tag feeds all rely on that order.
 *
 * Static build: fetched once and cached (one pass over 100-per-page).
 * `astro dev`: refetch on every call — a freshly published or renamed post
 * must appear in `getStaticPaths()` without restarting the dev server.
 * 2026-12-10: without this a post added after the dev server started 404s
 * with "no matching static path was found".
 */
export function fetchAllSummaries(): Promise<PostSummary[]> {
  if (import.meta.env.DEV) return loadSummaries()
  summariesPromise ??= loadSummaries()
  return summariesPromise
}

function loadSummaries(): Promise<PostSummary[]> {
  return (async () => {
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
    return [...unique.values()];
  })();
}

/** 热度行（和 admin 的 /api/heat 一一对应）。 */
export interface HeatRow {
  post_id: number
  score: number
  views_7d: number
  views_30d: number
  views_total: number
  likes: number
  comments: number
  computed_at: string
}

/**
 * 取热度排行（2026-12-11）。
 *
 * 热度是 admin 侧算好的快照（浏览 + 点赞 + 评论，带时间衰减），
 * 博客这边只负责按分数取前 N 条，不参与计算。
 *
 * DEV 下每次重新请求 —— 和 fetchPost 同一策略：改了文章/点了赞，
 * dev server 不重启也能看到新排序。
 */
export async function fetchHeat(limit = 8): Promise<HeatRow[]> {
  const data = await request<{ items: HeatRow[] }>(`/api/heat?limit=${limit}`)
  return data.items ?? []
}

const postCache = new Map<string, Promise<Post>>();

/**
 * Full post by slug. Cached per build.
 *
 * blog-918: `astro dev` keeps this module alive across requests, so a
 * build-style cache would pin likes/views from the first load and a
 * `POST /api/posts/:slug/reactions|views` would never show up until a
 * restart. DEV therefore refetches on every request (same policy as
 * `getTheme`); the static build still fetches each slug once.
 */
export function fetchPost(slug: string): Promise<Post> {
  if (import.meta.env.DEV) {
    return request<Post>(`/api/posts/${encodeURIComponent(slug)}`);
  }
  let promise = postCache.get(slug);
  if (!promise) {
    promise = request<Post>(`/api/posts/${encodeURIComponent(slug)}`);
    postCache.set(slug, promise);
  }
  return promise;
}

function toTag(raw: unknown): Tag | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const slug = typeof item.slug === 'string' ? item.slug.trim() : '';
  if (!slug) return null;
  const name = typeof item.name === 'string' && item.name.trim() !== '' ? item.name.trim() : slug;
  const count = Number(item.count);
  return { slug, name, count: Number.isFinite(count) ? count : 0 };
}

interface TagPage {
  items?: unknown[];
  total?: number;
  page?: number;
  limit?: number;
}

/**
 * All tags. SPEC §7.2 turns `GET /api/tags` into a paginated `{items,…}`
 * envelope; the previous API returned a bare array. Accept both and page
 * through the envelope when the backend caps the default limit.
 */
async function loadTags(): Promise<Tag[]> {
  const first = await request<Tag[] | TagPage>('/api/tags');
  if (Array.isArray(first)) {
    return first.map(toTag).filter((tag): tag is Tag => tag !== null);
  }

  const items: Tag[] = (Array.isArray(first?.items) ? first.items : [])
    .map(toTag)
    .filter((tag): tag is Tag => tag !== null);
  const total = Number(first?.total);
  const limit = Number(first?.limit);

  if (Number.isFinite(total) && Number.isFinite(limit) && limit > 0) {
    for (let page = 2; items.length < total && page <= 50; page += 1) {
      const next = await request<TagPage>(`/api/tags?page=${page}&limit=${limit}`);
      const nextItems = (Array.isArray(next?.items) ? next.items : [])
        .map(toTag)
        .filter((tag): tag is Tag => tag !== null);
      if (nextItems.length === 0) break;
      items.push(...nextItems);
    }
  }

  // De-duplicate by slug (pagination overlap would otherwise double rows).
  const unique = new Map(items.map((tag) => [tag.slug, tag]));
  return [...unique.values()];
}

let tagsPromise: Promise<Tag[]> | null = null;

export function fetchTags(): Promise<Tag[]> {
  tagsPromise ??= loadTags();
  return tagsPromise;
}

function toCategory(raw: unknown): Category | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const slug = typeof item.slug === 'string' ? item.slug.trim() : '';
  if (!slug) return null;
  const id = Number(item.id);
  const count = Number(item.count);
  const sort = Number(item.sort);
  return {
    id: Number.isFinite(id) ? id : 0,
    slug,
    name:
      typeof item.name === 'string' && item.name.trim() !== '' ? item.name.trim() : slug,
    description: typeof item.description === 'string' ? item.description : '',
    count: Number.isFinite(count) ? count : 0,
    sort: Number.isFinite(sort) ? sort : 0,
  };
}

let categoriesPromise: Promise<Category[]> | null = null;
let categoriesWarned = false;

/**
 * Categories for this build (docs/SPEC.md §7.2). The endpoint may not exist
 * yet while the admin side is being upgraded, so failures degrade to an empty
 * list with one warning instead of aborting the build — every consumer then
 * falls back to the legacy first-tag behaviour.
 */
export function fetchCategories(): Promise<Category[]> {
  categoriesPromise ??= (async () => {
    const url = `${serverApiBase}/api/categories`;
    try {
      const payload = await request<unknown>('/api/categories');
      const items = Array.isArray(payload)
        ? payload
        : payload &&
            typeof payload === 'object' &&
            Array.isArray((payload as { items?: unknown }).items)
          ? (payload as { items: unknown[] }).items
          : null;
      if (!items) throw new Error('unexpected payload shape');
      return items
        .map(toCategory)
        .filter((category): category is Category => category !== null);
    } catch (cause) {
      if (!categoriesWarned) {
        categoriesWarned = true;
        console.warn(
          `[blog] Categories API unavailable at ${url} (${(cause as Error).message}). ` +
            'Falling back to first-tag categories; /categories archives will not be generated.',
        );
      }
      return [];
    }
  })();
  return categoriesPromise;
}

/** The category label to show for a post. */
export interface PostCategory {
  slug: string;
  name: string;
  href: string;
  /** `tag` means the API predates categories and this is the first-tag fallback. */
  source: 'category' | 'tag';
}

let missingCategoryWarned = false;

/**
 * A post's category for display. Uses the real `category` from the API when
 * present; otherwise falls back to the legacy "first tag is the category"
 * behaviour (one warning per build) so the site keeps working mid-upgrade.
 */
export function postCategory(
  post: Pick<PostSummary, 'tags' | 'category'>,
  tagNames: Record<string, string> = {},
): PostCategory | null {
  const category = post.category;
  if (category && typeof category.slug === 'string' && category.slug.trim() !== '') {
    const slug = category.slug.trim();
    return {
      slug,
      name: (category.name || '').trim() || tagNames[slug] || slug,
      href: `/categories/${slug}`,
      source: 'category',
    };
  }

  const primary = (post.tags ?? [])[0];
  if (!primary) return null;

  if (!missingCategoryWarned) {
    missingCategoryWarned = true;
    console.warn(
      '[blog] Posts have no `category` field (API not upgraded to SPEC §7 yet?) — ' +
        'falling back to the first tag as the category label.',
    );
  }

  return {
    slug: primary,
    name: tagNames[primary] ?? primary,
    href: `/tags/${primary}`,
    source: 'tag',
  };
}

/** Whether a published summary belongs to the category archive `slug`. */
export function postInCategory(post: PostSummary, slug: string): boolean {
  if (post.category && typeof post.category.slug === 'string') {
    return post.category.slug === slug;
  }
  // Legacy payloads acted on the first tag; keep those archives populated.
  return (post.tags ?? [])[0] === slug;
}

/**
 * Friend link (blog-id76): `GET /api/friend-links` returns only visible rows,
 * sorted by `sort`; the contract lives on the bead because it is not in the
 * SPEC yet. The endpoint may be missing while the admin side is being built,
 * so failures degrade to an empty list instead of aborting the build.
 */
export interface FriendLink {
  id: number;
  name: string;
  url: string;
  avatar: string;
  description: string;
  sort: number;
  visible: boolean;
}

/**
 * Cards link straight to the target site, so only http(s)/protocol-relative/
 * root-relative URLs are allowed (`javascript:` etc. is dropped, mirroring the
 * `unsafe_url` rule for import in SPEC §6.11).
 */
function toFriendLink(raw: unknown): FriendLink | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const name = typeof item.name === 'string' ? item.name.trim() : '';
  const url = typeof item.url === 'string' ? item.url.trim() : '';
  if (!name || !/^(?:https?:\/\/|\/\/|\/)/i.test(url)) return null;
  if (item.visible === false) return null;
  const id = Number(item.id);
  const sort = Number(item.sort);
  return {
    id: Number.isFinite(id) ? id : 0,
    name,
    url,
    avatar: typeof item.avatar === 'string' ? item.avatar.trim() : '',
    description: typeof item.description === 'string' ? item.description.trim() : '',
    sort: Number.isFinite(sort) ? sort : 0,
    visible: true,
  };
}

let friendLinksPromise: Promise<FriendLink[]> | null = null;
let friendLinksWarned = false;

function warnFriendLinks(url: string, cause: unknown): void {
  if (friendLinksWarned) return;
  friendLinksWarned = true;
  const message = ((cause as Error)?.message ?? String(cause))
    .split('\n')[0]
    .replace(/^\[blog\]\s*/, '');
  console.warn(
    `[blog] Friend links API unavailable at ${url} (${message}). ` +
      'Rendering the empty friends page; the build continues.',
  );
}

/**
 * Friend links for this build (same caching policy as `fetchPost`: one fetch
 * per build, per-request fetch under `astro dev`). Network errors and non-200
 * responses return `[]` with a single warning — never throw.
 */
export function getFriendLinks(): Promise<FriendLink[]> {
  const load = async (): Promise<FriendLink[]> => {
    const url = `${serverApiBase}/api/friend-links`;
    try {
      const payload = await request<unknown>('/api/friend-links');
      const items =
        payload && typeof payload === 'object' && Array.isArray((payload as { items?: unknown }).items)
          ? ((payload as { items: unknown[] }).items)
          : Array.isArray(payload)
            ? payload
            : null;
      if (!items) throw new Error('unexpected payload shape (expected {items:[...]})');
      return items
        .map(toFriendLink)
        .filter((link): link is FriendLink => link !== null)
        .sort((a, b) => a.sort - b.sort);
    } catch (cause) {
      warnFriendLinks(url, cause);
      return [];
    }
  };
  if (import.meta.env.DEV) return load();
  friendLinksPromise ??= load();
  return friendLinksPromise;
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
