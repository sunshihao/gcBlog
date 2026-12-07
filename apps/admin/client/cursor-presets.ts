/**
 * 鼠标样式预设的内联预览图（blog-0re / SPEC §6.9.7）。
 *
 * 8 个取值与博客端 `cursor_preset` 一致；预览图全部是内联 data-URI SVG，
 * 不引用任何外链。与博客端共用同一份图形语义：箭头、圆点、准星等。
 */

function svgDataUri(inner: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
    `${inner}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/** 通用箭头轮廓（指针本体），坐标系 32×32。 */
const ARROW = 'M5 2 5 25 10.5 19.5 14 28 18.5 26 15 18 23 18Z'

export const CURSOR_PREVIEW_SYSTEM = svgDataUri(
  `<path d="${ARROW}" fill="#111111" stroke="#ffffff" stroke-width="2.4" stroke-linejoin="round"/>`,
)

/** 7 个内置预设的预览图；`custom` 由上传图（或占位图）代替。 */
export const CURSOR_PRESET_PREVIEWS: Record<string, string> = {
  system: CURSOR_PREVIEW_SYSTEM,
  minimal: svgDataUri(
    `<path d="${ARROW}" fill="none" stroke="#ffffff" stroke-width="4" stroke-linejoin="round"/>` +
      `<path d="${ARROW}" fill="none" stroke="#111111" stroke-width="1.7" stroke-linejoin="round"/>`,
  ),
  dot: svgDataUri(
    `<circle cx="16" cy="16" r="7" fill="#111111" stroke="#ffffff" stroke-width="2.4"/>`,
  ),
  cartoon: svgDataUri(
    `<path d="${ARROW}" fill="#f472b6" stroke="#ffffff" stroke-width="2.6" stroke-linejoin="round"/>` +
      `<circle cx="24.5" cy="8" r="2.6" fill="#fbbf24" stroke="#ffffff" stroke-width="1.2"/>`,
  ),
  neon: svgDataUri(
    `<path d="${ARROW}" fill="none" stroke="#22d3ee" stroke-width="6" stroke-linejoin="round" opacity="0.35"/>` +
      `<path d="${ARROW}" fill="#0e7490" stroke="#22d3ee" stroke-width="2" stroke-linejoin="round"/>`,
  ),
  pixel: svgDataUri(
    `<path d="M8 4h4v4h4v4h4v4h-4v4h-4v8H8z" fill="none" stroke="#ffffff" stroke-width="4" stroke-linejoin="miter"/>` +
      `<path d="M8 4h4v4h4v4h4v4h-4v4h-4v8H8z" fill="#111111" stroke="#ffffff" stroke-width="1" stroke-linejoin="miter"/>`,
  ),
  crosshair: svgDataUri(
    `<circle cx="16" cy="16" r="7" fill="none" stroke="#ffffff" stroke-width="5"/>` +
      `<path d="M16 2v8M16 22v8M2 16h8M22 16h8M5 5l4 4M23 23l4 4M27 5l-4 4M9 23l-4 4" stroke="#ffffff" stroke-width="4"/>` +
      `<circle cx="16" cy="16" r="7" fill="none" stroke="#111111" stroke-width="2"/>` +
      `<path d="M16 2v8M16 22v8M2 16h8M22 16h8M5 5l4 4M23 23l4 4M27 5l-4 4M9 23l-4 4" stroke="#111111" stroke-width="1.6"/>`,
  ),
  custom: svgDataUri(
    `<rect x="5" y="5" width="22" height="22" rx="4" fill="none" stroke="#9a938b" stroke-width="2" stroke-dasharray="4 3"/>` +
      `<path d="M16 11v10M11 16h10" stroke="#9a938b" stroke-width="2" stroke-linecap="round"/>`,
  ),
}

/** 自定义卡片的占位预览（未上传光标图时）。 */
export const CURSOR_CUSTOM_PLACEHOLDER = CURSOR_PRESET_PREVIEWS.custom

/** 取某个预设的预览图；未知值回退系统箭头，绝不返回空 src。 */
export function cursorPreview(preset: string, image = ''): string {
  if (preset === 'custom' && image.trim() !== '') return image.trim()
  return CURSOR_PRESET_PREVIEWS[preset] ?? CURSOR_PREVIEW_SYSTEM
}
