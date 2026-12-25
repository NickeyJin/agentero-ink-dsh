import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import { layoutReflowDocument } from '../src/client/translation/layout'
import {
  buildStandaloneTranslatedPdf,
  translatedPdfFilename,
  uint8ToBase64,
} from '../src/client/translation/pdf-export'
import {
  buildParagraphPairingModel,
  createSentenceHoverBus,
  hitTestSourceSentence,
  mapPairedSentenceIndexes,
  readSourcePeekEnabled,
  splitLayoutSentences,
  writeSourcePeekEnabled,
} from '../src/client/translation/sentence-pairing'
import type { CharacterStyle, Paragraph, ReflowDocument } from '../src/client/translation/types'

const baseStyle: CharacterStyle = {
  font: 'Times-Roman',
  size: 11,
  bold: false,
  italic: false,
  color: { r: 20, g: 20, b: 20 },
}

const dummyFont = {
  encodeText: () => '',
  widthOfTextAtSize: (text: string, size: number) => Array.from(text).length * size * 0.75,
  heightAtSize: (size: number, options?: { descender: boolean }) => size * (options?.descender === false ? 0.8 : 1),
}
const dummyFonts = {
  regular: dummyFont,
  bold: dummyFont,
  italic: dummyFont,
  boldItalic: dummyFont,
  cjk: dummyFont,
  cjkBold: dummyFont,
}

test('splitLayoutSentences protects academic abbreviations, decimals, and splits CJK & Latin sentences', () => {
  const enSentences = splitLayoutSentences(
    '1. As shown in Fig. 2 and Vaswani et al. (2017), accuracy reaches 98.4% (e.g. on WMT). Self-attention scales well! Does it generalize?',
  )
  assert.deepEqual(enSentences, [
    '1. As shown in Fig. 2 and Vaswani et al. (2017), accuracy reaches 98.4% (e.g. on WMT).',
    'Self-attention scales well!',
    'Does it generalize?',
  ])

  const zhSentences = splitLayoutSentences('如图 2 所示，准确率达到 98.4%。自注意力机制扩展性极佳！它能泛化吗？')
  assert.deepEqual(zhSentences, [
    '如图 2 所示，准确率达到 98.4%。',
    '自注意力机制扩展性极佳！',
    '它能泛化吗？',
  ])
})

test('paragraph sentence pairing aligns source & translated units, hit-tests boxes, and syncs hover bus', () => {
  const sourceText = 'Transformers replace recurrence. Attention links all tokens.'
  const chars = Array.from(sourceText, (ch, idx) => ({
    index: idx,
    text: ch,
    box: { x: 40 + idx * 5, y: idx < 32 ? 100 : 116, w: 5, h: 11 },
    visualBox: { x: 40 + idx * 5, y: idx < 32 ? 100 : 116, w: 5, h: 11 },
    style: baseStyle,
  }))
  const paragraph: Paragraph = {
    id: 'p-1',
    pageIndex: 0,
    box: { x: 40, y: 96, w: 360, h: 48 },
    characters: chars,
    formulas: [],
    styles: {},
    source: sourceText,
    protectedText: sourceText,
    style: baseStyle,
    firstLineIndent: 0,
    heading: false,
  }
  const translated = 'Transformer 取代了循环结构。注意力机制连接所有词元。'
  const pageLayout = layoutReflowDocument(
    { version: 2, pages: [{ index: 0, width: 612, height: 792, paragraphs: [paragraph], obstacles: [] }] },
    new Map([['p-1', translated]]),
    dummyFonts,
  )[0]!
  const layout = pageLayout.paragraphs[0]!
  const model = buildParagraphPairingModel(paragraph, translated, layout)

  assert.equal(model.sourceSentences.length, 2)
  assert.equal(model.translatedSentences.length, 2)
  assert.deepEqual(mapPairedSentenceIndexes(0, 2, 2), [0])
  assert.deepEqual(mapPairedSentenceIndexes(1, 2, 2), [1])
  assert.deepEqual(mapPairedSentenceIndexes(0, 1, 2), [0, 1])

  const hit0 = hitTestSourceSentence([model], 60, 105)
  assert.equal(hit0?.sourceSentenceIndex, 0)
  const hit1 = hitTestSourceSentence([model], 40 + 40 * 5, 120)
  assert.equal(hit1?.sourceSentenceIndex, 1)

  const bus = createSentenceHoverBus()
  let updates = 0
  const off = bus.subscribe(() => { updates += 1 })
  bus.setHover({
    pageIndex: 0,
    paragraphId: 'p-1',
    fromRole: 'translation',
    sourceSentenceIndexes: [1],
    translatedSentenceIndexes: [1],
    sourceFull: sourceText,
    sourceRange: { start: 33, end: sourceText.length },
    sourceQuote: 'Attention links all tokens.',
  })
  assert.equal(updates, 1)
  assert.equal(bus.getSnapshot()?.sourceQuote, 'Attention links all tokens.')
  bus.setHover(null)
  assert.equal(bus.getSnapshot(), null)
  off()

  const mem = new Map<string, string>()
  const store = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v) },
  }
  assert.equal(readSourcePeekEnabled(store), true)
  writeSourcePeekEnabled(false, store)
  assert.equal(readSourcePeekEnabled(store), false)
  writeSourcePeekEnabled(true, store)
  assert.equal(readSourcePeekEnabled(store), true)
})

test('buildStandaloneTranslatedPdf exports valid PDF with StandardFonts fallback and with embedded TTF font', async () => {
  const srcDoc = await PDFDocument.create()
  const srcFont = await srcDoc.embedFont(StandardFonts.TimesRoman)
  const p1 = srcDoc.addPage([612, 792])
  p1.drawText('Original English paragraph on page one.', { x: 72, y: 700, size: 12, font: srcFont })
  // Non-prose vector figure rectangle below the paragraph that must survive untouched
  p1.drawRectangle({ x: 72, y: 400, width: 200, height: 120, color: rgb(0.2, 0.4, 0.8) })
  const p2 = srcDoc.addPage([612, 792])
  p2.drawText('Second page conclusion text.', { x: 72, y: 700, size: 12, font: srcFont })
  const srcBytes = await srcDoc.save()

  const makeParagraph = (id: string, pageIndex: number, text: string): Paragraph => ({
    id,
    pageIndex,
    box: { x: 72, y: 76, w: 420, h: 40 },
    characters: [],
    formulas: [],
    styles: {},
    source: text,
    protectedText: text,
    style: { ...baseStyle, size: 12 },
    firstLineIndent: 0,
    heading: false,
  })

  const ir: ReflowDocument = {
    version: 2,
    pages: [
      { index: 0, width: 612, height: 792, paragraphs: [makeParagraph('p0', 0, 'Original English paragraph on page one.')], obstacles: [] },
      { index: 1, width: 612, height: 792, paragraphs: [makeParagraph('p1', 1, 'Second page conclusion text.')], obstacles: [] },
    ],
  }

  // 1) Fallback mode (no CJK font -> 404 on /agentero/api/pdf/cjk-font)
  const latinOut = await buildStandaloneTranslatedPdf({
    sourcePdfBytes: srcBytes,
    ir,
    translations: new Map([
      ['p0', 'Traduction francaise du premier paragraphe.'],
      ['p1', 'Conclusion de la deuxieme page.'],
    ]),
  })
  assert.equal(latinOut.usedCjkFont, false)
  assert.equal(latinOut.pages.length, 2)
  const reloadedLatin = await PDFDocument.load(latinOut.bytes)
  assert.equal(reloadedLatin.getPageCount(), 2)
  assert.ok(uint8ToBase64(latinOut.bytes).startsWith('JVBERi0'))
  assert.equal(translatedPdfFilename('papers/Transformers/1706.03762', 'zh-CN'), '1706.03762.zh-CN.pdf')

  // 2) Embedded TTF mode if a system .ttf exists on this machine
  let ttfBytes: Uint8Array | undefined
  for (const candidate of [
    '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
    '/Library/Fonts/Arial Unicode.ttf',
    '/System/Library/Fonts/Supplemental/Arial.ttf',
  ]) {
    try {
      ttfBytes = new Uint8Array(await readFile(candidate))
      break
    } catch {
      // Try next candidate
    }
  }
  if (ttfBytes !== undefined) {
    const isCjkCapable = ttfBytes.byteLength > 5_000_000
    const ttfOut = await buildStandaloneTranslatedPdf({
      sourcePdfBytes: srcBytes,
      ir,
      translations: new Map([
        ['p0', isCjkCapable ? '第一页的中文排版译文段落。' : 'Embedded TTF translated paragraph one.'],
        ['p1', isCjkCapable ? '第二页的结论中文译文。' : 'Embedded TTF conclusion on page two.'],
      ]),
      cjkFontBytes: ttfBytes,
    })
    assert.equal(ttfOut.usedCjkFont, true)
    const reloadedTtf = await PDFDocument.load(ttfOut.bytes)
    assert.equal(reloadedTtf.getPageCount(), 2)
  }
})
