-- 友链（SPEC §6.9.2，bead blog-1tnx）
-- 数据源从 Halo 的 link 插件搬过来：管理端维护，博客端 /friends 渲染。
CREATE TABLE IF NOT EXISTS friend_links (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  url         TEXT    NOT NULL,
  avatar      TEXT    NOT NULL DEFAULT '',
  description TEXT    NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  visible     INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  created_at  TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_friend_links_order
  ON friend_links (visible, sort, id);
