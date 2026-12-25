import type { NormalizedRegion } from './region-crop'

export interface DestinationPreviewInput {
  pageIndex: number
  pdfX: number | null
  pdfY: number
  pageWidthPt: number
  pageHeightPt: number
}

export interface DestinationPreviewTarget {
  pageIndex: number
  region: NormalizedRegion
  /** Top-left PDF point anchor for scrolling when clicked. */
  scrollPoint?: { x: number, y: number }
}

const DEFAULT_W_PT = 612
const DEFAULT_H_PT = 792
const PAGE_EDGE = 0.98

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * Compute a clean normalized crop window around an internal PDF destination's
 * `(pdfX, pdfY)` (where `pdfY` is PDF bottom-left origin, growing upward).
 */
export function computeDestinationPreviewRegion(
  input: DestinationPreviewInput,
): DestinationPreviewTarget {
  const wPt = input.pageWidthPt > 0 ? input.pageWidthPt : DEFAULT_W_PT
  const hPt = input.pageHeightPt > 0 ? input.pageHeightPt : DEFAULT_H_PT
  const hasValidY = Number.isFinite(input.pdfY) && input.pdfY > 0
  const topYPt = hasValidY ? clamp(hPt - input.pdfY, 0, hPt) : 0
  const normY = clamp(topYPt / hPt, 0, 1)
  const normX = input.pdfX !== null && Number.isFinite(input.pdfX) && input.pdfX > 0
    ? clamp(input.pdfX / wPt, 0, 1)
    : null

  // Start slightly above the anchor line so headings/captions above the anchor remain visible.
  const cropH = 0.24
  const y = clamp(normY - 0.025, 0.02, PAGE_EDGE - cropH)
  let x = 0.04
  let w = 0.92
  if (normX !== null && normX >= 0.46 && normX <= 0.85) {
    // Right-hand column destination in a two-column academic paper: focus right column,
    // while keeping enough width if it turns out to be a centered figure.
    x = Math.max(0.45, normX - 0.03)
    w = Math.min(0.51, PAGE_EDGE - x)
  }

  return {
    pageIndex: input.pageIndex,
    region: {
      x,
      y,
      w,
      h: Math.min(cropH, PAGE_EDGE - y),
    },
    ...(hasValidY ? { scrollPoint: { x: input.pdfX ?? 0, y: topYPt } } : {}),
  }
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg'])

export function classifyExternalLinkUrl(rawUrl: string): 'image' | 'web' | 'none' {
  try {
    const parsed = new URL(rawUrl.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'none'
    const last = parsed.pathname.slice(parsed.pathname.lastIndexOf('/') + 1)
    const dot = last.lastIndexOf('.')
    const ext = dot > 0 ? last.slice(dot + 1).toLowerCase() : ''
    if (IMAGE_EXTENSIONS.has(ext)) return 'image'
    return 'web'
  } catch {
    return 'none'
  }
}
