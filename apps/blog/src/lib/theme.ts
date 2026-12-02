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

export type SidebarWidget =
  | 'profile'
  | 'categories'
  | 'tags'
  | 'recent'
  | 'random'
  | 'notice';

export type CoverMode = 'full' | 'left' | 'none';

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
    icp: string;
    social_github: string;
    social_x: string;
    social_email: string;
    index_notice: string;
    document_hidden_title: string;
    document_visible_title: string;
  };
  style: {
    accent_color: string;
    font_size: number;
    content_width: number;
    default_dark: boolean;
    show_theme_toggle: boolean;
    hero_image: string;
    hero_full: boolean;
    noise_overlay: boolean;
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
  };
  sidebar: {
    sidebar_widgets: SidebarWidget[];
    sidebar_sticky: boolean;
    profile_location: string;
    profile_stats: 'posts' | 'visits' | 'none';
  };
  page: {
    friends_intro: string;
    friends_avatar_default: string;
    archives_group: 'year' | 'month';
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
  };
}

const WIDGETS: SidebarWidget[] = [
  'profile',
  'categories',
  'tags',
  'recent',
  'random',
  'notice',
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
      icp: '',
      social_github: '',
      social_x: '',
      social_email: '',
      index_notice: '',
      document_hidden_title: '',
      document_visible_title: '',
    },
    style: {
      accent_color: '#89a876',
      font_size: 17,
      content_width: 734,
      default_dark: true,
      show_theme_toggle: true,
      hero_image: '',
      hero_full: true,
      noise_overlay: true,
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
    },
    sidebar: {
      sidebar_widgets: [...WIDGETS],
      sidebar_sticky: true,
      profile_location: '',
      profile_stats: 'posts',
    },
    page: {
      friends_intro: '',
      friends_avatar_default: '',
      archives_group: 'year',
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

function widgetList(raw: Raw, fallback: SidebarWidget[]): SidebarWidget[] {
  const value = raw.sidebar_widgets;
  let entries: unknown[] | null = null;
  if (Array.isArray(value)) entries = value;
  else if (typeof value === 'string' && value.trim() !== '') entries = value.split(',');

  if (!entries) return [...fallback];
  const seen = new Set<SidebarWidget>();
  for (const entry of entries) {
    if (typeof entry !== 'string') continue;
    const id = entry.trim() as SidebarWidget;
    if (WIDGETS.includes(id)) seen.add(id);
  }
  return [...seen];
}

/** Merge the API's flat `values` object over the built-in defaults. */
export function buildTheme(values: Raw): ThemeConfig {
  const base = defaults();
  const accent = text(values, 'accent_color', base.style.accent_color);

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
    },
    style: {
      accent_color: ACCENT_PATTERN.test(accent) ? accent : base.style.accent_color,
      font_size: fontSize(values, base.style.font_size),
      content_width: int(values, 'content_width', base.style.content_width, 640, 900),
      default_dark: bool(values, 'default_dark', base.style.default_dark),
      show_theme_toggle: bool(values, 'show_theme_toggle', base.style.show_theme_toggle),
      hero_image: text(values, 'hero_image', base.style.hero_image),
      hero_full: bool(values, 'hero_full', base.style.hero_full),
      noise_overlay: bool(values, 'noise_overlay', base.style.noise_overlay),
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
    },
    sidebar: {
      sidebar_widgets: widgetList(values, base.sidebar.sidebar_widgets),
      sidebar_sticky: bool(values, 'sidebar_sticky', base.sidebar.sidebar_sticky),
      profile_location: text(values, 'profile_location', base.sidebar.profile_location),
      profile_stats: oneOf(values, 'profile_stats', base.sidebar.profile_stats, [
        'posts',
        'visits',
        'none',
      ]),
    },
    page: {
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
    },
  };
}

async function loadTheme(): Promise<ThemeConfig> {
  const url = `${API_BASE}/api/theme`;
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(5_000),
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
