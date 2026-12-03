/**
 * Stable per-tag colour index (theme `tag_colors`, docs/SPEC.md §6.5).
 * The hash is deterministic per slug, so a tag keeps the same colour across
 * builds and pages. CSS only paints the index when `<html data-tag-colors>`
 * is on.
 */
const PALETTE_SIZE = 6;

export function tagColorIndex(slug: string): number {
  let hash = 0;
  for (let index = 0; index < slug.length; index += 1) {
    hash = (hash * 31 + slug.charCodeAt(index)) >>> 0;
  }
  return hash % PALETTE_SIZE;
}
