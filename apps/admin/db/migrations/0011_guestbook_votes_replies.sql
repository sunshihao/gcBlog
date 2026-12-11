-- 0011_guestbook_votes_replies.sql
--
-- 留言板加三样东西：
--   1) 点赞 / 点踩
--   2) 回复（**只有一层** —— 回复不能再被回复）
--
-- 原来的 `guestbook.reply_body` / `reply_at` 是「站长一对一回复」，
-- 每条留言最多一个回复。现在要支持多人回复同一条留言，所以拆成独立表。
-- 旧的 reply_body 数据不迁移 —— 语义不同（原来只有站长能回），
-- 保留字段但不再写入，避免误删历史内容。

-- ---------- 1. 点赞 / 点踩 ----------

-- 一个访客对一条留言最多投一票，可以改票（撤回后重投）。
CREATE TABLE IF NOT EXISTS guestbook_votes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id     INTEGER NOT NULL REFERENCES guestbook(id) ON DELETE CASCADE,
  -- +1 点赞，-1 点踩。用整数而不是 kind 字符串，聚合时少一次 CASE
  value        INTEGER NOT NULL CHECK (value IN (-1, 1)),
  visitor_hash TEXT    NOT NULL,
  created_at   TEXT    NOT NULL,
  UNIQUE (entry_id, visitor_hash)
);

CREATE INDEX IF NOT EXISTS idx_gb_votes_entry ON guestbook_votes (entry_id);

-- ---------- 2. 回复（单层） ----------

-- `parent_id` 指向被回复的留言。**不指向另一条回复** ——
-- 「回复都在一层」：所有回复平铺在同一条留言下面，不嵌套。
-- 若要引用某条回复，用 `reply_to_author` 记录被回复者昵称（展示用）。
CREATE TABLE IF NOT EXISTS guestbook_replies (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id         INTEGER NOT NULL REFERENCES guestbook(id) ON DELETE CASCADE,
  -- 被引用的回复（可选）。只用于显示「回复 @某某」，不参与嵌套
  reply_to_id      INTEGER REFERENCES guestbook_replies(id) ON DELETE SET NULL,
  reply_to_author  TEXT,
  author           TEXT    NOT NULL,
  email            TEXT,
  body             TEXT    NOT NULL,
  body_html        TEXT    NOT NULL DEFAULT '',
  status           TEXT    NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'approved', 'spam')),
  created_at       TEXT    NOT NULL,
  ip_hash          TEXT,
  -- 站长回复标记（沿用原 reply_body 的语义，视觉上高亮）
  is_owner         INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_gb_replies_entry
  ON guestbook_replies (entry_id, status, created_at);
