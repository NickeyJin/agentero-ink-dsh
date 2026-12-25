import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendedInkStart, sameInkStrokeList } from '../src/client/ink-draw.ts'

const stroke = (id: string) => ({
  id,
  page: 1,
  color: '#2563eb',
  width: 3,
  widthNorm: 0.002,
  points: [{ x: 0.1, y: 0.2, p: 0.5 }],
})

test('ink canvas cache: same snapshot list skips repaint even when the array is refiltered', () => {
  const a = stroke('a')
  const b = stroke('b')
  assert.equal(sameInkStrokeList([a, b], [a, b]), true)
  assert.equal(sameInkStrokeList([a, b], [a, stroke('b')]), false)
  assert.equal(sameInkStrokeList([a], [a, b]), false)
})

test('ink canvas cache: only true appends are incremental; erase, undo and reorder rebuild', () => {
  const a = stroke('a')
  const b = stroke('b')
  const c = stroke('c')
  assert.equal(appendedInkStart([a, b], [a, b, c]), 2)
  assert.equal(appendedInkStart([], [a]), 0)
  assert.equal(appendedInkStart([a, b], [a, c]), -1)
  assert.equal(appendedInkStart([a, b, c], [a, b]), -1)
  assert.equal(appendedInkStart([a, b], [a, b]), -1)
  assert.equal(appendedInkStart([a, b], [b, a, c]), -1)
})
