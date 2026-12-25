/**
 * Pure ink model for PDF handwriting: geometry, pressure, eraser hit-testing,
 * wire parsing, and the serialized autosave queue.
 *
 * No DOM or React imports live here (only `import type` would be allowed), so
 * `node --test` can type-strip this module directly. Stroke positions are
 * normalized 0..1 page coordinates; stroke widths are page-relative fractions
 * (`widthNorm`), so they scale with the page in the viewer and the PDF export.
 */

export interface InkPoint {
  x: number
  y: number
  /** Pressure 0..1 (0.5 fallback for devices without pressure). */
  p: number
}

export interface InkStroke {
  id: string
  /** 1-based page number. */
  page: number
  /** Lowercase #rrggbb. */
  color: string
  /**
   * Legacy pen width in CSS px at the time the stroke was drawn. Kept for
   * backward compatibility; rendering/export use `widthNorm`.
   */
  width: number
  /**
   * Stroke width as a fraction of the displayed page width at 100% pressure.
   * Applying the pressure factor and the current page width in CSS px (or
   * points for export) gives the on-screen / PDF line width. Absent only in
   * legacy v1 records; use `inkStrokeWidthNorm` to resolve the fallback.
   */
  widthNorm?: number
  /** Points in normalized page coordinates (0..1, top-left origin). */
  points: InkPoint[]
}

export type InkTool = 'pen' | 'eraser'

export type InkColorKey = 'black' | 'red' | 'blue' | 'green' | 'orange' | 'purple'
export type InkWidthKey = 'thin' | 'medium' | 'thick'

export interface InkColorPreset {
  key: InkColorKey
  hex: string
}

export interface InkWidthPreset {
  key: InkWidthKey
  /** CSS px at 100% pressure. */
  px: number
}

export const INK_COLORS: readonly InkColorPreset[] = [
  { key: 'black', hex: '#111111' },
  { key: 'red', hex: '#dc2626' },
  { key: 'blue', hex: '#2563eb' },
  { key: 'green', hex: '#16a34a' },
  { key: 'orange', hex: '#ea580c' },
  { key: 'purple', hex: '#7c3aed' },
]

export const INK_WIDTHS: readonly InkWidthPreset[] = [
  { key: 'thin', px: 1.5 },
  { key: 'medium', px: 2.5 },
  { key: 'thick', px: 4.5 },
]

export const INK_DEFAULT_COLOR = INK_COLORS[0]?.hex ?? '#111111'
export const INK_DEFAULT_WIDTH = INK_WIDTHS[1]?.px ?? 2.5

/** Allowed stroke width range in CSS px. */
export const INK_WIDTH_MIN = 0.25
export const INK_WIDTH_MAX = 64

/** Allowed range for the page-relative stroke width fraction. */
export const INK_WIDTH_NORM_MIN = 0.00001
export const INK_WIDTH_NORM_MAX = 0.5

/**
 * Compatibility baseline for legacy v1 records that stored only a CSS pixel
 * width. Existing strokes were drawn at 500% on a 612 pt-wide (letter) page;
 * such a page is 612 * 5 = 3060 CSS px wide in the viewer. Interpreting old
 * widths on that baseline keeps them unchanged at 500% and makes them scale
 * with the page elsewhere (and in the export) like new strokes.
 */
export const INK_LEGACY_PAGE_WIDTH_CSS = 612 * 5

/** effectiveWidth = width * (INK_PRESSURE_FLOOR + INK_PRESSURE_GAIN * p). */
export const INK_PRESSURE_FLOOR = 0.35
export const INK_PRESSURE_GAIN = 0.65
/** Pressure used when a device reports none (typical for mice). */
export const INK_DEFAULT_PRESSURE = 0.5

/** Minimum normalized distance between sampled points (~0.6 px at 700 px page). */
export const INK_MIN_POINT_DISTANCE = 0.0008

/** Eraser radius in screen-fixed CSS px for the thin preset; also the fallback radius. */
export const INK_ERASER_RADIUS_PX = 10

/**
 * Eraser radii in screen-fixed CSS px. The eraser reuses the pen's thin /
 * medium / thick width buttons, so the active width preset controls how much
 * of the page the object eraser touches without changing the toolbar's layout.
 */
export const INK_ERASER_RADII: Readonly<Record<InkWidthKey, number>> = {
  thin: INK_ERASER_RADIUS_PX,
  medium: 18,
  thick: 28,
}

/** Resolve the eraser radius for the active pen-width preset in CSS px. */
export function inkEraserRadiusPx(widthPx: number): number {
  const preset = INK_WIDTHS.find((candidate) => candidate.px === widthPx)
  return preset === undefined ? INK_ERASER_RADIUS_PX : INK_ERASER_RADII[preset.key]
}

/** Maximum number of undo snapshots kept per paper. */
export const INK_HISTORY_LIMIT = 50

/** Debounce before an ink change is PUT to the host. */
export const INK_SAVE_DEBOUNCE_MS = 400

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Clamp a pressure to 0..1, treating missing / non-positive values as 0.5. */
export function clampPressure(pressure: number | null | undefined): number {
  if (typeof pressure !== 'number' || !Number.isFinite(pressure) || pressure <= 0) {
    return INK_DEFAULT_PRESSURE
  }
  return Math.min(1, pressure)
}

/** Clamp a CSS px stroke width into the supported range. */
export function clampWidth(width: number): number {
  if (!Number.isFinite(width)) return INK_DEFAULT_WIDTH
  return clamp(width, INK_WIDTH_MIN, INK_WIDTH_MAX)
}

/** Clamp a page-relative width fraction into its supported range. */
export function clampWidthNorm(widthNorm: number): number {
  if (!Number.isFinite(widthNorm)) return INK_WIDTH_NORM_MIN
  return clamp(widthNorm, INK_WIDTH_NORM_MIN, INK_WIDTH_NORM_MAX)
}

/** Convert a CSS-pixel pen width at the current page width into its fraction. */
export function inkWidthNormFromPx(widthPx: number, pageWidthPx: number): number {
  const page = Number.isFinite(pageWidthPx) && pageWidthPx > 0 ? pageWidthPx : INK_LEGACY_PAGE_WIDTH_CSS
  return clampWidthNorm(clampWidth(widthPx) / page)
}

/** Resolve the page-relative width of a new stroke or a legacy v1 record. */
export function inkStrokeWidthNorm(stroke: Pick<InkStroke, 'width' | 'widthNorm'>): number {
  if (typeof stroke.widthNorm === 'number' && Number.isFinite(stroke.widthNorm) && stroke.widthNorm > 0) {
    return clampWidthNorm(stroke.widthNorm)
  }
  return inkWidthNormFromPx(stroke.width, INK_LEGACY_PAGE_WIDTH_CSS)
}

export function pressureFactor(pressure: number): number {
  return INK_PRESSURE_FLOOR + INK_PRESSURE_GAIN * clampPressure(pressure)
}

/**
 * Effective line width in CSS px at the page's current on-screen width.
 * `widthNorm` is a fraction of the page width; doubling the page size doubles
 * the rendered line. Pressure modulates it by 0.35..1.
 */
export function effectiveWidthPx(widthNorm: number, pressure: number, pageWidthPx: number): number {
  if (!Number.isFinite(pageWidthPx) || pageWidthPx <= 0) return 0
  return clampWidthNorm(widthNorm) * pageWidthPx * pressureFactor(pressure)
}

/** Width of one rendered/exported segment: average of its two end pressures. */
export function segmentWidthPx(widthNorm: number, from: InkPoint, to: InkPoint, pageWidthPx: number): number {
  return effectiveWidthPx(widthNorm, (clampPressure(from.p) + clampPressure(to.p)) / 2, pageWidthPx)
}

/** Axis-aligned box in client (CSS px) coordinates. */
export interface InkClientBox {
  left: number
  top: number
  width: number
  height: number
}

/** Map a pointer event position into normalized 0..1 page coordinates. */
export function normalizeInkPoint(
  clientX: number,
  clientY: number,
  pressure: number,
  box: InkClientBox,
): InkPoint {
  const width = box.width > 0 ? box.width : 1
  const height = box.height > 0 ? box.height : 1
  return {
    x: clamp((clientX - box.left) / width, 0, 1),
    y: clamp((clientY - box.top) / height, 0, 1),
    p: clampPressure(pressure),
  }
}

/** True when `next` is far enough from `last` (in normalized page units). */
export function shouldAppendInkPoint(
  last: InkPoint | undefined,
  next: InkPoint,
  minDistance: number = INK_MIN_POINT_DISTANCE,
): boolean {
  if (last === undefined) return true
  return Math.hypot(next.x - last.x, next.y - last.y) >= minDistance
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

export function normalizeInkColor(value: unknown, fallback: string = INK_DEFAULT_COLOR): string {
  return typeof value === 'string' && HEX_COLOR.test(value) ? value.toLowerCase() : fallback
}

/** Parse and sanitize one stroke from the wire. Returns undefined if unusable. */
export function parseInkStroke(value: unknown): InkStroke | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const { id, page, color, width, points } = record
  if (typeof id !== 'string' || id === '') return undefined
  if (typeof page !== 'number' || !Number.isInteger(page) || page < 1) return undefined
  if (!Array.isArray(points)) return undefined
  const cleanPoints: InkPoint[] = []
  for (const raw of points) {
    if (typeof raw !== 'object' || raw === null) continue
    const point = raw as Record<string, unknown>
    const x = point.x
    const y = point.y
    if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) continue
    cleanPoints.push({
      x: clamp(x, 0, 1),
      y: clamp(y, 0, 1),
      p: clampPressure(typeof point.p === 'number' ? point.p : undefined),
    })
  }
  if (cleanPoints.length === 0) return undefined
  const widthPx = clampWidth(typeof width === 'number' ? width : INK_DEFAULT_WIDTH)
  const rawWidthNorm = record.widthNorm
  const widthNorm = typeof rawWidthNorm === 'number' && Number.isFinite(rawWidthNorm) && rawWidthNorm > 0
    ? clampWidthNorm(rawWidthNorm)
    : inkWidthNormFromPx(widthPx, INK_LEGACY_PAGE_WIDTH_CSS)
  return {
    id,
    page,
    color: normalizeInkColor(color),
    width: widthPx,
    widthNorm,
    points: cleanPoints,
  }
}

/** Parse a wire stroke list, dropping unusable entries and duplicate ids. */
export function parseInkStrokes(value: unknown): InkStroke[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const strokes: InkStroke[] = []
  for (const raw of value) {
    const stroke = parseInkStroke(raw)
    if (stroke === undefined || seen.has(stroke.id)) continue
    seen.add(stroke.id)
    strokes.push(stroke)
  }
  return strokes
}

let inkIdFallback = 0

export function newInkStrokeId(): string {
  const cryptoApi = globalThis.crypto as { randomUUID?: () => string } | undefined
  if (cryptoApi !== undefined && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID()
  }
  inkIdFallback += 1
  return `ink-${Date.now().toString(36)}-${inkIdFallback.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/** Squared distance from point P to segment AB. */
function pointSegmentDistanceSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax
  const dy = by - ay
  const lengthSq = dx * dx + dy * dy
  if (lengthSq <= 1e-12) {
    const ex = px - ax
    const ey = py - ay
    return ex * ex + ey * ey
  }
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lengthSq, 0, 1)
  const cx = ax + t * dx
  const cy = ay + t * dy
  const ex = px - cx
  const ey = py - cy
  return ex * ex + ey * ey
}

/** Distance between two segments AB and CD (handles degenerate segments). */
export function segmentDistance(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): number {
  const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px)
  const d1 = orient(ax, ay, bx, by, cx, cy)
  const d2 = orient(ax, ay, bx, by, dx, dy)
  const d3 = orient(cx, cy, dx, dy, ax, ay)
  const d4 = orient(cx, cy, dx, dy, bx, by)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return 0
  }
  const candidates = [
    pointSegmentDistanceSq(ax, ay, cx, cy, dx, dy),
    pointSegmentDistanceSq(bx, by, cx, cy, dx, dy),
    pointSegmentDistanceSq(cx, cy, ax, ay, bx, by),
    pointSegmentDistanceSq(dx, dy, ax, ay, bx, by),
  ]
  return Math.sqrt(Math.min(...candidates))
}

/** The page box in CSS px used to interpret normalized coordinates. */
export interface InkPageSizePx {
  width: number
  height: number
}

/**
 * Object eraser: return the ids of strokes on `page` whose rendered ink
 * touches the eraser path. `eraser` is the pointer path in normalized page
 * coordinates. The eraser radius is screen-fixed CSS px (callers use
 * `inkEraserRadiusPx(widthPx)` to pick a preset; the default is the thin
 * radius). Half the stroke's effective width comes from its page-relative
 * width at the current page CSS width, so the hit test matches the ink drawn
 * on screen at any zoom level.
 */
export function eraseInkIds(
  strokes: readonly InkStroke[],
  page: number,
  eraser: readonly InkPoint[],
  pageSize: InkPageSizePx,
  radiusPx: number = INK_ERASER_RADIUS_PX,
): string[] {
  const { width: pw, height: ph } = pageSize
  if (eraser.length === 0 || pw <= 0 || ph <= 0) return []
  const eraserPx = eraser.map((point) => ({ x: point.x * pw, y: point.y * ph }))
  let eraserMinX = Infinity
  let eraserMaxX = -Infinity
  let eraserMinY = Infinity
  let eraserMaxY = -Infinity
  for (const point of eraserPx) {
    eraserMinX = Math.min(eraserMinX, point.x)
    eraserMaxX = Math.max(eraserMaxX, point.x)
    eraserMinY = Math.min(eraserMinY, point.y)
    eraserMaxY = Math.max(eraserMaxY, point.y)
  }
  const hits: string[] = []
  for (const stroke of strokes) {
    if (stroke.page !== page) continue
    const points = stroke.points
    if (points.length === 0) continue
    const widthNorm = inkStrokeWidthNorm(stroke)
    // Quick rejection: geometry bbox padded by the largest possible half width.
    const reach = radiusPx + widthNorm * pw / 2
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const point of points) {
      const x = point.x * pw
      const y = point.y * ph
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    }
    if (maxX + reach < eraserMinX || minX - reach > eraserMaxX) continue
    if (maxY + reach < eraserMinY || minY - reach > eraserMaxY) continue

    let touched = false
    const lastIndex = Math.max(points.length - 1, 1)
    for (let i = 0; i < lastIndex && !touched; i += 1) {
      const from = points[Math.min(i, points.length - 1)] as InkPoint
      const to = points[Math.min(i + 1, points.length - 1)] as InkPoint
      const halfWidth = segmentWidthPx(widthNorm, from, to, pw) / 2
      const hitRadius = radiusPx + halfWidth
      const ax = from.x * pw
      const ay = from.y * ph
      const bx = to.x * pw
      const by = to.y * ph
      if (
        Math.max(ax, bx) + hitRadius < eraserMinX ||
        Math.min(ax, bx) - hitRadius > eraserMaxX ||
        Math.max(ay, by) + hitRadius < eraserMinY ||
        Math.min(ay, by) - hitRadius > eraserMaxY
      ) {
        continue
      }
      const lastEraserIndex = Math.max(eraserPx.length - 1, 1)
      for (let j = 0; j < lastEraserIndex; j += 1) {
        const e0 = eraserPx[Math.min(j, eraserPx.length - 1)] as InkPoint
        const e1 = eraserPx[Math.min(j + 1, eraserPx.length - 1)] as InkPoint
        if (segmentDistance(ax, ay, bx, by, e0.x, e0.y, e1.x, e1.y) <= hitRadius) {
          touched = true
          break
        }
      }
    }
    if (touched) hits.push(stroke.id)
  }
  return hits
}

/** Undo/redo snapshots for one paper's stroke list. */
export interface InkHistory {
  strokes: InkStroke[]
  /** Older snapshots, oldest first; the last entry is one undo away. */
  past: InkStroke[][]
  /** Undone snapshots, most recent first; the first entry is one redo away. */
  future: InkStroke[][]
}

export const INK_HISTORY_EMPTY: InkHistory = { strokes: [], past: [], future: [] }

/** A new operation (stroke added or eraser removed ink): clears redo. */
export function inkHistoryWithStrokes(current: InkHistory, next: InkStroke[]): InkHistory {
  if (next === current.strokes) return current
  const past = [...current.past, current.strokes]
  if (past.length > INK_HISTORY_LIMIT) past.splice(0, past.length - INK_HISTORY_LIMIT)
  return { strokes: next, past, future: [] }
}

/** Object eraser: drop every stroke whose id was hit (whole strokes). */
export function inkHistoryWithErase(current: InkHistory, ids: readonly string[]): InkHistory {
  if (ids.length === 0) return current
  const removed = new Set(ids)
  const next = current.strokes.filter(stroke => !removed.has(stroke.id))
  if (next.length === current.strokes.length) return current
  return inkHistoryWithStrokes(current, next)
}

/** Undo one operation; `undefined` when there is nothing to undo. */
export function inkHistoryUndo(current: InkHistory): InkHistory | undefined {
  const previous = current.past[current.past.length - 1]
  if (previous === undefined) return undefined
  return {
    strokes: previous,
    past: current.past.slice(0, -1),
    future: [current.strokes, ...current.future].slice(0, INK_HISTORY_LIMIT),
  }
}

/** Redo one undone operation; `undefined` when there is nothing to redo. */
export function inkHistoryRedo(current: InkHistory): InkHistory | undefined {
  const next = current.future[0]
  if (next === undefined) return undefined
  return {
    strokes: next,
    past: [...current.past, current.strokes].slice(-INK_HISTORY_LIMIT),
    future: current.future.slice(1),
  }
}

export type InkSaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error'

export interface InkSaveState {
  status: InkSaveStatus
  error: string
}

export interface InkSaveQueueOptions {
  /** Persist one full snapshot for the queue's paper ref. */
  save: (strokes: InkStroke[]) => Promise<void>
  delayMs?: number
  onChange?: (state: InkSaveState) => void
}

/**
 * Debounced, serialized autosave for one paper's ink document.
 *
 * - `schedule` records the newest whole-document snapshot (it is not a diff).
 * - Only one request is in flight; changes arriving meanwhile collapse into
 *   the latest snapshot and are sent after the current request settles.
 * - A failed snapshot stays dirty (status `error`) until `retry`, `flush`, or
 *   a newer `schedule` call. Nothing retries in a tight loop.
 */
export class InkSaveQueue {
  private readonly save: (strokes: InkStroke[]) => Promise<void>
  private readonly delayMs: number
  private readonly onChange: ((state: InkSaveState) => void) | undefined
  private latest: InkStroke[] | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private running: Promise<void> | undefined
  private failed = false
  private state: InkSaveState = { status: 'idle', error: '' }

  constructor(options: InkSaveQueueOptions) {
    this.save = options.save
    this.delayMs = options.delayMs ?? INK_SAVE_DEBOUNCE_MS
    this.onChange = options.onChange
  }

  get status(): InkSaveState {
    return this.state
  }

  /** Record a new whole-document snapshot and restart the debounce timer. */
  schedule(strokes: InkStroke[]): void {
    this.latest = strokes
    this.failed = false
    this.clearTimer()
    this.set({ status: 'pending', error: '' })
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.pump()
    }, this.delayMs)
  }

  /** Immediately retry the newest dirty snapshot after a failure. */
  retry(): Promise<void> {
    this.failed = false
    this.clearTimer()
    return this.pump()
  }

  /** Send any pending snapshot now (paper switch / unmount); never rejects. */
  flush(): Promise<void> {
    this.clearTimer()
    return this.pump()
  }

  private clearTimer(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
  }

  private set(state: InkSaveState): void {
    if (this.state.status === state.status && this.state.error === state.error) return
    this.state = state
    this.onChange?.(state)
  }

  private pump(): Promise<void> {
    if (this.running !== undefined) return this.running
    if (this.latest === undefined) return Promise.resolve()
    const run = (async (): Promise<void> => {
      while (this.latest !== undefined) {
        const snapshot = this.latest
        this.latest = undefined
        this.set({ status: 'saving', error: '' })
        try {
          await this.save(snapshot)
        } catch (error) {
          if (this.latest === undefined) this.latest = snapshot
          this.failed = true
          const message = error instanceof Error ? error.message : String(error ?? '')
          this.set({ status: 'error', error: message })
          return
        }
        this.failed = false
        this.set({ status: 'saved', error: '' })
      }
    })()
    this.running = run.finally(() => {
      this.running = undefined
      if (this.latest !== undefined && !this.failed && this.timer === undefined) void this.pump()
    })
    return this.running
  }
}
