-- 全站页面访问统计（2026-12-14）
--
-- 现有 `views` 表只记文章（外键指向 posts），首页/归档/标签/分类/留言板
-- 这些页面从未被统计。这张表补上那个缺口。
--
-- 设计取舍：
--   * 用 path 而不是新建 pages 表 —— 静态站的页面是构建产物，没有稳定主键，
--     路径本身就是最自然的标识；改名/删页时历史数据仍可读。
--   * visitor_hash 与文章浏览同源（IP + 盐 的 sha256），同一套隐私口径：
--     库里存不出原始 IP，换盐后全部失效。
--   * UNIQUE(path, day, visitor_hash) 保证同人同天同一页只算 1 个 UV；
--     count 累加记 PV。和 views 表完全同构，聚合逻辑可以复用。
--
-- path 归一化在写入侧做（去掉 query、去掉末尾斜杠、统一小写 slug），
-- 否则 ?page=2 与 ?utm_source=x 会把同一个页面拆成多条。

CREATE TABLE pageviews (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  -- 归一化后的站内路径，如 '/'、'/tags/ai'、'/posts/zhan-nei'
  path         TEXT    NOT NULL,
  -- 统计口径日（UTC），与 views.day 一致
  day          TEXT    NOT NULL,
  visitor_hash TEXT,
  -- 该访客当天的浏览次数（PV）
  count        INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT    NOT NULL,
  updated_at   TEXT    NOT NULL,
  UNIQUE (path, day, visitor_hash)
);

CREATE INDEX idx_pageviews_day  ON pageviews (day);
CREATE INDEX idx_pageviews_path ON pageviews (path, day);
