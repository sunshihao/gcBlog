-- 0006_post_donate.sql — 文章赞赏三态（docs/SPEC.md §6.7.2，v1.7）
-- NULL = 跟随全局 theme_config.post.donate_enabled；0 = 关闭；1 = 开启。

ALTER TABLE posts ADD COLUMN donate_enabled INTEGER;
