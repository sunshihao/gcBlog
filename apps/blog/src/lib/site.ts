/**
 * Build-time site configuration. Imported only by server-rendered pages and
 * endpoints; client scripts read `import.meta.env.PUBLIC_API_URL` directly.
 */

const env = import.meta.env;

export const site = {
  url: (process.env.SITE_URL || env.SITE_URL || 'http://localhost:4321').replace(/\/+$/, ''),
  title: process.env.SITE_TITLE || env.SITE_TITLE || 'Gas City Blog',
  description:
    process.env.SITE_DESCRIPTION ||
    env.SITE_DESCRIPTION ||
    '一个轻量、可交互的个人博客',
  author: process.env.SITE_AUTHOR || env.SITE_AUTHOR || 'Gas City',
};

/**
 * Origin used for browser-facing assets (cover images, client API calls).
 * `PUBLIC_API_URL` wins when the site talks to the API through a same-origin
 * proxy; otherwise fall back to the build-time API origin.
 */
export const publicApiBase = (
  env.PUBLIC_API_URL ||
  env.BLOG_API_URL ||
  'http://127.0.0.1:3000'
).replace(/\/+$/, '');

/** Resolve an API-hosted media path (`/uploads/..`) to a browser-usable URL. */
export function mediaUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^(?:https?:)?\/\//i.test(value) || value.startsWith('data:')) return value;
  return `${publicApiBase}${value.startsWith('/') ? '' : '/'}${value}`;
}

/**
 * 这个媒体地址是不是视频（2026-12-15）。
 *
 * 主题里的 `hero_image` / `bg_image` 现在允许填视频：同一个「附件」
 * 字段既能放图也能放视频，渲染时按扩展名分流。
 *
 * 用扩展名而不是 fetch HEAD：构建期每个附件都发一次请求太贵，
 * 而且 `/uploads/` 是本站自己的文件，扩展名可信。
 */
export function isVideoUrl(value: string | null | undefined): boolean {
  if (!value) return false
  // 去掉 query/hash 再判断，避免 `x.mp4?v=2` 认不出来
  const path = value.split(/[?#]/)[0].toLowerCase()
  return /\.(mp4|webm|ogv|mov)$/.test(path)
}

/** Absolute URL on the blog itself, used for canonical/OG/RSS/sitemap. */
export function siteUrl(path = '/'): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${site.url}${normalized === '/' ? '' : normalized}`;
}
