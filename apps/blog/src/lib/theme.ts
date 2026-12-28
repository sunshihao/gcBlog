/**
 * Build-time theme configuration (docs/SPEC.md §6).
 *
 * The admin exposes `GET /api/theme` returning default-merged values keyed by
 * the flat field names from its schema. The blog treats that endpoint as
 * best-effort: a missing, old or failing endpoint must never break the static
 * build. Every value is validated and falls back to the built-in defaults
 * below, with a single warning so the operator can see what happened.
 *
 * Consumers: layouts/BaseLayout (head, header, footer, popup, custom code),
 * pages (hero, lists, meta rows) and components/Sidebar (widgets).
 */

import { textureSettingsFromValues } from '@gascity/shared';
import type { TextureSettings } from '@gascity/shared';

export type SidebarWidget =
  | 'profile'
  | 'categories'
  | 'tags'
  | 'recent'
  | 'random'
  | 'notice'
  // blog-dix (SPEC §6.8): the 「公告+导航」 widget — a marker that turns the
  // left PageRail (notice card + site nav) on; the rail renders it itself.
  | 'notice-nav'
  // 「热门文章」：按热度值（浏览 + 点赞 + 评论 + 时间衰减）排序，
  // 数据来自 admin 的 /api/heat（2026-12-11）。
  | 'hot'
  | 'music';

export type SidebarSide = 'left' | 'right';

/** One `sidebar_widgets` entry after `id@left` / `id@right` parsing. */
export interface SidebarWidgetPlacement {
  id: SidebarWidget;
  side: SidebarSide;
}

/** Header nav entries selectable through `nav_items` (SPEC §6.9.1). */
export type NavItemId =
  | 'home'
  | 'archives'
  | 'tags'
  | 'categories'
  | 'about'
  | 'guestbook'
  | 'friends'
  | 'search'
  | 'rss';

export const NAV_ITEM_IDS: readonly NavItemId[] = [
  'home',
  'archives',
  'tags',
  'categories',
  'about',
  'guestbook',
  'friends',
  'search',
  'rss',
];

/**
 * Historical header order used when the theme has no `nav_items` key (an
 * admin build that predates v1.9, or an unreachable theme API).
 */
const DEFAULT_NAV_ITEMS: NavItemId[] = [
  'home',
  'archives',
  'tags',
  'categories',
  'about',
  'guestbook',
  'friends',
  'rss',
];

export type CoverMode = 'full' | 'left' | 'none';
/** `post.image_max_width` (SPEC §6.9.3): prose image column. */
export type ProseImageMaxWidth = '100%' | '720px' | '560px';
/** `post.image_align` (SPEC §6.9.3): prose image horizontal alignment. */
export type ProseImageAlign = 'center' | 'left' | 'right';
export type SidebarPosition = 'left' | 'right';
export type MusicType = 'song' | 'playlist';
/** Legacy `cursor_style` (SPEC §6.7.3); superseded by `cursor_preset`. */
export type CursorStyle = 'none' | 'custom';
/** `cursor_preset` (blog-qtc, blog-6wa): built-in pointer or uploaded image. */
export type CursorPreset =
  | 'system'
  | 'minimal'
  | 'dot'
  | 'cartoon'
  | 'neon'
  | 'pixel'
  | 'crosshair'
  | 'custom';
export type CursorClickEffect = 'none' | 'ripple' | 'spark' | 'dot';
export type TopCoverMode = 'full' | 'small' | 'none';
export type TimeFormat = 'YYYY-MM-DD' | 'YYYY年M月D日' | 'MMM D, YYYY';
export type FontFamily = 'system' | 'serif' | 'rounded' | 'mono';
export type TocStyle = 'aside' | 'drawer' | 'both';
export type FooterLayout = 'simple' | 'two-col';
export type ReferrerPolicy = '' | 'no-referrer' | 'strict-origin-when-cross-origin';

export interface ThemeConfig {
  basic: {
    site_title: string;
    site_subtitle: string;
    site_description: string;
    author_name: string;
    author_avatar: string;
    logo: string;
    logo_night: string;
    footer_text: string;
    footer_image: string;
    footer_image_position: 'left' | 'center' | 'right';
    icp: string;
    social_github: string;
    social_x: string;
    social_email: string;
    index_notice: string;
    document_hidden_title: string;
    document_visible_title: string;
    favicon: string;
    time_format: TimeFormat;
    police_icp: string;
    police_icp_url: string;
    site_birthday: string;
    copy_notice: string;
    footer_layout: FooterLayout;
    referrer_policy: ReferrerPolicy;
  };
  style: {
    accent_color: string;
    font_size: number;
    content_width: number;
    default_dark: boolean;
    show_theme_toggle: boolean;
    hero_image: string;
    hero_height: '70' | '85' | '100';
    hero_video_fit: 'cover' | 'width' | 'height';
    hero_title_position: 'center' | 'bottom-left' | 'bottom-right' | 'hidden';
    noise_overlay: boolean;
    accent_night: string;
    font_family: FontFamily;
    bg_image: string;
    bg_blur: boolean;
    banner_hide_mask: boolean;
    banner_description: string;
    toc_style: TocStyle;
    sidebar_width: number;
    show_progress: boolean;
    /** SPEC §6.9.4 — decorative waves under the home banner. */
    wave_enabled: boolean;
    wave_height: number;
    wave_speed: number;
    wave_opacity: number;
  };
  post: {
    default_cover: string;
    list_cover_mode: CoverMode;
    meta_author: boolean;
    meta_date: boolean;
    meta_category: boolean;
    meta_tags: boolean;
    meta_views: boolean;
    meta_reading: boolean;
    show_toc: boolean;
    show_related: boolean;
    show_prev_next: boolean;
    top_cover_mode: TopCoverMode;
    show_breadcrumb: boolean;
    show_copyright: boolean;
    copyright_text: string;
    image_max_height: number;
    /** SPEC §6.9.3 — prose image defaults; older admin builds omit them. */
    image_max_width: ProseImageMaxWidth;
    image_align: ProseImageAlign;
    image_radius: number;
    image_shadow: boolean;
    image_zoom: boolean;
    image_caption: boolean;
    code_fold: boolean;
    show_share: boolean;
    list_page_size: number;
    donate_enabled: boolean;
    donate_title: string;
    donate_note: string;
    donate_wechat: string;
    donate_alipay: string;
  };
  sidebar: {
    sidebar_position: SidebarPosition;
    sidebar_widgets: SidebarWidget[];
    /** `id@left` / `id@right` parsed; a bare id follows `sidebar_position`. */
    sidebar_widget_placements: SidebarWidgetPlacement[];
    sidebar_sticky: boolean;
    profile_location: string;
    profile_stats: 'posts' | 'visits' | 'none';
    widget_categories_limit: number;
    widget_tags_limit: number;
    widget_recent_limit: number;
    music_enabled: boolean;
    music_type: MusicType;
    music_id: string;
    music_autoplay: boolean;
    music_height: number;
    /**
     * SPEC §6.9.5 (blog-ct9): dark-filter the cross-origin player so the white
     * card fits the dark theme, and derive the card height from the player
     * type instead of passing `music_height` through verbatim. Both default on;
     * older admin builds that don't expose the keys still get the new look.
     */
    music_dark_fit: boolean;
    music_auto_height: boolean;
  };
  page: {
    /**
     * Header/mobile-drawer nav entries in display order (SPEC §6.9.1).
     * Missing or empty → the historical default order; unknown ids are
     * dropped so an older blog build never renders a dead link.
     */
    nav_items: NavItemId[];
    friends_enabled: boolean;
    friends_intro: string;
    friends_avatar_default: string;
    archives_group: 'year' | 'month';
    search_enabled: boolean;
    message_board_enabled: boolean;
    message_board_intro: string;
    friends_apply_url: string;
    tag_colors: boolean;
  };
  enhance: {
    back_to_top: boolean;
    code_copy: boolean;
    css_preview: boolean;
    css_preview_layout: 'side' | 'stack';
    lightbox: boolean;
    external_new_tab: boolean;
    reading_progress: boolean;
    smooth_scroll: boolean;
    cursor_style: CursorStyle;
    cursor_custom: string;
    cursor_click_effect: CursorClickEffect;
    /** blog-qtc keys; older admin builds omit them, so defaults apply. */
    cursor_preset: CursorPreset;
    cursor_image: string;
    /** Normalised `x,y` pointer hotspot for `custom` (default 4,4). */
    cursor_hotspot: string;
    /** `''` means the effect inherits `--accent` at render time. */
    cursor_effect_color: string;
    cursor_trail: boolean;
  };
  pop: {
    pop_enabled: boolean;
    pop_title: string;
    pop_content: string;
    pop_button: string;
    pop_mode: 'once' | 'session' | 'always';
    pop_delay: number;
  };
  custom: {
    external_css: string;
    inline_css: string;
    external_js: string;
    inline_js: string;
    external_js_head: string;
    inline_js_head: string;
    head_extra_html: string;
  };
  /**
   * Background texture (blog-5ov, SPEC §6.10). The admin adds these keys in
   * parallel; a missing key must default cleanly (switch off) so an older
   * admin build renders no texture at all.
   */
  texture: TextureConfig;
}

/** Shared texture settings, aliased so blog code keeps one vocabulary. */
export type TextureConfig = TextureSettings;
/** One page kind a texture scope can target. */
export type TexturePageKind = 'home' | 'post' | 'archive' | 'page';

const WIDGETS: SidebarWidget[] = [
  'profile',
  'categories',
  'tags',
  'recent',
  'random',
  'hot',
  'notice',
  'notice-nav',
  'music',
];

/**
 * Built-in default subset: `notice-nav` is opt-in. A missing `sidebar_widgets`
 * key keeps the classic two-column layout — the rail only appears once a theme
 * explicitly lists the token (matches the SPEC §6.1 default list).
 */
const DEFAULT_WIDGETS: SidebarWidget[] = [
  'profile',
  'categories',
  'tags',
  'recent',
  'random',
  'notice',
  'music',
];

const API_BASE = (
  process.env.BLOG_API_URL ||
  import.meta.env.BLOG_API_URL ||
  'http://127.0.0.1:3000'
).replace(/\/+$/, '');

const ACCENT_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

type Raw = Record<string, unknown>;

function defaults(): ThemeConfig {
  const title =
    process.env.SITE_TITLE || import.meta.env.SITE_TITLE || 'Gas City Blog';
  const description =
    process.env.SITE_DESCRIPTION ||
    import.meta.env.SITE_DESCRIPTION ||
    '一个轻量、可交互的个人博客';
  const author =
    process.env.SITE_AUTHOR || import.meta.env.SITE_AUTHOR || 'Gas City';
  const year = new Date().getFullYear();

  return {
    basic: {
      site_title: title,
      site_subtitle: '记录、思考与折腾',
      site_description: description,
      author_name: author,
      author_avatar: '',
      logo: '',
      logo_night: '',
      footer_text: `© ${year} ${title}`,
      footer_image: '',
      footer_image_position: 'center',
      icp: '',
      social_github: '',
      social_x: '',
      social_email: '',
      index_notice: '',
      document_hidden_title: '',
      document_visible_title: '',
      favicon: '',
      time_format: 'YYYY-MM-DD',
      police_icp: '',
      police_icp_url: 'https://beian.mps.gov.cn/',
      site_birthday: '',
      copy_notice: '',
      footer_layout: 'simple',
      referrer_policy: 'strict-origin-when-cross-origin',
    },
    style: {
      accent_color: '#89a876',
      font_size: 17,
      content_width: 734,
      default_dark: true,
      show_theme_toggle: true,
      hero_image: '',
      hero_height: '70',
      hero_video_fit: 'cover',
      hero_title_position: 'center',
      noise_overlay: true,
      accent_night: '#c99e63',
      font_family: 'system',
      bg_image: '',
      bg_blur: true,
      banner_hide_mask: false,
      banner_description: '',
      toc_style: 'both',
      sidebar_width: 300,
      show_progress: true,
      // SPEC §6.9.4 defaults, mirrored from the admin v1.9 schema.
      wave_enabled: true,
      wave_height: 60,
      wave_speed: 1,
      wave_opacity: 1,
    },
    post: {
      default_cover: '',
      list_cover_mode: 'left',
      meta_author: true,
      meta_date: true,
      meta_category: true,
      meta_tags: true,
      meta_views: true,
      meta_reading: true,
      show_toc: true,
      show_related: true,
      show_prev_next: true,
      top_cover_mode: 'full',
      show_breadcrumb: true,
      show_copyright: true,
      copyright_text: '本文作者：{{author}}，转载请注明出处。',
      image_max_height: 480,
      // SPEC §6.9.3 defaults, mirrored from the admin v1.9 schema.
      image_max_width: '100%',
      image_align: 'center',
      image_radius: 8,
      image_shadow: false,
      image_zoom: true,
      image_caption: true,
      code_fold: false,
      show_share: false,
      list_page_size: 10,
      donate_enabled: false,
      donate_title: '赞赏',
      donate_note: '如果这篇文章对你有帮助，可以请作者喝杯咖啡。',
      donate_wechat: '',
      donate_alipay: '',
    },
    sidebar: {
      sidebar_position: 'right',
      sidebar_widgets: [...DEFAULT_WIDGETS],
      sidebar_widget_placements: DEFAULT_WIDGETS.map((id) => ({
        id,
        side: 'right' as const,
      })),
      // SPEC §6.9.6 (blog-43z): rails scroll with the page by default; the
      // switch only sticks when an admin config explicitly stores true.
      sidebar_sticky: false,
      profile_location: '',
      profile_stats: 'posts',
      widget_categories_limit: 8,
      widget_tags_limit: 15,
      widget_recent_limit: 5,
      music_enabled: false,
      music_type: 'song',
      music_id: '',
      music_autoplay: false,
      music_height: 66,
      music_dark_fit: true,
      music_auto_height: true,
    },
    page: {
      nav_items: [...DEFAULT_NAV_ITEMS],
      friends_enabled: true,
      friends_intro: '',
      friends_avatar_default: '',
      archives_group: 'year',
      search_enabled: true,
      message_board_enabled: false,
      message_board_intro: '',
      friends_apply_url: '',
      tag_colors: false,
    },
    enhance: {
      back_to_top: true,
      code_copy: true,
      css_preview: true,
      css_preview_layout: 'side',
      lightbox: true,
      external_new_tab: true,
      reading_progress: true,
      smooth_scroll: true,
      cursor_style: 'none',
      cursor_custom: '',
      cursor_click_effect: 'none',
      cursor_preset: 'system',
      cursor_image: '',
      cursor_hotspot: '4,4',
      cursor_effect_color: '',
      cursor_trail: false,
    },
    pop: {
      pop_enabled: false,
      pop_title: '',
      pop_content: '',
      pop_button: '我知道了',
      pop_mode: 'once',
      pop_delay: 1,
    },
    custom: {
      external_css: '',
      inline_css: '',
      external_js: '',
      inline_js: '',
      external_js_head: '',
      inline_js_head: '',
      head_extra_html: '',
    },
    texture: {
      enabled: false,
      scope: ['home', 'post'],
      pattern: 'none',
      patternSub: 'none',
      patternOpacity: 100,
      patternSubOpacity: 45,
      grain: 60,
      vignette: 50,
      scale: 100,
      color: '#1f3b31',
      lineColor: '#e9d8a6',
      colorDark: '#1c1b1a',
      lineColorDark: '#f4efe3',
      fixed: true,
      themeAware: true,
    },
  };
}

function text(raw: Raw, key: string, fallback: string): string {
  const value = raw[key];
  return typeof value === 'string' ? value : fallback;
}

function bool(raw: Raw, key: string, fallback: boolean): boolean {
  const value = raw[key];
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1' || value === 1) return true;
  if (value === 'false' || value === '0' || value === 0) return false;
  return fallback;
}

function int(raw: Raw, key: string, fallback: number, min: number, max: number): number {
  const value = raw[key];
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

/**
 * Like int(), but keeps fractional values for multipliers / opacity
 * (`wave_speed` 0–3, `wave_opacity` 0–1). Unparsable input falls back to the
 * theme default so a malformed value never breaks the build.
 */
function num(raw: Raw, key: string, fallback: number, min: number, max: number): number {
  const value = raw[key];
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function fontSize(raw: Raw, fallback: number): number {
  const value = int(raw, 'font_size', 0, 0, 100);
  return [15, 16, 17, 18].includes(value) ? value : fallback;
}

function oneOf<T extends string>(
  raw: Raw,
  key: string,
  fallback: T,
  allowed: readonly T[],
): T {
  const value = raw[key];
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

interface RawWidgetEntry {
  id: SidebarWidget;
  side: SidebarSide | null;
}

/**
 * Parse `sidebar_widgets` entries (SPEC §6.8): a bare widget id or
 * `id@left` / `id@right`. Unknown ids and suffixes are dropped, and a
 * duplicated id keeps its first occurrence so array order stays authoritative.
 * A bare id keeps `side: null`; the caller fills in the default side.
 */
function widgetEntries(raw: Raw, fallback: SidebarWidget[]): RawWidgetEntry[] {
  const value = raw.sidebar_widgets;
  let entries: unknown[] | null = null;
  if (Array.isArray(value)) entries = value;
  else if (typeof value === 'string' && value.trim() !== '') entries = value.split(',');

  if (!entries) return fallback.map((id) => ({ id, side: null }));

  const out: RawWidgetEntry[] = [];
  const seen = new Set<SidebarWidget>();
  for (const entry of entries) {
    if (typeof entry !== 'string') continue;
    const parts = entry.trim().split('@');
    if (parts.length > 2) continue;
    const id = parts[0] as SidebarWidget;
    if (!WIDGETS.includes(id) || seen.has(id)) continue;
    const suffix = parts[1];
    const side =
      suffix === undefined
        ? null
        : suffix === 'left' || suffix === 'right'
          ? suffix
          : undefined;
    if (side === undefined) continue;
    seen.add(id);
    out.push({ id, side });
  }
  return out;
}

function widgetPlacements(
  raw: Raw,
  fallback: SidebarWidget[],
  defaultSide: SidebarSide,
): SidebarWidgetPlacement[] {
  return widgetEntries(raw, fallback).map((entry) => ({
    id: entry.id,
    side: entry.side ?? defaultSide,
  }));
}

/**
 * Parse `nav_items` (SPEC §6.9.1): an ordered array (or comma string) of nav
 * ids. Unknown ids and duplicates are dropped; an empty or missing value
 * falls back to the historical order so an old admin build keeps its nav.
 */
function navItems(raw: Raw, fallback: NavItemId[]): NavItemId[] {
  const value = raw.nav_items;
  let entries: unknown[] | null = null;
  if (Array.isArray(value)) entries = value;
  else if (typeof value === 'string' && value.trim() !== '') entries = value.split(',');

  if (!entries) return fallback;

  const out: NavItemId[] = [];
  const seen = new Set<NavItemId>();
  for (const entry of entries) {
    if (typeof entry !== 'string') continue;
    const id = entry.trim() as NavItemId;
    if (!NAV_ITEM_IDS.includes(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out.length > 0 ? out : fallback;
}

/**
 * Normalise the NetEase music ID (SPEC §6.6): a bare number is kept, a full
 * link yields the digits after `id=`, anything else falls back to ''.
 * Mirrors the admin normaliser so old or hand-edited values still work.
 */
function musicId(raw: Raw): string {
  const value = raw.music_id;
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return trimmed;
  const match = /(?:^|[?&#])id=(\d+)/.exec(trimmed);
  return match ? match[1] : '';
}

/**
 * Normalise `cursor_hotspot` (blog-qtc) to `x,y`: two non-negative integers
 * separated by a comma or space, each clamped to the pointer box. A malformed
 * value falls back to the theme default so the CSS never sees junk.
 */
function cursorHotspot(raw: Raw, fallback: string): string {
  const value = raw.cursor_hotspot;
  if (typeof value !== 'string') return fallback;
  const match = /^\s*(\d{1,2})\s*[, ]\s*(\d{1,2})\s*$/.exec(value);
  if (!match) return fallback;
  const clamp = (n: number) => Math.min(64, Math.max(0, n));
  return `${clamp(Number(match[1]))},${clamp(Number(match[2]))}`;
}

/**
 * Validate `cursor_effect_color` (blog-qtc): a hex colour is accepted, an
 * empty value means "inherit --accent". Anything else is dropped so the value
 * can be interpolated into the inline style attribute safely.
 */
function cursorColor(raw: Raw): string {
  const value = raw.cursor_effect_color;
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)
    ? trimmed
    : '';
}

/** Merge the API's flat `values` object over the built-in defaults. */
export function buildTheme(values: Raw): ThemeConfig {
  const base = defaults();
  const accent = text(values, 'accent_color', base.style.accent_color);
  const accentValid = ACCENT_PATTERN.test(accent) ? accent : base.style.accent_color;
  // Missing `accent_night` (older admin) keeps the light accent instead of
  // jumping to the v1.4 schema default; a real value always wins.
  const accentNight = text(values, 'accent_night', accentValid);
  const sidebarPosition = oneOf(values, 'sidebar_position', base.sidebar.sidebar_position, [
    'left',
    'right',
  ]);
  const sidebarPlacements = widgetPlacements(
    values,
    base.sidebar.sidebar_widgets,
    sidebarPosition,
  );
  // A single-sided configuration docks by the side its widgets actually use,
  // even when the global position disagrees. Mixed placements keep the
  // configured value; the two-column CSS keys off the rendered asides.
  const sidebarSides = new Set(sidebarPlacements.map((entry) => entry.side));
  const onlySide = sidebarSides.size === 1 ? [...sidebarSides][0] : null;
  const effectiveSidebarPosition: SidebarPosition = onlySide ?? sidebarPosition;

  // Cursor keys (blog-qtc). The legacy `cursor_style=custom` + `cursor_custom`
  // pair maps onto the new preset, so an older admin build keeps working;
  // `cursor_image` wins when the newer schema is present.
  const legacyCursorStyle = oneOf(values, 'cursor_style', base.enhance.cursor_style, [
    'none',
    'custom',
  ]);
  const legacyCursorImage = text(values, 'cursor_custom', base.enhance.cursor_custom);
  const cursorImage = text(values, 'cursor_image', '') || legacyCursorImage;
  const legacyPreset: CursorPreset =
    legacyCursorStyle === 'custom' && legacyCursorImage ? 'custom' : 'system';
  const cursorPreset = oneOf<CursorPreset>(
    values,
    'cursor_preset',
    legacyPreset,
    ['system', 'minimal', 'dot', 'cartoon', 'neon', 'pixel', 'crosshair', 'custom'],
  );

  return {
    basic: {
      site_title: text(values, 'site_title', base.basic.site_title),
      site_subtitle: text(values, 'site_subtitle', base.basic.site_subtitle),
      site_description: text(values, 'site_description', base.basic.site_description),
      author_name: text(values, 'author_name', base.basic.author_name),
      author_avatar: text(values, 'author_avatar', base.basic.author_avatar),
      logo: text(values, 'logo', base.basic.logo),
      logo_night: text(values, 'logo_night', base.basic.logo_night),
      footer_text: text(values, 'footer_text', base.basic.footer_text),
      footer_image: text(values, 'footer_image', base.basic.footer_image),
      footer_image_position: oneOf(
        values,
        'footer_image_position',
        base.basic.footer_image_position,
        ['left', 'center', 'right'],
      ),
      icp: text(values, 'icp', base.basic.icp),
      social_github: text(values, 'social_github', base.basic.social_github),
      social_x: text(values, 'social_x', base.basic.social_x),
      social_email: text(values, 'social_email', base.basic.social_email),
      index_notice: text(values, 'index_notice', base.basic.index_notice),
      document_hidden_title: text(
        values,
        'document_hidden_title',
        base.basic.document_hidden_title,
      ),
      document_visible_title: text(
        values,
        'document_visible_title',
        base.basic.document_visible_title,
      ),
      favicon: text(values, 'favicon', base.basic.favicon),
      time_format: oneOf(values, 'time_format', base.basic.time_format, [
        'YYYY-MM-DD',
        'YYYY年M月D日',
        'MMM D, YYYY',
      ]),
      police_icp: text(values, 'police_icp', base.basic.police_icp),
      police_icp_url: text(values, 'police_icp_url', base.basic.police_icp_url),
      site_birthday: text(values, 'site_birthday', base.basic.site_birthday),
      copy_notice: text(values, 'copy_notice', base.basic.copy_notice),
      footer_layout: oneOf(values, 'footer_layout', base.basic.footer_layout, [
        'simple',
        'two-col',
      ]),
      referrer_policy: oneOf(values, 'referrer_policy', base.basic.referrer_policy, [
        'no-referrer',
        'strict-origin-when-cross-origin',
        '',
      ]),
    },
    style: {
      accent_color: accentValid,
      font_size: fontSize(values, base.style.font_size),
      content_width: int(values, 'content_width', base.style.content_width, 640, 900),
      default_dark: bool(values, 'default_dark', base.style.default_dark),
      show_theme_toggle: bool(values, 'show_theme_toggle', base.style.show_theme_toggle),
      hero_image: text(values, 'hero_image', base.style.hero_image),
      hero_height: oneOf(values, 'hero_height', base.style.hero_height, ['70', '85', '100']),
      hero_video_fit: oneOf(values, 'hero_video_fit', base.style.hero_video_fit, [
        'cover',
        'width',
        'height',
      ]),
      hero_title_position: oneOf(values, 'hero_title_position', base.style.hero_title_position, [
        'center',
        'bottom-left',
        'bottom-right',
        'hidden',
      ]),
      noise_overlay: bool(values, 'noise_overlay', base.style.noise_overlay),
      accent_night: ACCENT_PATTERN.test(accentNight) ? accentNight : accentValid,
      font_family: oneOf(values, 'font_family', base.style.font_family, [
        'system',
        'serif',
        'rounded',
        'mono',
      ]),
      bg_image: text(values, 'bg_image', base.style.bg_image),
      bg_blur: bool(values, 'bg_blur', base.style.bg_blur),
      banner_hide_mask: bool(values, 'banner_hide_mask', base.style.banner_hide_mask),
      banner_description: text(
        values,
        'banner_description',
        base.style.banner_description,
      ),
      toc_style: oneOf(values, 'toc_style', base.style.toc_style, [
        'aside',
        'drawer',
        'both',
      ]),
      sidebar_width: int(values, 'sidebar_width', base.style.sidebar_width, 220, 380),
      show_progress: bool(values, 'show_progress', base.style.show_progress),
      wave_enabled: bool(values, 'wave_enabled', base.style.wave_enabled),
      wave_height: int(values, 'wave_height', base.style.wave_height, 24, 160),
      wave_speed: num(values, 'wave_speed', base.style.wave_speed, 0, 3),
      wave_opacity: num(values, 'wave_opacity', base.style.wave_opacity, 0, 1),
    },
    post: {
      default_cover: text(values, 'default_cover', base.post.default_cover),
      list_cover_mode: oneOf(values, 'list_cover_mode', base.post.list_cover_mode, [
        'full',
        'left',
        'none',
      ]),
      meta_author: bool(values, 'meta_author', base.post.meta_author),
      meta_date: bool(values, 'meta_date', base.post.meta_date),
      meta_category: bool(values, 'meta_category', base.post.meta_category),
      meta_tags: bool(values, 'meta_tags', base.post.meta_tags),
      meta_views: bool(values, 'meta_views', base.post.meta_views),
      meta_reading: bool(values, 'meta_reading', base.post.meta_reading),
      show_toc: bool(values, 'show_toc', base.post.show_toc),
      show_related: bool(values, 'show_related', base.post.show_related),
      show_prev_next: bool(values, 'show_prev_next', base.post.show_prev_next),
      top_cover_mode: oneOf(values, 'top_cover_mode', base.post.top_cover_mode, [
        'full',
        'small',
        'none',
      ]),
      show_breadcrumb: bool(values, 'show_breadcrumb', base.post.show_breadcrumb),
      show_copyright: bool(values, 'show_copyright', base.post.show_copyright),
      copyright_text: text(values, 'copyright_text', base.post.copyright_text),
      image_max_height: int(
        values,
        'image_max_height',
        base.post.image_max_height,
        200,
        800,
      ),
      image_max_width: oneOf(values, 'image_max_width', base.post.image_max_width, [
        '100%',
        '720px',
        '560px',
      ]),
      image_align: oneOf(values, 'image_align', base.post.image_align, [
        'center',
        'left',
        'right',
      ]),
      image_radius: int(values, 'image_radius', base.post.image_radius, 0, 24),
      image_shadow: bool(values, 'image_shadow', base.post.image_shadow),
      image_zoom: bool(values, 'image_zoom', base.post.image_zoom),
      image_caption: bool(values, 'image_caption', base.post.image_caption),
      code_fold: bool(values, 'code_fold', base.post.code_fold),
      show_share: bool(values, 'show_share', base.post.show_share),
      list_page_size: int(values, 'list_page_size', base.post.list_page_size, 6, 24),
      donate_enabled: bool(values, 'donate_enabled', base.post.donate_enabled),
      donate_title: text(values, 'donate_title', base.post.donate_title),
      donate_note: text(values, 'donate_note', base.post.donate_note),
      donate_wechat: text(values, 'donate_wechat', base.post.donate_wechat),
      donate_alipay: text(values, 'donate_alipay', base.post.donate_alipay),
    },
    sidebar: {
      sidebar_position: effectiveSidebarPosition,
      sidebar_widgets: sidebarPlacements.map((entry) => entry.id),
      sidebar_widget_placements: sidebarPlacements,
      sidebar_sticky: bool(values, 'sidebar_sticky', base.sidebar.sidebar_sticky),
      profile_location: text(values, 'profile_location', base.sidebar.profile_location),
      profile_stats: oneOf(values, 'profile_stats', base.sidebar.profile_stats, [
        'posts',
        'visits',
        'none',
      ]),
      widget_categories_limit: int(
        values,
        'widget_categories_limit',
        base.sidebar.widget_categories_limit,
        3,
        20,
      ),
      widget_tags_limit: int(
        values,
        'widget_tags_limit',
        base.sidebar.widget_tags_limit,
        3,
        30,
      ),
      widget_recent_limit: int(
        values,
        'widget_recent_limit',
        base.sidebar.widget_recent_limit,
        3,
        10,
      ),
      music_enabled: bool(values, 'music_enabled', base.sidebar.music_enabled),
      music_type: oneOf(values, 'music_type', base.sidebar.music_type, [
        'song',
        'playlist',
      ]),
      music_id: musicId(values),
      music_autoplay: bool(values, 'music_autoplay', base.sidebar.music_autoplay),
      music_height: int(
        values,
        'music_height',
        base.sidebar.music_height,
        66,
        430,
      ),
      music_dark_fit: bool(
        values,
        'music_dark_fit',
        base.sidebar.music_dark_fit,
      ),
      music_auto_height: bool(
        values,
        'music_auto_height',
        base.sidebar.music_auto_height,
      ),
    },
    page: {
      nav_items: navItems(values, base.page.nav_items),
      friends_enabled: bool(values, 'friends_enabled', base.page.friends_enabled),
      friends_intro: text(values, 'friends_intro', base.page.friends_intro),
      friends_avatar_default: text(
        values,
        'friends_avatar_default',
        base.page.friends_avatar_default,
      ),
      archives_group: oneOf(values, 'archives_group', base.page.archives_group, [
        'year',
        'month',
      ]),
      search_enabled: bool(values, 'search_enabled', base.page.search_enabled),
      message_board_enabled: bool(
        values,
        'message_board_enabled',
        base.page.message_board_enabled,
      ),
      message_board_intro: text(
        values,
        'message_board_intro',
        base.page.message_board_intro,
      ),
      friends_apply_url: text(
        values,
        'friends_apply_url',
        base.page.friends_apply_url,
      ),
      tag_colors: bool(values, 'tag_colors', base.page.tag_colors),
    },
    enhance: {
      back_to_top: bool(values, 'back_to_top', base.enhance.back_to_top),
      code_copy: bool(values, 'code_copy', base.enhance.code_copy),
      css_preview: bool(values, 'css_preview', base.enhance.css_preview),
      css_preview_layout: oneOf(
        values,
        'css_preview_layout',
        base.enhance.css_preview_layout,
        ['side', 'stack'],
      ),
      lightbox: bool(values, 'lightbox', base.enhance.lightbox),
      external_new_tab: bool(values, 'external_new_tab', base.enhance.external_new_tab),
      reading_progress: bool(
        values,
        'reading_progress',
        base.enhance.reading_progress,
      ),
      smooth_scroll: bool(values, 'smooth_scroll', base.enhance.smooth_scroll),
      cursor_style: legacyCursorStyle,
      cursor_custom: legacyCursorImage,
      cursor_click_effect: oneOf(
        values,
        'cursor_click_effect',
        base.enhance.cursor_click_effect,
        ['none', 'ripple', 'spark', 'dot'],
      ),
      cursor_preset: cursorPreset,
      cursor_image: cursorImage,
      cursor_hotspot: cursorHotspot(values, base.enhance.cursor_hotspot),
      cursor_effect_color: cursorColor(values),
      cursor_trail: bool(values, 'cursor_trail', base.enhance.cursor_trail),
    },
    pop: {
      pop_enabled: bool(values, 'pop_enabled', base.pop.pop_enabled),
      pop_title: text(values, 'pop_title', base.pop.pop_title),
      pop_content: text(values, 'pop_content', base.pop.pop_content),
      pop_button: text(values, 'pop_button', base.pop.pop_button),
      pop_mode: oneOf(values, 'pop_mode', base.pop.pop_mode, [
        'once',
        'session',
        'always',
      ]),
      pop_delay: int(values, 'pop_delay', base.pop.pop_delay, 0, 30),
    },
    custom: {
      external_css: text(values, 'external_css', base.custom.external_css),
      inline_css: text(values, 'inline_css', base.custom.inline_css),
      external_js: text(values, 'external_js', base.custom.external_js),
      inline_js: text(values, 'inline_js', base.custom.inline_js),
      external_js_head: text(
        values,
        'external_js_head',
        base.custom.external_js_head,
      ),
      inline_js_head: text(values, 'inline_js_head', base.custom.inline_js_head),
      head_extra_html: text(
        values,
        'head_extra_html',
        base.custom.head_extra_html,
      ),
    },
    texture: textureSettingsFromValues(values),
  };
}

async function loadTheme(): Promise<ThemeConfig> {
  const url = `${API_BASE}/api/theme`;
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(5_000),
      // dev 下 admin 改了主题要立刻看到；Node 的 fetch 默认会缓存响应，
      // 不加 no-store 会出现「改了 left 但页面还是 right」（2026-12-10 实测）。
      cache: 'no-store',
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
    }
    const payload = (await response.json()) as { values?: unknown } | null;
    const values =
      payload && typeof payload === 'object' && payload.values && typeof payload.values === 'object'
        ? (payload.values as Raw)
        : {};
    return buildTheme(values);
  } catch (cause) {
    console.warn(
      `[blog] Theme API unavailable at ${url} (${(cause as Error).message}). ` +
        'Building with the built-in theme defaults.',
    );
    return buildTheme({});
  }
}

let themePromise: Promise<ThemeConfig> | null = null;

/**
 * Theme config for the current process. Static builds fetch once and cache;
 * `astro dev` refetches per request so admin changes show up on the next page
 * load without restarting the dev server.
 */
export function getTheme(): Promise<ThemeConfig> {
  if (import.meta.env.DEV) return loadTheme();
  themePromise ??= loadTheme();
  return themePromise;
}
