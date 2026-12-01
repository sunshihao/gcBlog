const DATE_FORMAT = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  timeZone: 'UTC',
});

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return DATE_FORMAT.format(date);
}

/** `YYYY-MM-DD` for sitemap lastmod; undefined when the value is unusable. */
export function isoDay(iso: string | null | undefined): string | undefined {
  if (!iso) return undefined;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().slice(0, 10);
}

export function readingLabel(minutes: number | null | undefined): string {
  const value = Number.isFinite(minutes) && (minutes ?? 0) > 0 ? Math.round(minutes as number) : 1;
  return `${value} 分钟阅读`;
}
