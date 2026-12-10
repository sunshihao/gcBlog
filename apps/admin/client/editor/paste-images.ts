/**
 * 粘贴图片转存（bead blog-ffh8）。
 *
 * 富文本编辑器收到粘贴时，图片可能来自三种渠道，全部收敛到本地媒体库：
 * 1. 剪贴板真实文件（截图、复制的本地图片）→ 直接 POST /api/media（调用方负责上传）；
 * 2. 富文本里的内联 base64（Word / 飞书 / 网页复制）→ 解码成图片再上传；
 * 3. 外站 https 图片（网页复制）→ fetch 抓取（5s 超时 / 10MB 上限）再上传。
 *
 * 抓取失败（CORS、超时、过大、非图片）的图片**保留原外链**——删掉用户就看不到图了，
 * 只在返回的 notes 里提示数量与原因。SVG 不自动转存（外站 SVG 进同源 /uploads/
 * 有脚本执行风险），原样保留。
 */

export const MAX_PASTE_IMAGES = 10
export const REMOTE_FETCH_TIMEOUT_MS = 5000
export const MAX_REMOTE_BYTES = 10 * 1024 * 1024

/** 与编辑器工具栏的上传 accept 一致：png / jpeg / webp / gif。 */
const PASTEABLE_MIME = new Set(['image/png', 'image/jpeg', 'image/pjpeg', 'image/webp', 'image/gif'])

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

const EXT_PATTERN = /\.(png|jpe?g|webp|gif)$/i

export function isPasteableImageType(type: string): boolean {
  return PASTEABLE_MIME.has(type.toLowerCase())
}

/**
 * 剪贴板里的 File 有时没有 MIME（只带文件名扩展名）；扩展名能识别时补一个
 * 规范 MIME，服务端按文件名优先判断扩展名，补不上也不影响入库。
 */
export function normalizePastedFile(file: File): File {
  if (file.type && !isPasteableImageType(file.type)) {
    const name = file.name.toLowerCase()
    if (name.endsWith('.jpg') || name.endsWith('.jpeg')) {
      return new File([file], file.name, { type: 'image/jpeg' })
    }
    if (name.endsWith('.png')) return new File([file], file.name, { type: 'image/png' })
    if (name.endsWith('.webp')) return new File([file], file.name, { type: 'image/webp' })
    if (name.endsWith('.gif')) return new File([file], file.name, { type: 'image/gif' })
  }
  return file
}

/** 剪贴板文件是否为可入库的图片（MIME 或扩展名任一命中）。 */
export function isPasteableImageFile(file: File): boolean {
  if (isPasteableImageType(file.type)) return true
  if (!file.type && EXT_PATTERN.test(file.name)) return true
  return false
}

/** 用浏览器解码图片读原始宽高；失败或 SVG 无固有尺寸时返回 null。 */
export function measureImageFile(file: File): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file)
    const image = new Image()
    let settled = false
    const finish = (value: { width: number; height: number } | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      URL.revokeObjectURL(objectUrl)
      resolve(value)
    }
    const timer = window.setTimeout(() => finish(null), 8000)
    image.onload = () =>
      finish(
        image.naturalWidth > 0 && image.naturalHeight > 0
          ? { width: image.naturalWidth, height: image.naturalHeight }
          : null,
      )
    image.onerror = () => finish(null)
    image.src = objectUrl
  })
}

function pastedFileName(mime: string, index: number): string {
  const ext = EXT_BY_MIME[mime.toLowerCase()] ?? 'png'
  return `pasted-${Date.now().toString(36)}-${index + 1}.${ext}`
}

/** data:image/… → File；非法或非 base64 编码的 data URL 返回 null。 */
function fileFromDataUrl(dataUrl: string, index: number): File | null {
  const match = /^data:([^;,]+)?((?:;[^,]*)?),(.*)$/is.exec(dataUrl)
  if (!match) return null
  const mime = (match[1] ?? 'application/octet-stream').trim().toLowerCase()
  const parameters = match[2] ?? ''
  const payload = match[3] ?? ''
  try {
    if (/;base64/i.test(parameters)) {
      const binary = atob(payload)
      const bytes = new Uint8Array(binary.length)
      for (let offset = 0; offset < binary.length; offset += 1) {
        bytes[offset] = binary.charCodeAt(offset)
      }
      return new File([bytes], pastedFileName(mime, index), { type: mime })
    }
    const text = decodeURIComponent(payload)
    return new File([text], pastedFileName(mime, index), { type: mime })
  } catch {
    return null
  }
}

export type RemoteKeptReason =
  | 'timeout'
  | 'network'
  | 'http_error'
  | 'too_large'
  | 'not_image'
  | 'unsupported_type'
  | 'upload_failed'

export type RemoteImageResult =
  | { status: 'converted'; url: string }
  | { status: 'kept'; reason: RemoteKeptReason }
  | { status: 'dropped'; reason: 'invalid_url' | 'unsupported_scheme' }

/** fetch 外站图片 → 上传媒体库；失败时返回保留/丢弃的决定与原因。 */
export async function convertRemoteImage(
  src: string,
  upload: (file: File) => Promise<string>,
  index: number,
): Promise<RemoteImageResult> {
  let parsed: URL
  try {
    parsed = new URL(src, document.baseURI)
  } catch {
    return { status: 'dropped', reason: 'invalid_url' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { status: 'dropped', reason: 'unsupported_scheme' }
  }

  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), REMOTE_FETCH_TIMEOUT_MS)
  try {
    const response = await fetch(parsed.href, {
      signal: controller.signal,
      credentials: 'omit',
      mode: 'cors',
    })
    if (!response.ok) return { status: 'kept', reason: 'http_error' }

    const declaredLength = Number(response.headers.get('content-length') ?? '')
    if (Number.isFinite(declaredLength) && declaredLength > MAX_REMOTE_BYTES) {
      return { status: 'kept', reason: 'too_large' }
    }

    const blob = await response.blob()
    if (blob.size > MAX_REMOTE_BYTES) return { status: 'kept', reason: 'too_large' }

    const mime = (blob.type || response.headers.get('content-type') || '')
      .toLowerCase()
      .split(';')[0]
      .trim()
    if (!mime.startsWith('image/')) return { status: 'kept', reason: 'not_image' }
    if (!isPasteableImageType(mime)) return { status: 'kept', reason: 'unsupported_type' }

    const file = new File([blob], pastedFileName(mime, index), { type: mime })
    try {
      const url = await upload(file)
      return { status: 'converted', url }
    } catch {
      return { status: 'kept', reason: 'upload_failed' }
    }
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === 'AbortError'
    return { status: 'kept', reason: aborted ? 'timeout' : 'network' }
  } finally {
    window.clearTimeout(timer)
  }
}

export interface ConvertedPastedImages {
  /** 图片 src 已替换成 /uploads/…（能转存的都转了）的 HTML。 */
  html: string
  /** 成功转存到媒体库的图片数。 */
  converted: number
  /** 抓取失败、保留原外链的图片数。 */
  keptRemote: number
  /** 因不安全 / 无法识别而移除的 <img> 数。 */
  dropped: number
  /** 面向用户的提示（已按原因聚合）。 */
  notes: string[]
}

function keptNote(reason: RemoteKeptReason, count: number): string {
  switch (reason) {
    case 'too_large':
      return `${count} 张外链图片过大未转存（>10MB），已保留原链接`
    case 'timeout':
      return `${count} 张外链图片抓取超时（5s），已保留原链接`
    case 'network':
      return `${count} 张外链图片无法抓取（可能受 CORS 限制），已保留原链接`
    case 'http_error':
      return `${count} 张外链图片返回错误状态，已保留原链接`
    case 'not_image':
      return `${count} 张外链内容不是图片，已保留原链接`
    case 'unsupported_type':
      return `${count} 张 SVG/ICO 图片未自动转存，已保留原样`
    case 'upload_failed':
      return `${count} 张图片上传媒体库失败，已保留原链接`
    default:
      return `${count} 张外链图片未转存，已保留原链接`
  }
}

/**
 * 解析粘贴 HTML，把其中的 <img> 分三类处理：
 * - `/uploads/…` 原样保留（已在库里）；
 * - `data:image/…` 解码后上传，src 换成 /uploads/…；
 * - `https?://…` 抓取后上传，src 换成 /uploads/…（失败保留外链）；
 * - 其余（javascript:、cid:、blob: 等）丢弃该 <img>。
 *
 * 返回转换后的 HTML（调用方仍需 sanitizePastedHtml 再插入）。
 */
export async function convertPastedImages(
  html: string,
  upload: (file: File) => Promise<string>,
): Promise<ConvertedPastedImages> {
  if (!html.trim()) return { html: '', converted: 0, keptRemote: 0, dropped: 0, notes: [] }

  const doc = new DOMParser().parseFromString(html, 'text/html')
  const images = Array.from(doc.body.querySelectorAll('img'))
  let converted = 0
  let keptRemote = 0
  let dropped = 0
  const keptByReason = new Map<RemoteKeptReason, number>()
  const notes: string[] = []

  await Promise.all(
    images.map(async (image, index) => {
      const src = (image.getAttribute('src') ?? '').trim()
      if (!src) {
        image.remove()
        dropped += 1
        return
      }
      if (src.startsWith('/uploads/')) return

      if (/^data:image\//i.test(src)) {
        const file = fileFromDataUrl(src, index)
        if (!file) {
          // 连浏览器都解不开的 data URL：留着也渲染不出来。
          image.remove()
          dropped += 1
          return
        }
        // 内联 base64 一律转存（服务端支持的类型由它判定）；转存失败就丢弃——
        // 正文不允许残留 data:image（bead blog-ffh8 验收第 3 条）。
        try {
          const url = await upload(file)
          image.setAttribute('src', url)
          image.removeAttribute('srcset')
          converted += 1
        } catch {
          image.remove()
          dropped += 1
          notes.push('1 张内联 base64 图片转存失败（超限或格式不支持），已丢弃')
        }
        return
      }

      if (/^https?:\/\//i.test(src)) {
        const result = await convertRemoteImage(src, upload, index)
        if (result.status === 'converted') {
          image.setAttribute('src', result.url)
          image.removeAttribute('srcset')
          converted += 1
        } else if (result.status === 'kept') {
          keptRemote += 1
          keptByReason.set(result.reason, (keptByReason.get(result.reason) ?? 0) + 1)
        } else {
          image.remove()
          dropped += 1
        }
        return
      }

      // javascript:、vbscript:、cid:、blob: 等：不能安全展示。
      image.remove()
      dropped += 1
    }),
  )

  for (const [reason, count] of keptByReason) notes.push(keptNote(reason, count))
  if (dropped > 0) notes.push(`${dropped} 张不安全或无法识别的图片已丢弃`)

  return { html: doc.body.innerHTML, converted, keptRemote, dropped, notes }
}
