-- 0005_guestbook.sql — 留言板（docs/SPEC.md §8，v1.5）
-- 与文章评论分开：留言不属于任何文章，按时间倒序展示，管理员可回复。

CREATE TABLE guestbook (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author TEXT NOT NULL,
  email TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'spam')),
  created_at TEXT NOT NULL,
  ip_hash TEXT,
  reply_body TEXT,
  reply_at TEXT
);

CREATE INDEX idx_guestbook_status_created ON guestbook (status, created_at DESC);
CREATE INDEX idx_guestbook_ip_created ON guestbook (ip_hash, created_at);
