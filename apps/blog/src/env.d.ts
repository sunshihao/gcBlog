/// <reference types="astro/client" />

interface ImportMetaEnv {
  /** Absolute site origin used for canonical URLs, RSS and the sitemap. */
  readonly SITE_URL?: string;
  readonly SITE_TITLE?: string;
  readonly SITE_DESCRIPTION?: string;
  readonly SITE_AUTHOR?: string;
  /** Build-time API origin (server only, but exposed for client fallback). */
  readonly BLOG_API_URL?: string;
  /** Browser-facing API origin; set when the API is proxied same-origin. */
  readonly PUBLIC_API_URL?: string;
  /** Build-time token for full post content (`x-gc-build-token`). */
  readonly BLOG_API_TOKEN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
