/**
 * Shapes mirroring the public API contract in docs/SPEC.md §3.
 * The blog intentionally keeps its own copy instead of importing
 * `packages/shared` so the two apps stay decoupled at runtime.
 */

/** A post's single category (docs/SPEC.md §7.2). */
export interface CategoryRef {
  id: number;
  slug: string;
  name: string;
}

/** Category with archive metadata from `GET /api/categories`. */
export interface Category extends CategoryRef {
  description: string;
  count: number;
  sort: number;
}

export interface PostSummary {
  id: number;
  slug: string;
  title: string;
  excerpt: string;
  published_at: string | null;
  reading_minutes: number;
  tags: string[];
  cover_url: string | null;
  featured: boolean | number;
  /**
   * 置顶（SPEC §6.9.5）。API 按 pinned DESC, published_at DESC 排序；旧版
   * admin 不返回该字段，故可缺省。接受 bool 与 SQLite 的 0/1。
   */
  pinned?: boolean | number | null;
  /**
   * Primary category. Optional because the API may predate SPEC §7.3; the
   * blog then falls back to the first tag (see `postCategory` in api.ts).
   */
  category?: CategoryRef | null;
}

export interface Post extends PostSummary {
  content_md: string;
  author: string | null;
  status: 'draft' | 'published';
  updated_at: string | null;
  likes: number;
  views: number;
  /** 赞赏三态（SPEC §6.7.2）：null=跟随主题全局，true/false=文章级覆盖。 */
  donate_enabled: boolean | null;
}

export interface Tag {
  slug: string;
  name: string;
  count: number;
}

export interface Comment {
  id: number;
  author: string;
  body: string;
  created_at: string;
}

export interface PostListResponse {
  items: PostSummary[];
  total: number;
  page: number;
  limit: number;
}
