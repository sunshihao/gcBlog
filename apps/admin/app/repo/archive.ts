import fs from 'node:fs'
import zlib from 'node:zlib'

import { buildTar, canStorePath, type TarEntry } from './tar.ts'
import {
  exportAll,
  listMediaFileEntries,
  type ExportDump,
  type ExportMediaOmitted,
} from './export.ts'

/**
 * archive 档（bead blog-1tnx）：`manifest.json` + `files/<原文件名>` 打成 tar.gz。
 *
 * 为什么不用 `tar` 包：多一个供应链面只为导出一次归档不值得；ustar 的写入
 * 部分在 `tar.ts` 里自己实现（60 行）。
 *
 * 内存边界：单个文件读进内存再写 tar，但整包用 gzip 流式输出，所以峰值 ≈
 * 最大单文件（不是因为整包进内存）。当前最大文件 5 MB，安全。
 */

/** 归档内的文件名前缀。 */
export const ARCHIVE_FILE_PREFIX = 'files/'

export interface ArchiveBuildResult {
  /** 归档字节（已 gzip）。 */
  buffer: Buffer
  /** 归档内的路径清单，供响应头/日志核对。 */
  entries: string[]
  /** 因为名字过长等原因没进归档的条目。 */
  skipped: ExportMediaOmitted[]
  /** manifest 里记录的 omitted（不含 skipped）。 */
  omitted: ExportMediaOmitted[]
}

/** 构建 tar.gz 归档。 */
export function buildArchive(uploadDir: string): ArchiveBuildResult {
  const dump: ExportDump = exportAll({ mode: 'archive', uploadDir })
  const omitted: ExportMediaOmitted[] = []
  const files = listMediaFileEntries(uploadDir, omitted)

  const entries: TarEntry[] = []
  const skipped: ExportMediaOmitted[] = []
  const mtime = new Date()

  for (const file of files) {
    const archiveName = `${ARCHIVE_FILE_PREFIX}${file.name}`
    if (!canStorePath(archiveName)) {
      skipped.push({
        url: file.url,
        name: file.name,
        mime: file.mime,
        bytes: file.bytes,
        sha256: file.sha256,
        reason: 'name_too_long',
      })
      continue
    }
    let data: Buffer
    try {
      data = fs.readFileSync(file.path)
    } catch {
      omitted.push({
        url: file.url,
        name: file.name,
        mime: file.mime,
        bytes: file.bytes,
        sha256: file.sha256,
        reason: 'missing_on_disk',
      })
      continue
    }
    entries.push({ name: archiveName, data, mtime })
  }

  // manifest 必须先算好（它自己也进归档）。把 skipped 也写进去，导入端才知道缺什么。
  const manifest: ExportDump = {
    ...dump,
    media: {
      ...dump.media,
      files: [],
      omitted: [...omitted, ...skipped],
      mode: 'archive',
    },
  }
  const manifestBuffer = Buffer.from(JSON.stringify(manifest), 'utf8')

  const tar = buildTar([{ name: 'manifest.json', data: manifestBuffer, mtime }, ...entries])
  const buffer = zlib.gzipSync(tar, { level: 6 })

  return {
    buffer,
    entries: ['manifest.json', ...entries.map((entry) => entry.name)],
    skipped,
    omitted,
  }
}
