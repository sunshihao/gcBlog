-- 访客身份与 AI 识别（2026-12-17）
--
-- 背景：pageviews 原本只记「路径 + visitor_hash」，无从知道来的是人还是 AI。
-- 而且现有采集只发生在浏览器 JS 里，GPTBot / ClaudeBot 这类不跑 JS 的爬虫
-- 根本不会出现在 pageviews 里 —— 所以需要两张表合起来看：
--   * pageviews  —— 浏览器信标（跑 JS 的访客，含人类 + 少数 JS 爬虫）
--   * edge_hits  —— serve.js 边缘命中（不跑 JS 的爬虫 / 脚本 / 监控 / 预览）
--
-- 身份字段（kind/agent/vendor/confidence/evidence）统一由 shared 的 UA 分类器给出；
-- 分组口径：human | ai(ai_search/ai_user/ai_training) | bot(bot_crawler/preview/monitoring/script) | unknown

ALTER TABLE pageviews ADD COLUMN kind TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE pageviews ADD COLUMN agent TEXT;
ALTER TABLE pageviews ADD COLUMN vendor TEXT;
ALTER TABLE pageviews ADD COLUMN confidence INTEGER;
ALTER TABLE pageviews ADD COLUMN evidence TEXT;
ALTER TABLE pageviews ADD COLUMN client_id TEXT;
ALTER TABLE pageviews ADD COLUMN referrer TEXT;
ALTER TABLE pageviews ADD COLUMN source TEXT NOT NULL DEFAULT 'js';

-- 迁移前的历史行都来自 JS 信标（当时没有爬虫数据），先按人类归类，避免升级后
-- 「人类」KPI 直接掉到 0；证据字段标注为迁移推断。
UPDATE pageviews SET kind = 'human', confidence = 60, evidence = 'migration:pre-0015-js-only' WHERE kind = 'unknown';

CREATE INDEX idx_pageviews_kind_day ON pageviews (kind, day);

-- 边缘命中（serve.js 批量上报）。只收非人类流量，人类走 pageviews 的 JS 信标，避免双算。
-- 聚合键包含路径/天/访客/kind/agent：同一天同一爬虫抓同一页只留一行。
CREATE TABLE edge_hits (
  day          TEXT    NOT NULL,
  path         TEXT    NOT NULL,
  visitor_hash TEXT    NOT NULL,
  kind         TEXT    NOT NULL,
  agent        TEXT,
  vendor       TEXT,
  confidence   INTEGER,
  hits         INTEGER NOT NULL DEFAULT 0,
  bytes        INTEGER NOT NULL DEFAULT 0,
  country      TEXT,
  country_code TEXT,
  province     TEXT,
  city         TEXT,
  first_at     TEXT    NOT NULL,
  last_at      TEXT    NOT NULL,
  PRIMARY KEY (day, path, visitor_hash, kind, agent)
);

CREATE INDEX idx_edge_hits_kind_day ON edge_hits (kind, day);
CREATE INDEX idx_edge_hits_day_path ON edge_hits (day, path);

-- 访客档案：每个 visitor_hash 一行，供管理端「访客」列表使用。
CREATE TABLE visitors (
  visitor_hash TEXT PRIMARY KEY,
  kind         TEXT NOT NULL DEFAULT 'unknown',
  agent        TEXT,
  vendor       TEXT,
  confidence   INTEGER,
  client_id    TEXT,
  referrer     TEXT,
  country      TEXT,
  country_code TEXT,
  province     TEXT,
  city         TEXT,
  browser      TEXT,
  os           TEXT,
  device       TEXT,
  first_seen   TEXT NOT NULL,
  last_seen    TEXT NOT NULL,
  pv           INTEGER NOT NULL DEFAULT 0,
  updated_at   TEXT NOT NULL
);

CREATE INDEX idx_visitors_kind ON visitors (kind);
CREATE INDEX idx_visitors_last ON visitors (last_seen);

-- 迁移前的历史访问没有访客档案：从 pageviews 粗回填一份，保证「访客档案」列表
-- 里老访客也能看到（缺 UA 解析，browser/os 留空，kind 按上面的 human 处理）。
INSERT INTO visitors (visitor_hash, kind, country, country_code, province, city,
                      first_seen, last_seen, pv, updated_at)
SELECT visitor_hash, 'human', MAX(country), MAX(country_code), MAX(province), MAX(city),
       MIN(created_at), MAX(updated_at), SUM(count), MAX(updated_at)
  FROM pageviews
 GROUP BY visitor_hash
ON CONFLICT(visitor_hash) DO NOTHING;
