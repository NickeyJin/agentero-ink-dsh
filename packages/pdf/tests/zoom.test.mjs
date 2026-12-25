import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PDF_ZOOM_MAX,
  PDF_ZOOM_MIN,
  clampZoomPreviewScale,
  formatPdfZoomPercentage,
  nextPdfWheelZoom,
  parsePdfZoomPercentage,
  stepPdfZoom,
  zoomPreviewTranslate,
  zoomPreviewTranslateForViewport,
} from '../src/client/zoom.ts'

test('viewer zoom range is 50%–500%', () => {
  assert.equal(PDF_ZOOM_MIN, 0.5)
  assert.equal(PDF_ZOOM_MAX, 5)
})

test('percentage input accepts 500% and clamps anything above to 5.0', () => {
  assert.equal(parsePdfZoomPercentage('500'), 5)
  assert.equal(parsePdfZoomPercentage('500%'), 5)
  assert.equal(parsePdfZoomPercentage(' 500 % '), 5)
  assert.equal(parsePdfZoomPercentage('499'), 4.99)
  assert.equal(parsePdfZoomPercentage('750'), 5)
  assert.equal(parsePdfZoomPercentage('900%'), 5)
})

test('percentage input still clamps low values and rejects non-numbers', () => {
  assert.equal(parsePdfZoomPercentage('50'), 0.5)
  assert.equal(parsePdfZoomPercentage('10'), 0.5)
  assert.equal(parsePdfZoomPercentage('abc'), null)
  assert.equal(parsePdfZoomPercentage(''), null)
})

test('zoom buttons can step up to 5.0 and stop there', () => {
  assert.equal(stepPdfZoom(4.8, 1), 4.9)
  assert.equal(stepPdfZoom(4.9, 1), 5)
  assert.equal(stepPdfZoom(5, 1), 5)
  assert.equal(stepPdfZoom(5, -1), 4.9)
  assert.equal(stepPdfZoom(0.5, -1), 0.5)
})

test('percentage display reaches 500% without float noise', () => {
  assert.equal(formatPdfZoomPercentage(3), '300')
  assert.equal(formatPdfZoomPercentage(5), '500')
  assert.equal(formatPdfZoomPercentage(4.95), '495')
  assert.equal(formatPdfZoomPercentage(4.99), '499')
  assert.equal(formatPdfZoomPercentage(0.5), '50')
})

test('pinch / gesture preview scale clamps at the 5.0 zoom ceiling', () => {
  // Starting at 100%, magnification previews above 5x are capped at 5x.
  assert.equal(clampZoomPreviewScale(6, 1), 5)
  assert.equal(clampZoomPreviewScale(3, 1), 3)
  // Starting at 400%, a 2x pinch would reach 800% and is capped to 500%.
  assert.equal(clampZoomPreviewScale(2, 4), 1.25)
  // Already at 500%: no magnification preview beyond 1x, zoom-out previews work.
  assert.equal(clampZoomPreviewScale(2, 5), 1)
  assert.equal(clampZoomPreviewScale(0.5, 5), 0.5)
  // Lower bound stays at 50%.
  assert.equal(clampZoomPreviewScale(0.1, 1), 0.5)
})

test('gesture translation follows the previewed scale, including 5x', () => {
  assert.deepEqual(zoomPreviewTranslate(100, 50, 5), { x: -400, y: -200 })
  const translated = zoomPreviewTranslateForViewport(100, 50, 5, 800, 400)
  assert.equal(translated.y, -200)
  assert.ok(Number.isFinite(translated.x))
})

test('one Ctrl+wheel notch is a proportional 10% step, not a preset jump', () => {
  assert.equal(nextPdfWheelZoom(1, -100, 0), 1.1)
  assert.equal(nextPdfWheelZoom(1, 100, 0), 0.909)
  assert.equal(nextPdfWheelZoom(2, -100, 0), 2.2)
  assert.equal(nextPdfWheelZoom(4.8, -100, 0), 5)
})

test('repeated wheel ticks advance smoothly from 50% towards 500%', () => {
  const zooms = [0.5]
  for (let i = 0; i < 30; i += 1) {
    const current = zooms.at(-1)
    const next = nextPdfWheelZoom(current, -100, 0)
    if (current === 5) assert.equal(next, 5)
    else assert.ok(next > current, `tick ${i + 1} should increase zoom`)
    zooms.push(next)
  }
  for (let i = 1; i < zooms.length; i += 1) {
    assert.ok(zooms[i] / zooms[i - 1] <= 1.101, `tick ${i} should stay a small step`)
  }
  assert.ok(zooms.some((zoom) => zoom > 0.55 && zoom < 0.7))
  assert.ok(zooms.some((zoom) => zoom > 1.0 && zoom < 1.3))
  assert.ok(zooms.some((zoom) => zoom > 2.0 && zoom < 3.0))
  assert.ok(zooms.some((zoom) => zoom > 3.0 && zoom < 5.0))
  assert.equal(zooms.at(-1), 5)
})

test('wheel zoom handles line/page delta modes and stays within 50%–500%', () => {
  assert.equal(nextPdfWheelZoom(1, -3, 1), nextPdfWheelZoom(1, -100, 0))
  assert.equal(nextPdfWheelZoom(1, -1, 2), 1.3)
  assert.equal(nextPdfWheelZoom(1, -1000, 0), 1.3)
  assert.equal(nextPdfWheelZoom(1, 1000, 0), 0.75)
  assert.equal(nextPdfWheelZoom(0.5, 100, 0), 0.5)
  assert.equal(nextPdfWheelZoom(5, -100, 0), 5)
  assert.equal(nextPdfWheelZoom(1, 0, 0), 1)
})
