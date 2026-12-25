import fontkit from '@pdf-lib/fontkit'
import {
  beginText,
  clip,
  concatTransformationMatrix,
  drawObject,
  endPath,
  endText,
  fill,
  PDFArray,
  PDFDict,
  PDFDocument,
  type PDFEmbeddedPage,
  type PDFFont as PdfLibFont,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  type PDFPage,
  type PDFRef,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  setFontAndSize,
  setTextMatrix,
  setTextRenderingMode,
  showText,
  StandardFonts,
  TextRenderingMode,
  toHexStringOfMinLength,
  utf16Encode,
} from 'pdf-lib'
import { layoutReflowDocument, type PDFFont, type ReflowFonts } from './layout'
import {
  intersects,
  unionBoxes,
  type FontKey,
  type Formula,
  type PageLayout,
  type PlacedUnit,
  type ReflowDocument,
  type ReflowPage,
} from './types'

export function visiblePageBox(page: PDFPage): {
  x: number
  y: number
  width: number
  height: number
} {
  const media = page.getMediaBox()
  const crop = page.getCropBox()
  const x = Math.max(media.x, crop.x)
  const y = Math.max(media.y, crop.y)
  const right = Math.min(media.x + media.width, crop.x + crop.width)
  const top = Math.min(media.y + media.height, crop.y + crop.height)
  if (right <= x || top <= y) return media
  return { x, y, width: right - x, height: top - y }
}

/** Relocate internal `/Link` hit rectangles inside translated paragraphs. */
export function relocateReflowLinks(
  page: PDFPage,
  source: ReflowPage,
  layout: PageLayout,
): void {
  const annotations = page.node.Annots()
  if (!annotations) return
  const crop = visiblePageBox(page)
  const additions: PDFDict[] = []
  for (let index = annotations.size() - 1; index >= 0; index -= 1) {
    const annotation = annotations.lookupMaybe(index, PDFDict)
    if (!annotation) continue
    if (annotation.get(PDFName.of('Subtype'))?.toString() !== '/Link') continue
    const rect = annotation.lookupMaybe(PDFName.of('Rect'), PDFArray)
    if (rect?.size() !== 4) continue
    const coords = Array.from({ length: 4 }, (_, i) => rect.lookupMaybe(i, PDFNumber)?.asNumber())
    if (coords.some(v => v === undefined)) continue
    const [x, y, x2, y2] = coords as [number, number, number, number]
    const box = {
      x: x - crop.x,
      y: crop.y + crop.height - y2,
      w: x2 - x,
      h: y2 - y,
    }
    const paragraph = source.paragraphs.find(p => intersects(p.box, box))
    const placed = layout.paragraphs.find(p => p.id === paragraph?.id && p.fits)
    if (!paragraph || !placed) continue
    const original = paragraph.characters
      .filter((c) => {
        const midX = c.visualBox.x + c.visualBox.w / 2
        const midY = c.visualBox.y + c.visualBox.h / 2
        return midX >= box.x && midX <= box.x + box.w && midY >= box.y && midY <= box.y + box.h
      })
      .map(c => c.text)
      .join('')
      .replace(/\s/g, '')
    if (!original) continue
    const chars = placed.units
      .flatMap((u, uIndex) => Array.from(u.text).map(ch => ({ ch, index: uIndex })))
      .filter(c => !/\s/u.test(c.ch))
    const translated = chars.map(c => c.ch).join('')
    const start = translated.indexOf(original)
    if (start < 0) continue
    const startChars = Array.from(translated.slice(0, start)).length
    const covered = new Set(
      chars.slice(startChars, startChars + Array.from(original).length).map(c => c.index),
    )
    const rows = new Map<number, PlacedUnit[]>()
    placed.units.forEach((unit, i) => {
      if (covered.has(i)) {
        const row = rows.get(unit.y) ?? []
        row.push(unit)
        rows.set(unit.y, row)
      }
    })
    for (const units of rows.values()) {
      const hit = unionBoxes(
        units.map(u => ({
          x: u.x,
          y: u.y - u.height,
          w: u.width,
          h: u.height,
        })),
      )
      const moved = annotation.clone()
      moved.set(
        PDFName.of('Rect'),
        page.doc.context.obj([
          crop.x + hit.x,
          crop.y + crop.height - hit.y - hit.h,
          crop.x + hit.x + hit.w,
          crop.y + crop.height - hit.y,
        ]),
      )
      additions.push(moved)
    }
    annotations.remove(index)
  }
  for (const annotation of additions) {
    page.node.addAnnot(page.doc.context.register(annotation))
  }
}

type FormulaUnit = PlacedUnit & { formula: Formula }
type FormulaGlyph = { font: PDFName, code: string, source: PDFEmbeddedPage }
const GLYPHS_PER_FONT = 255

function formulaGlyphs(
  target: PDFPage,
  page: PDFEmbeddedPage,
  units: readonly FormulaUnit[],
): Map<PlacedUnit, FormulaGlyph> {
  const { context } = target.doc
  const glyphs = new Map<PlacedUnit, FormulaGlyph>()
  for (let offset = 0; offset < units.length; offset += GLYPHS_PER_FONT) {
    const batch = units.slice(offset, offset + GLYPHS_PER_FONT)
    const procedures: Record<string, PDFRef> = {}
    const widths: number[] = []
    const mappings: string[] = []
    const codes = batch.map((_, index) => toHexStringOfMinLength(index + 1, 2))
    let maxWidth = 0
    let maxHeight = 0
    for (const [index, { formula }] of batch.entries()) {
      const { w, h } = formula.box
      const code = codes[index]!
      procedures[`g${code}`] = context.register(
        context.contentStream([
          PDFOperator.of(
            PDFOperatorNames.Type3D1,
            [w, 0, 0, 0, w, h].map(PDFNumber.of),
          ),
          rectangle(0, 0, w, h),
          fill(),
        ]),
      )
      widths.push(w)
      maxWidth = Math.max(maxWidth, w)
      maxHeight = Math.max(maxHeight, h)
      if (formula.text) {
        const unicode = Array.from(utf16Encode(formula.text, false), value =>
          toHexStringOfMinLength(value, 4),
        ).join('')
        mappings.push(`<${code}> <${unicode}>`)
      }
    }
    const toUnicode = context.register(
      context.flateStream(
        [
          '/CIDInit /ProcSet findresource begin',
          '12 dict begin',
          'begincmap',
          '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
          '/CMapName /Adobe-Identity-UCS def',
          '/CMapType 2 def',
          '1 begincodespacerange',
          '<00> <FF>',
          'endcodespacerange',
          ...Array.from(
            { length: Math.ceil(mappings.length / 100) },
            (_, index) => {
              const entries = mappings.slice(index * 100, (index + 1) * 100)
              return [`${entries.length} beginbfchar`, ...entries, 'endbfchar']
            },
          ).flat(),
          'endcmap',
          'CMapName currentdict /CMap defineresource pop',
          'end',
          'end',
        ].join('\n'),
      ),
    )
    const fontBox = [0, 0, maxWidth, maxHeight]
    const descriptor = context.register(
      context.obj({
        Type: 'FontDescriptor',
        FontName: 'ReflowFormula',
        Flags: 4,
        FontBBox: fontBox,
        Ascent: maxHeight,
        Descent: 0,
        CapHeight: maxHeight,
        ItalicAngle: 0,
        StemV: 0,
      }),
    )
    const fontRef = context.register(
      context.obj({
        Type: 'Font',
        Subtype: 'Type3',
        Name: 'ReflowFormula',
        BaseFont: 'ReflowFormula',
        FontBBox: fontBox,
        FontMatrix: [1, 0, 0, 1, 0, 0],
        CharProcs: procedures,
        Encoding: {
          Type: 'Encoding',
          Differences: [1, ...Object.keys(procedures)],
        },
        FirstChar: 1,
        LastChar: batch.length,
        Widths: widths,
        FontDescriptor: descriptor,
        ToUnicode: toUnicode,
      }),
    )
    const font = target.node.newFontDictionary('ReflowFormula', fontRef)
    batch.forEach((unit, index) => {
      glyphs.set(unit, { font, code: codes[index]!, source: page })
    })
  }
  return glyphs
}

async function embedFormulaPages(
  pdf: PDFDocument,
  pages: readonly PageLayout[],
  source: PDFDocument,
): Promise<Map<number, Map<PlacedUnit, FormulaGlyph>>> {
  const entries = pages.flatMap((page) => {
    const units = page.paragraphs
      .filter(p => p.fits)
      .flatMap(paragraph =>
        paragraph.units.filter((unit): unit is FormulaUnit =>
          Boolean(unit.formula && unit.formula.box.w > 0 && unit.formula.box.h > 0),
        ),
      )
    return units.length > 0 ? [{ index: page.index, units }] : []
  })
  if (entries.length === 0) return new Map()
  const originals = entries.map(({ index }) => {
    const page = source.getPage(index)
    page.node.delete(PDFName.of('Annots'))
    return page
  })
  const embedded = await pdf.embedPages(
    originals,
    originals.map((page) => {
      const { x, y, width, height } = visiblePageBox(page)
      return { left: x, bottom: y, right: x + width, top: y + height }
    }),
  )
  return new Map(
    entries.map(({ index, units }, position) => [
      index,
      formulaGlyphs(pdf.getPage(index), embedded[position]!, units),
    ]),
  )
}

function drawFormulaGlyph(
  target: PDFPage,
  glyph: FormulaGlyph,
  unit: PlacedUnit,
  box: Formula['box'],
  x: number,
  y: number,
): void {
  const { context } = target.doc
  const { w, h } = box
  const scaleX = unit.width / w
  const scaleY = unit.height / h
  const resources = target.node.normalizedEntries().Resources
  const patternKey = PDFName.of('Pattern')
  let patterns = resources.lookupMaybe(patternKey, PDFDict)
  if (!patterns) {
    patterns = context.obj({})
    resources.set(patternKey, patterns)
  }
  const pattern = patterns.uniqueKey('ReflowFormula')
  patterns.set(
    pattern,
    context.register(
      context.contentStream(
        [
          pushGraphicsState(),
          rectangle(0, 0, w, h),
          clip(),
          endPath(),
          concatTransformationMatrix(
            1,
            0,
            0,
            1,
            -box.x,
            box.y + h - glyph.source.height,
          ),
          drawObject('Source'),
          popGraphicsState(),
        ],
        {
          Type: 'Pattern',
          PatternType: 1,
          PaintType: 1,
          TilingType: 1,
          BBox: [0, 0, w, h],
          XStep: w,
          YStep: h,
          Matrix: [scaleX, 0, 0, scaleY, x, y],
          Resources: { XObject: { Source: glyph.source.ref } },
        },
      ),
    ),
  )
  target.pushOperators(
    pushGraphicsState(),
    PDFOperator.of(PDFOperatorNames.NonStrokingColorspace, [patternKey]),
    PDFOperator.of(PDFOperatorNames.NonStrokingColorN, [pattern]),
    rectangle(x, y, unit.width, unit.height),
    fill(),
    popGraphicsState(),
    pushGraphicsState(),
    beginText(),
    setFontAndSize(glyph.font, 1),
    setTextRenderingMode(TextRenderingMode.Invisible),
    setTextMatrix(scaleX, 0, 0, scaleY, x, y),
    showText(PDFHexString.of(glyph.code)),
    endText(),
    popGraphicsState(),
  )
}

/**
 * Wrap a StandardFont when no CJK font is available (`404` on `/agentero/api/pdf/cjk-font`)
 * so Latin translations still measure and draw cleanly without throwing WinAnsi encoding errors.
 */
function safeStandardFontAdapter(font: PdfLibFont): {
  metrics: PDFFont
  font: PdfLibFont
  sanitize: (text: string) => string
} {
  const sanitize = (text: string): string => {
    let out = ''
    for (const ch of text) {
      try {
        font.encodeText(ch)
        out += ch
      } catch {
        out += '?'
      }
    }
    return out
  }
  return {
    font,
    sanitize,
    metrics: {
      encodeText: (text: string) => font.encodeText(sanitize(text)),
      widthOfTextAtSize: (text: string, size: number) => font.widthOfTextAtSize(sanitize(text), size),
      heightAtSize: (size: number, options?: { descender: boolean }) => font.heightAtSize(size, options),
    },
  }
}

export interface BuildTranslatedPdfOptions {
  /** Original PDF file bytes. */
  sourcePdfBytes: ArrayBuffer | Uint8Array
  /** Extracted Reflow IR across pages. */
  ir: ReflowDocument
  /** Map of `paragraph.id -> translatedProtectedText`. */
  translations: ReadonlyMap<string, string>
  /** Optional CJK `.ttf`/`.otf` bytes from `GET /agentero/api/pdf/cjk-font`; falls back to StandardFonts if omitted. */
  cjkFontBytes?: Uint8Array
  /** Optional common-scale harmonization across pages (default `true`). */
  commonScale?: boolean
  signal?: AbortSignal
  onProgress?: (ratio: number) => void
}

export interface BuildTranslatedPdfResult {
  bytes: Uint8Array
  pages: PageLayout[]
  usedCjkFont: boolean
}

/**
 * Build a standalone translated PDF by white-outing replaced prose paragraph
 * boxes on a copy of the source PDF (keeping figures, vector math formulas,
 * images, table rules, and links intact) and drawing reflowed translated units.
 */
export async function buildStandaloneTranslatedPdf(
  options: BuildTranslatedPdfOptions,
): Promise<BuildTranslatedPdfResult> {
  const {
    sourcePdfBytes,
    ir,
    translations,
    cjkFontBytes,
    commonScale = true,
    signal,
    onProgress,
  } = options

  signal?.throwIfAborted()
  const rawBytes = sourcePdfBytes instanceof Uint8Array
    ? sourcePdfBytes
    : new Uint8Array(sourcePdfBytes)
  const pdf = await PDFDocument.load(rawBytes, { ignoreEncryption: true })
  signal?.throwIfAborted()

  const regular = await pdf.embedFont(StandardFonts.TimesRoman)
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold)
  const italic = await pdf.embedFont(StandardFonts.TimesRomanItalic)
  const boldItalic = await pdf.embedFont(StandardFonts.TimesRomanBoldItalic)

  let cjkEmbedded: PdfLibFont | undefined
  if (cjkFontBytes !== undefined && cjkFontBytes.byteLength > 0) {
    pdf.registerFontkit(fontkit)
    try {
      cjkEmbedded = await pdf.embedFont(cjkFontBytes, {
        subset: true,
        features: { liga: false, clig: false },
      })
    } catch {
      try {
        cjkEmbedded = await pdf.embedFont(cjkFontBytes, {
          subset: false,
          features: { liga: false, clig: false },
        })
      } catch {
        cjkEmbedded = undefined
      }
    }
  }

  const fallbackRegular = safeStandardFontAdapter(await pdf.embedFont(StandardFonts.Helvetica))
  const fallbackBold = safeStandardFontAdapter(await pdf.embedFont(StandardFonts.HelveticaBold))

  const drawFonts: Record<FontKey, { font: PdfLibFont, sanitize?: (text: string) => string }> = {
    regular: { font: regular },
    bold: { font: bold },
    italic: { font: italic },
    boldItalic: { font: boldItalic },
    cjk: cjkEmbedded ? { font: cjkEmbedded } : { font: fallbackRegular.font, sanitize: fallbackRegular.sanitize },
    cjkBold: cjkEmbedded ? { font: cjkEmbedded } : { font: fallbackBold.font, sanitize: fallbackBold.sanitize },
  }

  const metricFonts: ReflowFonts = {
    regular,
    bold,
    italic,
    boldItalic,
    cjk: cjkEmbedded ?? fallbackRegular.metrics,
    cjkBold: cjkEmbedded ?? fallbackBold.metrics,
  }

  signal?.throwIfAborted()
  const pages = layoutReflowDocument(ir, translations, metricFonts, commonScale)
  onProgress?.(0.2)

  // Embed untouched source pages for any inline vector math formulas inside translated paragraphs.
  const hasInlineFormulas = pages.some(page =>
    page.paragraphs.some(p => p.fits && p.units.some(u => Boolean(u.formula && u.formula.box.w > 0 && u.formula.box.h > 0))),
  )
  let formulaPages: Map<number, Map<PlacedUnit, FormulaGlyph>> | undefined
  if (hasInlineFormulas) {
    try {
      const cleanSource = await PDFDocument.load(rawBytes, { ignoreEncryption: true })
      formulaPages = await embedFormulaPages(pdf, pages, cleanSource)
    } catch {
      formulaPages = undefined
    }
  }

  const sourcePageByIndex = new Map(ir.pages.map(p => [p.index, p]))
  const pageCount = pdf.getPageCount()

  for (const [idx, pageLayout] of pages.entries()) {
    signal?.throwIfAborted()
    if (pageLayout.index < 0 || pageLayout.index >= pageCount) continue
    const target = pdf.getPage(pageLayout.index)
    if (target.getRotation().angle !== 0) continue

    const sourcePage = sourcePageByIndex.get(pageLayout.index)
    if (sourcePage) {
      try {
        relocateReflowLinks(target, sourcePage, pageLayout)
      } catch {
        // Non-fatal if a malformed annotation dictionary exists in source PDF.
      }
    }

    const crop = visiblePageBox(target)
    const fittedParagraphs = pageLayout.paragraphs.filter(p => p.fits && p.units.length > 0)

    // 1. White-out replaced prose paragraph boxes (figures, display math, and images outside stay untouched).
    for (const paragraph of fittedParagraphs) {
      const sb = paragraph.sourceBox
      if (sb.w <= 0 || sb.h <= 0) continue
      target.drawRectangle({
        x: crop.x + sb.x,
        y: crop.y + crop.height - sb.y - sb.h,
        width: sb.w,
        height: sb.h,
        color: rgb(1, 1, 1),
      })
    }

    // 2. Draw reflowed translated units and inline vector formula clips.
    for (const paragraph of fittedParagraphs) {
      for (const unit of paragraph.units) {
        if (unit.formula) {
          const f = unit.formula.box
          if (f.w <= 0 || f.h <= 0) continue
          const glyph = formulaPages?.get(pageLayout.index)?.get(unit)
          if (glyph) {
            drawFormulaGlyph(
              target,
              glyph,
              unit,
              f,
              crop.x + unit.x,
              crop.y + crop.height - unit.y,
            )
          } else if (unit.formula.text) {
            const entry = drawFonts.regular
            try {
              target.drawText(unit.formula.text, {
                x: crop.x + unit.x,
                y: crop.y + crop.height - unit.y,
                size: unit.fontSize,
                font: entry.font,
                color: rgb(unit.color.r / 255, unit.color.g / 255, unit.color.b / 255),
              })
            } catch {
              // Skip unencodable fallback formula text
            }
          }
          continue
        }

        if (!unit.text) continue
        const entry = drawFonts[unit.font] ?? drawFonts.cjk
        const drawStr = entry.sanitize ? entry.sanitize(unit.text) : unit.text
        if (!drawStr) continue
        target.drawText(drawStr, {
          x: crop.x + unit.x,
          y: crop.y + crop.height - unit.y,
          size: unit.fontSize,
          font: entry.font,
          color: rgb(
            Math.max(0, Math.min(1, unit.color.r / 255)),
            Math.max(0, Math.min(1, unit.color.g / 255)),
            Math.max(0, Math.min(1, unit.color.b / 255)),
          ),
        })
      }
    }

    onProgress?.(0.2 + 0.7 * ((idx + 1) / Math.max(1, pages.length)))
  }

  signal?.throwIfAborted()
  const bytes = await pdf.save()
  onProgress?.(1)
  return {
    bytes,
    pages,
    usedCjkFont: cjkEmbedded !== undefined,
  }
}

/** Chunk-safe `Uint8Array -> base64` encoder for multi-MB PDFs (Browser & Node). */
export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

/** Compute default translated PDF filename `<stem>.<lang>.pdf`. */
export function translatedPdfFilename(paperPath: string, targetLang: string): string {
  const cleanPath = paperPath.replaceAll('\\', '/').replace(/\/+$/, '')
  const last = cleanPath.slice(cleanPath.lastIndexOf('/') + 1).replace(/\.[pP][dD][fF]$/, '') || 'paper'
  const lang = targetLang.trim().replace(/[^A-Za-z0-9_-]/g, '') || 'zh-CN'
  return `${last}.${lang}.pdf`
}

/** Trigger a browser `.pdf` file download. */
export function triggerPdfDownload(bytes: Uint8Array, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const blob = new Blob([copy.buffer], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => { URL.revokeObjectURL(url) }, 5_000)
}
