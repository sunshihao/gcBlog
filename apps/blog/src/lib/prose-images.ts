/**
 * Build-time prose image wrapper (blog-bj3, SPEC §6.9.3).
 *
 * Markdown images arrive from `marked` as `<p><img …></p>`; raw HTML in the
 * body may also carry bare `<img>` tags (sometimes wrapped in a link). Both
 * become `<figure class="prose-figure">` so the theme's width / alignment /
 * radius / shadow settings (driven by CSS custom properties set on `.prose`)
 * apply to every content image, and so the lightbox styles match.
 *
 * Hand-authored `<figure>` blocks are left exactly as written — the author
 * already chose a figure, and nesting one inside another would break layout.
 * Images inside fenced code never match: highlight.js escapes them to text.
 */

export interface ProseImageOptions {
  /** `post.image_caption`: use a non-empty alt attribute as <figcaption>. */
  caption: boolean;
}

/**
 * Either a paragraph that contains nothing but an image (optionally linked),
 * or any remaining bare `<img>`. Alternation order matters: a paragraph
 * match consumes the whole `<p>`, so its image is never wrapped twice.
 */
const IMAGE_PATTERN =
  /<p>\s*((?:<a\b[^>]*>\s*)?<img\b[^>]*>(?:\s*<\/a>)?)\s*<\/p>|<img\b[^>]*>/gi;

/** Alt text of the first `<img>` inside `tag`, or null when empty/missing. */
function altText(tag: string): string | null {
  const match = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
  const value = (match?.[1] ?? match?.[2] ?? '').trim();
  return value === '' ? null : value;
}

function figure(tag: string, options: ProseImageOptions): string {
  const caption = options.caption ? altText(tag) : null;
  return (
    '<figure class="prose-figure">' +
    tag +
    (caption ? `<figcaption>${caption}</figcaption>` : '') +
    '</figure>'
  );
}

export function enhanceProseImages(
  html: string,
  options: ProseImageOptions,
): string {
  // Split on existing figure blocks; odd segments are figures and stay put.
  return html
    .split(/(<figure\b[\s\S]*?<\/figure>)/i)
    .map((part, index) => {
      if (index % 2 === 1) return part;
      return part.replace(IMAGE_PATTERN, (match, imageOnly: string | undefined) =>
        figure(imageOnly ?? match, options),
      );
    })
    .join('');
}
