/**
 * Shapes mirroring the public API contract in docs/SPEC.md §3.
 * The blog intentionally keeps its own copy instead of importing
 * `packages/shared` so the two apps stay decoupled at runtime.
 */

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
}

export interface Post extends PostSummary {
  content_md: string;
  author: string | null;
  status: 'draft' | 'published';
  updated_at: string | null;
  likes: number;
  views: number;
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
