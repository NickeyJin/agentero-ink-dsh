/**
 * Canvas 2D rendering for ink strokes.
 *
 * Coordinates are mapped from normalized page space to the canvas' CSS pixel
 * size; the context transform is expected to already scale CSS px to device
 * pixels (set by the caller). Line widths are page-relative fractions of the
 * page width, so both coordinates and line widths scale with the page.
 *
 * Each segment uses the same pressure formula as the host's PDF export:
 *   effectiveWidthPx = widthNorm * pageWidthPx * (0.35 + 0.65 * p),
 * where p is the average of both ends.
 */
import {
  effectiveWidthPx,
  inkStrokeWidthNorm,
  segmentWidthPx,
  type InkPoint,
  type InkStroke,
} from './ink-core'

/**
 * True when both arrays contain the same committed stroke snapshots (by
 * reference). Stroke records are immutable, so this is enough for a painted
 * canvas to keep its pixels without repainting unchanged pages.
 */
export function sameInkStrokeList(
  previous: readonly InkStroke[],
  next: readonly InkStroke[],
): boolean {
  if (previous === next) return true
  if (previous.length !== next.length) return false
  for (let i = 0; i < previous.length; i += 1) {
    if (previous[i] !== next[i]) return false
  }
  return true
}

/**
 * If `next` only appends immutable strokes to `previous`, return the index of
 * the first new stroke; otherwise return -1 (erase / undo / reload requires a
 * rebuild). An identical list is not an append and also returns -1.
 */
export function appendedInkStart(
  previous: readonly InkStroke[],
  next: readonly InkStroke[],
): number {
  if (next.length <= previous.length) return -1
  for (let i = 0; i < previous.length; i += 1) {
    if (previous[i] !== next[i]) return -1
  }
  return previous.length
}

function applyStrokeStyle(ctx: CanvasRenderingContext2D, stroke: InkStroke): void {
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = stroke.color
  ctx.fillStyle = stroke.color
}

/** Draw one segment (from → to) of a stroke onto an already-sized context. */
export function drawInkSegment(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  from: InkPoint,
  to: InkPoint,
  cssW: number,
  cssH: number,
): void {
  applyStrokeStyle(ctx, stroke)
  ctx.lineWidth = segmentWidthPx(inkStrokeWidthNorm(stroke), from, to, cssW)
  ctx.beginPath()
  ctx.moveTo(from.x * cssW, from.y * cssH)
  ctx.lineTo(to.x * cssW, to.y * cssH)
  ctx.stroke()
}

/** Draw the round dab for a single-point stroke (a tap on the page). */
export function drawInkDot(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  point: InkPoint,
  cssW: number,
  cssH: number,
): void {
  applyStrokeStyle(ctx, stroke)
  const radius = Math.max(effectiveWidthPx(inkStrokeWidthNorm(stroke), point.p, cssW) / 2, 0.35)
  ctx.beginPath()
  ctx.arc(point.x * cssW, point.y * cssH, radius, 0, Math.PI * 2)
  ctx.fill()
}

/** Draw every segment of a committed stroke. */
export function drawInkStroke(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  cssW: number,
  cssH: number,
): void {
  const points = stroke.points
  if (points.length === 0) return
  if (points.length === 1) {
    drawInkDot(ctx, stroke, points[0] as InkPoint, cssW, cssH)
    return
  }
  applyStrokeStyle(ctx, stroke)
  const widthNorm = inkStrokeWidthNorm(stroke)
  for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1] as InkPoint
    const to = points[i] as InkPoint
    ctx.lineWidth = segmentWidthPx(widthNorm, from, to, cssW)
    ctx.beginPath()
    ctx.moveTo(from.x * cssW, from.y * cssH)
    ctx.lineTo(to.x * cssW, to.y * cssH)
    ctx.stroke()
  }
}

/** Draw all committed strokes of a page, clearing the previous frame first. */
export function drawInkPage(
  ctx: CanvasRenderingContext2D,
  strokes: readonly InkStroke[],
  cssW: number,
  cssH: number,
): void {
  for (const stroke of strokes) drawInkStroke(ctx, stroke, cssW, cssH)
}
