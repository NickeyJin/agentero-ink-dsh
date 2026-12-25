/**
 * Server-side "scanned page" rendering for annotated PDF exports.
 *
 * PDFium (the WASM build shipped with `@embedpdf/pdfium`) rasterizes every
 * page of an already-annotated PDF at 300 DPI, respecting the page's own
 * `/Rotate`. Pages larger than `MAX_RENDER_SIDE` pixels on their longest side
 * are scaled down proportionally.
 *
 * Every page is first encoded as a lossless RGB PNG (node:zlib). Pages that a
 * cheap pixel-statistics heuristic identifies as photo / rich-image dominated
 * may additionally be encoded as a high-quality JPEG (`jpeg-js`, quality 92);
 * the JPEG is used only when it is at most `JPEG_SIZE_RATIO` (70%) of the PNG
 * size. Everything else -- in particular text, line art and highlighted text
 * pages -- stays lossless. `RenderedPage.png` always carries the bytes that
 * were actually chosen for embedding (`format` says which codec they use).
 *
 * PDFium is a single global WASM instance and is not reentrant, so all work
 * is serialized through one promise queue.
 */

import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { deflateSync } from 'node:zlib'
import type * as JpegJs from 'jpeg-js'

const require = createRequire(import.meta.url)

/** Resolution used for rasterized pages. */
export const RENDER_DPI = 300
/** Longest side of a rasterized page, in pixels. */
export const MAX_RENDER_SIDE = 5000
/** `FPDF_ANNOT`: paint annotation appearances too. */
const RENDER_FLAGS = 0x01
/** JPEG quality for the optional photo-page encoding. */
export const JPEG_QUALITY = 92
/** A JPEG is chosen only when it is at most this fraction of the PNG size. */
export const JPEG_SIZE_RATIO = 0.7
/** Photo heuristic: minimum share of non-white pixels on the page. */
export const JPEG_TRY_MIN_NON_WHITE = 0.35
/** Photo heuristic: minimum share of clearly coloured pixels on the page. */
export const JPEG_TRY_MIN_COLORED = 0.18
/** Photo heuristic: minimum number of distinct quantized colours. */
export const JPEG_TRY_MIN_COLORS = 256

/** Encoding of the bytes in `RenderedPage.png`. */
export type RenderedPageFormat = 'png' | 'jpeg'

/**
 * One rasterized page: the encoded image bytes plus the pixel size it was
 * rendered at. `png` holds the bytes that are actually embedded (for backward
 * compatibility with the original PNG-only shape); `format` / `mime` tell
 * whether they are a lossless PNG or a photo-page JPEG.
 */
export interface RenderedPage {
  width: number
  height: number
  /** Encoded image bytes actually embedded (PNG or JPEG, see `format`). */
  png: Uint8Array
  /** Encoding of `png`. Absent on pages produced by older callers: `'png'`. */
  format?: RenderedPageFormat
  /** MIME type matching `format`. */
  mime?: 'image/png' | 'image/jpeg'
  /** Raw RGB rows. Only present when `includeRgb` was requested. */
  rgb?: Uint8Array
}

export interface RasterOptions {
  /** Keep the raw RGB pixels of every page on the result (for verification). */
  includeRgb?: boolean
  /** Rasterization resolution; default `RENDER_DPI` (300). */
  dpi?: number
}

interface PdfiumHeapModule {
  /** Re-read on every access: the view is replaced when WASM memory grows. */
  HEAPU8: Uint8Array
  wasmExports: {
    malloc(size: number): number
    free(ptr: number): void
  }
}

interface PdfiumApi {
  pdfium: PdfiumHeapModule
  FPDF_InitLibrary(): void
  PDFiumExt_Init?: () => void
  FPDF_GetLastError?: () => number
  FPDF_LoadMemDocument(ptr: number, size: number, password: string): number
  FPDF_GetPageCount(doc: number): number
  FPDF_CloseDocument(doc: number): void
  FPDF_LoadPage(doc: number, index: number): number
  FPDF_GetPageWidthF(page: number): number
  FPDF_GetPageHeightF(page: number): number
  FPDF_ClosePage(page: number): void
  FPDFBitmap_Create(width: number, height: number, alpha: number): number
  FPDFBitmap_FillRect(bitmap: number, left: number, top: number, width: number, height: number, color: number): number
  FPDF_RenderPageBitmap(
    bitmap: number,
    page: number,
    startX: number,
    startY: number,
    width: number,
    height: number,
    rotate: number,
    flags: number,
  ): void
  FPDFBitmap_GetBuffer(bitmap: number): number
  FPDFBitmap_GetStride(bitmap: number): number
  FPDFBitmap_Destroy(bitmap: number): void
}

/** Result of the cheap (sampled) photo heuristic run on a raster page. */
export interface PageImageStats {
  /** Share of sampled pixels that are not near-white. */
  nonWhiteRatio: number
  /** Share of sampled pixels with clear chroma (and not near-white). */
  coloredRatio: number
  /** Distinct 5-bit-quantized RGB buckets among non-white samples. */
  distinctColors: number
  /** Number of sampled pixels. */
  sampled: number
  /** Whether the page is photo / rich-image dominated enough to try JPEG. */
  photoLikely: boolean
}

/** One encoded page image plus the comparison numbers behind the choice. */
export interface EncodedPageImage {
  /** Bytes chosen for embedding: `pngBytes` or `jpegBytes`. */
  bytes: Buffer
  format: RenderedPageFormat
  /** Lossless PNG encoding of the page (always produced). */
  pngBytes: number
  /** JPEG encoding size, only present when JPEG was actually tried. */
  jpegBytes?: number
  stats: PageImageStats
}

export interface PageEncodeOptions {
  /** JPEG quality, default `JPEG_QUALITY` (92). */
  jpegQuality?: number
  /** Maximum JPEG/PNG size ratio to pick JPEG, default `JPEG_SIZE_RATIO` (0.7). */
  jpegSizeRatio?: number
  /** Quantization bit-shift for colour buckets (default 3 = 32 levels/channel). */
  colorBucketShift?: number
  /** Override the heuristic (tests / benchmarking); `undefined` uses stats. */
  forceTryJpeg?: boolean
  /** zlib level for the PNG encoding, default 6. */
  pngLevel?: number
  /** PNG row filter used for raster pages, default `'none'` (best for text). */
  pngFilter?: PngRowFilter
}

let jpegModule: typeof JpegJs | undefined

/** Load `jpeg-js` through Node's CJS resolver (pnpm does not hoist it). */
function loadJpeg(): typeof JpegJs {
  if (jpegModule === undefined) jpegModule = require('jpeg-js') as typeof JpegJs
  return jpegModule
}

/** Near-white test used by the photo heuristic (matches PDF page paper). */
function isNearWhite(r: number, g: number, b: number): boolean {
  return r >= 245 && g >= 245 && b >= 245
}

/**
 * Cheap sampled statistics used to decide whether a page might benefit from
 * JPEG. It only reads a bounded number of pixels (~300k), so it costs a few
 * milliseconds even at 300 DPI. Text pages produce few non-white samples and
 * almost no colour diversity; highlighted text produces one flat tint (very
 * few distinct buckets). Photos / rich colour images fill the page with many
 * distinct colours and pass all three thresholds.
 */
export function analyzePageImage(rgb: Uint8Array, width: number, height: number, colorBucketShift: number = 3): PageImageStats {
  if (rgb.length !== width * height * 3) throw new Error('rgb buffer does not match the image dimensions')
  const shift = Math.min(6, Math.max(1, Math.trunc(colorBucketShift)))
  const levels = 1 << (8 - shift)
  const buckets = new Uint8Array(levels * levels * levels)
  const targetSamples = 300_000
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / targetSamples)))
  let sampled = 0
  let nonWhite = 0
  let colored = 0
  let distinctColors = 0
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 3
      const r = rgb[i] as number
      const g = rgb[i + 1] as number
      const b = rgb[i + 2] as number
      sampled += 1
      if (isNearWhite(r, g, b)) continue
      nonWhite += 1
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      // Clear chroma away from white: pale highlights (one flat colour) add
      // only a handful of buckets, so they cannot pass the colour diversity
      // threshold on their own.
      if (max - min >= 28 && min < 230) colored += 1
      const key = ((r >> shift) * levels + (g >> shift)) * levels + (b >> shift)
      if (buckets[key] === 0) {
        buckets[key] = 1
        distinctColors += 1
      }
    }
  }
  const nonWhiteRatio = sampled === 0 ? 0 : nonWhite / sampled
  const coloredRatio = sampled === 0 ? 0 : colored / sampled
  return {
    nonWhiteRatio,
    coloredRatio,
    distinctColors,
    sampled,
    photoLikely: nonWhiteRatio >= JPEG_TRY_MIN_NON_WHITE
      && coloredRatio >= JPEG_TRY_MIN_COLORED
      && distinctColors >= JPEG_TRY_MIN_COLORS,
  }
}

/** Convert packed RGB to the RGBA buffer `jpeg-js` expects. */
function rgbToRgba(rgb: Uint8Array, width: number, height: number): Buffer {
  const pixels = width * height
  const rgba = Buffer.allocUnsafe(pixels * 4)
  for (let p = 0; p < pixels; p += 1) {
    const s = p * 3
    const d = p * 4
    rgba[d] = rgb[s] as number
    rgba[d + 1] = rgb[s + 1] as number
    rgba[d + 2] = rgb[s + 2] as number
    rgba[d + 3] = 0xff
  }
  return rgba
}

/**
 * Encode a raster page as PNG, and for photo-like pages additionally as JPEG
 * q≈92. JPEG is selected only when it is at most `jpegSizeRatio` of the PNG
 * size (default 70%, i.e. at least 30% saved); otherwise the lossless PNG is
 * kept. Text/line-art pages never run the expensive JPEG encoder.
 */
export function encodePageImage(
  rgb: Uint8Array,
  width: number,
  height: number,
  options: PageEncodeOptions = {},
): EncodedPageImage {
  const quality = options.jpegQuality ?? JPEG_QUALITY
  const ratio = options.jpegSizeRatio ?? JPEG_SIZE_RATIO
  const png = encodePngRgb(rgb, width, height, options.pngLevel ?? 6, options.pngFilter ?? 'none')
  const stats = analyzePageImage(rgb, width, height, options.colorBucketShift ?? 3)
  const tryJpeg = options.forceTryJpeg ?? stats.photoLikely
  if (!tryJpeg) {
    return { bytes: png, format: 'png', pngBytes: png.length, stats }
  }
  const jpeg = loadJpeg()
  const encoded = jpeg.encode({ data: rgbToRgba(rgb, width, height), width, height }, quality)
  const jpegBytes = Buffer.from(encoded.data.buffer, encoded.data.byteOffset, encoded.data.byteLength)
  if (jpegBytes.length <= png.length * ratio) {
    return { bytes: jpegBytes, format: 'jpeg', pngBytes: png.length, jpegBytes: jpegBytes.length, stats }
  }
  return { bytes: png, format: 'png', pngBytes: png.length, jpegBytes: jpegBytes.length, stats }
}

type PdfiumInit = (options: { wasmBinary: Uint8Array }) => Promise<PdfiumApi>

let enginePromise: Promise<PdfiumApi> | undefined

async function loadEngine(): Promise<PdfiumApi> {
  if (enginePromise === undefined) {
    const loading = (async (): Promise<PdfiumApi> => {
      const wasmPath = require.resolve('@embedpdf/pdfium/pdfium.wasm')
      const wasmBinary = await readFile(wasmPath)
      // Literal specifier so bundlers can follow it; typed locally so the
      // package's `emscripten` ambient types are not required to compile.
      const mod = await import('@embedpdf/pdfium') as unknown as { init: PdfiumInit }
      const api = await mod.init({ wasmBinary })
      api.FPDF_InitLibrary()
      if (typeof api.PDFiumExt_Init === 'function') api.PDFiumExt_Init()
      return api
    })()
    enginePromise = loading
    loading.catch(() => {
      if (enginePromise === loading) enginePromise = undefined
    })
  }
  return enginePromise
}

let queue: Promise<unknown> = Promise.resolve()

/** Run one PDFium task at a time (the WASM module is not reentrant). */
function withEngine<T>(task: (api: PdfiumApi) => T): Promise<T> {
  const run = queue.then(async () => task(await loadEngine()))
  queue = run.then(() => undefined, () => undefined)
  return run
}

function errnoText(api: PdfiumApi): string {
  try {
    const code = typeof api.FPDF_GetLastError === 'function' ? api.FPDF_GetLastError() : 0
    return code === 0 ? 'unknown error' : `pdfium error ${code}`
  } catch {
    return 'unknown error'
  }
}

/**
 * Pixel size of a page rendered at `dpi`, with the longest side capped at
 * `maxSide` pixels (the scale is reduced proportionally when it would exceed).
 */
export function renderPixelSize(
  widthPt: number,
  heightPt: number,
  dpi: number = RENDER_DPI,
  maxSide: number = MAX_RENDER_SIDE,
): { width: number; height: number } {
  if (!(widthPt > 0) || !(heightPt > 0) || !Number.isFinite(widthPt) || !Number.isFinite(heightPt)) {
    throw new Error('invalid page size')
  }
  let scale = dpi / 72
  const longest = Math.max(widthPt, heightPt) * scale
  if (longest > maxSide) scale *= maxSide / longest
  return {
    width: Math.max(1, Math.round(widthPt * scale)),
    height: Math.max(1, Math.round(heightPt * scale)),
  }
}

function renderPage(api: PdfiumApi, doc: number, index: number, dpi: number): RenderedPage {
  const page = api.FPDF_LoadPage(doc, index)
  if (page === 0) throw new Error(`could not load page ${index + 1} (${errnoText(api)})`)
  let bitmap = 0
  try {
    // PDFium reports the displayed page size: /Rotate is already applied.
    const widthPt = api.FPDF_GetPageWidthF(page)
    const heightPt = api.FPDF_GetPageHeightF(page)
    if (!(widthPt > 0) || !(heightPt > 0)) {
      throw new Error(`page ${index + 1} has an empty page box`)
    }
    const { width, height } = renderPixelSize(widthPt, heightPt, dpi)

    // alpha = 1 gives the BGRA format (4 bytes per pixel).
    bitmap = api.FPDFBitmap_Create(width, height, 1)
    if (bitmap === 0) throw new Error(`could not allocate a ${width}x${height} bitmap`)
    api.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff)
    // rotate = 0: PDFium applies the page's own /Rotate.
    api.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, RENDER_FLAGS)

    const bufferPtr = api.FPDFBitmap_GetBuffer(bitmap)
    const stride = api.FPDFBitmap_GetStride(bitmap)
    if (bufferPtr === 0 || !(stride >= width * 4)) throw new Error('bitmap buffer is unavailable')
    const heap = api.pdfium.HEAPU8
    const rowBytes = width * 3
    const rgb = Buffer.allocUnsafe(rowBytes * height)
    for (let y = 0; y < height; y += 1) {
      const src = bufferPtr + y * stride
      const dst = y * rowBytes
      for (let x = 0; x < width; x += 1) {
        const s = src + x * 4
        const d = dst + x * 3
        // BGRA -> RGB
        rgb[d] = heap[s + 2] as number
        rgb[d + 1] = heap[s + 1] as number
        rgb[d + 2] = heap[s] as number
      }
    }
    const encoded = encodePageImage(rgb, width, height)
    return {
      width,
      height,
      png: encoded.bytes,
      format: encoded.format,
      mime: encoded.format === 'jpeg' ? 'image/jpeg' : 'image/png',
      rgb,
    }
  } finally {
    if (bitmap !== 0) api.FPDFBitmap_Destroy(bitmap)
    api.FPDF_ClosePage(page)
  }
}

function renderAll(api: PdfiumApi, pdfBytes: Uint8Array, keepRgb: boolean, dpi: number): RenderedPage[] {
  const mem = api.pdfium.wasmExports
  const ptr = mem.malloc(pdfBytes.length)
  if (ptr === 0) throw new Error('out of memory while loading the PDF')
  let doc = 0
  try {
    api.pdfium.HEAPU8.set(pdfBytes, ptr)
    doc = api.FPDF_LoadMemDocument(ptr, pdfBytes.length, '')
    if (doc === 0) throw new Error(`could not load pdf (${errnoText(api)})`)
    const count = api.FPDF_GetPageCount(doc)
    if (!(count > 0)) throw new Error('pdf has no pages')
    const pages: RenderedPage[] = []
    for (let index = 0; index < count; index += 1) {
      const page = renderPage(api, doc, index, dpi)
      if (!keepRgb) delete page.rgb
      pages.push(page)
    }
    return pages
  } finally {
    // The input buffer must outlive the document.
    if (doc !== 0) api.FPDF_CloseDocument(doc)
    mem.free(ptr)
  }
}

/**
 * Rasterize every page of `pdfBytes` at 300 DPI (capped at `MAX_RENDER_SIDE`
 * pixels on the longest side). Each page is lossless PNG unless it is photo /
 * rich-image dominated and the optional high-quality JPEG is clearly smaller
 * (see `encodePageImage`); `format`/`mime` tell which bytes `png` holds. The
 * input bytes are only read; the result mirrors the input's page order.
 */
export async function rasterizePdfPages(pdfBytes: Uint8Array, options: RasterOptions = {}): Promise<RenderedPage[]> {
  const keepRgb = options.includeRgb === true
  const dpi = options.dpi ?? RENDER_DPI
  if (!(dpi > 0) || !Number.isFinite(dpi)) throw new Error('invalid render dpi')
  return withEngine(api => renderAll(api, pdfBytes, keepRgb, dpi))
}

// ---------------------------------------------------------------------------
// Minimal PNG encoder (truecolour RGB, 8 bit, filter 0, zlib deflate)

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC_TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(data: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff
  for (let i = start; i < end; i += 1) {
    crc = (CRC_TABLE[(crc ^ (data[i] as number)) & 0xff] as number) ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.allocUnsafe(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 4, 'ascii')
  out.set(data, 8)
  out.writeUInt32BE(crc32(out, 4, 8 + data.length), 8 + data.length)
  return out
}

/** PNG row filter: 0 = None, 1 = Sub, 2 = Up. */
export type PngRowFilter = 'none' | 'sub' | 'up'

/**
 * Encode packed 8-bit RGB pixels (`width * height * 3` bytes) as a PNG.
 * `filter` selects the PNG row filter; `'none'` is the original behaviour
 * and what raster pages use by default (row filters Sub/Up were measured to
 * make text pages larger; they remain available for experiments).
 */
export function encodePngRgb(
  rgb: Uint8Array,
  width: number,
  height: number,
  level: number = 6,
  filter: PngRowFilter = 'none',
): Buffer {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new Error('invalid png dimensions')
  }
  if (rgb.length !== width * height * 3) throw new Error('rgb buffer does not match the png dimensions')
  const ihdr = Buffer.allocUnsafe(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // colour type: truecolour RGB
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter method
  ihdr[12] = 0 // no interlace

  const rowBytes = width * 3
  const stride = rowBytes + 1
  const raw = Buffer.allocUnsafe(stride * height)
  const source = Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength)
  if (filter === 'none') {
    for (let y = 0; y < height; y += 1) {
      raw[y * stride] = 0 // filter type 0 (None)
      source.copy(raw, y * stride + 1, y * rowBytes, (y + 1) * rowBytes)
    }
  } else if (filter === 'sub') {
    for (let y = 0; y < height; y += 1) {
      const src = y * rowBytes
      const dst = y * stride
      raw[dst] = 1 // filter type 1 (Sub: byte - byte 3 positions to the left)
      for (let i = 0; i < 3 && i < rowBytes; i += 1) raw[dst + 1 + i] = source[src + i] as number
      for (let i = 3; i < rowBytes; i += 1) {
        raw[dst + 1 + i] = ((source[src + i] as number) - (source[src + i - 3] as number)) & 0xff
      }
    }
  } else {
    for (let y = 0; y < height; y += 1) {
      const src = y * rowBytes
      const dst = y * stride
      raw[dst] = 2 // filter type 2 (Up: byte - byte directly above)
      if (y === 0) {
        source.copy(raw, dst + 1, src, src + rowBytes)
        continue
      }
      const above = src - rowBytes
      for (let i = 0; i < rowBytes; i += 1) {
        raw[dst + 1 + i] = ((source[src + i] as number) - (source[above + i] as number)) & 0xff
      }
    }
  }
  const idat = deflateSync(raw, { level })
  return Buffer.concat([PNG_SIGNATURE, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))])
}
