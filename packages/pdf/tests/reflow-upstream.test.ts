import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PdfDocumentObject, PdfEngine } from '@embedpdf/models'
import { extractReflowDocument, paragraphFromCharacters } from '../src/client/translation/extract'
import { fontFamilyFor, sourceFontFace } from '../src/client/translation/fonts'
import { layoutParagraph, layoutReflowDocument, type ReflowFonts } from '../src/client/translation/layout'
import { groupReadingLines } from '../src/client/translation/reading-order'
import { parseLayoutRegions, type PdfLayoutRegion } from '../src/client/translation/regions'
import { listTranslatableLayoutRegions, withoutPreservedItems } from '../src/client/translation/translatable'
import { preservedLayoutRegions } from '../src/client/translation/translation-exclusions'
import type { Character, CharacterStyle, ReflowPage } from '../src/client/translation/types'

const style: CharacterStyle = { font: 'Times', size: 10, bold: false, italic: false, color: { r: 0, g: 0, b: 0 } }
function chars(text: string, change?: (c: Character) => Character): Character[] {
  return Array.from(text, (text, index) => {
    const c: Character = { index, text, box: { x: 10 + index * 5, y: 10, w: 5, h: 10 }, visualBox: { x: 10 + index * 5, y: 12, w: 5, h: 7 }, style }
    return change?.(c) ?? c
  })
}
const metric = {
  encodeText: () => ({}),
  widthOfTextAtSize: (text: string, size: number) => Array.from(text).reduce((n, c) => n + (/[\u4e00-\u9fff，。]/u.test(c) ? size : size * 0.5), 0),
  heightAtSize: (size: number) => size,
}
const fonts: ReflowFonts = { regular: metric, bold: metric, italic: metric, boldItalic: metric, cjk: metric, cjkBold: metric }

// --- Bibliography and front-matter preservation (b0db183fd, e1449532e, 5405b3c63) ---

const PAGE = { width: 300, height: 400 }
const region = (id: string, pageIndex: number, text: string, y: number, kind = 'text', label = kind): PdfLayoutRegion => ({
  id, pageIndex, kind, label, text, score: 1, readingOrder: y,
  rect: { x: 20, y: y - 12, w: 260, h: 20 },
  bbox: { x: 20 / PAGE.width, y: (y - 12) / PAGE.height, w: 260 / PAGE.width, h: 20 / PAGE.height },
})
const regions = [
  region('body', 0, 'Body cites [1].', 40),
  region('heading', 0, 'References', 100, 'header'),
  region('ref', 0, '[1] Smith. A reference. 2024.', 140, 'text', 'reference'),
  region('ref-only', 1, '[2] Jones. Another reference. 2025.', 40, 'text', 'reference_content'),
  region('appendix', 2, 'A. Appendix', 40, 'header'),
  region('appendix-body', 2, 'Additional experiments.', 80),
]

/** Minimal PdfEngine: one Times run per region line, 5pt glyph advance. */
function fakeEngine(lines: readonly { pageIndex: number, text: string, y: number }[]): { engine: PdfEngine, doc: PdfDocumentObject } {
  const task = <T>(value: T) => ({ toPromise: async () => value })
  const pageLines = (index: number) => lines.filter(l => l.pageIndex === index)
  const doc = { id: 'fake', pageCount: 3, pages: [0, 1, 2].map(index => ({ index, size: PAGE, rotation: 0 })) } as unknown as PdfDocumentObject
  const engine = {
    getPageGlyphs: (_doc: unknown, page: { index: number }) => task(pageLines(page.index).flatMap(line =>
      Array.from(line.text, (_c, i) => ({ origin: { x: 20 + i * 5, y: line.y - 10 }, size: { width: 5, height: 10 } })))),
    getPageTextRuns: (_doc: unknown, page: { index: number }) => {
      let charIndex = 0
      return task({ runs: pageLines(page.index).map(line => {
        const run = { text: line.text, charIndex, charCount: line.text.length, fontSize: 10, rect: { origin: { x: 20, y: line.y - 10 }, size: { width: line.text.length * 5, height: 10 } },
          font: { name: 'Times-Roman', familyName: 'Times', weight: 400, italic: false, monospaced: false, embedded: true }, color: { red: 0, green: 0, blue: 0, alpha: 255 } }
        charIndex += line.text.length
        return run
      }) })
    },
    getTextSlices: (_doc: unknown, slices: { pageIndex: number, charIndex: number }[]) => task(slices.map(s => pageLines(s.pageIndex).map(l => l.text).join('')[s.charIndex] ?? '')),
    renderPageRaw: () => { throw new Error('raster not expected') },
  } as unknown as PdfEngine
  return { engine, doc }
}

test('bibliography, its heading and continuation pages stay out of the reflow IR', async () => {
  const { engine, doc } = fakeEngine(regions.map(r => ({ pageIndex: r.pageIndex, text: r.text ?? '', y: r.readingOrder })))
  // Even when every text-like region is requested, preserved characters never become paragraphs.
  const items = regions.map(({ id, pageIndex, kind, bbox }) => ({ id, pageIndex, kind, bbox }))
  const ir = await extractReflowDocument(engine, doc, items, regions, new AbortController().signal)
  const ids = ir.pages.flatMap(p => p.paragraphs.map(q => q.id))
  assert.deepEqual(ids.sort(), ['appendix', 'appendix-body', 'body'])
  const body = ir.pages[0]!.paragraphs.find(p => p.id === 'body')!
  assert.ok(body.source.includes('[1]'))
  const excluded = ir.pages[0]!.coverage!.filter(c => c.disposition === 'excluded').map(c => c.text).join('')
  assert.ok(excluded.includes('References') && excluded.includes('Smith'))
})

test('translatable list skips preserved regions and keeps appendices', () => {
  const preserved = preservedLayoutRegions(regions)
  assert.equal(preserved.get('ref'), 'reference')
  assert.equal(preserved.get('ref-only'), 'reference')
  assert.equal(preserved.get('heading'), 'reference')
  assert.deepEqual(listTranslatableLayoutRegions(regions).map(r => r.id), ['body', 'appendix', 'appendix-body'])
  const cached = [{ id: 'x', pageIndex: 0, bbox: { ...regions[2]!.bbox, w: regions[2]!.bbox.w / 2 } }, { id: 'body', pageIndex: 0, bbox: regions[0]!.bbox }]
  assert.deepEqual(withoutPreservedItems(cached, regions).map(i => i.id), ['body'])
})

test('low-confidence reference labels do not erase prose', () => {
  const weak = [{ ...regions[2]!, score: 0.2 }]
  assert.equal(preservedLayoutRegions(weak).size, 0)
})

test('layout.json text, title and sourceStyle survive parsing', () => {
  const [parsed] = parseLayoutRegions({ regions: [{ ...regions[1], title: 'T', captionRole: 'bogus', sourceStyle: { fontSize: 0.03, bold: true, italic: false } }] })
  assert.equal(parsed?.text, 'References'); assert.equal(parsed?.title, 'T'); assert.equal(parsed?.captionRole, undefined)
  assert.deepEqual(parsed?.sourceStyle, { fontSize: 0.03, bold: true, italic: false })
})

// --- Font-size line ordering (0a499aa5d) ---

test('padded FontBBox glyphs group by em size, not box height', () => {
  // 8pt text drawn with 29pt-tall boxes on a 10pt line pitch.
  const words = [{ x: 0, y: 0, t: 'a1' }, { x: 50, y: 0, t: 'a2' }, { x: 0, y: 10, t: 'b1' }, { x: 50, y: 10, t: 'b2' }]
  const padded = groupReadingLines(words, w => ({ x: w.x, y: w.y, width: 40, height: 29 }))
  assert.equal(padded.length, 1, 'box-height tolerance merges both lines')
  const sized = groupReadingLines(words, w => ({ x: w.x, y: w.y, width: 40, height: 29, size: 8 }))
  assert.deepEqual(sized.map(l => l.items.map(w => w.t)), [['a1', 'a2'], ['b1', 'b2']])
})

test('paragraph text keeps line order with padded glyph boxes', () => {
  const line = (text: string, y: number, offset: number) => Array.from(text, (t, i): Character => ({
    index: offset + i, text: t, box: { x: 10 + i * 4, y: y - 21, w: 4, h: 29 }, visualBox: { x: 10 + i * 4, y: y - 6, w: 4, h: 6 }, style: { ...style, size: 8 },
  }))
  const first = line('first line', 20, 0), second = line('second row', 30, 100)
  const p = paragraphFromCharacters('p', 0, { x: 10, y: 0, w: 100, h: 40 }, [...second, ...first], [], false)
  assert.equal(p.source.replace(/\s+/gu, ' ').trim(), 'first line second row')
})

// --- Inline formula anchoring (024ed930e, 20834d7c6) ---

test('TeX symbol fonts are protected as one inline formula', () => {
  const p = paragraphFromCharacters('p', 0, { x: 10, y: 10, w: 200, h: 40 },
    chars('Use N = 6 layers', c => ({ ...c, style: { ...style, font: c.index >= 4 && c.index <= 8 ? 'txsys' : 'Times' } })), [], false)
  assert.deepEqual(p.formulas.map(f => f.text), ['N = 6'])
  assert.ok(p.protectedText.includes('Use ⟪F0⟫ layers'))
})

test('formula snippet baseline keeps a tall delimiter descender', () => {
  const input = chars('a] ∈', c => ({
    ...c,
    style: { ...style, font: c.text === 'a' || c.text === ' ' ? 'Times' : 'txsys' },
    box: c.text === ']' ? { ...c.box, y: 4, h: 18 } : c.text === '∈' ? { ...c.box, y: 12, h: 7 } : c.box,
    visualBox: c.text === ']' ? { x: c.box.x, y: 5, w: c.box.w, h: 18 } : { x: c.box.x, y: 12, w: c.box.w, h: 7 },
  }))
  const p = paragraphFromCharacters('p', 0, { x: 10, y: 10, w: 200, h: 40 }, input, [], false)
  assert.equal(p.formulas.length, 1)
  assert.ok((p.formulas[0]?.baselineOffset ?? 0) > 4)
})

test('a placed inline formula sits on the same line as its neighbouring text', () => {
  const p = paragraphFromCharacters('p', 0, { x: 10, y: 10, w: 200, h: 40 },
    chars('Use N = 6 layers', c => ({ ...c, style: { ...style, font: c.index >= 4 && c.index <= 8 ? 'txsys' : 'Times' } })), [], false)
  const page: ReflowPage = { index: 0, width: 300, height: 400, paragraphs: [p], obstacles: [] }
  const layout = layoutParagraph(p, '使用 ⟪F0⟫ 层', page, fonts)
  assert.ok(layout.fits)
  const formula = layout.units.find(u => u.formula)!
  const text = layout.units.filter(u => !u.formula && u.text.trim())
  assert.ok(text.length > 0 && text.every(u => u.y === text[0]!.y))
  // Formula raster bottom stays within one line of the text baseline.
  assert.ok(Math.abs(formula.y + formula.height - (p.formulas[0]!.baselineOffset ?? 0) - text[0]!.y) < p.style.size)
  assert.ok(layout.units.every(u => typeof u.translatedOffset === 'number'))
})

// --- TOC rows (c73996148) ---

test('a merged table-of-contents region keeps one row per entry', () => {
  const rows = ['1 Introduction 1', '1.1 Background 3', '2 Method 5']
  const characters = rows.flatMap((row, r) => Array.from(row, (t, i): Character => ({
    index: r * 100 + i, text: t, box: { x: 20 + i * 5, y: 40 + r * 14, w: 5, h: 10 }, visualBox: { x: 20 + i * 5, y: 42 + r * 14, w: 5, h: 7 }, style })))
  const p = paragraphFromCharacters('toc', 0, { x: 20, y: 40, w: 200, h: 42 }, characters, [], false)
  const heading = paragraphFromCharacters('title', 0, { x: 10, y: 10, w: 100, h: 20 }, chars('Contents'), [], true)
  const page: ReflowPage = { index: 0, width: 300, height: 400, paragraphs: [heading, p], obstacles: [] }
  const layout = layoutReflowDocument({ version: 1, pages: [page] }, new Map([['toc', '1 引言 1 1.1 背景 3 2 方法 5']]), fonts)[0]!.paragraphs[0]!
  assert.equal(layout.id, 'toc')
  const pages = layout.units.filter(u => /^\d$/u.test(u.text) && u.x > 150)
  assert.deepEqual(pages.map(u => u.text), ['1', '3', '5'])
  assert.equal(new Set(layout.units.map(u => u.y)).size, 3)
})

// --- Fonts (358452d57 roles, DSH browser metrics) ---

test('reflow font roles follow the source face and keep CJK stacks', () => {
  assert.equal(sourceFontFace('ABCDEF+Helvetica-Bold'), 'sans')
  assert.equal(sourceFontFace('NimbusSanL-Regu'), 'sans')
  assert.equal(sourceFontFace('Times-Roman'), 'serif')
  assert.equal(sourceFontFace(undefined), 'serif')
  assert.match(fontFamilyFor('regular'), /^"Noto Serif"/u)
  assert.match(fontFamilyFor('cjk'), /Songti SC.*SimSun.*serif$/u)
  assert.match(fontFamilyFor('cjkBold', 'Arial'), /PingFang SC.*Microsoft YaHei.*Noto Sans CJK SC.*sans-serif$/u)
  assert.match(fontFamilyFor('bold', 'Arial'), /^"Noto Sans".*Helvetica/u)
})

test('per-paragraph font resolver feeds layout', () => {
  const seen: string[] = []
  const p = paragraphFromCharacters('p', 0, { x: 10, y: 10, w: 200, h: 40 }, chars('Some prose here'), [], false)
  const page: ReflowPage = { index: 0, width: 300, height: 400, paragraphs: [p], obstacles: [] }
  layoutReflowDocument({ version: 1, pages: [page] }, new Map([['p', '一些文字']]), q => { seen.push(q.id); return fonts })
  assert.ok(seen.includes('p'))
})
