-- 0002_media.sql — 媒体库与分组（docs/SPEC.md §2，v1.1）
-- `uncategorized` 是保留组：不写入 media_groups，只作为 media.group_slug 的默认值。
-- 已有 uploads 文件的回填在 app/db.ts 启动时完成（SQL 无法扫描文件系统）。

CREATE TABLE media_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT UNIQUE NOT NULL,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  sha256 TEXT,
  group_slug TEXT NOT NULL DEFAULT 'uncategorized',
  caption TEXT,
  alt TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_media_group_created ON media (group_slug, created_at DESC);
CREATE INDEX idx_media_sha256 ON media (sha256);
