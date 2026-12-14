-- 页面访问的地区信息（2026-12-14）
--
-- 在 pageviews 上补三个字段，而不是另建一张 geo 表：
--   同一条访问记录本来就只有一个地区，拆表只会多一次 JOIN。
--
-- 只存省/市/国家，不存经纬度、不存街道：
--   统计需要的是「哪些地方的人在看」，精确到市已经足够，
--   再细就是过度收集。
--
-- 字段允许为空：内网 IP、库里的保留段、IPv6 未覆盖段都查不到地区，
-- 这时照常记录访问，只是地区为空 —— 不能因为查不到地区就丢数据。

ALTER TABLE pageviews ADD COLUMN country      TEXT;
ALTER TABLE pageviews ADD COLUMN country_code TEXT;
ALTER TABLE pageviews ADD COLUMN province     TEXT;
ALTER TABLE pageviews ADD COLUMN city         TEXT;

CREATE INDEX idx_pageviews_province ON pageviews (province);
