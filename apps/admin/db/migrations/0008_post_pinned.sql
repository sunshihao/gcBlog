-- 0008_post_pinned.sql — 文章精选置顶（blog-6tb，v1.10）
-- pinned = 1 的文章在公开列表与后台列表中排在最前（pinned DESC, 发布时间 DESC）。

ALTER TABLE posts ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;

CREATE INDEX idx_posts_pinned ON posts (pinned DESC, published_at DESC);
