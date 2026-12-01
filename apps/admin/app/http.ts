/** JSON 响应与 API 错误的统一形状（SPEC §3：{error, details?}）。 */

export class ApiError extends Error {
  status: number
  code: string
  details?: unknown

  constructor(status: number, code: string, details?: unknown) {
    super(code)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  })
}

export function errorResponse(status: number, code: string, details?: unknown): Response {
  const body: Record<string, unknown> = { error: code }
  if (details !== undefined) body.details = details
  return json(body, status)
}

export function validationError(details: Record<string, string>): ApiError {
  return new ApiError(400, 'validation', details)
}

export function notFound(): ApiError {
  return new ApiError(404, 'not_found')
}

export function unauthorized(): ApiError {
  return new ApiError(401, 'unauthorized')
}

/** 读取 JSON 对象 body；空 body / 非对象一律 400 validation。 */
export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  let text: string
  try {
    text = await request.text()
  } catch {
    throw validationError({ body: 'unreadable' })
  }
  if (!text.trim()) throw validationError({ body: 'required' })
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw validationError({ body: 'invalid_json' })
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw validationError({ body: 'expected_object' })
  }
  return value as Record<string, unknown>
}

/** 读取 JSON 对象；空 body 视为 `{}`（供 group 可选的 reset 使用）。 */
export async function readOptionalJsonObject(request: Request): Promise<Record<string, unknown>> {
  let text: string
  try {
    text = await request.text()
  } catch {
    throw validationError({ body: 'unreadable' })
  }
  if (!text.trim()) return {}
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw validationError({ body: 'invalid_json' })
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw validationError({ body: 'expected_object' })
  }
  return value as Record<string, unknown>
}

/** 供登录等场景使用：解析失败返回 null 而不是抛错。 */
export async function tryReadJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    return await readJsonObject(request)
  } catch {
    return null
  }
}
