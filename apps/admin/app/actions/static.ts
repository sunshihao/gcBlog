import fs from 'node:fs/promises'
import path from 'node:path'

import type { RouteContext } from '../context.ts'
import { adminRoot, uploadDir } from '../db.ts'
import { notFound } from '../http.ts'
import { contentTypeFor } from '../mime.ts'
import { securityHeaders } from '../middleware.ts'

const SPA_HTML = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <title>博客管理端</title>
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="stylesheet" href="/assets/app.css" />
  </head>
  <body>
    <div id="root"></div>
    <noscript>管理端需要 JavaScript。</noscript>
    <script type="module" src="/assets/app.js"></script>
  </body>
</html>
`

/** 管理端 SPA 壳（客户端路由处理 /login、/posts/:id/edit 等）。 */
export function serveSpa(): Response {
  const headers = securityHeaders(
    new Headers({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    }),
  )
  return new Response(SPA_HTML, { status: 200, headers })
}

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#1f2937"/>
  <path d="M18 46V18h12.5c7 0 11.5 4 11.5 10.2 0 6.4-4.7 10.6-11.9 10.6H25V46z" fill="#f8fafc"/>
  <circle cx="46" cy="43" r="5" fill="#f59e0b"/>
</svg>`

export function serveFavicon(): Response {
  return new Response(FAVICON_SVG, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml',
      'Cache-Control': 'public, max-age=86400',
    },
  })
}

/** GET /assets/*path —— esbuild 产出的客户端 bundle。 */
export async function serveClientAsset(context: RouteContext): Promise<Response> {
  const relative = context.params.path ?? ''
  if (!/^[A-Za-z0-9._-]+$/.test(relative)) throw notFound()

  const filePath = path.join(adminRoot, 'dist', 'client', relative)
  let data: Buffer
  try {
    data = await fs.readFile(filePath)
  } catch {
    throw notFound()
  }

  return new Response(new Uint8Array(data), {
    status: 200,
    headers: {
      'Content-Type': contentTypeFor(filePath),
      'Cache-Control': relative.endsWith('.map') ? 'no-store' : 'no-cache',
    },
  })
}

/** GET /uploads/*path —— 上传的图片（公开，博客端可直接引用）。 */
export async function serveUpload(context: RouteContext): Promise<Response> {
  let relative = context.params.path ?? ''
  // 文件名可能被百分号编码（中文/空格）；路由参数是否已解码取决于匹配器。
  if (relative.includes('%')) {
    try {
      relative = decodeURIComponent(relative)
    } catch {
      // 非法编码：按原样查找
    }
  }
  if (!relative || relative.includes('..') || path.basename(relative) !== relative) {
    throw notFound()
  }

  let data: Buffer
  try {
    data = await fs.readFile(path.join(uploadDir, relative))
  } catch {
    throw notFound()
  }

  return new Response(new Uint8Array(data), {
    status: 200,
    headers: {
      'Content-Type': contentTypeFor(relative),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
