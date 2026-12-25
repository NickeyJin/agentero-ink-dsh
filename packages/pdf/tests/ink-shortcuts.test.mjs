import test from 'node:test'
import assert from 'node:assert/strict'
import { isInkShortcutInteractiveControl, planInkShortcut } from '../src/client/ink-shortcuts.ts'

/** Minimal keyboard state; `key` is the primary field, modifiers are opt-in. */
function keydown(key, modifiers = {}) {
  return { key, ...modifiers }
}

const inkReady = { inkMode: true, canUndo: true, canRedo: true }

test('Ctrl+Z triggers undo inside ink mode when history is available', () => {
  assert.equal(planInkShortcut(keydown('z', { ctrlKey: true }), inkReady), 'undo')
  assert.equal(planInkShortcut(keydown('Z', { ctrlKey: true }), inkReady), 'undo')
})

test('Meta+Z is the macOS undo equivalent', () => {
  assert.equal(planInkShortcut(keydown('z', { metaKey: true }), inkReady), 'undo')
  assert.equal(planInkShortcut(keydown('z', { metaKey: true, shiftKey: true }), inkReady), 'redo')
})

test('Ctrl+Shift+Z and Ctrl+Y trigger redo when redo history is available', () => {
  assert.equal(planInkShortcut(keydown('Z', { ctrlKey: true, shiftKey: true }), inkReady), 'redo')
  assert.equal(planInkShortcut(keydown('y', { ctrlKey: true }), inkReady), 'redo')
  assert.equal(planInkShortcut(keydown('Y', { ctrlKey: true }), inkReady), 'redo')
})

test('no action when ink mode is off, even with history', () => {
  assert.equal(planInkShortcut(keydown('z', { ctrlKey: true }), { ...inkReady, inkMode: false }), null)
  assert.equal(planInkShortcut(keydown('y', { ctrlKey: true }), { ...inkReady, inkMode: false }), null)
})

test('no action when undo or redo history is empty', () => {
  assert.equal(
    planInkShortcut(keydown('z', { ctrlKey: true }), { inkMode: true, canUndo: false, canRedo: true }),
    null,
  )
  assert.equal(
    planInkShortcut(keydown('Z', { ctrlKey: true, shiftKey: true }), { inkMode: true, canUndo: true, canRedo: false }),
    null,
  )
  assert.equal(
    planInkShortcut(keydown('y', { ctrlKey: true }), { inkMode: true, canUndo: true, canRedo: false }),
    null,
  )
})

test('editable / comments / translation focus is ignored', () => {
  assert.equal(
    planInkShortcut(keydown('z', { ctrlKey: true }), { ...inkReady, ignored: true }),
    null,
  )
  assert.equal(
    planInkShortcut(keydown('y', { ctrlKey: true }), { ...inkReady, ignored: true }),
    null,
  )
})

test('unmodified Z, Y and Shift-only combinations are never hijacked', () => {
  for (const key of ['z', 'Z', 'y', 'Y']) {
    assert.equal(planInkShortcut(keydown(key), inkReady), null)
    assert.equal(planInkShortcut(keydown(key, { shiftKey: true }), inkReady), null)
  }
})

test('Shift+Y is not redo; Alt/AltGr combinations are left alone', () => {
  assert.equal(planInkShortcut(keydown('Y', { ctrlKey: true, shiftKey: true }), inkReady), null)
  assert.equal(planInkShortcut(keydown('z', { ctrlKey: true, altKey: true }), inkReady), null)
  assert.equal(planInkShortcut(keydown('y', { ctrlKey: true, altKey: true }), inkReady), null)
})

test('Ctrl and Meta may be combined; Shift+Y still does not match', () => {
  assert.equal(
    planInkShortcut(keydown('z', { ctrlKey: true, metaKey: true }), inkReady),
    'undo',
  )
  assert.equal(
    planInkShortcut(keydown('y', { ctrlKey: true, metaKey: true, shiftKey: true }), inkReady),
    null,
  )
})

test('Ctrl+Alt+Shift+E toggles pen/eraser only while ink mode is on', () => {
  const chord = { key: 'E', code: 'KeyE', ctrlKey: true, altKey: true, shiftKey: true }
  assert.equal(planInkShortcut(chord, inkReady), 'toggle-tool')
  // `code` drives the decision, so IME composition characters and keyboard
  // layouts that report another `key` value still reach the intended action.
  assert.equal(planInkShortcut({ ...chord, key: 'Unidentified' }, inkReady), 'toggle-tool')
  assert.equal(planInkShortcut({ ...chord, key: '€' }, inkReady), 'toggle-tool')
  assert.equal(planInkShortcut(chord, { ...inkReady, inkMode: false }), null)
})

test('Ctrl+Alt+Shift+H toggles ink mode while reading and while drawing', () => {
  const chord = { key: 'H', code: 'KeyH', ctrlKey: true, altKey: true, shiftKey: true }
  assert.equal(planInkShortcut(chord, inkReady), 'toggle-ink')
  assert.equal(planInkShortcut(chord, { ...inkReady, inkMode: false }), 'toggle-ink')
  assert.equal(planInkShortcut({ ...chord, key: 'Unidentified' }, inkReady), 'toggle-ink')
  // Toggle availability does not depend on undo history.
  const emptyHistory = { inkMode: true, canUndo: false, canRedo: false }
  assert.equal(planInkShortcut(chord, emptyHistory), 'toggle-ink')
})

test('side-button chords require all three modifiers and exclude Meta/Win', () => {
  for (const letter of ['E', 'H']) {
    const full = { key: letter, code: `Key${letter}`, ctrlKey: true, altKey: true, shiftKey: true }
    for (const drop of ['ctrlKey', 'altKey', 'shiftKey']) {
      assert.equal(planInkShortcut({ ...full, [drop]: false }, inkReady), null)
    }
    assert.equal(planInkShortcut({ ...full, metaKey: true }, inkReady), null)
  }
})

test('side-button chords fall back to key, ignore other keys and respect suppression', () => {
  assert.equal(
    planInkShortcut({ key: 'e', ctrlKey: true, altKey: true, shiftKey: true }, inkReady),
    'toggle-tool',
  )
  assert.equal(
    planInkShortcut({ key: 'h', ctrlKey: true, altKey: true, shiftKey: true }, { ...inkReady, inkMode: false }),
    'toggle-ink',
  )
  assert.equal(
    planInkShortcut({ key: 'E', code: 'KeyK', ctrlKey: true, altKey: true, shiftKey: true }, inkReady),
    null,
  )
  assert.equal(
    planInkShortcut({ key: 'Z', code: 'KeyZ', ctrlKey: true, altKey: true, shiftKey: true }, inkReady),
    null,
  )
  const e = { key: 'E', code: 'KeyE', ctrlKey: true, altKey: true, shiftKey: true }
  assert.equal(planInkShortcut(e, { ...inkReady, ignored: true }), null)
  assert.equal(planInkShortcut({ ...e, defaultPrevented: true }, inkReady), null)
  assert.equal(planInkShortcut({ ...e, isComposing: true }, inkReady), null)
  assert.equal(planInkShortcut({ ...e, ctrlKey: true, altKey: false, shiftKey: true }, inkReady), null)
})

test('holding a side button sends repeated keydowns but toggles only once', () => {
  for (const [key, code] of [['E', 'KeyE'], ['H', 'KeyH']]) {
    const chord = { key, code, ctrlKey: true, altKey: true, shiftKey: true }
    assert.notEqual(planInkShortcut(chord, inkReady), null)
    assert.equal(planInkShortcut({ ...chord, repeat: true }, inkReady), null)
    assert.equal(planInkShortcut({ ...chord, repeat: true }, { ...inkReady, inkMode: false }), null)
  }
  const h = { key: 'H', code: 'KeyH', ctrlKey: true, altKey: true, shiftKey: true }
  assert.equal(planInkShortcut(h, { ...inkReady, inkMode: false }), 'toggle-ink')
  assert.equal(planInkShortcut({ ...h, repeat: true }, { ...inkReady, inkMode: false }), null)
  // Browser repeat stays available to holding Ctrl+Z / Ctrl+Y for undo/redo.
  assert.equal(planInkShortcut({ ...keydown('z', { ctrlKey: true }), repeat: true }, inkReady), 'undo')
})

test('already-handled events and IME composition are ignored', () => {
  assert.equal(
    planInkShortcut(keydown('z', { ctrlKey: true, defaultPrevented: true }), inkReady),
    null,
  )
  assert.equal(
    planInkShortcut(keydown('z', { ctrlKey: true, isComposing: true }), inkReady),
    null,
  )
})

test('other keys such as Ctrl+F, Ctrl+C or Ctrl+A are untouched', () => {
  for (const key of ['f', 'c', 'a', 's', 'x', 'v']) {
    assert.equal(planInkShortcut(keydown(key, { ctrlKey: true }), inkReady), null)
  }
})

test('unidentified key falls back to physical KeyZ / KeyY for layout independence', () => {
  assert.equal(
    planInkShortcut({ key: 'Unidentified', code: 'KeyZ', ctrlKey: true }, inkReady),
    'undo',
  )
  assert.equal(
    planInkShortcut({ key: 'Unidentified', code: 'KeyY', ctrlKey: true }, inkReady),
    'redo',
  )
  // A resolved key wins over a mismatched physical code (QWERTZ Ctrl+Z).
  assert.equal(
    planInkShortcut({ key: 'z', code: 'KeyY', ctrlKey: true }, inkReady),
    'undo',
  )
  assert.equal(
    planInkShortcut({ key: 'Unidentified', code: 'KeyZ', ctrlKey: true, shiftKey: true }, inkReady),
    'redo',
  )
})

test('outside focus shells stay neutral while interactive controls keep their keys', () => {
  class FakeElement {
    constructor(hit) {
      this.hit = hit
    }

    closest() {
      return this.hit ? this : null
    }
  }
  const previous = globalThis.Element
  globalThis.Element = FakeElement
  try {
    const shell = new FakeElement(false)
    const button = new FakeElement(true)
    assert.equal(isInkShortcutInteractiveControl(shell), false)
    assert.equal(isInkShortcutInteractiveControl(button), true)
    assert.equal(isInkShortcutInteractiveControl(null), false)
  } finally {
    if (previous === undefined) delete globalThis.Element
    else globalThis.Element = previous
  }
})
