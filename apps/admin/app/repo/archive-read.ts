import zlib from 'node:zlib'

import { unzipSync } from 'fflate'

import { readTar } from './tar.ts'

/**
 * 归档导入：tar.gz / tar / zip → `{ manifest, files }`。
 *
 * 支持的输入：
 * - gzip（前两字节 `1f 8b`）→ gunzip 后按 tar 解
 * - 裸 tar（前 512 字节里有 `ustar`）→ 直接解
 * - zip（`PK\x03\x04` 等）→ 用 fflate 解
 * - 其它 → 返回 null，调用方按 JSON 处理
 *
 * 2026-12-10：补上 zip。原先只认 tar 家族的 magic，用户拿 .zip 来导会一路
 * 掉到 `JSON.parse` 报 `invalid_json` —— 错误名误导，像是文件坏了。
 */

export interface ExtractedArchive {
  /** 归档里的 `manifest.json` 解析结果。 */
  manifest: Record<string, unknown>
  /** `files/` 下的文件（去掉前缀），按归档内顺序。 */
  files: Array<{ name: string; data: Buffer }>
  /** 归档内其它条目名（审计用）。 */
  otherEntries: string[]
}

const GZIP_MAGIC = 0x1f
const GZIP_MAGIC_2 = 0x8b
export const MANIFEST_NAME = 'manifest.json'
export const FILE_PREFIX = 'files/'

/**
 * 解压上限（zip 炸弹防护）。
 *
 * 42.zip 是 42KB 压出 4PB 的经典样本。本站归档实际体积在 20MB 级，
 * 这些阈值留了足够余量，只拦明显异常的输入。
 */
export const MAX_TOTAL_BYTES = 500 * 1024 * 1024 // 解压后累计 500MB
export const MAX_ENTRY_BYTES = 100 * 1024 * 1024 // 单条目 100MB
export const MAX_ENTRIES = 5000

/** 是否是 gzip 字节流。 */
export function looksGzip(buffer: Buffer): boolean {
  return buffer.length > 2 && buffer[0] === GZIP_MAGIC && buffer[1] === GZIP_MAGIC_2
}

/** 是否是裸 tar（ustar magic 在 257 偏移处）。 */
export function looksTar(buffer: Buffer): boolean {
  if (buffer.length < 512) return false
  return buffer.toString('ascii', 257, 262) === 'ustar'
}

/**
 * 是否是 ZIP（`PK\x03\x04` 普通条目 / `PK\x05\x06` 空档 / `PK\x07\x08` 分卷）。
 *
 * 2026-12-10：导出档是手写 tar，导入原先也只认 tar 家族。用户拿 .zip 来导时
 * 会掉到 `JSON.parse` 报 `invalid_json` —— 那个错误名会让人以为文件坏了，
 * 其实是格式根本没支持。
 */
export function looksZip(buffer: Buffer): boolean {
  if (buffer.length < 4) return false
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) return false // 'PK'
  return (
    (buffer[2] === 0x03 && buffer[3] === 0x04) ||
    (buffer[2] === 0x05 && buffer[3] === 0x06) ||
    (buffer[2] === 0x07 && buffer[3] === 0x08)
  )
}

/**
 * 条目名是否安全。zip-slip 的典型载荷是 `../../etc/passwd`、
 * 绝对路径 `/etc/passwd`、Windows 反斜杠 `..\..\boot.ini`。
 */
function isSafeEntryName(name: string): boolean {
  if (!name) return false
  if (name.includes('\0')) return false
  if (name.includes('\\')) return false // zip 规范用 /，出现 \ 即可疑
  if (name.startsWith('/')) return false
  // 逐段检查，拦 `..` 但允许 `.hidden`
  for (const part of name.split('/')) {
    if (part === '..') return false
  }
  return true
}

/**
 * 把条目列表整理成 `ExtractedArchive`。tar / zip 共用。
 *
 * `order` 用于保留归档内顺序（zip 的 unzipSync 返回对象，键序不保证是
 * 原始顺序，所以调用方要显式传入顺序）。
 */
function assemble(
  order: string[],
  read: (name: string) => Buffer,
): ExtractedArchive {
  const manifestName = order.find((n) => n === MANIFEST_NAME)
  if (!manifestName) {
    throw new Error(`archive: 缺少 ${MANIFEST_NAME}（归档内共 ${order.length} 个条目）`)
  }
  let manifest: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(read(manifestName).toString('utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('manifest.json 不是对象')
    }
    manifest = parsed as Record<string, unknown>
  } catch (cause) {
    throw new Error(`archive: ${MANIFEST_NAME} 解析失败（${(cause as Error).message}）`)
  }

  const files: Array<{ name: string; data: Buffer }> = []
  const otherEntries: string[] = []
  for (const entryName of order) {
    if (entryName === MANIFEST_NAME) continue
    if (entryName.startsWith(FILE_PREFIX)) {
      const name = entryName.slice(FILE_PREFIX.length)
      // 只收 files/ 下第一层的文件；更深路径进 otherEntries 供审计
      if (name && !name.includes('/')) files.push({ name, data: read(entryName) })
      else otherEntries.push(entryName)
    } else {
      otherEntries.push(entryName)
    }
  }
  return { manifest, files, otherEntries }
}

/** 从 tar 字节流解析（gzip 已解开）。 */
function extractFromTar(tarBuffer: Buffer): ExtractedArchive {
  const entries = readTar(tarBuffer)
  const byName = new Map<string, Buffer>()
  for (const entry of entries) byName.set(entry.name, entry.data)
  return assemble(
    entries.map((e) => e.name),
    (name) => byName.get(name) ?? Buffer.alloc(0),
  )
}

/**
 * 从 zip 字节流解析。
 *
 * fflate 的 `unzipSync` 一次性把全部条目解到内存 —— 这对我们的归档体积
 * （20MB 级）是合适的。但它不提供条目顺序，只能自己排：zip 的中央目录
 * 顺序就是 fflate 返回对象的键顺序（V8 对字符串键保留插入序，
 * 但纯数字键会被重排）。这里用「manifest.json 优先 + 其余按名字排序」
 * 保证确定性，manifest 必须先解析出来。
 */
function extractFromZip(buffer: Buffer): ExtractedArchive {
  let raw: Record<string, Uint8Array>
  try {
    raw = unzipSync(new Uint8Array(buffer))
  } catch (cause) {
    throw new Error(`archive: zip 解压失败（${(cause as Error).message}）`)
  }

  const names = Object.keys(raw)
  if (names.length === 0) throw new Error('archive: zip 内没有任何条目')
  if (names.length > MAX_ENTRIES) {
    throw new Error(`archive: zip 条目过多（${names.length} > ${MAX_ENTRIES}）`)
  }

  // 安全与体积检查：先全扫一遍再解引用，避免边解边炸。
  let total = 0
  for (const name of names) {
    if (!isSafeEntryName(name)) {
      throw new Error(`archive: zip 含不安全路径（拒绝整包）：${JSON.stringify(name)}`)
    }
    const size = raw[name].byteLength
    if (size > MAX_ENTRY_BYTES) {
      throw new Error(
        `archive: zip 单条目过大（${name} = ${Math.round(size / 1024 / 1024)}MB > ${MAX_ENTRY_BYTES / 1024 / 1024}MB）`,
      )
    }
    total += size
    if (total > MAX_TOTAL_BYTES) {
      throw new Error(
        `archive: zip 解压后超过上限（> ${MAX_TOTAL_BYTES / 1024 / 1024}MB），疑似压缩炸弹`,
      )
    }
  }

  // manifest.json 必须在根，且排在最前面
  const order = [
    ...(raw[MANIFEST_NAME] ? [MANIFEST_NAME] : []),
    ...names.filter((n) => n !== MANIFEST_NAME).sort(),
  ]
  return assemble(order, (name) => Buffer.from(raw[name]))
}

/**
 * 尝试把请求体当成归档解析。不是归档返回 null。
 * 归档结构不对（没有 manifest.json）或含危险路径则抛错
 * —— 不能静默当成 JSON 继续。
 */
export function extractArchive(buffer: Buffer): ExtractedArchive | null {
  if (looksGzip(buffer)) return extractFromTar(zlib.gunzipSync(buffer))
  if (looksTar(buffer)) return extractFromTar(buffer)
  if (looksZip(buffer)) return extractFromZip(buffer)
  return null
}
