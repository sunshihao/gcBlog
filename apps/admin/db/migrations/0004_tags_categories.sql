-- 0004_tags_categories.sql — 标签与分类（docs/SPEC.md §7，v1.3）
-- categories 建表 → posts.category_id → 回填：
--   每篇文章若存在第一个标签（tag_id 最小），按该标签建同名同 slug 的分类并归入；
--   其余（无标签 / slug 冲突）归 uncategorized。回填后 posts 不再有 NULL 分类。

CREATE TABLE categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- 保留分类：显示为「未分类」，排到最后。
INSERT INTO categories (slug, name, description, sort, created_at)
VALUES ('uncategorized', '未分类', NULL, 1000000, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

ALTER TABLE posts ADD COLUMN category_id INTEGER REFERENCES categories(id);

-- 为每篇文章的第一个标签建同名同 slug 的分类（已存在则跳过，例如标签 slug 恰为 uncategorized）。
-- 「第一个」按 post_tags 的插入顺序（rowid）判定，即文章 tags 数组中的第一个。
INSERT OR IGNORE INTO categories (slug, name, description, sort, created_at)
SELECT t.slug, t.name, NULL, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM tags t
JOIN post_tags pt ON pt.tag_id = t.id
JOIN (
  SELECT post_id, MIN(rowid) AS first_rowid FROM post_tags GROUP BY post_id
) first ON first.post_id = pt.post_id AND first.first_rowid = pt.rowid;

-- 按第一个标签归类。
UPDATE posts
SET category_id = (
  SELECT c.id
  FROM post_tags pt
  JOIN tags t ON t.id = pt.tag_id
  JOIN categories c ON c.slug = t.slug
  WHERE pt.post_id = posts.id
  ORDER BY pt.rowid ASC
  LIMIT 1
)
WHERE category_id IS NULL;

-- 无标签的文章（以及极端的 slug 冲突残留）归入未分类。
UPDATE posts
SET category_id = (SELECT id FROM categories WHERE slug = 'uncategorized')
WHERE category_id IS NULL;

CREATE INDEX idx_posts_category ON posts (category_id);
