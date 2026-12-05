import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'

import { dbPath } from './db.ts'

/**
 * 破坏性操作前的 SQLite 自动快照（事故复盘：2026-12-05 seed 清空生产库）。
 *
 * - 用 better-sqlite3 的在线备份 API（等价于 sqlite3 `.backup`），
 *   对 WAL 库也能拿到一致副本；
 * - 文件写在数据库同目录：`pre-<op>-<YYYYMMDD-HHMMSS-mmm>.db`；
 * - 每种操作只保留最近 `SNAPSHOT_KEEP` 份（文件名定长，字典序即时间序）；
 * - 目标库还不存在（全新测试库）时不生成快照，返回 null。
 */

export const SNAPSHOT_KEEP = 5

export interface SnapshotInfo {
  /** 快照文件的绝对路径 */
  file: string
  /** 快照文件字节数 */
  bytes: number
}

/** 2026-12-05T08:48:11.234Z → 20261205-084811-234（定长，可直接按字典序排序）。 */
export function snapshotStamp(date = new Date()): string {
  const iso = date.toISOString()
  return `${iso.slice(0, 10).replace(/-/g, '')}-${iso.slice(11, 19).replace(/:/g, '')}-${iso.slice(20, 23)}`
}

/** 删除同操作超出保留数的旧快照；清理失败不影响本次快照。 */
function pruneSnapshots(dir: string, op: string): void {
  const prefix = `pre-${op}-`
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith(prefix) && name.endsWith('.db'))
    .sort()
  for (const name of files.slice(0, Math.max(0, files.length - SNAPSHOT_KEEP))) {
    try {
      fs.unlinkSync(path.join(dir, name))
    } catch {
      // 旧快照被占用/权限不足时留到下一次清理
    }
  }
}

/**
 * 在破坏性写入前对当前库做一份快照。
 *
 * @param op 操作名（seed / import-halo / theme-reset），进入文件名
 * @returns 快照信息；目标库不存在时返回 null
 */
export async function preOpSnapshot(op: string): Promise<SnapshotInfo | null> {
  if (!fs.existsSync(dbPath)) return null

  const dir = path.dirname(dbPath)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `pre-${op}-${snapshotStamp()}.db`)

  const db = new Database(dbPath, { readonly: true })
  try {
    await db.backup(file)
  } finally {
    db.close()
  }

  pruneSnapshots(dir, op)
  return { file, bytes: fs.statSync(file).size }
}
