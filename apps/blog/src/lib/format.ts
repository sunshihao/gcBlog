import type { TimeFormat } from './theme';

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * Display date following the theme `time_format` (docs/SPEC.md §6.5).
 * UTC keeps the static build deterministic; machine-readable dates (RSS,
 * sitemap, `<time datetime>`) stay ISO at the call sites.
 */
export function formatDate(
  iso: string | null | undefined,
  format: TimeFormat = 'YYYY-MM-DD',
): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  if (format === 'YYYY年M月D日') return `${year}年${month}月${day}日`;
  if (format === 'MMM D, YYYY') return `${MONTHS_SHORT[month - 1]} ${day}, ${year}`;
  return `${year}-${pad(month)}-${pad(day)}`;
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
