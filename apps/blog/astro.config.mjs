// @ts-check
import { defineConfig } from 'astro/config';

// Dev/preview only: the browser talks to the blog origin and this dev server
// forwards `/api` and `/uploads` to the Remix admin, mirroring what nginx does
// in production. Without it the baked-in PUBLIC_API_URL (the blog's own
// origin) makes like/view requests 404 on the Astro dev server.
const apiTarget = (process.env.BLOG_API_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');

export default defineConfig({
  site: process.env.SITE_URL || 'http://localhost:4321',
  output: 'static',
  trailingSlash: 'ignore',
  // Read env vars from the repo root (shared .env) as well as the app dir.
  vite: {
    envDir: '../../',
    envPrefix: ['PUBLIC_', 'BLOG_', 'SITE_'],
    server: {
      proxy: {
        // Keep the original Host header so the API's same-origin check sees
        // the browser's origin rather than 127.0.0.1:3000.
        '/api': { target: apiTarget, changeOrigin: false },
        '/uploads': { target: apiTarget, changeOrigin: false },
      },
    },
    preview: {
      proxy: {
        '/api': { target: apiTarget, changeOrigin: false },
        '/uploads': { target: apiTarget, changeOrigin: false },
      },
    },
  },
});
