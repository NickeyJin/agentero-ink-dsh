import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { inflateSync } from 'node:zlib'
import { annotatedPdfName, defaultExportDir, effectiveWidthPt, exportAnnotatedPdf } from '../lib/export-pdf.js'
import { readInk, writeInk } from '../lib/ink-store.js'
import { writeMark } from '../lib/marks-store.js'
import {
  MAX_RENDER_SIDE, RENDER_DPI, analyzePageImage, encodePageImage, encodePngRgb, rasterizePdfPages, renderPixelSize,
} from '../lib/raster-pdf.js'

const require = createRequire(import.meta.url)
// Same loader the host uses for pdf-lib.
const { PDFDocument, PDFName, StandardFonts, degrees } = require('pdf-lib')
const jpeg = require('jpeg-js')

const PAGE = { width: 600, height: 800 }

/**
 * Run `run(vault, outDir)` against a throwaway vault and a throwaway export
 * directory (never the real ~/Downloads), cleaning both up afterwards.
 */
async function withPaper(run) {
  const vault = await mkdtemp(path.join(tmpdir(), 'agentero-export-'))
  const outDir = await mkdtemp(path.join(tmpdir(), 'agentero-export-out-'))
  const paper = path.join(vault, 'papers', 'group', 'paper')
  await mkdir(path.join(paper, 'marks'), { recursive: true })
  try {
    await run(vault, outDir, 'papers/group/paper', paper)
  } finally {
    await rm(vault, { recursive: true, force: true })
    await rm(outDir, { recursive: true, force: true })
  }
}

/** A 3-page PDF: page 1 text, page 2 rotated 90 degrees, page 3 empty. */
async function makeSourcePdf() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const first = doc.addPage([PAGE.width, PAGE.height])
  first.drawText('Agentero export sample', { x: 60, y: 640, size: 24, font })
  first.drawText('Highlighted line of body text for the export check.', { x: 60, y: 500, size: 12, font })
  const second = doc.addPage([PAGE.width, PAGE.height])
  second.drawText('Rotated page', { x: 60, y: 640, size: 18, font })
  second.setRotation(degrees(90))
  doc.addPage([500, 700])
  return Buffer.from(await doc.save())
}

/** Decoded text of a page's content streams (not its image XObjects). */
function pageContentText(doc, page) {
  const contents = doc.context.lookup(page.node.Contents())
  const streams = contents instanceof Array || typeof contents?.asArray === 'function'
    ? contents.asArray().map(ref => doc.context.lookup(ref))
    : [contents]
  const parts = []
  for (const stream of streams) {
    if (stream === null || stream === undefined || !(stream.contents instanceof Uint8Array)) continue
    const filter = stream.dict?.get?.(PDFName.of('Filter'))
    const filterName = filter !== undefined && typeof filter.decodeText === 'function' ? filter.decodeText() : filter
    parts.push(filterName === 'FlateDecode' ? inflateSync(Buffer.from(stream.contents)).toString('latin1') : '')
  }
  return parts.join('\n')
}

/** Image XObjects placed on a page: `{ count, widths, heights, colorSpaces, filters }`. */
function pageImages(doc, page) {
  const result = { count: 0, widths: [], heights: [], colorSpaces: [], filters: [] }
  const resources = page.node.Resources()
  if (resources === undefined) return result
  const xobjects = resources.lookup(PDFName.of('XObject'))
  if (xobjects === undefined) return result
  for (const [, ref] of xobjects.entries()) {
    const stream = doc.context.lookup(ref)
    if (stream === null || stream === undefined || stream.dict === undefined) continue
    const subtype = stream.dict.get(PDFName.of('Subtype'))
    if (subtype === undefined || subtype.decodeText() !== 'Image') continue
    result.count += 1
    result.widths.push(stream.dict.get(PDFName.of('Width')).asNumber())
    result.heights.push(stream.dict.get(PDFName.of('Height')).asNumber())
    result.colorSpaces.push(stream.dict.get(PDFName.of('ColorSpace'))?.decodeText?.())
    const filter = stream.dict.get(PDFName.of('Filter'))
    result.filters.push(filter === undefined ? undefined : typeof filter.decodeText === 'function'
      ? filter.decodeText()
      : filter.asArray?.().map(one => one.decodeText?.()).join(','))
  }
  return result
}

/**
 * Deterministic photo-like RGB pixels: smooth, colourful gradients plus
 * per-pixel sensor-like noise. Dense enough that PNG is large and JPEG wins
 * clearly, and varied enough to pass the host's photo heuristic.
 */
function syntheticPhoto(width, height, seed = 1) {
  const rgb = Buffer.allocUnsafe(width * height * 3)
  let s = seed >>> 0
  const rnd = () => {
    s ^= s << 13; s >>>= 0
    s ^= s >>> 17
    s ^= s << 5; s >>>= 0
    return s / 4294967296
  }
  const clamp = value => Math.max(0, Math.min(255, Math.round(value)))
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3
      const base = 128 + 55 * Math.sin(x / 31 + y / 47) + 30 * Math.sin(x / 7 - y / 11)
      const noise = (rnd() - 0.5) * 36
      rgb[i] = clamp(base + 70 * Math.sin(x / 17 + y / 29) + noise)
      rgb[i + 1] = clamp(base + 70 * Math.sin(x / 19 + y / 23 + 2.1) + noise)
      rgb[i + 2] = clamp(base + 70 * Math.sin(x / 13 + y / 37 + 4.2) + noise)
    }
  }
  return rgb
}

function rgbToRgba(rgb) {
  const rgba = Buffer.allocUnsafe((rgb.length / 3) * 4)
  for (let p = 0, q = 0; q < rgb.length; p += 1, q += 3) {
    rgba[p * 4] = rgb[q]
    rgba[p * 4 + 1] = rgb[q + 1]
    rgba[p * 4 + 2] = rgb[q + 2]
    rgba[p * 4 + 3] = 255
  }
  return rgba
}

/**
 * Text + pale yellow highlighter on white: dark antialiased glyph rows with
 * highlight bands behind them. Must never be mistaken for a photo.
 */
function syntheticTextPage(width, height) {
  const rgb = Buffer.alloc(width * height * 3, 0xff)
  const set = (x, y, r, g, b) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const i = (y * width + x) * 3
    rgb[i] = r; rgb[i + 1] = g; rgb[i + 2] = b
  }
  for (let band = 0; band < 5; band += 1) {
    for (let y = 60 + band * 90; y < 76 + band * 90; y += 1) {
      for (let x = 40; x < width - 40; x += 1) set(x, y, 255, 242, 189)
    }
  }
  for (let line = 0; line < 30; line += 1) {
    const y0 = 30 + line * 30
    for (let x = 40; x < width - 50; x += 1) {
      if (((x + line * 7) % 9) < 6) {
        for (let dy = 0; dy < 11; dy += 1) {
          set(x, y0 + dy, dy === 0 || dy === 10 ? 160 : 30, dy === 0 || dy === 10 ? 160 : 30, dy === 0 || dy === 10 ? 160 : 30)
        }
      }
    }
  }
  return rgb
}

/** 32x32 flat-colour tiles: passes the photo heuristic but PNG compresses it far better. */
function syntheticFlatTiles(width = 256, height = 256, seed = 7) {
  const rgb = Buffer.allocUnsafe(width * height * 3)
  let s = seed >>> 0
  const rnd = () => {
    s ^= s << 13; s >>>= 0
    s ^= s >>> 17
    s ^= s << 5; s >>>= 0
    return s / 4294967296
  }
  const tiles = 32
  const tile = width / tiles
  const colours = []
  for (let i = 0; i < tiles * tiles; i += 1) {
    const c = 0.35 + rnd() * 0.65
    colours.push([
      Math.round(255 * c * (0.3 + 0.7 * rnd())),
      Math.round(255 * c * (0.3 + 0.7 * rnd())),
      Math.round(255 * c * (0.3 + 0.7 * rnd())),
    ])
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const colour = colours[Math.floor(y / tile) * tiles + Math.floor(x / tile)]
      const i = (y * width + x) * 3
      rgb[i] = colour[0]; rgb[i + 1] = colour[1]; rgb[i + 2] = colour[2]
    }
  }
  return rgb
}

function rgbAt(page, x, y) {
  const offset = (y * page.width + x) * 3
  return [page.rgb[offset], page.rgb[offset + 1], page.rgb[offset + 2]]
}

function isWhite([r, g, b]) {
  return r >= 248 && g >= 248 && b >= 248
}

function isDark([r, g, b]) {
  return r <= 80 && g <= 80 && b <= 80
}

test('annotated names and default export directory follow the contract', () => {
  assert.equal(annotatedPdfName('paper.pdf'), 'paper-annotated.pdf')
  assert.equal(annotatedPdfName('My Paper.PDF', 2), 'My Paper-annotated (2).pdf')
  assert.equal(annotatedPdfName('注意力 论文.pdf', 3), '注意力 论文-annotated (3).pdf')
  assert.equal(annotatedPdfName('already-annotated.pdf'), 'already-annotated-annotated.pdf')
  assert.equal(defaultExportDir(), path.join(require('node:os').homedir(), 'Downloads'))
  // Width is a fraction of the displayed page width, modulated by pressure.
  assert.ok(Math.abs(effectiveWidthPt(0.01, 1, 600) - 6) < 1e-9)
  assert.ok(Math.abs(effectiveWidthPt(0.01, 0.5, 600) - 6 * 0.675) < 1e-9)
  assert.ok(Math.abs(effectiveWidthPt(0.01, 1, 1200) - 12) < 1e-9)
})

test('renderPixelSize uses 300 DPI and caps the longest side at 5000 px', () => {
  assert.equal(RENDER_DPI, 300)
  assert.equal(MAX_RENDER_SIDE, 5000)
  // Letter/A4-class pages at 300 DPI are roughly 2550 x 3300 px.
  assert.deepEqual(renderPixelSize(612, 792), { width: 2550, height: 3300 })
  assert.deepEqual(renderPixelSize(600, 800), { width: 2500, height: 3333 })
  assert.deepEqual(renderPixelSize(800, 600), { width: 3333, height: 2500 })
  assert.deepEqual(renderPixelSize(500, 700), { width: 2083, height: 2917 })
  // 2000 x 3000 pt would be 8333 x 12500 px; capped to 5000 on the long side.
  assert.deepEqual(renderPixelSize(2000, 3000), { width: 3333, height: 5000 })
  // Degenerate tiny pages still yield at least one pixel per side.
  assert.deepEqual(renderPixelSize(0.1, 0.1), { width: 1, height: 1 })
  assert.throws(() => renderPixelSize(0, 100))
})

test('encodePngRgb writes a valid RGB PNG that inflates back to the pixels', async () => {
  const { inflateSync } = await import('node:zlib')
  const rgb = Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 10, 20, 30])
  const png = encodePngRgb(rgb, 2, 2)
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  assert.equal(png.subarray(12, 16).toString('ascii'), 'IHDR')
  assert.equal(png.readUInt32BE(16), 2)
  assert.equal(png.readUInt32BE(20), 2)
  assert.equal(png[24], 8) // bit depth
  assert.equal(png[25], 2) // colour type: truecolour RGB
  let offset = 8
  let idat = Buffer.alloc(0)
  while (offset < png.length) {
    const length = png.readUInt32BE(offset)
    const type = png.subarray(offset + 4, offset + 8).toString('ascii')
    const data = png.subarray(offset + 8, offset + 8 + length)
    if (type === 'IDAT') idat = Buffer.concat([idat, data])
    offset += 12 + length
  }
  const raw = inflateSync(idat)
  // Two rows, each prefixed by filter byte 0.
  assert.equal(raw.length, 2 * (1 + 2 * 3))
  assert.deepEqual([...raw], [0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 10, 20, 30])
})

test('photo-like pages use JPEG only when it is clearly smaller than the lossless PNG', () => {
  const width = 400
  const height = 520
  const rgb = syntheticPhoto(width, height)
  const stats = analyzePageImage(rgb, width, height)
  assert.equal(stats.photoLikely, true)
  assert.ok(stats.nonWhiteRatio > 0.35)
  assert.ok(stats.coloredRatio > 0.18)
  assert.ok(stats.distinctColors >= 256)

  const chosen = encodePageImage(rgb, width, height)
  assert.equal(chosen.format, 'jpeg')
  assert.ok(chosen.jpegBytes)
  assert.ok(chosen.jpegBytes <= chosen.pngBytes * 0.7, `JPEG ${chosen.jpegBytes} vs PNG ${chosen.pngBytes}`)
  assert.equal(chosen.bytes.length, chosen.jpegBytes)
  assert.deepEqual([...chosen.bytes.subarray(0, 3)], [0xff, 0xd8, 0xff])
  // The JPEG stream decodes back to the page dimensions and colours.
  const decoded = jpeg.decode(chosen.bytes, { useTArray: true })
  assert.equal(decoded.width, width)
  assert.equal(decoded.height, height)
  let error = 0
  for (let p = 0, q = 0; p < width * height; p += 1, q += 3) {
    for (let c = 0; c < 3; c += 1) error += Math.abs(rgb[q + c] - decoded.data[p * 4 + c])
  }
  const meanAbsoluteError = error / (width * height * 3)
  assert.ok(meanAbsoluteError < 8, `JPEG colour error ${meanAbsoluteError}`)
})

test('PNG fallback when JPEG does not clearly win on size', () => {
  const rgb = syntheticPhoto(400, 520)
  // Same photo, but an unattainable size budget forces the lossless fallback.
  const fallback = encodePageImage(rgb, 400, 520, { jpegSizeRatio: 0.05 })
  assert.equal(fallback.format, 'png')
  assert.equal(fallback.bytes.length, fallback.pngBytes)
  assert.ok(fallback.jpegBytes > fallback.pngBytes * 0.05)
  assert.deepEqual([...fallback.bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

  // Flat colour tiles pass the photo heuristic, but PNG compresses them far
  // better than JPEG; the default ratio must reject JPEG.
  const flat = syntheticFlatTiles()
  assert.equal(analyzePageImage(flat, 256, 256).photoLikely, true)
  const flatChosen = encodePageImage(flat, 256, 256)
  assert.equal(flatChosen.format, 'png')
  assert.ok(flatChosen.jpegBytes > flatChosen.pngBytes * 0.7)
  assert.equal(flatChosen.bytes.length, flatChosen.pngBytes)
})

test('text pages with yellow highlighter never attempt JPEG and stay lossless', () => {
  const rgb = syntheticTextPage(1000, 1300)
  const stats = analyzePageImage(rgb, 1000, 1300)
  assert.equal(stats.photoLikely, false)
  assert.ok(stats.nonWhiteRatio > 0.1, 'the synthetic page has ink and highlighter')
  assert.ok(stats.coloredRatio < 0.18, `coloured ratio ${stats.coloredRatio}`)
  assert.ok(stats.distinctColors < 256)
  const chosen = encodePageImage(rgb, 1000, 1300)
  assert.equal(chosen.format, 'png')
  assert.equal(chosen.jpegBytes, undefined)
  assert.equal(chosen.bytes.length, chosen.pngBytes)
  assert.deepEqual([...chosen.bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
})

test('export writes a fresh rasterized PDF into the output directory and leaves the vault untouched', async () => {
  await withPaper(async (vault, outDir, ref, paper) => {
    const source = await makeSourcePdf()
    const pdfPath = path.join(paper, 'paper.pdf')
    await writeFile(pdfPath, source)
    await writeMark(vault, {
      ref, kind: 'highlight', quote: 'Highlighted line', page: 1,
      rects: [{ x: 60, y: 288, w: 320, h: 16 }], pageSize: PAGE, color: 'yellow',
    })
    // Non-highlight marks and notes are not part of the export.
    await writeMark(vault, {
      ref, kind: 'ask', quote: 'A question', page: 1, rects: [], pageSize: PAGE, comment: 'Should not be drawn',
    })
    await writeInk(vault, ref, [{
      id: 's1', page: 1, color: '#1f2937', width: 8,
      points: [{ x: 0.1, y: 0.2, p: 1 }, { x: 0.5, y: 0.2, p: 1 }],
    }])
    const annotationsBefore = await readFile(path.join(paper, 'marks', 'annotations.json'))
    const inkBefore = await readFile(path.join(paper, 'marks', 'ink.json'))
    const entriesBefore = (await readdir(paper)).sort()

    const result = await exportAnnotatedPdf(vault, ref, outDir)
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.filename, 'paper-annotated.pdf')
    assert.equal(result.path, path.join(outDir, 'paper-annotated.pdf'))
    assert.equal(result.pages, 3)
    const written = await readFile(result.path)
    assert.equal(result.bytes, written.length)
    assert.ok(written.length > 0)
    assert.equal(written.subarray(0, 5).toString('latin1'), '%PDF-')
    assert.notEqual(Buffer.compare(written, source), 0)
    assert.deepEqual(await readdir(outDir), ['paper-annotated.pdf'])

    // The exported file reloads: same page count, display sizes (rotation
    // applied), no rotation left, and each page is one full-page RGB image.
    const reloaded = await PDFDocument.load(written)
    assert.equal(reloaded.getPageCount(), 3)
    assert.deepEqual(reloaded.getPage(0).getSize(), { width: 600, height: 800 })
    assert.deepEqual(reloaded.getPage(1).getSize(), { width: 800, height: 600 })
    assert.deepEqual(reloaded.getPage(2).getSize(), { width: 500, height: 700 })
    for (const page of reloaded.getPages()) assert.equal(page.getRotation().angle, 0)
    // Page box in points (display size) and the raster pixel size at 300 DPI.
    const expectedPages = [
      { box: [600, 800], pixels: [2500, 3333] },
      { box: [800, 600], pixels: [3333, 2500] },
      { box: [500, 700], pixels: [2083, 2917] },
    ]
    for (let index = 0; index < 3; index += 1) {
      const page = reloaded.getPage(index)
      const { box, pixels } = expectedPages[index]
      const images = pageImages(reloaded, page)
      assert.equal(images.count, 1, `page ${index + 1} has exactly one image`)
      assert.deepEqual([images.widths[0], images.heights[0]], pixels)
      assert.equal(images.colorSpaces[0], 'DeviceRGB')
      // Text/blank pages stay lossless RGB (Flate-encoded PNG), never JPEG.
      assert.equal(images.filters[0], 'FlateDecode')
      const text = pageContentText(reloaded, page)
      const draw = /\/[\w.-]+\s+Do\b/.exec(text)
      assert.ok(draw, `page ${index + 1} paints its image`)
      // The image is drawn over the whole page box (in points).
      assert.match(text.slice(0, draw.index), new RegExp(`(^|\\n)${box[0]}(\\.0+)? 0 0 ${box[1]}(\\.0+)? 0 0 cm\\n`))
      // No vector text/ink operators survive: the page is a pure scan.
      assert.doesNotMatch(text, /\b(Tj|TJ|BT|ET)\b/)
    }

    // Nothing in the vault changed: original PDF, marks, ink, file list.
    assert.equal(Buffer.compare(await readFile(pdfPath), source), 0)
    assert.equal(Buffer.compare(await readFile(path.join(paper, 'marks', 'annotations.json')), annotationsBefore), 0)
    assert.equal(Buffer.compare(await readFile(path.join(paper, 'marks', 'ink.json')), inkBefore), 0)
    assert.deepEqual((await readdir(paper)).sort(), entriesBefore)

    // The PDF path form addresses the same paper and annotations.
    const again = await exportAnnotatedPdf(vault, 'papers/group/paper/paper.pdf', outDir)
    assert.equal(again.ok, true)
    if (!again.ok) return
    assert.equal(again.filename, 'paper-annotated (2).pdf')
    assert.equal(again.pages, 3)
    const second = await readFile(again.path)
    assert.equal(second.subarray(0, 5).toString('latin1'), '%PDF-')
    assert.equal((await PDFDocument.load(second)).getPageCount(), 3)
    assert.equal(Buffer.compare(await readFile(pdfPath), source), 0)
    assert.deepEqual((await readdir(outDir)).sort(), ['paper-annotated (2).pdf', 'paper-annotated.pdf'])
    const inkAfter = await readInk(vault, ref)
    assert.equal(inkAfter.ok, true)
    if (inkAfter.ok) assert.deepEqual(inkAfter.strokes.map(s => s.id), ['s1'])
  })
})

test('rasterized pages actually show highlights, pressure-varied ink and dots', async () => {
  await withPaper(async (vault, outDir, ref, paper) => {
    await writeFile(path.join(paper, 'paper.pdf'), await makeSourcePdf())
    // Page 1: pt yellow highlight + norm highlight + a horizontal pen stroke.
    await writeMark(vault, {
      ref, kind: 'highlight', quote: 'Highlighted line', page: 1,
      rects: [{ x: 60, y: 288, w: 320, h: 16 }], pageSize: PAGE, color: 'yellow',
    })
    // Norm-space marks live in per-id mark files (`marks/<id>.json`), which
    // readMarks reports with space 'norm'. They carry no palette key, so the
    // export paints them in the default yellow.
    await writeFile(path.join(paper, 'marks', 'norm-page1.json'), JSON.stringify({
      id: 'norm-page1', kind: 'highlight', page: 1,
      rects: [{ x: 0.1, y: 0.1, w: 0.3, h: 0.1 }],
    }))
    // Page 2 is rotated 90 degrees: norm marks are relative to the displayed
    // page, so this box lands in the middle of the displayed top-left area.
    await writeFile(path.join(paper, 'marks', 'norm-rotated.json'), JSON.stringify({
      id: 'norm-rotated', kind: 'highlight', page: 2,
      rects: [{ x: 0.1, y: 0.1, w: 0.3, h: 0.1 }],
    }))
    const savedInk = await writeInk(vault, ref, [
      {
        // Page-relative width: 1% of the 600 pt page = 6 pt at full pressure.
        id: 'line', page: 1, color: '#1f2937', width: 8, widthNorm: 0.01,
        points: [{ x: 0.1, y: 0.2, p: 1 }, { x: 0.5, y: 0.2, p: 1 }],
      },
      {
        // Single tap on the rotated page: a dot of diameter `thickness`.
        // 0.5625% of the 800 pt displayed width, p=0.5 -> 3.0375 pt.
        id: 'dot', page: 2, color: '#1d4ed8', width: 6, widthNorm: 0.005625,
        points: [{ x: 0.5, y: 0.5, p: 0.5 }],
      },
      // Out-of-range ink is skipped without failing the export.
      { id: 'gone', page: 99, color: '#000000', width: 4, points: [{ x: 0.5, y: 0.5, p: 1 }] },
    ])
    assert.equal(savedInk.ok, true)
    // Hand-edited/corrupt entries that bypass the API are skipped on read.
    const inkPath = path.join(paper, 'marks', 'ink.json')
    const storedInk = JSON.parse(await readFile(inkPath, 'utf8'))
    storedInk.strokes.push(
      { id: 'bad-color', page: 1, color: 'nope', width: 4, points: [{ x: 0.6, y: 0.5, p: 1 }, { x: 0.7, y: 0.5, p: 1 }] },
      { id: 'empty', page: 1, color: '#000000', width: 4, points: [] },
      { id: 'bad-points', page: 1, color: '#000000', width: 4, points: [{ x: 'nope', y: 0.5, p: 1 }] },
    )
    await writeFile(inkPath, `${JSON.stringify(storedInk, null, 2)}\n`)

    const result = await exportAnnotatedPdf(vault, ref, outDir)
    assert.equal(result.ok, true)
    if (!result.ok) return
    const written = await readFile(result.path)
    const reloaded = await PDFDocument.load(written)
    assert.equal(reloaded.getPageCount(), 3)

    // Our own exported images must decode through PDFium again: render the
    // output and inspect raw RGB pixels. (PNG validity is also shown by
    // pdf-lib embedPng + this second rasterization round trip.)
    const rendered = await rasterizePdfPages(written, { includeRgb: true })
    assert.equal(rendered.length, 3)
    const [first, second, third] = rendered
    assert.ok(first.rgb && second.rgb && third.rgb)
    assert.equal(first.width, 2500)
    assert.equal(first.height, 3333)
    assert.equal(second.width, 3333)
    assert.equal(second.height, 2500)

    // Page 1 background stays white away from annotations.
    assert.ok(isWhite(rgbAt(first, 5, 5)))
    // pt yellow highlight at (60,288,320,16) pt -> px 250..1583 x 1200..1267.
    // Sample inside the band but above the glyph tops (text baseline at
    // 300 pt top-down, cap height ~8.6 pt -> glyphs start around y=1214 px).
    const yellow = rgbAt(first, 800, 1206)
    assert.ok(yellow[0] > 240 && yellow[1] > 200 && yellow[2] > 140 && yellow[2] < 225, `yellow highlight pixel ${yellow}`)
    assert.ok(yellow[0] > yellow[2] + 30, `yellow tint ${yellow}`)
    // norm highlight 0.1..0.4 x 0.1..0.2 on the 2500x3333 raster -> px around
    // (626, 500), default yellow over white.
    const norm = rgbAt(first, 626, 500)
    assert.ok(norm[0] > 240 && norm[1] > 200 && norm[2] > 140 && norm[2] < 225, `norm highlight pixel ${norm}`)
    assert.ok(norm[0] > norm[2] + 30, `norm highlight tint ${norm}`)
    // Pen stroke: y = 0.2 * 3333 = 667, x in [250, 1250]; thickness
    // 0.01 * 600 pt = 6 pt = 25 px at 300 DPI.
    assert.ok(isDark(rgbAt(first, 750, 667)), 'stroke centre')
    assert.ok(isDark(rgbAt(first, 750, 657)), 'stroke near top edge')
    assert.ok(isDark(rgbAt(first, 750, 677)), 'stroke near bottom edge')
    assert.ok(isWhite(rgbAt(first, 750, 705)), 'no ink outside the stroke')
    assert.ok(isWhite(rgbAt(first, 1400, 667)), 'no ink beyond the stroke end')
    // Rotated page 2: norm highlight 0.1..0.4 x 0.1..0.2 on the 3333x2500
    // displayed raster -> px around (833, 375).
    const rotatedNorm = rgbAt(second, 833, 375)
    assert.ok(rotatedNorm[0] > 240 && rotatedNorm[1] > 200 && rotatedNorm[2] > 140 && rotatedNorm[2] < 225, `rotated norm highlight pixel ${rotatedNorm}`)
    assert.ok(rotatedNorm[0] > rotatedNorm[2] + 30, `rotated norm highlight tint ${rotatedNorm}`)
    // Dot at displayed (0.5, 0.5) -> px (1667, 1250). Thickness =
    // 0.005625 * 800 * (0.35+0.65*0.5) = 3.0375 pt -> radius ~6.3 px at 300 DPI.
    // Blue channel dominates.
    const dotCenter = rgbAt(second, 1667, 1250)
    assert.ok(dotCenter[2] > dotCenter[0] + 80 && dotCenter[0] < 100, `dot centre ${dotCenter}`)
    assert.ok(isWhite(rgbAt(second, 1690, 1250)), 'dot radius is thickness/2, not the full width')
    // Page 3 has no annotations: a blank white sheet, not a black bitmap.
    for (const [x, y] of [[5, 5], [2078, 5], [5, 2912], [2078, 2912], [1041, 1458]]) {
      assert.ok(isWhite(rgbAt(third, x, y)), `blank page pixel (${x},${y})`)
    }
  })
})

test('photo pages embed as JPEG while text pages stay lossless in the exported PDF', async () => {
  await withPaper(async (vault, outDir, ref, paper) => {
    // Close to the 300 DPI raster size so PDFium's upscaling does not smooth
    // the photo texture away before the heuristic sees it.
    const photoWidth = 1600
    const photoHeight = 2080
    const photoRgb = syntheticPhoto(photoWidth, photoHeight, 3)
    const photoJpeg = jpeg.encode({ data: rgbToRgba(photoRgb), width: photoWidth, height: photoHeight }, 95)
    const source = await PDFDocument.create()
    const photo = await source.embedJpg(photoJpeg.data)
    const photoPage = source.addPage([600, 800])
    photoPage.drawImage(photo, { x: 0, y: 0, width: 600, height: 800 })
    const font = await source.embedFont(StandardFonts.Helvetica)
    const textPage = source.addPage([600, 800])
    textPage.drawText('Lossless text page', { x: 60, y: 640, size: 24, font })
    await writeFile(path.join(paper, 'paper.pdf'), await source.save())

    const result = await exportAnnotatedPdf(vault, ref, outDir)
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.pages, 2)
    const written = await readFile(result.path)
    const reloaded = await PDFDocument.load(written)

    const photoImage = pageImages(reloaded, reloaded.getPage(0))
    assert.equal(photoImage.count, 1)
    assert.deepEqual([photoImage.widths[0], photoImage.heights[0]], [2500, 3333])
    assert.equal(photoImage.colorSpaces[0], 'DeviceRGB')
    assert.equal(photoImage.filters[0], 'DCTDecode')
    assert.doesNotMatch(pageContentText(reloaded, reloaded.getPage(0)), /\b(Tj|TJ|BT|ET)\b/)

    const textImage = pageImages(reloaded, reloaded.getPage(1))
    assert.equal(textImage.count, 1)
    assert.deepEqual([textImage.widths[0], textImage.heights[0]], [2500, 3333])
    assert.equal(textImage.colorSpaces[0], 'DeviceRGB')
    assert.equal(textImage.filters[0], 'FlateDecode')
    assert.doesNotMatch(pageContentText(reloaded, reloaded.getPage(1)), /\b(Tj|TJ|BT|ET)\b/)

    // The DCTDecode page must decode again through PDFium with its colours.
    const rendered = await rasterizePdfPages(written, { includeRgb: true })
    assert.equal(rendered.length, 2)
    assert.equal(rendered[0].width, 2500)
    assert.equal(rendered[0].height, 3333)
    const expected = rgbAt({ width: photoWidth, height: photoHeight, rgb: photoRgb }, Math.floor(photoWidth / 2), Math.floor(photoHeight / 2))
    const actual = rgbAt(rendered[0], 1250, 1666)
    for (let c = 0; c < 3; c += 1) {
      assert.ok(Math.abs(actual[c] - expected[c]) < 30, `photo channel ${c}: ${actual} vs ${expected}`)
    }
    // The text page remains a mostly white sheet.
    assert.ok(isWhite(rgbAt(rendered[1], 10, 10)))
  })
})

test('exports with no annotations or missing marks files still produce white scanned pages', async () => {
  await withPaper(async (vault, outDir, ref, paper) => {
    await writeFile(path.join(paper, 'paper.pdf'), await makeSourcePdf())
    await rm(path.join(paper, 'marks'), { recursive: true, force: true })
    const result = await exportAnnotatedPdf(vault, ref, outDir)
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.pages, 3)
    const written = await readFile(result.path)
    const reloaded = await PDFDocument.load(written)
    assert.equal(reloaded.getPageCount(), 3)
    for (const page of reloaded.getPages()) assert.equal(pageImages(reloaded, page).count, 1)
    const rendered = await rasterizePdfPages(written, { includeRgb: true })
    const center = rgbAt(rendered[0], 1250, 1666)
    assert.ok(isWhite(center), `rendered page content is blank white, got ${center}`)
    // A second run creates a numbered file instead of overwriting.
    const second = await exportAnnotatedPdf(vault, ref, outDir)
    assert.equal(second.ok, true)
    if (second.ok) assert.equal(second.filename, 'paper-annotated (2).pdf')
  })
})

test('existing files are never overwritten and concurrent exports get distinct names', async () => {
  await withPaper(async (vault, outDir, ref, paper) => {
    await writeFile(path.join(paper, 'paper.pdf'), await makeSourcePdf())
    const keep1 = path.join(outDir, 'paper-annotated.pdf')
    const keep2 = path.join(outDir, 'paper-annotated (2).pdf')
    await writeFile(keep1, 'keep me')
    await writeFile(keep2, 'keep me too')
    const first = await exportAnnotatedPdf(vault, ref, outDir)
    assert.equal(first.ok, true)
    if (!first.ok) return
    assert.equal(first.filename, 'paper-annotated (3).pdf')
    assert.equal(await readFile(keep1, 'utf8'), 'keep me')
    assert.equal(await readFile(keep2, 'utf8'), 'keep me too')
    assert.equal((await stat(first.path)).size, first.bytes)

    const [a, b] = await Promise.all([
      exportAnnotatedPdf(vault, ref, outDir),
      exportAnnotatedPdf(vault, ref, outDir),
    ])
    assert.equal(a.ok, true)
    assert.equal(b.ok, true)
    if (!a.ok || !b.ok) return
    assert.notEqual(a.filename, b.filename)
    assert.notEqual(a.path, b.path)
    for (const one of [a, b]) {
      assert.equal((await PDFDocument.load(await readFile(one.path))).getPageCount(), 3)
    }
    const names = (await readdir(outDir)).sort()
    assert.equal(names.length, 5)
  })
})

test('export reports JSON-style failures for missing, invalid and non-PDF sources', async () => {
  await withPaper(async (vault, outDir, ref, paper) => {
    // Missing PDF in an existing paper directory.
    const missing = await exportAnnotatedPdf(vault, ref, outDir)
    assert.equal(missing.ok, false)
    if (!missing.ok) assert.equal(missing.status, 404)
    // Path traversal / absolute / malformed refs are rejected by locateVaultPdf.
    for (const bad of ['../outside', '/etc/passwd', 'papers/../x', 'C:\\Windows\\win.ini', 'notes/other']) {
      const result = await exportAnnotatedPdf(vault, bad, outDir)
      assert.equal(result.ok, false, bad)
      if (!result.ok) assert.ok(result.status === 400 || result.status === 404, `${bad} -> ${result.status}`)
    }
    // Not a PDF at all.
    await writeFile(path.join(paper, 'paper.pdf'), 'this is not a pdf')
    const notPdf = await exportAnnotatedPdf(vault, ref, outDir)
    assert.equal(notPdf.ok, false)
    if (!notPdf.ok) {
      assert.equal(notPdf.status, 400)
      assert.match(notPdf.error, /pdf/i)
    }
    assert.deepEqual(await readdir(outDir), [])
  })
})
