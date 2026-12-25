/**
 * Lightweight host-side PDF first-page cover thumbnail renderer.
 * Mirrors Motif `src/lib/pdf/library-thumbnail.ts` (LRU cache of 96 covers,
 * 520x900 bounded scale, white page background) using `@embedpdf/pdfium` WASM
 * and `fflate` PNG encoding with zero native dependencies.
 */
import { createRequire } from 'node:module'
import { readFile, stat } from 'node:fs/promises'
import { init as initPdfium, type WrappedPdfiumModule } from '@embedpdf/pdfium'
import { zlibSync } from 'fflate'

const require = createRequire(import.meta.url)

const MAX_CACHE_ENTRIES = 96
const MAX_PDF_BYTES = 80 * 1024 * 1024
const FPDF_BITMAP_BGRA = 4
const FPDF_LCD_TEXT = 0x02

const cache = new Map<string, Buffer>()
let pdfiumPromise: Promise<WrappedPdfiumModule> | undefined
let renderQueue: Promise<unknown> = Promise.resolve()

function cacheGet(key: string): Buffer | undefined {
  const hit = cache.get(key)
  if (hit === undefined) return undefined
  cache.delete(key)
  cache.set(key, hit)
  return hit
}

function cacheSet(key: string, value: Buffer): void {
  if (cache.has(key)) cache.delete(key)
  cache.set(key, value)
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

async function getPdfium(): Promise<WrappedPdfiumModule> {
  if (pdfiumPromise === undefined) {
    pdfiumPromise = (async () => {
      const wasmPath = require.resolve('@embedpdf/pdfium/pdfium.wasm')
      const wasmBinary = await readFile(wasmPath)
      const mod = await initPdfium({ wasmBinary })
      mod.PDFiumExt_Init()
      return mod
    })().catch((error: unknown) => {
      pdfiumPromise = undefined
      throw error
    })
  }
  return pdfiumPromise
}

// Standard PNG CRC-32 lookup table.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.allocUnsafe(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 4, 'ascii')
  out.set(data, 8)
  const crc = crc32(out.subarray(4, 8 + data.length))
  out.writeUInt32BE(crc, 8 + data.length)
  return out
}

/** Encode an opaque RGB buffer (stride = width * 3) as a valid PNG image. */
export function encodeRgbPng(width: number, height: number, rgb: Uint8Array): Buffer {
  const rowBytes = width * 3
  const raw = new Uint8Array((rowBytes + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const dest = y * (rowBytes + 1)
    raw[dest] = 0 // Filter type 0 (None)
    raw.set(rgb.subarray(y * rowBytes, (y + 1) * rowBytes), dest + 1)
  }
  const ihdr = Buffer.allocUnsafe(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type: Truecolour (RGB)
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace

  const idat = zlibSync(raw, { level: 6 })
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', new Uint8Array(0)),
  ])
}

function renderFirstPagePng(pdfium: WrappedPdfiumModule, bytes: Uint8Array): Buffer | null {
  const { malloc, free } = pdfium.pdfium.wasmExports
  const heapU8 = (): Uint8Array => (pdfium.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8
  const dataPtr = malloc(bytes.byteLength)
  if (!dataPtr) return null
  let docPtr = 0
  let pagePtr = 0
  let bitmapPtr = 0
  let pixelPtr = 0
  try {
    heapU8().set(bytes, dataPtr)
    docPtr = pdfium.FPDF_LoadMemDocument(dataPtr, bytes.byteLength, '')
    if (!docPtr) return null
    pagePtr = pdfium.FPDF_LoadPage(docPtr, 0)
    if (!pagePtr) return null

    const pageWidth = pdfium.FPDF_GetPageWidthF(pagePtr)
    const pageHeight = pdfium.FPDF_GetPageHeightF(pagePtr)
    if (!(pageWidth > 0) || !(pageHeight > 0)) return null

    // Match Motif's `Math.min(520 / width, 900 / Math.max(width, height))` target box.
    const scale = Math.min(520 / pageWidth, 900 / Math.max(pageWidth, pageHeight))
    const width = Math.max(1, Math.min(640, Math.round(pageWidth * scale)))
    const height = Math.max(1, Math.min(960, Math.round(pageHeight * scale)))
    const stride = width * 4

    pixelPtr = malloc(stride * height)
    if (!pixelPtr) return null
    bitmapPtr = pdfium.FPDFBitmap_CreateEx(width, height, FPDF_BITMAP_BGRA, pixelPtr, stride)
    if (!bitmapPtr) return null

    pdfium.FPDFBitmap_FillRect(bitmapPtr, 0, 0, width, height, 0xffffffff)
    pdfium.FPDF_RenderPageBitmap(bitmapPtr, pagePtr, 0, 0, width, height, 0, FPDF_LCD_TEXT)

    const bgra = heapU8().subarray(pixelPtr, pixelPtr + stride * height)
    const rgb = new Uint8Array(width * height * 3)
    for (let src = 0, dst = 0; src < bgra.length; src += 4, dst += 3) {
      rgb[dst] = bgra[src + 2]!
      rgb[dst + 1] = bgra[src + 1]!
      rgb[dst + 2] = bgra[src]!
    }
    return encodeRgbPng(width, height, rgb)
  } finally {
    if (bitmapPtr) pdfium.FPDFBitmap_Destroy(bitmapPtr)
    if (pixelPtr) free(pixelPtr)
    if (pagePtr) pdfium.FPDF_ClosePage(pagePtr)
    if (docPtr) pdfium.FPDF_CloseDocument(docPtr)
    free(dataPtr)
  }
}

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = renderQueue.then(job, job)
  renderQueue = next.then(() => undefined, () => undefined)
  return next
}

/**
 * Render (or return cached) PNG thumbnail of page 1 of a local PDF file.
 * Returns `null` if the file is missing, oversized, or cannot be rendered.
 */
export async function renderPdfCoverThumbnail(realPath: string): Promise<Buffer | null> {
  let info
  try {
    info = await stat(realPath)
  } catch {
    return null
  }
  if (!info.isFile() || info.size <= 0 || info.size > MAX_PDF_BYTES) return null

  const key = JSON.stringify([realPath, info.size, Math.trunc(info.mtimeMs)])
  const cached = cacheGet(key)
  if (cached !== undefined) return cached

  return enqueue(async () => {
    const again = cacheGet(key)
    if (again !== undefined) return again
    let bytes: Buffer
    try {
      bytes = await readFile(realPath)
    } catch {
      return null
    }
    const pdfium = await getPdfium()
    const png = renderFirstPagePng(pdfium, bytes)
    if (png !== null) cacheSet(key, png)
    return png
  })
}
