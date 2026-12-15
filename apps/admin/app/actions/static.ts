import fs from 'node:fs/promises'
import path from 'node:path'

import type { RouteContext } from '../context.ts'
import { adminRoot, uploadDir } from '../db.ts'
import { notFound } from '../http.ts'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'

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
  // 防目录穿越（2026-12-15 修）。
  //
  // 原来用 `relative.includes('..')` 一刀切，**误杀合法文件名**：
  // 用户上传的 `...tone....mp4` 里含连续两个点，直接被判 404，
  // 表现是「视频上传成功但打不开」。
  //
  // 正确做法是看解析后的真实路径有没有跑出 uploadDir，
  // 而不是看字符串里有没有 `..`。
  if (!relative || relative.includes('/') || relative.includes('\\')) {
    throw notFound()
  }
  const filePath = path.join(uploadDir, relative)
  if (path.dirname(path.resolve(filePath)) !== path.resolve(uploadDir)) {
    throw notFound()
  }
  const type = contentTypeFor(relative)
  const cacheHeaders = {
    'Content-Type': type,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    // 视频要能拖动进度条，浏览器靠 Range 请求分段取；
    // 声明支持后 <video> 才会显示可 seek 的进度条。
    'Accept-Ranges': 'bytes',
  } as const

  // ---- 视频/文档：流式 + Range（2026-12-15）----
  //
  // 原来一律 fs.readFile 整个读进内存再吐。图片几 MB 无所谓，
  // 但视频可能几十上百 MB：一次性读进来既占内存，又因为不支持
  // Range 导致浏览器不能 seek（拖进度条直接从头开始）。
  if (isStreamableExt(relative)) {
    let stat
    try {
      stat = await fs.stat(filePath)
    } catch {
      throw notFound()
    }
    if (!stat.isFile()) throw notFound()

    const range = parseRange(context.request.headers.get('range'), stat.size)
    if (range === 'invalid') {
      return new Response(null, {
        status: 416,
        headers: { ...cacheHeaders, 'Content-Range': `bytes */${stat.size}` },
      })
    }

    const start = range ? range.start : 0
    const end = range ? range.end : stat.size - 1
    const length = end - start + 1
    const stream = createReadStream(filePath, { start, end })

    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: range ? 206 : 200,
      headers: {
        ...cacheHeaders,
        'Content-Length': String(length),
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${stat.size}` } : {}),
      },
    })
  }

  // ---- 图片等小文件：保持原样，整读 ----
  let data: Buffer
  try {
    data = await fs.readFile(filePath)
  } catch {
    throw notFound()
  }

  return new Response(new Uint8Array(data), {
    status: 200,
    headers: cacheHeaders,
  })
}

/** 只有可能很大的类型才值得流式发送；图片整读反而更快。 */
function isStreamableExt(fileName: string): boolean {
  const ext = path.extname(fileName).toLowerCase()
  return STREAMABLE_EXTS.has(ext)
}

const STREAMABLE_EXTS = new Set([
  '.mp4',
  '.webm',
  '.ogv',
  '.mov',
  '.pdf',
  '.zip',
  '.docx',
  '.xlsx',
  '.pptx',
  '.doc',
  '.xls',
  '.ppt',
])

/**
 * 解析 `Range: bytes=a-b`。
 *
 * 返回 null 表示「没有 Range，全量发」；返回 'invalid' 表示
 * 语法不对或越界，调用方要回 416。
 * 只处理单段 range —— 多段（`bytes=0-1,5-6`）在浏览器播视频时用不到，
 * 实现了只是给自己加出错面。
 */
function parseRange(
  header: string | null,
  size: number,
): { start: number; end: number } | 'invalid' | null {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return 'invalid'
  const [, rawStart, rawEnd] = match
  if (rawStart === '' && rawEnd === '') return 'invalid'

  let start: number
  let end: number
  if (rawStart === '') {
    // `bytes=-500`：最后 500 字节
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid'
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(rawStart)
    end = rawEnd === '' ? size - 1 : Number(rawEnd)
    if (!Number.isFinite(start) || !Number.isFinite(end)) return 'invalid'
    if (start > end || start >= size) return 'invalid'
    end = Math.min(end, size - 1)
  }
  return { start, end }
}
