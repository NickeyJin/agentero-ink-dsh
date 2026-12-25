import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { cn } from './cn'
import {
  INK_MIN_POINT_DISTANCE,
  clampWidth,
  eraseInkIds,
  inkEraserRadiusPx,
  inkWidthNormFromPx,
  newInkStrokeId,
  normalizeInkPoint,
  shouldAppendInkPoint,
  type InkPoint,
  type InkStroke,
  type InkTool,
} from './ink-core'
import {
  appendedInkStart,
  drawInkDot,
  drawInkSegment,
  drawInkStroke,
  sameInkStrokeList,
} from './ink-draw'

type PdfT = PropsLocale<'agentero.pdf'>['t']

/**
 * Transient eraser feedback painted above the committed strokes: the strokes
 * the object eraser will drop on release are dimmed, and the eraser path is
 * traced so the user can see where the tool has been.
 */
interface InkOverlay {
  fadingIds: readonly string[]
  path: readonly InkPoint[]
}

/** Committed strokes the visible canvas currently contains (by reference). */
interface InkPaintedState {
  strokes: readonly InkStroke[]
  page: number
  cssW: number
  cssH: number
  dpr: number
  pixelW: number
  pixelH: number
}

export interface InkLayerProps {
  /** 1-based page number. */
  page: number
  /** Page box in CSS px. */
  cssW: number
  cssH: number
  /** Committed strokes for this page only. */
  strokes: readonly InkStroke[]
  /** True while handwriting mode is on: the layer captures pointer input. */
  active: boolean
  /** Drawing is disabled until the paper's ink document has loaded. */
  enabled: boolean
  tool: InkTool
  /** #rrggbb */
  color: string
  /**
   * Width preset in CSS px at 100% pressure in the current viewport. It also
   * selects the object eraser's radius while the eraser tool is active.
   */
  width: number
  onStroke: (stroke: InkStroke) => void
  /** Object eraser: ids of committed strokes the eraser path touched. */
  onErase: (ids: readonly string[]) => void
  t: PdfT
}

type InkGesture =
  | { kind: 'pen'; pointerId: number; stroke: InkStroke }
  | { kind: 'eraser'; pointerId: number; points: InkPoint[] }

function devicePixelRatio(): number {
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1
}

/**
 * Per-page handwriting layer.
 *
 * A high-DPR canvas sized to the page box draws the page's committed strokes
 * as a pointer-transparent read-only overlay. While handwriting mode is on it
 * becomes the top-most interactive layer: pointer events are captured on the
 * canvas itself, the browser pointer is captured per stroke, coalesced samples
 * are appended, and the active pen stroke is painted incrementally so pages
 * with thousands of segments are not fully repainted on every move.
 *
 * A new stroke has a brand-new id/points array and is handed to `onStroke`
 * only on pointerup, so committed strokes remain immutable snapshots.
 */
export function InkLayer({
  page,
  cssW,
  cssH,
  strokes,
  active,
  enabled,
  tool,
  color,
  width,
  onStroke,
  onErase,
  t,
}: InkLayerProps): ReactNode {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const strokesRef = useRef(strokes)
  const sizeRef = useRef({ cssW, cssH })
  const propsRef = useRef({ page, active, enabled, tool, color, width, onStroke, onErase })
  const gestureRef = useRef<InkGesture | null>(null)
  const overlayRef = useRef<InkOverlay | undefined>(undefined)
  const paintedRef = useRef<InkPaintedState | null>(null)
  /** Stroke already drawn live by the pointer gesture; its edges must not be blended twice. */
  const justPaintedRef = useRef<InkStroke | null>(null)

  strokesRef.current = strokes
  sizeRef.current = { cssW, cssH }
  propsRef.current = { page, active, enabled, tool, color, width, onStroke, onErase }

  /** Resize the backing store to the current CSS box × DPR and repaint. */
  const redraw = useCallback((): void => {
    const canvas = canvasRef.current
    if (canvas === null) return
    const cssW = canvas.clientWidth > 0 ? canvas.clientWidth : sizeRef.current.cssW
    const cssH = canvas.clientHeight > 0 ? canvas.clientHeight : sizeRef.current.cssH
    if (cssW <= 0 || cssH <= 0) return
    // Everything painted by the live gesture is about to be discarded and
    // rebuilt from committed strokes, so the pending stroke is no longer on
    // the canvas.
    justPaintedRef.current = null
    const dpr = devicePixelRatio()
    const pixelW = Math.max(1, Math.round(cssW * dpr))
    const pixelH = Math.max(1, Math.round(cssH * dpr))
    if (canvas.width !== pixelW) canvas.width = pixelW
    if (canvas.height !== pixelH) canvas.height = pixelH
    const ctx = canvas.getContext('2d')
    if (ctx === null) return
    const strokes = strokesRef.current
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    // Only the DPR scale is applied here; stroke widths are resolved as a
    // fraction of cssW, so they scale together with the page and coordinates.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    for (const stroke of strokes) drawInkStroke(ctx, stroke, cssW, cssH)
    const overlay = overlayRef.current
    if (overlay === undefined) {
      paintedRef.current = { strokes, page: propsRef.current.page, cssW, cssH, dpr, pixelW, pixelH }
      return
    }
    // The canvas now also contains transient eraser feedback, so it is not a
    // pure committed snapshot until the next full repaint after the gesture.
    paintedRef.current = null
    if (overlay.fadingIds.length > 0) {
      // Object eraser feedback: strokes that will go away on release fade.
      const fading = new Set(overlay.fadingIds)
      ctx.globalAlpha = 0.22
      for (const stroke of strokesRef.current) {
        if (fading.has(stroke.id)) drawInkStroke(ctx, stroke, cssW, cssH)
      }
      ctx.globalAlpha = 1
    }
    if (overlay.path.length > 0) {
      const eraserRadius = inkEraserRadiusPx(propsRef.current.width)
      ctx.save()
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.6)'
      ctx.lineWidth = 1.5
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.setLineDash([5, 4])
      ctx.beginPath()
      for (let i = 0; i < overlay.path.length; i += 1) {
        const point = overlay.path[i] as InkPoint
        if (i === 0) ctx.moveTo(point.x * cssW, point.y * cssH)
        else ctx.lineTo(point.x * cssW, point.y * cssH)
      }
      if (overlay.path.length === 1) {
        const point = overlay.path[0] as InkPoint
        ctx.lineTo(point.x * cssW + 0.01, point.y * cssH + 0.01)
      }
      const tip = overlay.path[overlay.path.length - 1] as InkPoint
      ctx.moveTo(tip.x * cssW + eraserRadius, tip.y * cssH)
      ctx.arc(tip.x * cssW, tip.y * cssH, eraserRadius, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
    }
  }, [])

  /** Drop the in-progress gesture; with `repaint`, erased ink comes back too. */
  const cancelGesture = useCallback(
    (repaint: boolean): void => {
      const gesture = gestureRef.current
      gestureRef.current = null
      overlayRef.current = undefined
      if (gesture === null) return
      const canvas = canvasRef.current
      if (canvas !== null) {
        try {
          if (canvas.hasPointerCapture(gesture.pointerId)) canvas.releasePointerCapture(gesture.pointerId)
        } catch {
          // Capture may already be gone (pointercancel); nothing else to release.
        }
      }
      if (repaint) redraw()
    },
    [redraw],
  )

  // Committed strokes / page box changes. Re-rendering a parent often hands us
  // a freshly filtered array with the same immutable strokes: leave the canvas
  // untouched. A normal pen lift only appends a stroke, so paint just that
  // suffix in place instead of replaying the whole page. Erase, undo, redo,
  // resize and DPR changes still take the full-repaint path below.
  useEffect(() => {
    const previous = paintedRef.current
    const canvas = canvasRef.current
    if (canvas !== null && previous !== null && gestureRef.current === null && overlayRef.current === undefined) {
      // `redraw` uses the integer layout box (`clientWidth` / `clientHeight`),
      // which can differ by a subpixel from the fractional CSS props. Compare
      // against the same box so a normal append is not mistaken for a resize.
      const currentCssW = canvas.clientWidth > 0 ? canvas.clientWidth : cssW
      const currentCssH = canvas.clientHeight > 0 ? canvas.clientHeight : cssH
      const dpr = devicePixelRatio()
      const pixelW = Math.max(1, Math.round(currentCssW * dpr))
      const pixelH = Math.max(1, Math.round(currentCssH * dpr))
      const sameSize =
        previous.page === page &&
        previous.cssW === currentCssW &&
        previous.cssH === currentCssH &&
        previous.dpr === dpr &&
        previous.pixelW === pixelW &&
        previous.pixelH === pixelH &&
        canvas.width === pixelW &&
        canvas.height === pixelH
      if (sameSize) {
        if (sameInkStrokeList(previous.strokes, strokes)) {
          previous.strokes = strokes
          return
        }
        const appendStart = appendedInkStart(previous.strokes, strokes)
        if (appendStart >= 0) {
          const justPainted = justPaintedRef.current
          // A normal pen lift painted the new stroke live (including its final
          // segment). Skip it here; replaying it would double-blend its
          // anti-aliased edges. Other appended strokes (redo, external
          // updates) still take the incremental path.
          const drawStart = justPainted !== null && strokes[appendStart] === justPainted
            ? appendStart + 1
            : appendStart
          justPaintedRef.current = null
          const ctx = canvas.getContext('2d')
          if (ctx !== null) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
            for (let i = drawStart; i < strokes.length; i += 1) {
              drawInkStroke(ctx, strokes[i] as InkStroke, currentCssW, currentCssH)
            }
            previous.strokes = strokes
            return
          }
        }
      }
    }
    redraw()
  }, [redraw, strokes, cssW, cssH, page, width])

  // Layout or zoom changed: a captured stroke's geometry is stale, end it.
  const sizeKey = `${cssW}x${cssH}`
  const lastSizeRef = useRef(sizeKey)
  useEffect(() => {
    if (lastSizeRef.current === sizeKey) return
    lastSizeRef.current = sizeKey
    cancelGesture(true)
  }, [sizeKey, cancelGesture])

  // Leaving handwriting mode or losing the loaded document ends any gesture.
  useEffect(() => {
    if (!active || !enabled) cancelGesture(true)
  }, [active, enabled, cancelGesture])

  // Keep the backing store aligned with CSS size changes (zoom, panel resize).
  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => {
      redraw()
    })
    observer.observe(canvas)
    return () => {
      observer.disconnect()
    }
  }, [redraw])

  // DPR can change without a CSS resize (moving between displays); resize
  // events are the portable signal available for that.
  useEffect(() => {
    const onResize = (): void => {
      redraw()
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
    }
  }, [redraw])

  // Native pointer listeners: the canvas is the only target while ink mode is
  // on, and stopping propagation keeps EmbedPDF's page/selection layers out.
  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null) return undefined

    const canvasSize = (): { w: number, h: number } => ({
      w: canvas.clientWidth > 0 ? canvas.clientWidth : sizeRef.current.cssW,
      h: canvas.clientHeight > 0 ? canvas.clientHeight : sizeRef.current.cssH,
    })

    const pointFrom = (event: PointerEvent): InkPoint => {
      const box = canvas.getBoundingClientRect()
      return normalizeInkPoint(event.clientX, event.clientY, event.pressure, {
        left: box.left,
        top: box.top,
        width: box.width,
        height: box.height,
      })
    }

    const eraserHits = (points: readonly InkPoint[]): string[] => {
      const { w, h } = canvasSize()
      return eraseInkIds(
        strokesRef.current,
        propsRef.current.page,
        points,
        { width: w, height: h },
        inkEraserRadiusPx(propsRef.current.width),
      )
    }

    const withContext = (paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): void => {
      const ctx = canvas.getContext('2d')
      const { w, h } = canvasSize()
      if (ctx === null || w <= 0 || h <= 0) return
      const dpr = devicePixelRatio()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      paint(ctx, w, h)
    }

    const finish = (event: PointerEvent, commit: boolean): void => {
      const gesture = gestureRef.current
      if (gesture === null || event.pointerId !== gesture.pointerId) return
      event.preventDefault()
      event.stopPropagation()
      gestureRef.current = null
      try {
        if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
      } catch {
        // Capture already released by the browser.
      }
      const props = propsRef.current
      if (gesture.kind === 'eraser') {
        overlayRef.current = undefined
        if (!commit) {
          redraw()
          return
        }
        const ids = eraserHits(gesture.points)
        if (ids.length > 0) props.onErase(ids)
        redraw()
        return
      }
      const stroke = gesture.stroke
      if (!commit) {
        redraw()
        return
      }
      // Include the release position when it is far enough from the last sample.
      const point = pointFrom(event)
      const last = stroke.points[stroke.points.length - 1]
      if (last !== undefined && shouldAppendInkPoint(last, point)) {
        // A pen lifting off reports pressure 0; keep the last real pressure
        // instead of letting the fallback 0.5 dent the final segment's width.
        if (event.pressure <= 0) point.p = last.p
        stroke.points.push(point)
        withContext((ctx, w, h) => {
          drawInkSegment(ctx, stroke, last, point, w, h)
        })
      }
      justPaintedRef.current = stroke
      props.onStroke(stroke)
    }

    const onPointerDown = (event: PointerEvent): void => {
      const props = propsRef.current
      if (!props.active || !props.enabled) return
      if (gestureRef.current !== null) return
      justPaintedRef.current = null
      // Pen and mouse only; touch is ignored so a palm never draws.
      if (event.pointerType !== 'pen' && event.pointerType !== 'mouse') return
      const barrelEraser = (event.buttons & 32) !== 0
      if (event.button !== 0 && !barrelEraser) return
      event.preventDefault()
      event.stopPropagation()
      try {
        canvas.setPointerCapture(event.pointerId)
      } catch {
        // Pointer capture is best-effort; drawing still works inside the page.
      }
      const point = pointFrom(event)
      const mode: InkTool = barrelEraser ? 'eraser' : props.tool
      if (mode === 'eraser') {
        const points = [point]
        gestureRef.current = { kind: 'eraser', pointerId: event.pointerId, points }
        overlayRef.current = { fadingIds: eraserHits(points), path: points }
        redraw()
        return
      }
      const stroke: InkStroke = {
        id: newInkStrokeId(),
        page: props.page,
        color: props.color,
        width: clampWidth(props.width),
        widthNorm: inkWidthNormFromPx(props.width, canvasSize().w),
        points: [point],
      }
      gestureRef.current = { kind: 'pen', pointerId: event.pointerId, stroke }
      withContext((ctx, w, h) => {
        drawInkDot(ctx, stroke, point, w, h)
      })
    }

    const onPointerMove = (event: PointerEvent): void => {
      const gesture = gestureRef.current
      if (gesture === null || event.pointerId !== gesture.pointerId) return
      event.preventDefault()
      event.stopPropagation()
      const coalesced = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : []
      const samples: readonly PointerEvent[] = coalesced.length > 0 ? coalesced : [event]
      if (gesture.kind === 'eraser') {
        const points = gesture.points
        let changed = false
        for (const sample of samples) {
          const point = pointFrom(sample)
          const last = points[points.length - 1]
          if (last !== undefined && Math.hypot(point.x - last.x, point.y - last.y) < INK_MIN_POINT_DISTANCE) continue
          points.push(point)
          changed = true
        }
        if (changed) {
          // Whole-stroke feedback: dim every stroke the path touches so far.
          overlayRef.current = { fadingIds: eraserHits(points), path: points }
          redraw()
        }
        return
      }
      const stroke = gesture.stroke
      const points = stroke.points
      for (const sample of samples) {
        const point = pointFrom(sample)
        const last = points[points.length - 1]
        if (last === undefined || !shouldAppendInkPoint(last, point)) continue
        points.push(point)
        withContext((ctx, w, h) => {
          drawInkSegment(ctx, stroke, last, point, w, h)
        })
      }
    }

    const onPointerUp = (event: PointerEvent): void => {
      finish(event, true)
    }
    const onPointerCancel = (event: PointerEvent): void => {
      finish(event, false)
    }

    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('pointercancel', onPointerCancel)
    canvas.addEventListener('lostpointercapture', onPointerCancel)
    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerCancel)
      canvas.removeEventListener('lostpointercapture', onPointerCancel)
      cancelGesture(false)
    }
  }, [cancelGesture, redraw])

  return (
    <canvas
      ref={canvasRef}
      data-ink-layer={page}
      role="img"
      aria-label={t('inkCanvas')}
      className={cn(
        'absolute inset-0 h-full w-full',
        active
          ? 'pointer-events-auto z-[10] touch-none select-none'
          : 'pointer-events-none z-[5]',
      )}
      style={{ cursor: active ? (tool === 'eraser' ? 'cell' : 'crosshair') : undefined }}
    />
  )
}
