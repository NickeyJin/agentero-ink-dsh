import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  INK_DEFAULT_WIDTH,
  INK_ERASER_RADII,
  INK_ERASER_RADIUS_PX,
  INK_HISTORY_EMPTY,
  INK_LEGACY_PAGE_WIDTH_CSS,
  INK_WIDTH_NORM_MAX,
  INK_WIDTH_NORM_MIN,
  INK_WIDTH_MAX,
  INK_WIDTH_MIN,
  InkSaveQueue,
  clampPressure,
  clampWidth,
  clampWidthNorm,
  effectiveWidthPx,
  eraseInkIds,
  inkHistoryRedo,
  inkHistoryUndo,
  inkHistoryWithErase,
  inkHistoryWithStrokes,
  inkEraserRadiusPx,
  inkStrokeWidthNorm,
  inkWidthNormFromPx,
  normalizeInkPoint,
  parseInkStrokes,
  segmentDistance,
  segmentWidthPx,
  shouldAppendInkPoint,
} from '../src/client/ink-core.ts'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function stroke(overrides = {}) {
  return {
    id: 's1',
    page: 1,
    color: '#111111',
    width: 2.5,
    // Tool preset 2.5 CSS px on the 1000 CSS px page used by the eraser tests.
    widthNorm: 2.5 / 1000,
    points: [{ x: 0.1, y: 0.5, p: 1 }, { x: 0.9, y: 0.5, p: 1 }],
    ...overrides,
  }
}

test('pressure width formula scales with page width and matches the export contract', () => {
  // widthNorm * pageWidthPx * (0.35 + 0.65 * p): same rule as the PDF export.
  assert.equal(effectiveWidthPx(0.01, 0.5, 600), 600 * 0.01 * 0.675)
  assert.equal(effectiveWidthPx(0.01, 1, 600), 6)
  // Pressure 0 means "device reported none": it falls back to 0.5, never 0.35.
  assert.equal(effectiveWidthPx(0.01, 0, 600), 6 * 0.675)
  assert.equal(effectiveWidthPx(0.01, 0.25, 600), 6 * (0.35 + 0.65 * 0.25))
  // Doubling the page width (zoom) doubles the rendered line.
  assert.equal(effectiveWidthPx(0.01, 1, 1200), effectiveWidthPx(0.01, 1, 600) * 2)
  // A 3060 CSS px page is letter at 500% in the DSH viewer.
  assert.ok(Math.abs(effectiveWidthPx(2.5 / 3060, 1, 3060) - 2.5) < 1e-12)
  assert.equal(effectiveWidthPx(0.01, 1, 0), 0)
  // Export segments use the average of both end pressures (stored p is >= 0.5
  // in practice; 0.4 here just exercises the averaging).
  const a = { x: 0, y: 0, p: 0.4 }
  const b = { x: 1, y: 0, p: 1 }
  assert.equal(segmentWidthPx(0.01, a, b, 600), 6 * (0.35 + 0.65 * 0.7))
  // Out-of-range pressure and width are clamped.
  assert.equal(clampPressure(0), 0.5)
  assert.equal(clampPressure(undefined), 0.5)
  assert.equal(clampPressure(Number.NaN), 0.5)
  assert.equal(clampPressure(0.2), 0.2)
  assert.equal(clampPressure(3), 1)
  assert.equal(clampWidth(0.01), INK_WIDTH_MIN)
  assert.equal(clampWidth(500), INK_WIDTH_MAX)
  assert.equal(clampWidth(Number.NaN), INK_DEFAULT_WIDTH)
  assert.equal(clampWidthNorm(0), INK_WIDTH_NORM_MIN)
  assert.equal(clampWidthNorm(Number.NaN), INK_WIDTH_NORM_MIN)
  assert.equal(clampWidthNorm(9), INK_WIDTH_NORM_MAX)
  assert.equal(clampWidthNorm(0.01), 0.01)
  // A CSS-pixel preset is converted using the page width at drawing time.
  assert.equal(inkWidthNormFromPx(2.5, 3060), 2.5 / 3060)
  assert.equal(inkWidthNormFromPx(8, 0), 8 / INK_LEGACY_PAGE_WIDTH_CSS)
  assert.equal(INK_LEGACY_PAGE_WIDTH_CSS, 3060)
  // Stored widthNorm wins over width; legacy records fall back to 3060 CSS px.
  assert.equal(inkStrokeWidthNorm({ width: 64, widthNorm: 0.02 }), 0.02)
  assert.equal(inkStrokeWidthNorm({ width: 8 }), 8 / 3060)
  // Legacy stroke width 8 at the 3060 px baseline = 8 px at 500%, and only
  // 8/5 = 1.6 px at 100% (it scales with the page instead of staying fixed).
  const legacy = inkStrokeWidthNorm({ width: 8 })
  assert.ok(Math.abs(effectiveWidthPx(legacy, 1, 3060) - 8) < 1e-12)
  assert.ok(Math.abs(effectiveWidthPx(legacy, 1, 612) - 1.6) < 1e-12)
})

test('normalizeInkPoint maps the page box to 0..1 and clamps overflow', () => {
  const box = { left: 100, top: 50, width: 200, height: 400 }
  assert.deepEqual(normalizeInkPoint(100, 50, 0.7, box), { x: 0, y: 0, p: 0.7 })
  assert.deepEqual(normalizeInkPoint(200, 250, 0, box), { x: 0.5, y: 0.5, p: 0.5 })
  assert.deepEqual(normalizeInkPoint(300, 450, 1, box), { x: 1, y: 1, p: 1 })
  assert.deepEqual(normalizeInkPoint(0, 9999, 0.3, box), { x: 0, y: 1, p: 0.3 })
})

test('dense point filtering uses a minimum normalized distance', () => {
  const last = { x: 0.5, y: 0.5, p: 0.5 }
  assert.equal(shouldAppendInkPoint(undefined, last), true)
  assert.equal(shouldAppendInkPoint(last, { x: 0.5001, y: 0.5, p: 0.5 }), false)
  assert.equal(shouldAppendInkPoint(last, { x: 0.501, y: 0.5, p: 0.5 }), true)
  assert.equal(shouldAppendInkPoint(last, { x: 0.5, y: 0.5005, p: 0.5 }, 0.0001), true)
})

test('segmentDistance handles crossing, parallel and point segments', () => {
  assert.equal(segmentDistance(0, 0, 10, 0, 5, -5, 5, 5), 0)
  assert.equal(segmentDistance(0, 0, 10, 0, 0, 3, 10, 3), 3)
  assert.equal(segmentDistance(0, 0, 10, 0, 3, -4, 3, 4), 0)
  assert.equal(segmentDistance(5, 5, 5, 5, 0, 12, 10, 12), 7)
})

test('object eraser removes whole strokes touched on the same page only', () => {
  const size = { width: 1000, height: 1000 }
  const thin = stroke({ id: 'thin', width: 2.5 })
  // 0.011 * 1000 = 11 CSS px: within radius 10 + half width 1.25.
  assert.deepEqual(eraseInkIds([thin], 1, [{ x: 0.5, y: 0.511, p: 0.5 }], size), ['thin'])
  // 12 CSS px away: outside radius 10 + half width 1.25.
  assert.deepEqual(eraseInkIds([thin], 1, [{ x: 0.5, y: 0.512, p: 0.5 }], size), [])
  // Another page is never erased by this page's eraser.
  assert.deepEqual(eraseInkIds([thin], 2, [{ x: 0.5, y: 0.5, p: 0.5 }], size), [])
  // A path crossing the stroke hits it; a parallel path far away does not.
  assert.deepEqual(eraseInkIds([thin], 1, [{ x: 0.5, y: 0.3, p: 0.5 }, { x: 0.5, y: 0.7, p: 0.5 }], size), ['thin'])
  assert.deepEqual(eraseInkIds([thin], 1, [{ x: 0.1, y: 0.6, p: 0.5 }, { x: 0.9, y: 0.6, p: 0.5 }], size), [])
  // Radius grows with the stroke's effective width: 0.04*1000 = 40px away hits a
  // 64px full-pressure stroke (10 + 32) but not the thin one (10 + 1.25).
  const wide = stroke({ id: 'wide', width: 64, widthNorm: 64 / 1000 })
  assert.deepEqual(eraseInkIds([thin, wide], 1, [{ x: 0.5, y: 0.54, p: 0.5 }], size), ['wide'])
  // A single-point tap is hit by a nearby eraser dab.
  const tap = stroke({ id: 'tap', points: [{ x: 0.5, y: 0.5, p: 1 }], width: 4, widthNorm: 4 / 1000 })
  assert.deepEqual(eraseInkIds([tap], 1, [{ x: 0.5, y: 0.5, p: 0.5 }], size), ['tap'])
  assert.deepEqual(eraseInkIds([tap], 1, [{ x: 0.52, y: 0.5, p: 0.5 }], size), [])
  // Eraser radius scales with the on-screen page box, not with stored points.
  const thinAt500 = stroke({ id: 'thin500', width: 2.5, widthNorm: 2.5 / 500 })
  assert.deepEqual(eraseInkIds([thinAt500], 1, [{ x: 0.5, y: 0.5 + 11 / 500, p: 0.5 }], { width: 500, height: 500 }), ['thin500'])
  // On the 500 px page the same normalized width gives a half width of 1.25 px
  // (endpoint pressure 1), so the hit radius is 10 + 1.25 = 11.25 px.
  assert.deepEqual(eraseInkIds([thinAt500], 1, [{ x: 0.5, y: 0.5 + 11.3 / 500, p: 0.5 }], { width: 500, height: 500 }), [])
})

test('eraser radius follows the active thin / medium / thick width preset', () => {
  const size = { width: 1000, height: 1000 }
  assert.equal(INK_ERASER_RADIUS_PX, 10)
  assert.deepEqual({ ...INK_ERASER_RADII }, { thin: 10, medium: 18, thick: 28 })
  assert.equal(inkEraserRadiusPx(1.5), 10)
  assert.equal(inkEraserRadiusPx(2.5), 18)
  assert.equal(inkEraserRadiusPx(4.5), 28)
  // Unknown / non-finite widths fall back to the thin legacy radius.
  assert.equal(inkEraserRadiusPx(Number.NaN), 10)
  assert.equal(inkEraserRadiusPx(64), 10)

  const target = stroke({ id: 'target', width: 2.5, widthNorm: 2.5 / 1000 })
  // 19 CSS px below the stroke: thin (10 + 1.25) misses, medium (18 + 1.25) hits.
  const near = [{ x: 0.5, y: 0.5 + 19 / 1000, p: 0.5 }]
  assert.deepEqual(eraseInkIds([target], 1, near, size, inkEraserRadiusPx(1.5)), [])
  assert.deepEqual(eraseInkIds([target], 1, near, size, inkEraserRadiusPx(2.5)), ['target'])

  // 26 CSS px below a thick 4.5 px stroke (half width 2.25): medium misses,
  // thick (28 + 2.25) hits.
  const thick = stroke({ id: 'wide', width: 4.5, widthNorm: 4.5 / 1000 })
  const far = [{ x: 0.5, y: 0.5 + 26 / 1000, p: 0.5 }]
  assert.deepEqual(eraseInkIds([thick], 1, far, size, inkEraserRadiusPx(2.5)), [])
  assert.deepEqual(eraseInkIds([thick], 1, far, size, inkEraserRadiusPx(4.5)), ['wide'])

  // The existing default radius parameter still behaves as the thin preset.
  assert.deepEqual(eraseInkIds([target], 1, near, size), [])
})

test('parseInkStrokes sanitizes wire data', () => {
  const parsed = parseInkStrokes([
    { id: 'a', page: 2, color: '#DC2626', width: 4.5, points: [{ x: 0.5, y: 0.5, p: 0.8 }, { x: 2, y: -1, p: 0 }] },
    { id: 'a', page: 1, color: '#000000', width: 1, points: [{ x: 0.1, y: 0.1, p: 0.5 }] },
    { id: '', page: 1, color: '#000000', width: 1, points: [{ x: 0.1, y: 0.1, p: 0.5 }] },
    { id: 'b', page: 0, color: '#000000', width: 1, points: [{ x: 0.1, y: 0.1, p: 0.5 }] },
    { id: 'c', page: 1, color: 'not-a-color', width: 999, points: [{ x: 0.1, y: 0.1 }, { x: 'bad', y: 0.5 }] },
    { id: 'd', page: 1, points: [{ x: 0.1, y: 0.1, p: 0.5 }] },
    null,
    'nope',
  ])
  assert.deepEqual(parsed.map((item) => item.id), ['a', 'c', 'd'])
  assert.equal(parsed[0].color, '#dc2626')
  assert.equal(parsed[0].width, 4.5)
  assert.equal(parsed[0].widthNorm, 4.5 / INK_LEGACY_PAGE_WIDTH_CSS)
  assert.deepEqual(parsed[0].points, [{ x: 0.5, y: 0.5, p: 0.8 }, { x: 1, y: 0, p: 0.5 }])
  assert.equal(parsed[1].color, '#111111')
  assert.equal(parsed[1].width, INK_WIDTH_MAX)
  assert.equal(parsed[1].widthNorm, INK_WIDTH_MAX / INK_LEGACY_PAGE_WIDTH_CSS)
  assert.deepEqual(parsed[1].points, [{ x: 0.1, y: 0.1, p: 0.5 }])
  assert.equal(parsed[2].width, INK_DEFAULT_WIDTH)
  assert.equal(parsed[2].widthNorm, INK_DEFAULT_WIDTH / INK_LEGACY_PAGE_WIDTH_CSS)
  assert.deepEqual(parseInkStrokes(undefined), [])
  assert.deepEqual(parseInkStrokes({ strokes: [] }), [])
})

test('parseInkStrokes keeps a valid widthNorm and falls back for invalid ones', () => {
  const base = { id: 'n', page: 1, color: '#111111', width: 2.5, points: [{ x: 0.1, y: 0.1, p: 0.5 }] }
  const parsed = parseInkStrokes([
    { ...base, id: 'valid', widthNorm: 0.01 },
    { ...base, id: 'negative', widthNorm: -0.01 },
    { ...base, id: 'zero', widthNorm: 0 },
    { ...base, id: 'text', widthNorm: '0.01' },
    { ...base, id: 'huge', widthNorm: 9 },
  ])
  assert.deepEqual(parsed.map((item) => item.id), ['valid', 'negative', 'zero', 'text', 'huge'])
  assert.equal(parsed[0].widthNorm, 0.01)
  for (const item of parsed.slice(1, 4)) assert.equal(item.widthNorm, 2.5 / INK_LEGACY_PAGE_WIDTH_CSS)
  assert.equal(parsed[4].widthNorm, INK_WIDTH_NORM_MAX)
})

test('autosave debounces bursts into one whole-document snapshot', async () => {
  const saved = []
  const states = []
  const queue = new InkSaveQueue({
    save: async (strokes) => { saved.push(strokes.map((s) => s.id)) },
    delayMs: 10,
    onChange: (state) => { states.push(state.status) },
  })
  queue.schedule([stroke({ id: 'a' })])
  queue.schedule([stroke({ id: 'a' }), stroke({ id: 'b' })])
  queue.schedule([stroke({ id: 'b' })])
  assert.equal(queue.status.status, 'pending')
  assert.deepEqual(saved, [])
  await wait(30)
  assert.deepEqual(saved, [['b']])
  assert.equal(queue.status.status, 'saved')
  assert.deepEqual(states, ['pending', 'saving', 'saved'])
})

test('autosave allows one PUT in flight and then sends the newest snapshot', async () => {
  const calls = []
  const gates = []
  let active = 0
  let maxActive = 0
  const queue = new InkSaveQueue({
    save: async (strokes) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      calls.push(strokes.map((s) => s.id))
      const gate = deferred()
      gates.push(gate)
      await gate.promise
      active -= 1
    },
    delayMs: 2,
  })
  queue.schedule([stroke({ id: 'a' })])
  queue.schedule([stroke({ id: 'b' })])
  await wait(10)
  assert.deepEqual(calls, [['b']])
  assert.equal(queue.status.status, 'saving')
  // New changes while the first PUT is in flight collapse to one follow-up.
  queue.schedule([stroke({ id: 'c' })])
  queue.schedule([stroke({ id: 'c' }), stroke({ id: 'd' })])
  gates[0].resolve()
  await wait(10)
  assert.deepEqual(calls, [['b'], ['c', 'd']])
  assert.equal(maxActive, 1)
  assert.equal(queue.status.status, 'saving')
  // A change arriving while the second PUT is in flight is queued after it.
  queue.schedule([stroke({ id: 'e' })])
  gates[1].resolve()
  await wait(10)
  assert.deepEqual(calls, [['b'], ['c', 'd'], ['e']])
  assert.equal(maxActive, 1)
  gates[2].resolve()
  await wait(10)
  assert.equal(queue.status.status, 'saved')
  assert.equal(maxActive, 1)
  assert.equal(active, 0)
})

test('autosave failure keeps the snapshot dirty and retry/new change re-sends it', async () => {
  const calls = []
  let failNext = true
  const queue = new InkSaveQueue({
    save: async (strokes) => {
      calls.push(strokes.map((s) => s.id))
      if (failNext) {
        failNext = false
        throw new Error('offline')
      }
    },
    delayMs: 2,
  })
  queue.schedule([stroke({ id: 'a' })])
  await wait(10)
  assert.equal(queue.status.status, 'error')
  assert.equal(queue.status.error, 'offline')
  assert.deepEqual(calls, [['a']])
  // Nothing retries on its own.
  await wait(10)
  assert.deepEqual(calls, [['a']])
  // Manual retry sends the same dirty snapshot.
  await queue.retry()
  assert.deepEqual(calls, [['a'], ['a']])
  assert.equal(queue.status.status, 'saved')
  // A new change after a failure is auto-retried on the next debounce.
  failNext = true
  queue.schedule([stroke({ id: 'b' })])
  await wait(10)
  assert.equal(queue.status.status, 'error')
  queue.schedule([stroke({ id: 'c' })])
  await wait(10)
  assert.equal(queue.status.status, 'saved')
  assert.deepEqual(calls, [['a'], ['a'], ['b'], ['c']])
})

test('flush sends pending ink immediately for paper switch / unmount', async () => {
  const calls = []
  const gates = []
  const queue = new InkSaveQueue({
    save: async (strokes) => {
      calls.push(strokes.map((s) => s.id))
      const gate = deferred()
      gates.push(gate)
      await gate.promise
    },
    delayMs: 5000,
  })
  queue.schedule([stroke({ id: 'a' })])
  const flushing = queue.flush()
  assert.deepEqual(calls, [['a']])
  queue.schedule([stroke({ id: 'b' })])
  gates[0].resolve()
  await wait(5)
  assert.deepEqual(calls, [['a'], ['b']])
  gates[1].resolve()
  await flushing
  assert.equal(queue.status.status, 'saved')
  // Flushing a clean queue is a no-op.
  await queue.flush()
  assert.deepEqual(calls, [['a'], ['b']])
})

const ids = (list) => list.map((s) => s.id)

test('history: adding a stroke then erasing whole strokes can be undone and redone', () => {
  const a = stroke({ id: 'a' })
  const b = stroke({ id: 'b' })
  const c = stroke({ id: 'c' })
  // Empty history is immutable and has nothing to undo or redo.
  assert.equal(inkHistoryUndo(INK_HISTORY_EMPTY), undefined)
  assert.equal(inkHistoryRedo(INK_HISTORY_EMPTY), undefined)
  assert.equal(INK_HISTORY_EMPTY.strokes.length, 0)

  const one = inkHistoryWithStrokes(INK_HISTORY_EMPTY, [a])
  // The same array reference is not a new operation.
  assert.equal(inkHistoryWithStrokes(one, one.strokes), one)
  const two = inkHistoryWithStrokes(one, [a, b, c])
  const erased = inkHistoryWithErase(two, ['a', 'c'])
  assert.deepEqual(ids(erased.strokes), ['b'])
  // Erasing nothing is a no-op (no empty undo entry).
  assert.equal(inkHistoryWithErase(erased, ['missing']), erased)
  assert.equal(inkHistoryWithErase(erased, []), erased)

  // Undo the erase: whole strokes return, in their original order.
  const undoErase = inkHistoryUndo(erased)
  assert.deepEqual(ids(undoErase.strokes), ['a', 'b', 'c'])
  // Undo the second add, then the first: back to empty; another undo is undefined.
  const undoSecondAdd = inkHistoryUndo(undoErase)
  assert.deepEqual(ids(undoSecondAdd.strokes), ['a'])
  const undoFirstAdd = inkHistoryUndo(undoSecondAdd)
  assert.deepEqual(undoFirstAdd.strokes, [])
  assert.equal(undoFirstAdd.past.length, 0)
  assert.equal(inkHistoryUndo(undoFirstAdd), undefined)

  // Redo walks the same states forward again.
  const redoFirstAdd = inkHistoryRedo(undoFirstAdd)
  assert.deepEqual(ids(redoFirstAdd.strokes), ['a'])
  const redoSecondAdd = inkHistoryRedo(redoFirstAdd)
  assert.deepEqual(ids(redoSecondAdd.strokes), ['a', 'b', 'c'])
  const redoErase = inkHistoryRedo(redoSecondAdd)
  assert.deepEqual(ids(redoErase.strokes), ['b'])
  assert.equal(inkHistoryRedo(redoErase), undefined)
  // Returned snapshots are fresh arrays; earlier snapshots are never mutated.
  assert.deepEqual(ids(erased.strokes), ['b'])
  assert.deepEqual(ids(two.strokes), ['a', 'b', 'c'])
})

test('history: a new operation after undo clears redo; undo stack is capped', () => {
  const a = stroke({ id: 'a' })
  const b = stroke({ id: 'b' })
  const d = stroke({ id: 'd' })
  const one = inkHistoryWithStrokes(INK_HISTORY_EMPTY, [a])
  const two = inkHistoryWithStrokes(one, [a, b])
  const undone = inkHistoryUndo(two)
  assert.deepEqual(ids(undone.strokes), ['a'])
  assert.equal(undone.future.length, 1)
  const branched = inkHistoryWithStrokes(undone, [a, d])
  assert.equal(branched.future.length, 0)
  assert.equal(inkHistoryRedo(branched), undefined)
  assert.deepEqual(ids(inkHistoryUndo(branched).strokes), ['a'])

  // Past is capped at 50 entries; the oldest snapshots fall off.
  let history = INK_HISTORY_EMPTY
  for (let i = 0; i < 60; i += 1) history = inkHistoryWithStrokes(history, [stroke({ id: `s${i}` })])
  assert.equal(history.past.length, 50)
  let steps = 0
  let cursor = history
  while (true) {
    const next = inkHistoryUndo(cursor)
    if (next === undefined) break
    cursor = next
    steps += 1
  }
  assert.equal(steps, 50)
  // Each step above replaced the list with one stroke `s<i>`; 50 undos from
  // the state after s59 land on the state produced by step 9.
  assert.deepEqual(ids(cursor.strokes), ['s9'])
})
