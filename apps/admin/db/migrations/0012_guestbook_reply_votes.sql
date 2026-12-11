-- 回复也能点赞/点踩（2026-12-11）
--
-- 和 guestbook_votes 结构一致，但外键指向 guestbook_replies 而不是 guestbook。
-- 单独建表而不是在 guestbook_votes 加一个 target_type：
--   1) 外键能真正约束（SQLite 不支持多态外键）
--   2) 级联删除天然生效，删留言时回复投票跟着走
--   3) 查询各自走各自的索引，不会因为混表变大

CREATE TABLE guestbook_reply_votes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  reply_id     INTEGER NOT NULL REFERENCES guestbook_replies(id) ON DELETE CASCADE,
  -- +1 点赞，-1 点踩。改票覆盖、0 表示撤回（不落行）
  value        INTEGER NOT NULL CHECK (value IN (-1, 1)),
  visitor_hash TEXT    NOT NULL,
  created_at   TEXT    NOT NULL,
  -- 同一个人对同一条回复只能有一票
  UNIQUE (reply_id, visitor_hash)
);

CREATE INDEX idx_gb_reply_votes_reply ON guestbook_reply_votes (reply_id);
