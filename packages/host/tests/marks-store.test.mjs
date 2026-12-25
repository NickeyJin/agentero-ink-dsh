import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { deleteMark, readMarks, writeMark } from '../lib/marks-store.js'
import { listVaultPdfVariants, locateVaultPdf } from '../lib/pdf-file.js'

const pageSize = { width: 600, height: 800 }
const rects = [{ x: 72, y: 140, w: 180, h: 14 }]

async function withPaper(run) {
  const vault = await mkdtemp(path.join(tmpdir(), 'agentero-marks-'))
  const paper = path.join(vault, 'papers', 'group', 'paper')
  await mkdir(paper, { recursive: true })
  try {
    await run(vault, 'papers/group/paper')
  } finally {
    await rm(vault, { recursive: true, force: true })
  }
}

test('a repeated highlight replaces the previous one instead of stacking', async () => {
  await withPaper(async (vault, ref) => {
    const first = await writeMark(vault, { ref, kind: 'highlight', quote: 'attention', page: 1, rects, pageSize, color: 'yellow' })
    assert.equal(first.ok, true)
    const second = await writeMark(vault, { ref, kind: 'highlight', quote: 'attention', page: 1, rects, pageSize, color: 'yellow' })
    assert.equal(second.ok, true)
    const cleared = await readMarks(vault, ref)
    assert.equal(cleared.ok, true)
    if (cleared.ok) assert.equal(cleared.marks.length, 0)

    await writeMark(vault, { ref, kind: 'highlight', quote: 'attention', page: 1, rects, pageSize, color: 'yellow' })
    const recolored = await writeMark(vault, { ref, kind: 'highlight', quote: 'attention', page: 1, rects, pageSize, color: 'green' })
    assert.equal(recolored.ok, true)
    const painted = await readMarks(vault, ref)
    assert.equal(painted.ok, true)
    if (!painted.ok) return
    assert.equal(painted.marks.length, 1)
    assert.equal(painted.marks[0]?.color, 'green')
    assert.equal(painted.marks[0]?.note, '')

    const noted = await writeMark(vault, {
      ref, kind: 'highlight', quote: 'attention', page: 1, rects, pageSize, color: 'green', comment: 'see figure 2',
    })
    assert.equal(noted.ok, true)
    const withNote = await readMarks(vault, ref)
    assert.equal(withNote.ok, true)
    if (!withNote.ok) return
    assert.equal(withNote.marks.length, 1)
    assert.equal(withNote.marks[0]?.note, 'see figure 2')

    const removed = await deleteMark(vault, ref, withNote.marks[0]?.id ?? '')
    assert.equal(removed.ok, true)
    const empty = await readMarks(vault, ref)
    assert.equal(empty.ok, true)
    if (empty.ok) assert.equal(empty.marks.length, 0)

    const file = await readFile(path.join(vault, 'papers/group/paper/marks/annotations.json'), 'utf8')
    assert.equal(JSON.parse(file).length, 0)
  })
})

test('a nearby highlight on another line is kept', async () => {
  await withPaper(async (vault, ref) => {
    await writeMark(vault, { ref, kind: 'highlight', quote: 'first', page: 1, rects, pageSize, color: 'yellow' })
    await writeMark(vault, {
      ref,
      kind: 'highlight',
      quote: 'second',
      page: 1,
      rects: [{ x: 72, y: 180, w: 180, h: 14 }],
      pageSize,
      color: 'pink',
    })
    const marks = await readMarks(vault, ref)
    assert.equal(marks.ok, true)
    if (marks.ok) assert.equal(marks.marks.length, 2)
  })
})

test('PDF variants are discovered and marks scope cleanly by sourcePdfKey and sibling paper notes', async () => {
  await withPaper(async (vault, ref) => {
    await mkdir(path.join(vault, ref, 'translations'), { recursive: true })
    await writeFile(path.join(vault, ref, 'paper.pdf'), '%PDF-main')
    await writeFile(path.join(vault, ref, 'paper.zh.pdf'), '%PDF-zh-sidecar')
    await writeFile(path.join(vault, ref, 'translations', 'translated.pdf'), '%PDF-translated')
    await writeFile(path.join(vault, ref, 'translations', 'bilingual.pdf'), '%PDF-bilingual')
    await writeFile(path.join(vault, ref, 'review.md'), '# Second Note\n')

    const variants = await listVaultPdfVariants(vault, ref)
    assert.equal(variants.status, 200)
    if (variants.status === 200) {
      assert.equal(variants.mainPdf, 'papers/group/paper/paper.pdf')
      assert.deepEqual(variants.variants.map((v) => ({ id: v.id, kind: v.kind, path: v.path })), [
        { id: 'bilingual', kind: 'bilingual', path: 'papers/group/paper/translations/bilingual.pdf' },
        { id: 'translated', kind: 'translated', path: 'papers/group/paper/translations/translated.pdf' },
        { id: 'zh-CN', kind: 'translated', path: 'papers/group/paper/paper.zh.pdf' },
      ])
    }

    const mainLoc = await locateVaultPdf(vault, ref)
    assert.equal(mainLoc.status, 200)
    if (mainLoc.status === 200) assert.equal(mainLoc.relativePath, 'papers/group/paper/paper.pdf')

    const varLoc = await locateVaultPdf(vault, ref, 'translated')
    assert.equal(varLoc.status, 200)
    if (varLoc.status === 200) assert.equal(varLoc.relativePath, 'papers/group/paper/translations/translated.pdf')

    // Write one highlight on main PDF and one at identical coords on translated.pdf (5edd2f502).
    await writeMark(vault, { ref, kind: 'highlight', quote: 'main quote', page: 1, rects, pageSize, color: 'yellow' })
    await writeMark(vault, {
      ref: `${ref}/translations/translated.pdf`,
      kind: 'highlight',
      quote: 'translated quote',
      page: 1,
      rects,
      pageSize,
      color: 'blue',
    })

    const mainMarks = await readMarks(vault, ref)
    assert.equal(mainMarks.ok, true)
    if (mainMarks.ok) {
      assert.equal(mainMarks.marks.length, 1)
      assert.equal(mainMarks.marks[0]?.color, 'yellow')
    }

    const translatedMarks = await readMarks(vault, `${ref}/translations/translated.pdf`)
    assert.equal(translatedMarks.ok, true)
    if (translatedMarks.ok) {
      assert.equal(translatedMarks.marks.length, 1)
      assert.equal(translatedMarks.marks[0]?.color, 'blue')
      assert.equal(translatedMarks.marks[0]?.sourcePdfKey, 'translations/translated.pdf')
    }

    // Reading marks from a non-NOTES.md note inside the paper folder resolves to the paper's marks (f26d92bdc).
    const fromSiblingNote = await readMarks(vault, `${ref}/review.md`)
    assert.equal(fromSiblingNote.ok, true)
    if (fromSiblingNote.ok) {
      assert.equal(fromSiblingNote.paperPath, ref)
      assert.equal(fromSiblingNote.marks.length, 1)
    }
  })
})
