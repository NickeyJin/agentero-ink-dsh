import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createAutosaveQueue,
  discardAutosaves,
  flushAutosaves,
  hasPendingAutosave,
  waitForAutosave,
} from '../src/client/autosave-queue.ts'

test('leaving flushes latest pending text to its original path', async () => {
  const writes = []
  const old = createAutosaveQueue('papers/old/NOTES.md', async (...args) => { writes.push(args) }, () => {})
  old.schedule('first')
  old.schedule('latest')
  await old.dispose()
  assert.deepEqual(writes, [['papers/old/NOTES.md', 'latest']])
})

test('slow writes finish before newer text is written', async () => {
  const writes = []
  let release
  const first = new Promise(resolve => { release = resolve })
  const queue = createAutosaveQueue('notes/a.md', async (_path, text) => {
    if (text === 'first') await first
    writes.push(text)
  }, () => {})
  queue.schedule('first')
  const a = queue.flush()
  await Promise.resolve()
  queue.schedule('latest')
  const b = queue.flush()
  assert.deepEqual(writes, [])
  release()
  await Promise.all([a, b])
  await queue.dispose()
  assert.deepEqual(writes, ['first', 'latest'])
})

test('failed save reports failure, retains pending draft, and retries cleanly on flush', async () => {
  let count = 0
  const results = []
  const queue = createAutosaveQueue('notes/retry.md', async () => {
    if (++count === 1) throw new Error('offline')
  }, error => results.push(error?.message ?? 'saved'), 60_000)
  queue.schedule('important draft')
  await queue.flush()
  assert.equal(queue.isDirty(), true)
  await queue.flush()
  assert.equal(queue.isDirty(), false)
  await queue.dispose()
  assert.deepEqual(results, ['offline', 'saved'])
})

test('reopening waits for the previous editor and shares write ordering', async () => {
  const writes = []
  let release
  const first = new Promise(resolve => { release = resolve })
  const write = async (_path, text) => {
    if (text === 'old editor') await first
    writes.push(text)
  }
  const old = createAutosaveQueue('papers/p/NOTES.md', write, () => {})
  old.schedule('old editor')
  void old.dispose()
  let readable = false
  const reading = waitForAutosave('papers/p/NOTES.md', write).then(() => { readable = true })
  const next = createAutosaveQueue('papers/p/NOTES.md', write, () => {})
  next.schedule('new editor')
  const saving = next.dispose()
  await Promise.resolve()
  assert.equal(readable, false)
  assert.deepEqual(writes, [])
  release()
  await Promise.all([reading, saving])
  assert.deepEqual(writes, ['old editor', 'new editor'])
})

test('independent vault note and paper note drafts flush and discard in isolation (5b5f0f0f0)', async () => {
  const writes = []
  const write = async (path, text) => { writes.push([path, text]) }
  const vaultQueue = createAutosaveQueue('notes/chem/ideas.md', write, () => {}, 60_000)
  const paperMain = createAutosaveQueue('papers/p1/NOTES.md', write, () => {}, 60_000)
  const paperExtra = createAutosaveQueue('papers/p1/methods.md', write, () => {}, 60_000)

  vaultQueue.schedule('vault draft')
  paperMain.schedule('paper main draft')
  paperExtra.schedule('to be deleted')

  assert.equal(hasPendingAutosave('notes/chem'), true)
  assert.equal(hasPendingAutosave('papers/p1'), true)

  // Deleting paperExtra discards its pending timer so it never resurrects the deleted file.
  discardAutosaves('papers/p1/methods.md')
  assert.equal(paperExtra.isDirty(), false)

  // Flushing only the paper folder saves paperMain without touching vaultQueue's draft yet.
  await flushAutosaves('papers/p1')
  assert.deepEqual(writes, [['papers/p1/NOTES.md', 'paper main draft']])
  assert.equal(vaultQueue.isDirty(), true)

  // Global flush (e.g. pagehide / tab switch) flushes the remaining vaultQueue draft to its own path.
  await flushAutosaves()
  assert.deepEqual(writes, [
    ['papers/p1/NOTES.md', 'paper main draft'],
    ['notes/chem/ideas.md', 'vault draft'],
  ])

  await vaultQueue.dispose()
  await paperMain.dispose()
  await paperExtra.dispose()
})

test('a conflict cannot be retried on tab hide, a later edit or unmount', async () => {
  let attempts = 0
  const queue = createAutosaveQueue('notes/changed.md', async () => {
    attempts++
    throw Object.assign(new Error('changed'), { status: 409 })
  }, () => {})
  queue.schedule('mine')
  await queue.flush()
  queue.schedule('another edit')
  await flushAutosaves()
  await queue.dispose()
  assert.equal(attempts, 1)
})
