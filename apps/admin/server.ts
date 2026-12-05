import * as http from 'node:http'
import path from 'node:path'
import { createRequestListener, type FetchHandler } from 'remix/node-fetch-server'

import { dbPath, getDb, uploadDir } from './app/db.ts'
import { router } from './app/router.ts'

const port = Number.parseInt(process.env.ADMIN_PORT ?? '3000', 10)
const host = process.env.ADMIN_HOST ?? '127.0.0.1'
const trustProxy = process.env.TRUST_PROXY === '1'

// 启动时建库并应用迁移，尽早暴露配置/迁移错误。
const db = getDb()
// 一眼可见的数据规模：库被清空/指错库时，启动日志就能看出来（2026-12-05 事故复盘）。
const stats = db
  .prepare(
    `SELECT COUNT(*) AS posts,
            COALESCE(SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END), 0) AS published
       FROM posts`,
  )
  .get() as { posts: number; published: number }

/**
 * 把 node-fetch-server 提供的客户端 IP 注入请求头，供评论限流与 visitor hash 使用。
 * 删除客户端自带的同名头，避免伪造。
 */
const handler: FetchHandler = (request, client) => {
  const headers = new Headers(request.headers)
  headers.delete('x-gc-client-ip')
  if (client?.address) headers.set('x-gc-client-ip', client.address)
  return router.fetch(new Request(request, { headers }))
}

const server = http.createServer(createRequestListener(handler, { trustProxy }))

server.listen(port, host, () => {
  console.log(`[admin] listening on http://${host}:${port}`)
  console.log(`[admin] DB: ${path.resolve(dbPath)}`)
  console.log(`[admin] data: posts=${stats.posts} published=${stats.published}`)
  console.log(`[admin] uploads: ${path.resolve(uploadDir)}`)
  console.log(`[admin] password: ${process.env.ADMIN_PASSWORD ? '(from ADMIN_PASSWORD)' : '"admin" (default — change in production!)'}`)
})

let shuttingDown = false

function shutdown(): void {
  if (shuttingDown) return
  shuttingDown = true
  server.close(() => process.exit(0))
  server.closeAllConnections()
  setTimeout(() => process.exit(0), 3000).unref()
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
