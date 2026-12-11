-- 00010_views_uv_heat.sql
--
-- 两件事：
--   1) 浏览量补上「独立访客」概念 —— 同一天同一访客只计一次（UV），
--      同时保留「总浏览次数」（PV）给文章页那个数字用。
--   2) 新增热度快照表，供排序 / 「热门文章」用。
--
-- 背景（2026-12-11）：原 views 表只有 (post_id, day, count)，
-- 前端靠 sessionStorage 去重 —— 换标签页、清缓存、换浏览器都会重算，
-- 只能算「阅读量近似值」。这里在库层面做去重，不依赖客户端。
--
-- 兼容性：旧行 visitor_hash 为 NULL，表示「历史累计次数，来源未知」。
-- 求和时照常计入 PV，但不计入 UV。

-- ---------- 1. views 加 visitor_hash ----------

ALTER TABLE views ADD COLUMN visitor_hash TEXT;

-- 新唯一键：(文章, 天, 访客)。同一访客同一天对同一篇最多一行。
CREATE UNIQUE INDEX IF NOT EXISTS idx_views_unique_visitor
  ON views (post_id, day, visitor_hash);

-- 旧的 (post_id, day) 唯一约束必须去掉，否则同一篇文章同一天
-- 只能有一个访客。SQLite 不能 DROP CONSTRAINT，只能重建表。
CREATE TABLE views_new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id       INTEGER NOT NULL,
  day           TEXT    NOT NULL,
  visitor_hash  TEXT,
  count         INTEGER NOT NULL DEFAULT 0
);

INSERT INTO views_new (post_id, day, visitor_hash, count)
SELECT post_id, day, visitor_hash, count FROM views;

DROP TABLE views;
ALTER TABLE views_new RENAME TO views;

CREATE INDEX IF NOT EXISTS idx_views_post ON views (post_id);
CREATE INDEX IF NOT EXISTS idx_views_post_day ON views (post_id, day);
CREATE UNIQUE INDEX IF NOT EXISTS idx_views_unique_visitor
  ON views (post_id, day, visitor_hash);

-- ---------- 2. 热度快照 ----------

-- 热度分是「算出来」的，不实时算 —— 每次列表渲染都跑一遍时间衰减太贵。
-- 由 admin 的一个操作（或定时任务）重算后写在这里，前端只读。
CREATE TABLE IF NOT EXISTS heat_scores (
  post_id     INTEGER PRIMARY KEY,
  score       REAL    NOT NULL DEFAULT 0,
  -- 分项，便于调参和排查「为什么这篇分高」
  views_7d    INTEGER NOT NULL DEFAULT 0,
  views_30d   INTEGER NOT NULL DEFAULT 0,
  views_total INTEGER NOT NULL DEFAULT 0,
  likes       INTEGER NOT NULL DEFAULT 0,
  comments    INTEGER NOT NULL DEFAULT 0,
  computed_at TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_heat_score ON heat_scores (score DESC);
