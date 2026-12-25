import assert from 'node:assert/strict'
import { test } from 'node:test'
import { en, zh } from '../src/client/locale.ts'

test('en and zh share every key with non-empty copy and the same placeholders', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
  const holes = value => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
  for (const key of Object.keys(zh)) {
    assert.notEqual(zh[key].trim(), '', `zh.${key}`)
    assert.notEqual(en[key].trim(), '', `en.${key}`)
    assert.deepEqual(holes(en[key]), holes(zh[key]), key)
  }
})
