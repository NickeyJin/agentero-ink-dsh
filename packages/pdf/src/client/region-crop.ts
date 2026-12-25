import type { PdfDocumentObject, PdfEngine, Rect } from '@embedpdf/models'

export interface NormalizedRegion {
  x: number
  y: number
  w: number
  h: number
}

export interface CapturedRegionImage {
  blob: Blob
  base64: string
  dataUrl: string
  mimeType: string
  widthPt: number
  heightPt: number
  pdfRect: { origin: { x: number, y: number }, size: { width: number, height: number } }
}

const MAX_CROP_EDGE_PX = 1600
const MIN_REGION_NORM = 0.008

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

/**
 * Convert two drag points in `[0, 1]` page fractions into a normalized rectangle,
 * returning `undefined` when the drag was just a click / sub-threshold tap.
 */
export function normalizeDragRegion(
  start: { x: number, y: number },
  end: { x: number, y: number },
): NormalizedRegion | undefined {
  const x0 = clamp01(Math.min(start.x, end.x))
  const y0 = clamp01(Math.min(start.y, end.y))
  const x1 = clamp01(Math.max(start.x, end.x))
  const y1 = clamp01(Math.max(start.y, end.y))
  const w = x1 - x0
  const h = y1 - y0
  if (w < MIN_REGION_NORM || h < MIN_REGION_NORM) return undefined
  return { x: x0, y: y0, w, h }
}

export function normalizedRegionToPdfRect(
  region: NormalizedRegion,
  pageSize: { width: number, height: number },
): Rect | undefined {
  if (!(pageSize.width > 0) || !(pageSize.height > 0)) return undefined
  const x = clamp01(region.x) * pageSize.width
  const y = clamp01(region.y) * pageSize.height
  const width = Math.min(pageSize.width - x, Math.max(0, region.w) * pageSize.width)
  const height = Math.min(pageSize.height - y, Math.max(0, region.h) * pageSize.height)
  if (!(width > 0.5) || !(height > 0.5)) return undefined
  return {
    origin: { x, y },
    size: { width, height },
  }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

/**
 * Render a crisp high-DPI PNG crop of a normalized region on `pageIndex`
 * using PDFium's `renderPageRect` (with fallback to full-page bitmap crop).
 */
export async function renderPdfRegionCrop(options: {
  engine: PdfEngine
  document: PdfDocumentObject
  pageIndex: number
  region: NormalizedRegion
  maxEdgePx?: number
  preferredScale?: number
}): Promise<CapturedRegionImage> {
  const {
    engine,
    document,
    pageIndex,
    region,
    maxEdgePx = MAX_CROP_EDGE_PX,
    preferredScale = 2.5,
  } = options
  const page = document.pages[pageIndex]
  if (!page) throw new Error('PDF page is unavailable')
  const rect = normalizedRegionToPdfRect(region, page.size)
  if (!rect) throw new Error('Crop region is empty')

  const longestPt = Math.max(rect.size.width, rect.size.height, 1)
  const scaleFactor = Math.max(
    0.5,
    Math.min(preferredScale, maxEdgePx / longestPt),
  )

  let blob: Blob
  if (typeof engine.renderPageRect === 'function') {
    blob = await engine
      .renderPageRect(document, page, rect, {
        scaleFactor,
        imageType: 'image/png',
        withAnnotations: false,
        withForms: false,
      })
      .toPromise()
  } else {
    const fullBlob = await engine
      .renderPage(document, page, {
        scaleFactor,
        imageType: 'image/png',
        withAnnotations: false,
      })
      .toPromise()
    const bitmap = await createImageBitmap(fullBlob)
    try {
      const sx = bitmap.width / page.size.width
      const sy = bitmap.height / page.size.height
      const canvas = globalThis.document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(rect.size.width * sx))
      canvas.height = Math.max(1, Math.round(rect.size.height * sy))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas 2D context unavailable')
      ctx.drawImage(
        bitmap,
        rect.origin.x * sx,
        rect.origin.y * sy,
        rect.size.width * sx,
        rect.size.height * sy,
        0,
        0,
        canvas.width,
        canvas.height,
      )
      blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(result => (result ? resolve(result) : reject(new Error('PNG encode failed'))), 'image/png')
      })
    } finally {
      bitmap.close()
    }
  }

  const mimeType = blob.type || 'image/png'
  const base64 = await blobToBase64(blob)
  return {
    blob,
    base64,
    dataUrl: `data:${mimeType};base64,${base64}`,
    mimeType,
    widthPt: page.size.width,
    heightPt: page.size.height,
    pdfRect: rect,
  }
}
