-- 0003_theme.sql — 主题配置（docs/SPEC.md §6，v1.2）
-- 只存被改过的键：value 为 JSON 字符串（字符串/布尔/数字/数组），
-- 缺省值来自 app/theme/schema.ts，GET /api/theme 时合并。

CREATE TABLE theme_config (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT UNIQUE NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
