import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  citationAuthors,
  citationNumbers,
  extractBibliographyFromPages,
  matchCitationText,
  matchDestinationToReference,
  mergeReferencesWithPdfLocations,
  parseCitationCheckResults,
  parsePdfReferences,
  referenceFallbackBibtex,
  referenceImportIdentifier,
} from '../src/client/citations.ts'
import {
  createJumpBackStack,
  JUMP_BACK_STACK_MAX,
  peekJumpOrigin,
  popJumpOrigin,
  pushJumpOrigin,
} from '../src/client/jump-back-stack.ts'
import {
  classifyExternalLinkUrl,
  computeDestinationPreviewRegion,
} from '../src/client/link-preview.ts'
import { en, zh } from '../src/client/locale.ts'
import {
  normalizedRegionToPdfRect,
  normalizeDragRegion,
} from '../src/client/region-crop.ts'

test('jump-back stack pushes, deduplicates near-identical scroll offsets, caps depth, and pops LIFO', () => {
  let stack = createJumpBackStack()
  assert.equal(peekJumpOrigin(stack), null)
  assert.equal(popJumpOrigin(stack), null)

  stack = pushJumpOrigin(stack, { page: 2, scrollTop: 320 })
  // Within 50px on the same page -> deduplicated
  stack = pushJumpOrigin(stack, { page: 2, scrollTop: 345 })
  assert.equal(stack.entries.length, 1)

  // Farther scroll offset on same page -> recorded
  stack = pushJumpOrigin(stack, { page: 2, scrollTop: 500 })
  // Different page with same scrollTop -> recorded
  stack = pushJumpOrigin(stack, { page: 7, scrollTop: 500 })
  assert.equal(stack.entries.length, 3)
  assert.equal(peekJumpOrigin(stack)?.page, 7)

  const firstPop = popJumpOrigin(stack)
  assert.ok(firstPop !== null)
  assert.equal(firstPop.origin.page, 7)
  assert.equal(firstPop.origin.scrollTop, 500)

  const secondPop = popJumpOrigin(firstPop.stack)
  assert.ok(secondPop !== null)
  assert.equal(secondPop.origin.page, 2)
  assert.equal(secondPop.origin.scrollTop, 500)

  // Depth cap = JUMP_BACK_STACK_MAX (20)
  let capped = createJumpBackStack()
  for (let i = 1; i <= JUMP_BACK_STACK_MAX + 5; i += 1) {
    capped = pushJumpOrigin(capped, { page: i, scrollTop: i * 100 })
  }
  assert.equal(capped.entries.length, JUMP_BACK_STACK_MAX)
  assert.equal(capped.entries[0]?.page, 6)
  assert.equal(peekJumpOrigin(capped)?.page, JUMP_BACK_STACK_MAX + 5)
})

test('citation numbers, author-year parsing, and bibliography matching work across formats', () => {
  assert.deepEqual(citationNumbers('[12]'), [12])
  assert.deepEqual(citationNumbers('[1, 3–5, 8]'), [1, 3, 4, 5, 8])
  assert.deepEqual(citationNumbers('Section 3.2'), [])

  assert.deepEqual(citationAuthors('(Vaswani et al., 2017; Devlin et al., 2019)'), [
    { author: 'Vaswani', year: '2017' },
    { author: 'Devlin', year: '2019' },
  ])

  const refs = parsePdfReferences({
    items: [
      {
        id: 'ref-1',
        number: 1,
        raw: '[1] Ashish Vaswani, Noam Shazeer. Attention Is All You Need. NeurIPS, 2017. arXiv:1706.03762',
        title: 'Attention Is All You Need',
        authors: ['Ashish Vaswani', 'Noam Shazeer'],
        year: 2017,
        venue: 'NeurIPS',
        inVault: true,
        vaultPath: 'papers/1706.03762',
      },
      {
        id: 'ref-2',
        number: 2,
        raw: '[2] Jacob Devlin, Ming-Wei Chang. BERT: Pre-training of Deep Bidirectional Transformers. NAACL, 2019. doi:10.18653/v1/N19-1423',
        title: 'BERT: Pre-training of Deep Bidirectional Transformers',
        authors: ['Jacob Devlin', 'Ming-Wei Chang'],
        year: '2019',
        venue: 'NAACL',
      },
    ],
  })

  assert.equal(refs.length, 2)
  assert.equal(refs[0]?.arxivId, '1706.03762')
  assert.equal(refs[1]?.doi, '10.18653/v1/N19-1423')
  assert.equal(referenceImportIdentifier(refs[1]), '10.18653/v1/N19-1423')
  assert.equal(referenceImportIdentifier(refs[0]), 'arXiv:1706.03762')
  assert.match(referenceFallbackBibtex(refs[0]), /@misc\{/)

  assert.deepEqual(matchCitationText('[1]', refs).map(r => r.id), ['ref-1'])
  assert.deepEqual(matchCitationText('[1-2]', refs).map(r => r.id), ['ref-1', 'ref-2'])
  assert.deepEqual(matchCitationText('(Devlin et al., 2019)', refs).map(r => r.id), ['ref-2'])

  const verdicts = parseCitationCheckResults({
    results: [
      { id: 'ref-1', status: 'verified', citationCount: 120000, venue: 'NeurIPS' },
      { id: 'ref-2', status: 'suspect', message: 'Year mismatch' },
    ],
  })
  assert.equal(verdicts.length, 2)
  assert.equal(verdicts[0]?.status, 'verified')
  assert.equal(verdicts[0]?.citationCount, 120000)
  assert.equal(verdicts[1]?.status, 'suspect')
})

test('extracts bibliography coordinates from PDF text runs and merges with host references', () => {
  const pdfRefs = extractBibliographyFromPages([
    {
      pageIndex: 8,
      pageWidth: 612,
      pageHeight: 792,
      runs: [
        { text: 'References', rect: { x: 72, y: 80, w: 90, h: 14 } },
        { text: '[1] Vaswani, A. Attention Is All You Need. NeurIPS, 2017.', rect: { x: 72, y: 110, w: 420, h: 11 } },
        { text: '[2] He, K. Deep Residual Learning for Image Recognition. CVPR, 2016.', rect: { x: 72, y: 132, w: 430, h: 11 } },
      ],
    },
  ])
  assert.equal(pdfRefs.length, 2)
  assert.equal(pdfRefs[0]?.page, 9)
  assert.equal(pdfRefs[1]?.number, 2)

  const hostOnly = parsePdfReferences({
    items: [{ id: 'ref-1', number: 1, raw: '[1] Vaswani', title: 'Attention Is All You Need', inVault: true, vaultPath: 'papers/1706.03762' }],
  })
  const merged = mergeReferencesWithPdfLocations(hostOnly, pdfRefs)
  assert.equal(merged[0]?.page, 9)
  assert.equal(merged[0]?.inVault, true)

  const byDest = matchDestinationToReference({ pageIndex: 8, topY: 112, leftX: 72 }, merged)
  assert.equal(byDest?.id, 'ref-1')
})

test('destination link preview & region crop geometry stay clamped inside page bounds', () => {
  const target = computeDestinationPreviewRegion({
    pageIndex: 3,
    pdfX: 72,
    pdfY: 600,
    pageWidthPt: 612,
    pageHeightPt: 792,
  })
  assert.equal(target.pageIndex, 3)
  assert.ok(target.region.x >= 0 && target.region.x + target.region.w <= 0.981)
  assert.ok(target.region.y >= 0.02 && target.region.y + target.region.h <= 0.981)
  assert.deepEqual(target.scrollPoint, { x: 72, y: 192 })

  assert.equal(classifyExternalLinkUrl('https://example.com/fig1.png'), 'image')
  assert.equal(classifyExternalLinkUrl('https://arxiv.org/abs/1706.03762'), 'web')
  assert.equal(classifyExternalLinkUrl('mailto:test@example.com'), 'none')

  assert.equal(normalizeDragRegion({ x: 0.2, y: 0.2 }, { x: 0.202, y: 0.203 }), undefined)
  const drag = normalizeDragRegion({ x: 0.8, y: 0.7 }, { x: 0.2, y: 0.3 })
  assert.ok(drag !== undefined)
  assert.ok(Math.abs(drag.x - 0.2) < 1e-9)
  assert.ok(Math.abs(drag.y - 0.3) < 1e-9)
  assert.ok(Math.abs(drag.w - 0.6) < 1e-9)
  assert.ok(Math.abs(drag.h - 0.4) < 1e-9)
  const pdfRect = normalizedRegionToPdfRect(drag, { width: 600, height: 800 })
  assert.ok(pdfRect !== undefined)
  assert.ok(Math.abs(pdfRect.origin.x - 120) < 1e-6)
  assert.ok(Math.abs(pdfRect.origin.y - 240) < 1e-6)
  assert.ok(Math.abs(pdfRect.size.width - 360) < 1e-6)
  assert.ok(Math.abs(pdfRect.size.height - 320) < 1e-6)
})

test('zh and en locale dictionaries have identical keys and no empty values', () => {
  const zhKeys = Object.keys(zh).sort()
  const enKeys = Object.keys(en).sort()
  assert.deepEqual(zhKeys, enKeys)
  for (const key of zhKeys) {
    assert.ok(zh[key].trim() !== '', `zh.${key} must not be empty`)
    assert.ok(en[key].trim() !== '', `en.${key} must not be empty`)
  }
})
