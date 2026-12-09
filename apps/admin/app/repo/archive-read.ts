import zlib from 'node:zlib'

import { readTar } from './tar.ts'

/**
 * 归档导入（bead blog-1tnx）：tar.gz → `{ manifest, files }`。
 *
 * 支持的输入：
 * - gzip（前两字节 `1f 8b`）→ gunzip 后按 tar 解
 * - 裸 tar（前 512 字节里有 `ustar`）→ 直接解
 * - 其它 → 返回 null，调用方按 JSON 处理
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
 * 尝试把请求体当成归档解析。不是归档返回 null。
 * 归档结构不对（没有 manifest.json）则抛错——不能静默当成 JSON 继续。
 */
export function extractArchive(buffer: Buffer): ExtractedArchive | null {
  let tarBuffer: Buffer | null = null
  if (looksGzip(buffer)) {
    tarBuffer = zlib.gunzipSync(buffer)
  } else if (looksTar(buffer)) {
    tarBuffer = buffer
  }
  if (!tarBuffer) return null

  const entries = readTar(tarBuffer)
  const manifestEntry = entries.find((entry) => entry.name === MANIFEST_NAME)
  if (!manifestEntry) {
    throw new Error(`archive: 缺少 ${MANIFEST_NAME}（归档内共 ${entries.length} 个条目）`)
  }
  let manifest: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(manifestEntry.data.toString('utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('manifest.json 不是对象')
    }
    manifest = parsed as Record<string, unknown>
  } catch (cause) {
    throw new Error(`archive: ${MANIFEST_NAME} 解析失败（${(cause as Error).message}）`)
  }

  const files: Array<{ name: string; data: Buffer }> = []
  const otherEntries: string[] = []
  for (const entry of entries) {
    if (entry.name === MANIFEST_NAME) continue
    if (entry.name.startsWith(FILE_PREFIX)) {
      const name = entry.name.slice(FILE_PREFIX.length)
      if (name && !name.includes('/')) files.push({ name, data: entry.data })
      else otherEntries.push(entry.name)
    } else {
      otherEntries.push(entry.name)
    }
  }
  return { manifest, files, otherEntries }
}
