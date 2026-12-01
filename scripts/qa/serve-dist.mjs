#!/usr/bin/env node
/**
 * Minimal static server for the Astro build output used by the QA gate.
 * No dependencies: directory-index resolution (`/posts/x` -> `/posts/x/index.html`)
 * and `404.html` fallback, mirroring a typical static host.
 *
 * Usage: node scripts/qa/serve-dist.mjs <dist-dir> [port]
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const root = path.resolve(process.argv[2] ?? 'apps/blog/dist')
const port = Number(process.env.QA_BLOG_PORT ?? process.argv[3] ?? 4321)
const host = process.env.QA_BLOG_HOST ?? '127.0.0.1'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
}

function resolveFile(urlPath) {
  let decoded
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0].split('#')[0])
  } catch {
    return null
  }
  if (decoded.includes('\0')) return null

  const relative = decoded.replace(/^\/+/, '')
  const candidates =
    relative === '' || relative.endsWith('/')
      ? [path.join(relative, 'index.html')]
      : [relative, path.join(relative, 'index.html'), `${relative}.html`]

  for (const candidate of candidates) {
    const full = path.resolve(root, candidate)
    if (full !== root && !full.startsWith(root + path.sep)) continue
    try {
      if (fs.statSync(full).isFile()) return full
    } catch {
      // try the next candidate
    }
  }
  return null
}

const notFoundPage = path.join(root, '404.html')

const server = http.createServer((req, res) => {
  const file = resolveFile(req.url ?? '/')
  if (file) {
    const body = fs.readFileSync(file)
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': body.length,
    })
    res.end(body)
    return
  }

  let body = Buffer.from('Not Found')
  if (fs.existsSync(notFoundPage)) body = fs.readFileSync(notFoundPage)
  res.writeHead(404, {
    'Content-Type': MIME['.html'],
    'Content-Length': body.length,
  })
  res.end(body)
})

server.listen(port, host, () => {
  console.log(`[qa-serve] serving ${root} on http://${host}:${port}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
  })
}
