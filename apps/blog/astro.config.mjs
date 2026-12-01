// @ts-check
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: process.env.SITE_URL || 'http://localhost:4321',
  output: 'static',
  trailingSlash: 'ignore',
  // Read env vars from the repo root (shared .env) as well as the app dir.
  vite: {
    envDir: '../../',
    envPrefix: ['PUBLIC_', 'BLOG_', 'SITE_'],
  },
});
