/**
 * 媒体库批量导入（SPEC §4.1）。
 *
 * 用法（仓库根目录）：
 *   npm run import-media -w apps/admin -- --dir /abs/path [--flat] [--dry-run]
 *
 * - 默认按第一级子目录建组：目录名 → 组名，slug 由目录名转写；
 *   根目录下的文件进入 `uncategorized`。
 * - `--flat`：所有文件都进 `uncategorized`。
 * - 按 sha256 去重（与库内已有媒体 + 本次已导入文件比较）。
 * - 跳过隐藏文件 / `.DS_Store`；超过 5MB 的图片跳过并汇总。
 * - `--dry-run`：只打印将要导入的内容，不复制文件、不写数据库。
 * - 末尾打印一行 JSON：{imported, skipped_dup, skipped_size, groups}
 */
import fs from 'node:fs/promises'
import path from 'node:path'

import { slugify, UNCATEGORIZED_GROUP } from '@gascity/shared'

import { getDb, uploadDir } from '../app/db.ts'
import {
  imageExtFor,
  imageSize,
  mediaUrlForName,
  mimeForImageExt,
  sanitizeFileName,
  sha256Hex,
  uniqueFileName,
} from '../app/media-files.ts'
import { createMedia, ensureGroup, mediaSha256Set } from '../app/repo/media.ts'

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024

interface Options {
  dir: string
  flat: boolean
  dryRun: boolean
}

interface Candidate {
  filePath: string
  relative: string
  groupDir: string | null
}

function usage(): string {
  return [
    'Usage: npm run import-media -w apps/admin -- --dir <absolute path> [--flat] [--dry-run]',
    '',
    '  --dir <path>   要导入的目录（必填，建议绝对路径）',
    '  --flat         不按子目录建组，全部导入 uncategorized',
    '  --dry-run      只报告，不复制文件、不写数据库',
    '  --group-map    显式启用“子目录 → 分组”映射（默认行为，兼容 SPEC 写法）',
  ].join('\n')
}

function parseArgs(argv: string[]): Options | null {
  let dir: string | null = null
  let flat = false
  let dryRun = false

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--dir') {
      dir = argv[index + 1] ?? null
      index += 1
    } else if (arg.startsWith('--dir=')) {
      dir = arg.slice('--dir='.length)
    } else if (arg === '--flat') {
      flat = true
    } else if (arg === '--dry-run') {
      dryRun = true
    } else if (arg === '--group-map') {
      // 默认行为；接受该旗标以兼容 SPEC 的命令示例。
    } else if (arg === '--help' || arg === '-h') {
      console.log(usage())
      process.exit(0)
    } else {
      console.error(`[import-media] unknown argument: ${arg}\n${usage()}`)
      process.exit(2)
    }
  }

  if (!dir) {
    console.error(`[import-media] --dir is required\n${usage()}`)
    process.exit(2)
  }
  return { dir: path.resolve(dir), flat, dryRun }
}

async function collect(root: string, flat: boolean): Promise<Candidate[]> {
  const candidates: Candidate[] = []

  async function walk(currentDir: string, topLevel: string | null, depth: number): Promise<void> {
    const entries = await fs.readdir(currentDir, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue // .DS_Store、隐藏文件/目录
      const full = path.join(currentDir, entry.name)

      if (entry.isDirectory()) {
        const nextTop = flat ? null : depth === 0 ? entry.name : topLevel
        await walk(full, nextTop, depth + 1)
      } else if (entry.isFile()) {
        candidates.push({
          filePath: full,
          relative: path.relative(root, full),
          groupDir: flat ? null : topLevel,
        })
      }
    }
  }

  await walk(root, null, 0)
  return candidates
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  if (!options) return

  let stat
  try {
    stat = await fs.stat(options.dir)
  } catch {
    console.error(`[import-media] directory not found: ${options.dir}`)
    process.exit(1)
  }
  if (!stat.isDirectory()) {
    console.error(`[import-media] not a directory: ${options.dir}`)
    process.exit(1)
  }

  getDb() // 应用迁移（dry-run 也会打开，用于与库内 sha256 去重）
  if (!options.dryRun) await fs.mkdir(uploadDir, { recursive: true })

  const candidates = await collect(options.dir, options.flat)
  const knownSha = mediaSha256Set()

  const duplicates: string[] = []
  const tooLarge: string[] = []
  const unsupported: string[] = []
  const groupCounts: Record<string, number> = {}
  let imported = 0

  for (const candidate of candidates) {
    const originalName = path.basename(candidate.relative)
    const ext = imageExtFor(originalName, '')
    if (!ext) {
      unsupported.push(candidate.relative)
      continue
    }

    let fileStat
    let buffer: Buffer
    try {
      fileStat = await fs.stat(candidate.filePath)
      if (fileStat.size > MAX_UPLOAD_BYTES) {
        tooLarge.push(`${candidate.relative} (${(fileStat.size / 1024 / 1024).toFixed(1)} MB)`)
        continue
      }
      buffer = await fs.readFile(candidate.filePath)
    } catch (error) {
      console.error(`[import-media] cannot read ${candidate.relative}: ${String(error)}`)
      continue
    }

    const sha = sha256Hex(buffer)
    if (knownSha.has(sha)) {
      duplicates.push(`${candidate.relative} (sha256 ${sha.slice(0, 12)}…)`)
      continue
    }

    let groupSlug = UNCATEGORIZED_GROUP
    let groupName = '未分组'
    if (candidate.groupDir) {
      const slug = slugify(candidate.groupDir)
      if (slug && slug !== UNCATEGORIZED_GROUP) {
        groupSlug = slug
        groupName = candidate.groupDir
      }
    }

    if (!options.dryRun) {
      const desired = sanitizeFileName(originalName)
      const targetName = await uniqueFileName(uploadDir, desired)
      const targetPath = path.join(uploadDir, targetName)
      await fs.copyFile(candidate.filePath, targetPath)
      ensureGroup(groupSlug, groupName)

      const size = imageSize(buffer, ext)
      try {
        createMedia({
          url: mediaUrlForName(targetName),
          original_name: originalName,
          mime: mimeForImageExt(ext) ?? 'application/octet-stream',
          bytes: fileStat.size,
          width: size?.width ?? null,
          height: size?.height ?? null,
          sha256: sha,
          group_slug: groupSlug,
          caption: null,
          alt: null,
        })
      } catch (error) {
        await fs.unlink(targetPath).catch(() => undefined)
        console.error(`[import-media] failed to register ${candidate.relative}: ${String(error)}`)
        continue
      }
    }

    knownSha.add(sha)
    imported += 1
    groupCounts[groupSlug] = (groupCounts[groupSlug] ?? 0) + 1
  }

  console.log(
    `[import-media] ${options.dryRun ? '(dry run) ' : ''}scanned ${candidates.length} file(s) under ${options.dir}`,
  )
  if (duplicates.length > 0) {
    console.log(`[import-media] skipped ${duplicates.length} duplicate(s):`)
    for (const line of duplicates) console.log(`  - ${line}`)
  }
  if (tooLarge.length > 0) {
    console.log(`[import-media] skipped ${tooLarge.length} file(s) over 5MB:`)
    for (const line of tooLarge) console.log(`  - ${line}`)
  }
  if (unsupported.length > 0) {
    console.log(`[import-media] skipped ${unsupported.length} non-image file(s):`)
    for (const line of unsupported) console.log(`  - ${line}`)
  }

  console.log(
    JSON.stringify({
      imported,
      skipped_dup: duplicates.length,
      skipped_size: tooLarge.length,
      groups: groupCounts,
    }),
  )

  if (options.dryRun) console.log('[import-media] dry run — no files copied, no rows written')
}

await main()
