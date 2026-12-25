/**
 * Export one paper PDF with its highlights and ink as a "scanned" copy.
 *
 * Pipeline (every call starts again from the original bytes on disk; the
 * original PDF and every vault file are only read):
 *
 * 1. Load the original PDF with pdf-lib and draw the current annotations on
 *    top of the original page content, then save that intermediate PDF.
 *    - Highlights: `readMarks` entries with `kind === 'highlight'`. `pt` rects
 *      are page points, `norm` rects are 0..1 of the displayed page. Both are
 *      top-left origin; they are converted to pdf-lib's bottom-left user
 *      space and painted with the desktop palette at 0.4 opacity. Other mark
 *      kinds (ask / translate / visual / ...) are not exported.
 *    - Ink: every stroke on its page. Normalized coordinates are scaled to
 *      the displayed page, and the stored page-relative width is converted
 *      with `effectiveWidthPt = widthNorm * displayW * (0.35 + 0.65 * p)`
 *      where `p` is the average pressure of the segment's two endpoints.
 *      This is the same fraction-of-page-width rule the viewer uses, so ink
 *      has the same thickness relative to the page (and the same thickness
 *      when the exported PDF is viewed at the DSH zoom it was drawn at).
 *      Segments use round line caps so adjacent segments meet without visible
 *      gaps; a single point becomes a round dot of radius `thickness / 2`.
 *    - Rotated pages (`/Rotate` 90/180/270): `pt` highlights are already in
 *      unrotated user space and are drawn as such. Normalized coordinates (ink
 *      and `norm` highlight anchors) are relative to the displayed page area,
 *      which is rotated by /Rotate, so they are mapped back into user space
 *      before drawing.
 *    - Out-of-range pages, empty rects and non-finite points are skipped.
 * 2. PDFium rasterizes every page of that intermediate PDF at 300 DPI
 *    (see `raster-pdf.ts`). Pages are lossless PNG by default; photo /
 *    rich-image dominated pages may use a high-quality JPEG instead when it
 *    is clearly smaller (≤ 70% of the PNG size), signalled per page by
 *    `RenderedPage.format`.
 * 3. A brand-new PDF is assembled: one page per rasterized page, sized like
 *    the displayed original page, with its image drawn across the whole page.
 *    The result has no text layer (exactly like a scan) and looks identical
 *    in every reader and on paper.
 * 4. The file is written into the output directory (default:
 *    `<home>/Downloads`) under `<name>-annotated.pdf`. Existing files are
 *    never overwritten: duplicates become `<name>-annotated (2).pdf`,
 *    `<name>-annotated (3).pdf`, ... (exclusive create per attempt).
 */

import { mkdir, open, readFile, unlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import * as path from 'node:path'
import type { FileHandle } from 'node:fs/promises'
import type { PDFDocument as PDFDocumentType, PDFPage as PDFPageType } from 'pdf-lib'
import { INK_LIMITS, INK_LEGACY_PAGE_WIDTH_CSS, readInk, type InkStroke } from './ink-store.js'
import { PALETTE, readMarks, type MarkItem } from './marks-store.js'
import { locateVaultPdf } from './pdf-file.js'
import { rasterizePdfPages, type RenderedPage } from './raster-pdf.js'

const require = createRequire(import.meta.url)

/**
 * Load pdf-lib through Node's CommonJS loader instead of the DSH module loader.
 * pdf-lib's barrel modules rely on live CommonJS exports during initialization;
 * loading them through DSH can expose a partial utils module and fail activation.
 */
function loadPdfLib(): typeof import('pdf-lib') {
  return require('pdf-lib') as typeof import('pdf-lib')
}

type PdfLib = ReturnType<typeof loadPdfLib>

export interface ExportPdfSuccess {
  ok: true
  /** Absolute path of the written PDF. */
  path: string
  /** File name inside the output directory. */
  filename: string
  /** Number of pages in the exported PDF. */
  pages: number
  /** Size of the written file in bytes. */
  bytes: number
}

export interface ExportPdfFailure {
  ok: false
  status: number
  error: string
}

export type ExportPdfResult = ExportPdfSuccess | ExportPdfFailure

/** Same opacity the desktop palette paints highlights with. */
const HIGHLIGHT_OPACITY = 0.4
const MIN_PRESSURE_FACTOR = 0.35
const PRESSURE_RANGE = 0.65
const DEFAULT_HIGHLIGHT = PALETTE.yellow ?? '#fcd34d'
const DEFAULT_INK = '#000000'

interface Rgb {
  r: number
  g: number
  b: number
}

/** Parse `#rrggbb`; anything else is `undefined`. */
export function hexRgb(value: string): Rgb | undefined {
  const match = /^#([0-9a-fA-F]{6})$/.exec(value)
  if (match === null) return undefined
  const parsed = Number.parseInt(match[1] ?? '', 16)
  if (!Number.isFinite(parsed)) return undefined
  return {
    r: ((parsed >> 16) & 0xff) / 255,
    g: ((parsed >> 8) & 0xff) / 255,
    b: (parsed & 0xff) / 255,
  }
}

/**
 * Effective stroke width in PDF points for one segment.
 * `widthNorm` is the stored fraction of the displayed page width,
 * `pressure` the segment's average endpoint pressure (0..1), and
 * `pageWidthPt` the displayed page width in PDF points. Pressure 0 / missing
 * falls back to 0.5, matching the client's pointer-pressure normalization.
 */
export function effectiveWidthPt(widthNorm: number, pressure: number, pageWidthPt: number): number {
  if (!Number.isFinite(widthNorm) || widthNorm <= 0) return 0
  if (!Number.isFinite(pageWidthPt) || pageWidthPt <= 0) return 0
  const normalized = Math.min(INK_LIMITS.maxWidthNorm, Math.max(INK_LIMITS.minWidthNorm, widthNorm))
  const p = typeof pressure === 'number' && Number.isFinite(pressure) && pressure > 0 ? Math.min(1, pressure) : 0.5
  return normalized * pageWidthPt * (MIN_PRESSURE_FACTOR + PRESSURE_RANGE * p)
}

interface PageFrame {
  page: PDFPageType
  /** Normalized clockwise rotation: 0, 90, 180 or 270. */
  rotation: number
  /** Unrotated user-space page size. */
  userW: number
  userH: number
  /** Displayed page size (width/height swapped for 90/270). */
  displayW: number
  displayH: number
}

function pageFrame(page: PDFPageType): PageFrame {
  const { width, height } = page.getSize()
  const raw = Math.round(page.getRotation().angle)
  const rotation = ((raw % 360) + 360) % 360
  const safe = rotation === 90 || rotation === 180 || rotation === 270 ? rotation : 0
  const sideways = safe === 90 || safe === 270
  return {
    page,
    rotation: safe,
    userW: width,
    userH: height,
    displayW: sideways ? height : width,
    displayH: sideways ? width : height,
  }
}

/**
 * Display coordinates (x from the left, y from the top of the rotated view)
 * to pdf-lib user space (x from the left, y from the bottom, unrotated).
 */
function displayToUser(frame: PageFrame, dx: number, dy: number): { x: number, y: number } {
  switch (frame.rotation) {
    case 90:
      return { x: dy, y: dx }
    case 180:
      return { x: frame.userW - dx, y: dy }
    case 270:
      return { x: frame.userW - dy, y: frame.userH - dx }
    default:
      return { x: dx, y: frame.userH - dy }
  }
}

function highlightHex(mark: MarkItem): string {
  if (mark.color === undefined) return DEFAULT_HIGHLIGHT
  // Stored highlights carry a palette key; accept a raw hex color as well.
  return PALETTE[mark.color] ?? (hexRgb(mark.color) !== undefined ? mark.color : DEFAULT_HIGHLIGHT)
}

function drawHighlights(frame: PageFrame, marks: readonly MarkItem[], lib: PdfLib): void {
  const { page, displayW, displayH } = frame
  for (const mark of marks) {
    const parsed = hexRgb(highlightHex(mark)) ?? hexRgb(DEFAULT_HIGHLIGHT) ?? { r: 1, g: 0.827, b: 0.302 }
    const color = lib.rgb(parsed.r, parsed.g, parsed.b)
    const norm = mark.space === 'norm'
    const rects = Array.isArray(mark.rects) ? mark.rects : []
    for (const rect of rects) {
      if (rect === null || typeof rect !== 'object') continue
      const { x, y, w, h } = rect
      if (![x, y, w, h].every(value => typeof value === 'number' && Number.isFinite(value))) continue
      if (!(w > 0) || !(h > 0)) continue
      let rectX: number
      let rectY: number
      let rectW: number
      let rectH: number
      if (norm) {
        // Normalized anchors are relative to the displayed page area (the
        // rotated view when /Rotate is set), like the viewer's CSS overlays.
        const rawLeft = x * displayW
        const rawTop = y * displayH
        const rawRight = rawLeft + w * displayW
        const rawBottom = rawTop + h * displayH
        // Clip to the visible page so a stray rect cannot paint off-page.
        const left = Math.max(0, rawLeft)
        const right = Math.min(displayW, rawRight)
        const top = Math.max(0, rawTop)
        const bottom = Math.min(displayH, rawBottom)
        if (!(right > left) || !(bottom > top)) continue
        const a = displayToUser(frame, left, top)
        const b = displayToUser(frame, right, bottom)
        rectX = Math.min(a.x, b.x)
        rectY = Math.min(a.y, b.y)
        rectW = Math.abs(a.x - b.x)
        rectH = Math.abs(a.y - b.y)
      } else {
        // Page points: top-left origin of the unrotated page in user space.
        const left = Math.max(0, x)
        const top = Math.max(0, y)
        const right = Math.min(frame.userW, x + w)
        const bottom = Math.min(frame.userH, y + h)
        if (!(right > left) || !(bottom > top)) continue
        rectX = left
        rectY = frame.userH - bottom
        rectW = right - left
        rectH = bottom - top
      }
      if (!(rectW > 0) || !(rectH > 0)) continue
      page.drawRectangle({
        x: rectX,
        y: rectY,
        width: rectW,
        height: rectH,
        color,
        opacity: HIGHLIGHT_OPACITY,
      })
    }
  }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function drawInk(frame: PageFrame, strokes: readonly InkStroke[], lib: PdfLib): void {
  const { page, displayW, displayH } = frame
  for (const stroke of strokes) {
    const widthNorm = typeof stroke.widthNorm === 'number' && Number.isFinite(stroke.widthNorm) && stroke.widthNorm > 0
      ? stroke.widthNorm
      : (typeof stroke.width === 'number' && Number.isFinite(stroke.width) && stroke.width > 0
          ? stroke.width / INK_LEGACY_PAGE_WIDTH_CSS
          : Number.NaN)
    if (!Number.isFinite(widthNorm) || widthNorm <= 0) continue
    if (!Array.isArray(stroke.points)) continue
    const parsed = typeof stroke.color === 'string' ? hexRgb(stroke.color) : undefined
    const rgb = parsed ?? hexRgb(DEFAULT_INK) ?? { r: 0, g: 0, b: 0 }
    const color = lib.rgb(rgb.r, rgb.g, rgb.b)
    const points: Array<{ x: number, y: number, p: number }> = []
    for (const point of stroke.points) {
      if (point === null || typeof point !== 'object') continue
      const { x, y } = point
      if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) continue
      const rawPressure = typeof point.p === 'number' && Number.isFinite(point.p) ? clamp01(point.p) : 0.5
      // Mirror the client: pressure 0 means the device reported none -> 0.5.
      const pressure = rawPressure > 0 ? rawPressure : 0.5
      const user = displayToUser(frame, clamp01(x) * displayW, clamp01(y) * displayH)
      points.push({ x: user.x, y: user.y, p: pressure })
    }
    if (points.length === 0) continue
    if (points.length === 1) {
      // A single tap is a round dot of the stroke's full diameter
      // (radius = thickness / 2).
      const dot = points[0] as { x: number, y: number, p: number }
      const thickness = effectiveWidthPt(widthNorm, dot.p, displayW)
      if (!(thickness > 0) || !Number.isFinite(thickness)) continue
      page.drawCircle({
        x: dot.x,
        y: dot.y,
        size: thickness / 2,
        color,
        opacity: 1,
      })
      continue
    }
    for (let index = 1; index < points.length; index += 1) {
      const from = points[index - 1] as { x: number, y: number, p: number }
      const to = points[index] as { x: number, y: number, p: number }
      const pressure = (from.p + to.p) / 2
      const thickness = effectiveWidthPt(widthNorm, pressure, displayW)
      if (!(thickness > 0) || !Number.isFinite(thickness)) continue
      page.drawLine({
        start: { x: from.x, y: from.y },
        end: { x: to.x, y: to.y },
        thickness,
        color,
        opacity: 1,
        lineCap: lib.LineCapStyle.Round,
      })
    }
  }
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message !== '' ? error.message : fallback
}

/** Default export directory: `<home>/Downloads`. */
export function defaultExportDir(): string {
  return path.join(homedir(), 'Downloads')
}

/**
 * `<original name>-annotated.pdf` for the first attempt, then
 * `<original name>-annotated (2).pdf`, `<original name>-annotated (3).pdf`, ...
 * (extension replaced, not appended).
 */
export function annotatedPdfName(originalName: string, attempt: number = 1): string {
  const base = originalName.replace(/\.pdf$/i, '')
  return attempt <= 1 ? `${base}-annotated.pdf` : `${base}-annotated (${attempt}).pdf`
}

/**
 * Export one paper as an annotated "scanned" PDF: original pages + current
 * highlights + current ink, rasterized page by page and assembled into a new
 * PDF that is written into `outputDir` (default `<home>/Downloads`). Nothing
 * in the vault is modified and an existing file is never overwritten.
 */
export async function exportAnnotatedPdf(vault: string, ref: string, outputDir?: string): Promise<ExportPdfResult> {
  const located = await locateVaultPdf(vault, ref)
  if (located.status !== 200) return { ok: false, status: located.status, error: located.error }
  let original: Buffer
  try {
    original = await readFile(located.realPath)
  } catch {
    return { ok: false, status: 404, error: 'not found' }
  }
  const [marksResult, inkResult] = await Promise.all([readMarks(vault, ref), readInk(vault, ref)])
  const marks = marksResult.ok ? marksResult.marks : []
  const strokes = inkResult.ok ? inkResult.strokes : []

  let lib: PdfLib
  let doc: PDFDocumentType
  try {
    lib = loadPdfLib()
    doc = await lib.PDFDocument.load(original, { updateMetadata: false })
  } catch (error) {
    return { ok: false, status: 400, error: `could not read pdf: ${errorMessage(error, 'could not parse pdf')}` }
  }

  const frames = doc.getPages().map(pageFrame)
  const pageCount = frames.length

  const highlightsByPage = new Map<number, MarkItem[]>()
  for (const mark of marks) {
    if (mark.kind !== 'highlight') continue
    if (!Number.isSafeInteger(mark.page) || mark.page < 1 || mark.page > pageCount) continue
    const list = highlightsByPage.get(mark.page)
    if (list === undefined) highlightsByPage.set(mark.page, [mark])
    else list.push(mark)
  }
  const inkByPage = new Map<number, InkStroke[]>()
  for (const stroke of strokes) {
    if (!Number.isSafeInteger(stroke.page) || stroke.page < 1 || stroke.page > pageCount) continue
    const list = inkByPage.get(stroke.page)
    if (list === undefined) inkByPage.set(stroke.page, [stroke])
    else list.push(stroke)
  }

  // 1. Original pages + annotations -> intermediate vector PDF.
  let intermediate: Uint8Array
  try {
    for (let index = 0; index < pageCount; index += 1) {
      const frame = frames[index] as PageFrame
      const pageNo = index + 1
      const pageMarks = highlightsByPage.get(pageNo)
      if (pageMarks !== undefined) drawHighlights(frame, pageMarks, lib)
      const pageStrokes = inkByPage.get(pageNo)
      if (pageStrokes !== undefined) drawInk(frame, pageStrokes, lib)
    }
    intermediate = await doc.save()
  } catch (error) {
    return { ok: false, status: 500, error: `could not prepare annotations: ${errorMessage(error, 'pdf-lib failed')}` }
  }

  // 2. Rasterize every page ("scanned page" images).
  let rendered: RenderedPage[]
  try {
    rendered = await rasterizePdfPages(intermediate)
  } catch (error) {
    return { ok: false, status: 500, error: `could not render pages: ${errorMessage(error, 'pdfium failed')}` }
  }
  if (rendered.length !== pageCount) {
    return { ok: false, status: 500, error: 'could not render pages: page count mismatch' }
  }

  // 3. Assemble a new PDF with one full-page image per original page.
  let output: Uint8Array
  try {
    const out = await lib.PDFDocument.create()
    for (let index = 0; index < rendered.length; index += 1) {
      const raster = rendered[index] as RenderedPage
      const frame = frames[index] as PageFrame
      // `png` holds the bytes actually chosen by the rasterizer; `format`
      // (absent on legacy pages) says whether they are PNG or JPEG.
      const image = raster.format === 'jpeg' ? await out.embedJpg(raster.png) : await out.embedPng(raster.png)
      const page = out.addPage([frame.displayW, frame.displayH])
      page.drawImage(image, { x: 0, y: 0, width: frame.displayW, height: frame.displayH })
    }
    output = await out.save()
  } catch (error) {
    return { ok: false, status: 500, error: `could not assemble pdf: ${errorMessage(error, 'pdf-lib failed')}` }
  }

  // 4. Write into the output directory without ever overwriting a file.
  const directory = path.resolve(outputDir ?? defaultExportDir())
  try {
    await mkdir(directory, { recursive: true })
  } catch (error) {
    return { ok: false, status: 500, error: `could not write export: ${errorMessage(error, 'cannot create output directory')}` }
  }
  const sourceName = path.basename(located.realPath)
  for (let attempt = 1; attempt <= 10000; attempt += 1) {
    const filename = annotatedPdfName(sourceName, attempt)
    const target = path.join(directory, filename)
    let handle: FileHandle
    try {
      // 'wx' fails with EEXIST instead of clobbering an existing file.
      handle = await open(target, 'wx')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
      return { ok: false, status: 500, error: `could not write export: ${errorMessage(error, 'cannot create file')}` }
    }
    try {
      await handle.writeFile(output)
      await handle.close()
    } catch (error) {
      try { await handle.close() } catch { /* already closed */ }
      try { await unlink(target) } catch { /* best-effort cleanup of the partial file */ }
      return { ok: false, status: 500, error: `could not write export: ${errorMessage(error, 'write failed')}` }
    }
    return { ok: true, path: target, filename, pages: rendered.length, bytes: output.byteLength }
  }
  return { ok: false, status: 500, error: 'could not write export: no free file name' }
}
