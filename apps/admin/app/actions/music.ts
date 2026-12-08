import type { RouteContext } from '../context.ts'
import { json, validationError } from '../http.ts'

/**
 * GET /api/music/meta?type=playlist|song&id=<纯数字>（blog-a23，公开只读）。
 *
 * 博客端构建期调用：拿网易云歌单的曲目数，把侧栏音乐部件的高度按
 * 「头部 + min(trackCount, N) × 行高 + 尾部」算出来，避免列表底部留白或
 * 最后一行被裁。上游是网易云公开网页接口，无需任何密钥。
 *
 * - 只接受纯数字 id（不接受链接，链接归一化是管理端 theme 的职责），
 *   非法 -> 400 `{error:"validation",details}`。
 * - 成功 `{trackCount, name}`；上游失败/歌单不存在 -> 200 `{trackCount:null,name:null}`
 *   （构建期调用不应因外部服务抖动而失败）。
 * - 进程内缓存：成功 1 小时；失败 5 分钟（外部服务恢复后能较快拿到真值）。
 *   响应头 `X-Music-Cache: hit|miss` 便于排查与验收。
 */

const MUSIC_TYPES = ['playlist', 'song'] as const
type MusicType = (typeof MUSIC_TYPES)[number]

export interface MusicMeta {
  trackCount: number | null
  name: string | null
}

const SUCCESS_TTL_MS = 60 * 60 * 1000
const FAILURE_TTL_MS = 5 * 60 * 1000
const UPSTREAM_TIMEOUT_MS = 5000
const CACHE_MAX_ENTRIES = 500

const UPSTREAM_HEADERS = {
  // 网易云对非常规 UA 可能返回 HTML/空 body，带浏览器的 UA 与 Referer 更稳。
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://music.163.com/',
  Accept: 'application/json',
}

interface CacheEntry {
  meta: MusicMeta
  expiresAt: number
}

const cache = new Map<string, CacheEntry>()

function cacheGet(key: string): MusicMeta | null {
  const entry = cache.get(key)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key)
    return null
  }
  return entry.meta
}

function cacheSet(key: string, meta: MusicMeta): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const now = Date.now()
    for (const [entryKey, entry] of cache) {
      if (entry.expiresAt <= now) cache.delete(entryKey)
    }
    // 仍然超限时按插入顺序淘汰最旧条目（Map 保持插入顺序）。
    while (cache.size >= CACHE_MAX_ENTRIES) {
      const oldest = cache.keys().next().value
      if (oldest === undefined) break
      cache.delete(oldest)
    }
  }
  const ttl = meta.trackCount === null ? FAILURE_TTL_MS : SUCCESS_TTL_MS
  cache.set(key, { meta, expiresAt: Date.now() + ttl })
}

function emptyMeta(): MusicMeta {
  return { trackCount: null, name: null }
}

function trackCountValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}

async function fetchPlaylistMeta(id: string): Promise<MusicMeta> {
  const response = await fetch(`https://music.163.com/api/v6/playlist/detail?id=${id}`, {
    headers: UPSTREAM_HEADERS,
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  })
  if (!response.ok) return emptyMeta()
  const body = (await response.json()) as {
    code?: unknown
    playlist?: { name?: unknown; trackCount?: unknown } | null
  }
  if (body.code !== 200 || !body.playlist) return emptyMeta()
  return {
    trackCount: trackCountValue(body.playlist.trackCount),
    name: typeof body.playlist.name === 'string' ? body.playlist.name : null,
  }
}

async function fetchSongMeta(id: string): Promise<MusicMeta> {
  const response = await fetch(
    `https://music.163.com/api/song/detail?ids=%5B${id}%5D`,
    {
      headers: UPSTREAM_HEADERS,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    },
  )
  if (!response.ok) return emptyMeta()
  const body = (await response.json()) as { songs?: Array<{ name?: unknown }> }
  const song = Array.isArray(body.songs) ? body.songs[0] : undefined
  if (!song) return emptyMeta()
  return {
    // 单曲即一首：博客端不消费该值，但给出语义正确的 1。
    trackCount: 1,
    name: typeof song.name === 'string' ? song.name : null,
  }
}

async function musicMeta(type: MusicType, id: string): Promise<{ meta: MusicMeta; hit: boolean }> {
  const key = `${type}:${id}`
  const cached = cacheGet(key)
  if (cached) return { meta: cached, hit: true }

  let meta: MusicMeta
  try {
    meta = type === 'playlist' ? await fetchPlaylistMeta(id) : await fetchSongMeta(id)
  } catch (error) {
    console.warn(`[admin] music meta 上游请求失败（${type} ${id}）：`, error)
    meta = emptyMeta()
  }
  cacheSet(key, meta)
  return { meta, hit: false }
}

/** GET /api/music/meta — 公开只读；blog 构建期使用。 */
export async function getMusicMeta(context: RouteContext): Promise<Response> {
  const rawType = context.url.searchParams.get('type') ?? ''
  if (!(MUSIC_TYPES as readonly string[]).includes(rawType)) {
    throw validationError({ type: 'expected_one_of:playlist|song' })
  }

  const id = (context.url.searchParams.get('id') ?? '').trim()
  if (!/^\d{1,20}$/.test(id)) {
    throw validationError({ id: 'expected_numeric_id' })
  }

  const { meta, hit } = await musicMeta(rawType as MusicType, id)
  return json(meta, 200, { 'X-Music-Cache': hit ? 'hit' : 'miss' })
}
