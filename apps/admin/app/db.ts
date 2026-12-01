import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  ALLOWED_IMAGE_EXTS,
  imageSize,
  mediaUrlForName,
  mimeForImageExt,
  sha256Hex,
} from './media-files.ts'

/** apps/admin 的绝对路径（本文件位于 apps/admin/app/db.ts）。 */
export const adminRoot = fileURLToPath(new URL('..', import.meta.url))
/** 仓库根目录。 */
export const repoRoot = path.resolve(adminRoot, '..', '..')

const defaultDataDir = path.join(adminRoot, 'data')

export const dbPath = process.env.DB_PATH
  ? path.resolve(repoRoot, process.env.DB_PATH)
  : path.join(defaultDataDir, 'blog.db')

export const uploadDir = process.env.UPLOAD_DIR
  ? path.resolve(repoRoot, process.env.UPLOAD_DIR)
  : path.join(defaultDataDir, 'uploads')

const migrationsDir = path.join(adminRoot, 'db', 'migrations')

let instance: Database.Database | null = null

/**
 * 打开 SQLite（懒加载）并执行未应用的迁移。
 * 迁移文件按文件名排序，在单个事务内执行并记录到 `_migrations`。
 */
export function getDb(): Database.Database {
  if (instance) return instance

  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  fs.mkdirSync(uploadDir, { recursive: true })

  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  migrate(db)
  backfillMedia(db)
  instance = db
  return db
}

/**
 * 把 uploads 目录里尚未登记的图片回填为 `uncategorized`（SPEC §4.1 / 迁移 0002）。
 * 幂等：按 media.url 去重，每次启动只读取未登记文件。
 */
function backfillMedia(db: Database.Database): void {
  let names: string[]
  try {
    names = fs.readdirSync(uploadDir)
  } catch {
    return
  }

  const known = new Set(
    (db.prepare('SELECT url FROM media').all() as Array<{ url: string }>).map((row) => row.url),
  )
  const insert = db.prepare(
    `INSERT OR IGNORE INTO media
       (url, original_name, mime, bytes, width, height, sha256, group_slug, caption, alt, created_at)
     VALUES
       (@url, @original_name, @mime, @bytes, @width, @height, @sha256, 'uncategorized', NULL, NULL, @created_at)`,
  )

  for (const name of names) {
    if (name.startsWith('.')) continue
    const ext = path.extname(name).slice(1).toLowerCase()
    if (!(ALLOWED_IMAGE_EXTS as readonly string[]).includes(ext)) continue

    const url = mediaUrlForName(name)
    if (known.has(url)) continue

    const filePath = path.join(uploadDir, name)
    let stat: ReturnType<typeof fs.statSync>
    let buffer: Buffer
    try {
      stat = fs.statSync(filePath)
      if (!stat.isFile()) continue
      buffer = fs.readFileSync(filePath)
    } catch {
      continue
    }

    const size = imageSize(buffer, ext)
    insert.run({
      url,
      original_name: name,
      mime: mimeForImageExt(ext),
      bytes: stat.size,
      width: size?.width ?? null,
      height: size?.height ?? null,
      sha256: sha256Hex(buffer),
      created_at: stat.mtime.toISOString(),
    })
  }
}

function migrate(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `)

  const applied = new Set(
    (db.prepare('SELECT name FROM _migrations').all() as Array<{ name: string }>).map((row) => row.name),
  )
  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort()

  for (const file of files) {
    if (applied.has(file)) continue
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8')
    db.transaction(() => {
      db.exec(sql)
      db.prepare('INSERT INTO _migrations (name, applied_at) VALUES (?, ?)').run(
        file,
        new Date().toISOString(),
      )
    })()
  }
}

export function nowIso(): string {
  return new Date().toISOString()
}
