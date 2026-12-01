import type { Middleware } from 'remix/router'

import { ApiError, json } from './http.ts'

/** 未捕获错误 -> 统一 JSON 错误形状。 */
export function errorBoundary(): Middleware {
  return async (_context, next) => {
    try {
      return await next()
    } catch (error) {
      if (error instanceof ApiError) {
        const body: Record<string, unknown> = { error: error.code }
        if (error.details !== undefined) body.details = error.details
        return json(body, error.status)
      }
      console.error('[admin] unhandled error:', error)
      return json({ error: 'internal' }, 500)
    }
  }
}

/** 允许的写入来源：本站 + SITE_URL（博客）+ ALLOWED_ORIGINS。 */
export function allowedOrigins(url: URL): Set<string> {
  const origins = new Set<string>([url.origin])
  const siteUrl = process.env.SITE_URL ?? 'http://localhost:4321'
  try {
    origins.add(new URL(siteUrl).origin)
  } catch {
    // 非法 SITE_URL 忽略
  }
  for (const entry of (process.env.ALLOWED_ORIGINS ?? '').split(',')) {
    const trimmed = entry.trim()
    if (!trimmed) continue
    try {
      origins.add(new URL(trimmed).origin)
    } catch {
      // 忽略非法条目
    }
  }
  return origins
}

/** 写操作的 Origin 校验（SPEC §3，CSRF 基本防护）。无 Origin 的非浏览器客户端放行。 */
export function originGuard(): Middleware {
  return async (context, next) => {
    const method = context.method.toUpperCase()
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      const origin = context.request.headers.get('origin')
      if (origin) {
        if (origin === 'null' || !allowedOrigins(context.url).has(origin)) {
          throw new ApiError(403, 'forbidden')
        }
      }
    }
    return next()
  }
}

const CORS_METHODS = 'GET, POST, PATCH, PUT, DELETE, OPTIONS'
const CORS_HEADERS = 'Content-Type'

/** 公开 API 的 CORS（博客端 4321 跨源调用评论/点赞/浏览量）。 */
export function cors(): Middleware {
  return async (context, next) => {
    const isApi =
      context.url.pathname === '/api' || context.url.pathname.startsWith('/api/')
    if (!isApi) return next()

    const origin = context.request.headers.get('origin')
    const allowed = origin !== null && origin !== 'null' && allowedOrigins(context.url).has(origin)

    if (context.method.toUpperCase() === 'OPTIONS') {
      const headers = new Headers({ Allow: CORS_METHODS })
      if (allowed) {
        headers.set('Access-Control-Allow-Origin', origin)
        headers.set('Access-Control-Allow-Methods', CORS_METHODS)
        headers.set('Access-Control-Allow-Headers', CORS_HEADERS)
        headers.set('Access-Control-Max-Age', '86400')
        headers.set('Vary', 'Origin')
      }
      return new Response(null, { status: 204, headers })
    }

    const response = await next()
    if (!allowed) return response

    const headers = new Headers(response.headers)
    headers.set('Access-Control-Allow-Origin', origin)
    headers.append('Vary', 'Origin')
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
}

/** 基础安全响应头（仅管理端 HTML/assets 需要）。 */
export function securityHeaders(headers: Headers): Headers {
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('X-Frame-Options', 'SAMEORIGIN')
  headers.set('Referrer-Policy', 'same-origin')
  return headers
}
