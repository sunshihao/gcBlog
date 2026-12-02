#!/usr/bin/env node
/**
 * Stub proxy for the theme-fallback check (docs/SPEC.md §6.4).
 *
 * Forwards every API request to the real admin except `GET /api/theme`,
 * which fails on purpose so the blog build must fall back to its built-in
 * defaults without failing the build. Content endpoints keep working, so the
 * failure is scoped to the theme endpoint exactly as the spec describes.
 *
 * Usage: node scripts/qa/theme-stub.mjs <port> <upstreamBase> [mode]
 *   mode=500    answer 500 for /api/theme (default)
 *   mode=reset  destroy the socket for /api/theme (connection unreachable)
 */

import http from 'node:http'

const [portArg, upstreamArg, mode = '500'] = process.argv.slice(2)
const port = Number(portArg)
const upstream = (upstreamArg ?? '').replace(/\/+$/, '')

if (!Number.isInteger(port) || port <= 0 || !upstream) {
  console.error('usage: theme-stub.mjs <port> <upstreamBase> [500|reset]')
  process.exit(2)
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://localhost')

  if (pathname === '/api/theme') {
    if (mode === 'reset') {
      req.socket.destroy()
      return
    }
    res.writeHead(500, { 'content-type': 'application/json' })
    res.end('{"error":"stub:theme-unavailable"}')
    return
  }

  try {
    const response = await fetch(`${upstream}${req.url}`, {
      method: req.method,
      headers: { accept: req.headers.accept ?? 'application/json' },
    })
    const body = Buffer.from(await response.arrayBuffer())
    res.writeHead(response.status, {
      'content-type': response.headers.get('content-type') ?? 'application/json',
    })
    res.end(body)
  } catch (error) {
    res.writeHead(502, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'stub:upstream-unreachable', detail: String(error) }))
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`[theme-stub] listening on http://127.0.0.1:${port}, upstream ${upstream}, mode ${mode}`)
})

// Exit cleanly on SIGTERM so gate logs do not show "Terminated: 15" noise.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 500).unref()
  })
}
