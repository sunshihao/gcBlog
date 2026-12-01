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

/** Absolute URL on the blog itself, used for canonical/OG/RSS/sitemap. */
export function siteUrl(path = '/'): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${site.url}${normalized === '/' ? '' : normalized}`;
}
