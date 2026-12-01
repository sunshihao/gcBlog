export class ApiError extends Error {
  status: number
  code: string
  details: unknown

  constructor(status: number, code: string, details?: unknown) {
    super(code)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

interface ApiOptions extends Omit<RequestInit, 'body'> {
  json?: unknown
  body?: BodyInit | null
}

const UNAUTHORIZED_EVENT = 'admin:unauthorized'

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const { json: jsonBody, headers: rawHeaders, ...rest } = options
  const headers = new Headers(rawHeaders)
  let body = rest.body

  if (jsonBody !== undefined) {
    headers.set('Content-Type', 'application/json')
    body = JSON.stringify(jsonBody)
  }

  const response = await fetch(path, { ...rest, headers, body })

  if (response.status === 401 && !path.startsWith('/api/auth/')) {
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
  }

  if (!response.ok) {
    let payload: { error?: string; details?: unknown } | null = null
    try {
      payload = (await response.json()) as { error?: string; details?: unknown }
    } catch {
      // 非 JSON 错误响应
    }
    throw new ApiError(
      response.status,
      payload?.error ?? `http_${response.status}`,
      payload?.details,
    )
  }

  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export function onUnauthorized(handler: () => void): () => void {
  window.addEventListener(UNAUTHORIZED_EVENT, handler)
  return () => window.removeEventListener(UNAUTHORIZED_EVENT, handler)
}

export async function uploadMedia(file: File, group?: string): Promise<{ url: string }> {
  const form = new FormData()
  form.append('file', file)
  if (group) form.append('group', group)
  return api<{ url: string }>('/api/media', { method: 'POST', body: form })
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const details = error.details ? ` ${JSON.stringify(error.details)}` : ''
    return `${error.code}${details}`
  }
  if (error instanceof Error) return error.message
  return String(error)
}
