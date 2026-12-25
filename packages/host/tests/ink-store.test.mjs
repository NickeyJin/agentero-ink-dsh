import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { INK_LEGACY_PAGE_WIDTH_CSS, INK_LIMITS, INK_VERSION, inkStrokesFrom, readInk, writeInk } from '../lib/ink-store.js'
import { effectiveWidthPt, annotatedPdfName } from '../lib/export-pdf.js'

const stroke = {
  id: 's1',
  page: 1,
  color: '#1f2937',
  width: 2.5,
  points: [{ x: 0.1, y: 0.2, p: 0.5 }, { x: 0.15, y: 0.22 }],
}

async function withPaper(run) {
  const vault = await mkdtemp(path.join(tmpdir(), 'agentero-ink-'))
  const paper = path.join(vault, 'papers', 'group', 'paper')
  await mkdir(paper, { recursive: true })
  try {
    await run(vault, 'papers/group/paper')
  } finally {
    await rm(vault, { recursive: true, force: true })
  }
}

test('ink round-trips through marks/ink.json with 2-space JSON and trailing newline', async () => {
  await withPaper(async (vault, ref) => {
    const saved = await writeInk(vault, ref, [{ ...stroke, unknownField: 'dropped' }])
    assert.equal(saved.ok, true)
    if (!saved.ok) return
    assert.equal(saved.path, 'papers/group/paper/marks/ink.json')
    // Default pressure filled in and unknown fields dropped.
    assert.deepEqual(saved.strokes[0].points[1], { x: 0.15, y: 0.22, p: 0.5 })
    // A legacy stroke without widthNorm resolves on the documented 500% baseline.
    assert.equal(saved.strokes[0].widthNorm, 2.5 / INK_LEGACY_PAGE_WIDTH_CSS)
    assert.equal(INK_LEGACY_PAGE_WIDTH_CSS, 3060)
    assert.equal('unknownField' in saved.strokes[0], false)

    const raw = await readFile(path.join(vault, 'papers/group/paper/marks/ink.json'), 'utf8')
    assert.equal(raw.endsWith('}\n'), true)
    assert.equal(INK_VERSION, 2)
    assert.equal(raw, `${JSON.stringify({ version: INK_VERSION, strokes: saved.strokes }, null, 2)}\n`)

    const read = await readInk(vault, ref)
    assert.equal(read.ok, true)
    if (!read.ok) return
    assert.equal(read.path, 'papers/group/paper/marks/ink.json')
    assert.deepEqual(read.strokes, saved.strokes)

    // The paper PDF path resolves to the same ink file.
    await writeFile(path.join(vault, 'papers/group/paper/paper.pdf'), '%PDF-1.4\n')
    const viaPdf = await readInk(vault, 'papers/group/paper/paper.pdf')
    assert.equal(viaPdf.ok, true)
    if (viaPdf.ok) {
      assert.equal(viaPdf.path, 'papers/group/paper/marks/ink.json')
      assert.deepEqual(viaPdf.strokes, saved.strokes)
    }

    // No temp files are left behind after an atomic replace.
    const entries = await readdir(path.join(vault, 'papers/group/paper/marks'))
    assert.deepEqual(entries, ['ink.json'])

    // Erasing every stroke is a valid save: empty array replaces the file.
    const cleared = await writeInk(vault, ref, [])
    assert.equal(cleared.ok, true)
    const afterClear = await readInk(vault, ref)
    assert.equal(afterClear.ok, true)
    if (afterClear.ok) assert.deepEqual(afterClear.strokes, [])
  })
})

test('missing ink file reads as an empty list; corrupted file does not throw', async () => {
  await withPaper(async (vault, ref) => {
    const missing = await readInk(vault, ref)
    assert.deepEqual(missing, { ok: true, strokes: [], path: 'papers/group/paper/marks/ink.json' })

    await mkdir(path.join(vault, 'papers/group/paper/marks'), { recursive: true })
    await writeFile(path.join(vault, 'papers/group/paper/marks/ink.json'), '{not json')
    const corrupt = await readInk(vault, ref)
    assert.equal(corrupt.ok, true)
    if (corrupt.ok) assert.deepEqual(corrupt.strokes, [])
  })
})

test('ink body validation rejects malformed strokes', () => {
  assert.equal(inkStrokesFrom('nope'), undefined)
  assert.equal(inkStrokesFrom([null]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, id: '' }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, id: 'x'.repeat(101) }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, id: 7 }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, page: 0 }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, page: 1.5 }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, page: '1' }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, color: 'red' }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, color: '#fff' }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, color: '#gggggg' }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, width: 0.2 }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, width: 64.5 }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, width: Number.NaN }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, width: Number.POSITIVE_INFINITY }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, width: '3' }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, widthNorm: 0 }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, widthNorm: -0.01 }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, widthNorm: INK_LIMITS.minWidthNorm / 2 }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, widthNorm: INK_LIMITS.maxWidthNorm + 0.01 }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, widthNorm: Number.NaN }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, widthNorm: Number.POSITIVE_INFINITY }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, widthNorm: '0.01' }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, widthNorm: null }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, points: [] }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, points: 'x' }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, points: [{ x: '0.1', y: 0.2 }] }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, points: [{ x: Number.NaN, y: 0.2 }] }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, points: [{ x: 0.1, y: Number.POSITIVE_INFINITY }] }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, points: [{ x: 0.1, y: 0.2, p: Number.NaN }] }]), undefined)
  assert.equal(inkStrokesFrom([{ ...stroke, points: [{ x: 0.1, y: 0.2, p: '0.5' }] }]), undefined)

  // Limits are inclusive.
  assert.notEqual(inkStrokesFrom([{ ...stroke, width: INK_LIMITS.minWidth }]), undefined)
  assert.notEqual(inkStrokesFrom([{ ...stroke, width: INK_LIMITS.maxWidth }]), undefined)
  assert.notEqual(inkStrokesFrom([{ ...stroke, widthNorm: INK_LIMITS.minWidthNorm }]), undefined)
  assert.notEqual(inkStrokesFrom([{ ...stroke, widthNorm: INK_LIMITS.maxWidthNorm }]), undefined)
  // An explicit widthNorm survives untouched; it takes precedence over width.
  const withNorm = inkStrokesFrom([{ ...stroke, width: 64, widthNorm: 0.0123 }])
  assert.notEqual(withNorm, undefined)
  assert.equal(withNorm[0].widthNorm, 0.0123)
  assert.equal(withNorm[0].width, 64)
  assert.equal(inkStrokesFrom(Array.from({ length: 3 }, () => ({ ...stroke, points: new Array(INK_LIMITS.maxPointsPerStroke + 1).fill({ x: 0, y: 0 }) }))), undefined)
})

test('ink coordinates and pressure are clamped to 0..1; pressure defaults to 0.5', () => {
  const [normalized] = inkStrokesFrom([{
    ...stroke,
    points: [
      { x: -0.4, y: 1.7 },
      { x: 2, y: 0.5, p: 3 },
      { x: 0.5, y: -2, p: -1 },
    ],
  }])
  assert.deepEqual(normalized.points, [
    { x: 0, y: 1, p: 0.5 },
    { x: 1, y: 0.5, p: 1 },
    { x: 0.5, y: 0, p: 0 },
  ])
})

test('stroke count over the limit is rejected', () => {
  const many = new Array(INK_LIMITS.maxStrokes + 1).fill(stroke)
  assert.equal(inkStrokesFrom(many), undefined)
  assert.notEqual(inkStrokesFrom(new Array(INK_LIMITS.maxStrokes).fill(stroke)), undefined)
})

test('path safety: traversal and missing papers are rejected, nothing is written outside', async () => {
  await withPaper(async (vault, ref) => {
    for (const bad of ['../outside', 'papers/../../outside', '..\\outside', 'papers/group/paper/../../../outside']) {
      const read = await readInk(vault, bad)
      assert.equal(read.ok, false, bad)
      if (!read.ok) assert.equal(read.status, 400)
      const write = await writeInk(vault, bad, [stroke])
      assert.equal(write.ok, false, bad)
      if (!write.ok) assert.equal(write.status, 400)
    }
    const missing = await readInk(vault, 'papers/group/missing')
    assert.equal(missing.ok, false)
    if (!missing.ok) assert.equal(missing.status, 404)
    const missingWrite = await writeInk(vault, 'papers/group/missing', [stroke])
    assert.equal(missingWrite.ok, false)
    if (!missingWrite.ok) assert.equal(missingWrite.status, 404)

    const invalid = await writeInk(vault, ref, [{ ...stroke, width: 99 }])
    assert.deepEqual(invalid, { ok: false, status: 400, error: 'invalid body' })
    const files = await readdir(path.join(vault, 'papers/group/paper'))
    assert.deepEqual(files, [])
  })
})

test('page-relative width converts to PDF points with the page width and pressure', () => {
  // 1% of a 600 pt page at full pressure = 6 pt; pressure modulates 0.35..1.
  assert.ok(Math.abs(effectiveWidthPt(0.01, 1, 600) - 6) < 1e-12)
  assert.ok(Math.abs(effectiveWidthPt(0.01, 0.5, 600) - 6 * 0.675) < 1e-12)
  assert.ok(Math.abs(effectiveWidthPt(0.01, 0.3, 612) - 6.12 * (0.35 + 0.65 * 0.3)) < 1e-12)
  // Pressure 0 / missing falls back to 0.5, matching the client's clamp.
  assert.ok(Math.abs(effectiveWidthPt(0.01, 0, 600) - 6 * 0.675) < 1e-12)
  // Same stored stroke on a double-width page / raster: twice as thick.
  assert.ok(Math.abs(effectiveWidthPt(0.01, 0.8, 1200) - 2 * effectiveWidthPt(0.01, 0.8, 600)) < 1e-12)
  // Widths for the old 2.5 CSS px preset drawn on letter at 500% (3060 px).
  const at500 = 2.5 / INK_LEGACY_PAGE_WIDTH_CSS
  assert.ok(Math.abs(effectiveWidthPt(at500, 1, 612) - 2.5 / 5) < 1e-12)
  assert.ok(Math.abs(effectiveWidthPt(at500, 1, 3060) - 2.5) < 1e-12)
  // Degenerate inputs and clamping.
  assert.equal(effectiveWidthPt(0, 1, 600), 0)
  assert.equal(effectiveWidthPt(-0.01, 1, 600), 0)
  assert.equal(effectiveWidthPt(0.01, 1, 0), 0)
  assert.equal(effectiveWidthPt(0.01, 1, Number.POSITIVE_INFINITY), 0)
  assert.ok(effectiveWidthPt(INK_LIMITS.minWidthNorm, 1, 600) > 0)
  assert.ok(Math.abs(effectiveWidthPt(9, 1, 600) - INK_LIMITS.maxWidthNorm * 600) < 1e-9)
})

test('export filename derives from the original name and numbers duplicates', () => {
  assert.equal(annotatedPdfName('Attention Is All You Need.PDF'), 'Attention Is All You Need-annotated.pdf')
  assert.equal(annotatedPdfName('paper'), 'paper-annotated.pdf')
  assert.equal(annotatedPdfName('Attention Is All You Need.pdf', 2), 'Attention Is All You Need-annotated (2).pdf')
  assert.equal(annotatedPdfName('注意力机制.pdf', 3), '注意力机制-annotated (3).pdf')
  // Already-annotated sources still gain the suffix (and never overwrite).
  assert.equal(annotatedPdfName('paper-annotated.pdf'), 'paper-annotated-annotated.pdf')
})
