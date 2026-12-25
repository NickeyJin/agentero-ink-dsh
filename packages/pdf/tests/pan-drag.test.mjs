import test from 'node:test'
import assert from 'node:assert/strict'
import { bindPanDragGesture } from '../src/client/pan-drag.ts'

class FakeTarget {
  constructor() {
    this.scrollLeft = 200
    this.scrollTop = 300
    this.captured = new Set()
    this.listeners = []
  }

  addEventListener(type, listener, capture = false) {
    this.listeners.push({ type, listener, capture: capture === true })
  }

  removeEventListener(type, listener, capture = false) {
    this.listeners = this.listeners.filter(entry =>
      !(entry.type === type && entry.listener === listener && entry.capture === (capture === true)))
  }

  setPointerCapture(id) {
    this.captured.add(id)
  }

  releasePointerCapture(id) {
    this.captured.delete(id)
  }

  hasPointerCapture(id) {
    return this.captured.has(id)
  }

  emit(type, event, capture = false) {
    for (const entry of [...this.listeners]) {
      if (entry.type === type && entry.capture === capture) entry.listener(event)
    }
  }
}

function event(type, overrides = {}) {
  return {
    type,
    pointerType: 'pen',
    pointerId: 11,
    button: 0,
    buttons: 1,
    clientX: 500,
    clientY: 400,
    target: {},
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() { this.defaultPrevented = true },
    stopPropagation() { this.propagationStopped = true },
    ...overrides,
  }
}

function setup({ armed = false } = {}) {
  const target = new FakeTarget()
  const states = []
  const excluded = { editable: true }
  let leftArmed = armed
  const binding = bindPanDragGesture({
    target,
    isLeftDragArmed: () => leftArmed,
    isExcludedTarget: candidate => candidate === excluded,
    onStateChange: state => states.push(state),
  })
  return { target, states, binding, excluded, setArmed: value => { leftArmed = value } }
}

function startAndDrag(h, pointerType, overrides = {}) {
  const down = event('pointerdown', { pointerType, ...overrides })
  h.target.emit('pointerdown', down, true)
  h.target.emit('pointermove', event('pointermove', { pointerType, pointerId: down.pointerId, clientX: 450, clientY: 360 }))
  return down
}

test('pen contact pans with Space armed exactly like the mouse', () => {
  const h = setup({ armed: true })
  const down = startAndDrag(h, 'pen', { pointerId: 7 })

  assert.equal(down.defaultPrevented, true)
  assert.equal(down.propagationStopped, true)
  assert.equal(h.target.hasPointerCapture(7), true)
  assert.equal(h.target.scrollLeft, 250)
  assert.equal(h.target.scrollTop, 340)
  assert.deepEqual(h.states, ['panning'])

  const up = event('pointerup', { pointerId: 7 })
  h.target.emit('pointerup', up)
  assert.equal(h.target.hasPointerCapture(7), false)
  assert.deepEqual(h.states, ['panning', 'idle'])
})

test('mouse contact still pans with Space armed', () => {
  const h = setup({ armed: true })
  const down = startAndDrag(h, 'mouse', { pointerId: 3 })

  assert.equal(down.defaultPrevented, true)
  assert.equal(h.target.scrollLeft, 250)
  assert.equal(h.target.scrollTop, 340)
  h.target.emit('pointerup', event('pointerup', { pointerType: 'mouse', pointerId: 3 }))
  assert.deepEqual(h.states, ['panning', 'idle'])
})

test('pen contact without Space is left to normal page interaction', () => {
  const h = setup()
  const down = startAndDrag(h, 'pen')

  assert.equal(down.defaultPrevented, false)
  assert.equal(down.propagationStopped, false)
  assert.equal(h.target.hasPointerCapture(11), false)
  assert.equal(h.target.scrollLeft, 200)
  assert.equal(h.target.scrollTop, 300)
  assert.deepEqual(h.states, [])

  const mouseCompat = event('mousedown', { pointerType: undefined })
  h.target.emit('mousedown', mouseCompat, true)
  assert.equal(mouseCompat.defaultPrevented, false)
})

test('pen middle button still pans without Space and touch never starts a drag', () => {
  const h = setup()
  const middle = startAndDrag(h, 'pen', { button: 1, buttons: 4, pointerId: 9 })
  assert.equal(middle.defaultPrevented, true)
  assert.equal(h.target.scrollLeft, 250)
  h.target.emit('pointerup', event('pointerup', { pointerId: 9, pointerType: 'pen' }))
  assert.deepEqual(h.states, ['panning', 'idle'])

  const touch = startAndDrag(h, 'touch', { pointerType: 'touch', pointerId: 12 })
  assert.equal(touch.defaultPrevented, false)
  assert.equal(h.target.scrollLeft, 250)
  assert.deepEqual(h.states, ['panning', 'idle'])
})

test('compatibility mousedown is suppressed during an armed pen gesture and excluded targets are untouched', () => {
  const h = setup({ armed: true })
  const compat = event('mousedown', { pointerType: undefined })
  h.target.emit('mousedown', compat, true)
  assert.equal(compat.defaultPrevented, true)

  const editable = setup({ armed: true })
  const down = event('pointerdown', { pointerType: 'pen', pointerId: 5, target: editable.excluded })
  editable.target.emit('pointerdown', down, true)
  assert.equal(down.defaultPrevented, false)
  assert.equal(editable.target.scrollLeft, 200)

  const active = setup({ armed: true })
  const first = event('pointerdown', { pointerType: 'pen', pointerId: 6 })
  active.target.emit('pointerdown', first, true)
  const compatWhileDragging = event('mousedown', { pointerType: undefined })
  active.target.emit('mousedown', compatWhileDragging, true)
  assert.equal(compatWhileDragging.defaultPrevented, true)
  const second = event('pointerdown', { pointerType: 'pen', pointerId: 8 })
  active.target.emit('pointerdown', second, true)
  assert.equal(second.defaultPrevented, false)
  assert.equal(active.target.hasPointerCapture(6), true)
  active.target.emit('pointerup', event('pointerup', { pointerType: 'pen', pointerId: 6 }))
  assert.deepEqual(active.states, ['panning', 'idle'])
})

test('cancel and dispose release an in-flight pen drag', () => {
  const h = setup({ armed: true })
  h.target.emit('pointerdown', event('pointerdown', { pointerType: 'pen', pointerId: 13 }), true)
  assert.equal(h.target.hasPointerCapture(13), true)
  h.binding.cancel()
  assert.equal(h.target.hasPointerCapture(13), false)
  assert.deepEqual(h.states, ['panning', 'idle'])

  h.target.emit('pointerdown', event('pointerdown', { pointerType: 'pen', pointerId: 14 }), true)
  h.binding.dispose()
  assert.equal(h.target.hasPointerCapture(14), false)
  assert.deepEqual(h.states, ['panning', 'idle', 'panning', 'idle'])
  assert.equal(h.target.listeners.length, 0)
})
