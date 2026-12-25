import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCompareSync, scrollShare, scrollTarget } from '../src/client/compare-sync'
import { scrollToPdfPoint } from '../src/client/scroll-point'
import { parsePdfVariants, parseTranslateConfig, translationIdentity, FALLBACK_TRANSLATE_CONFIG } from '../src/client/translate-config'
import { nextPageIndex, runPool, TranslationRun, type TranslatedPage } from '../src/client/translation/run-store'
import { createTextCache, textKey } from '../src/client/translation/text-cache'
import {
  compareOrientation,
  readCompareSource,
  readPdfViewMode,
  writeCompareSource,
  writePdfViewMode,
  type KeyValueStorage,
} from '../src/client/view-mode'

function memoryStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value) },
    removeItem: (key) => { data.delete(key) },
  }
}

test('view mode persists per paper, including compare, and loose PDFs stay original', () => {
  const storage = memoryStorage()
  assert.equal(readPdfViewMode('papers/a', storage), 'original')
  writePdfViewMode('papers/a', 'compare', storage)
  writePdfViewMode('papers/b', 'translated', storage)
  assert.equal(readPdfViewMode('papers/a', storage), 'compare')
  assert.equal(readPdfViewMode('papers/b', storage), 'translated')
  writePdfViewMode('', 'translated', storage)
  assert.equal(readPdfViewMode('', storage), 'original')
  storage.setItem('agentero-dsh-pdf-view-mode', '{"papers/c":"bogus"}')
  assert.equal(readPdfViewMode('papers/c', storage), 'original')
})

test('view mode map is bounded and newest first', () => {
  const storage = memoryStorage()
  for (let index = 0; index < 230; index += 1) writePdfViewMode(`papers/${index}`, 'translated', storage)
  const map = JSON.parse(storage.getItem('agentero-dsh-pdf-view-mode')!) as Record<string, string>
  assert.equal(Object.keys(map).length, 200)
  assert.equal(Object.keys(map)[0], 'papers/229')
  assert.equal(readPdfViewMode('papers/0', storage), 'original')
})

test('compare source round-trips live and sidecar variants', () => {
  const storage = memoryStorage()
  assert.deepEqual(readCompareSource('papers/a', storage), { kind: 'live' })
  writeCompareSource('papers/a', { kind: 'variant', id: 'zh' }, storage)
  assert.deepEqual(readCompareSource('papers/a', storage), { kind: 'variant', id: 'zh' })
  writeCompareSource('papers/a', { kind: 'live' }, storage)
  assert.deepEqual(readCompareSource('papers/a', storage), { kind: 'live' })
})

test('comparison follows the pane width', () => {
  assert.equal(compareOrientation(1200), 'horizontal')
  assert.equal(compareOrientation(720), 'horizontal')
  assert.equal(compareOrientation(600), 'vertical')
})

test('translate config parses the host contract and falls back for old hosts', () => {
  const config = parseTranslateConfig({
    provider: 'openaiCompatible',
    model: 'MiniCPM5-2B',
    targetLang: 'en',
    presetId: 'minicpm5-2b',
    label: 'MiniCPM5-2B',
    engines: [
      { id: 'harness', kind: 'harness', label: 'Harness', configured: false },
      { id: 'minicpm5-2b', kind: 'preset', label: 'MiniCPM5-2B', configured: true, model: 'MiniCPM5-2B' },
      { kind: 'free-mt' },
    ],
  })
  assert.equal(config.targetLang, 'en')
  assert.equal(config.presetId, 'minicpm5-2b')
  assert.equal(config.engines.length, 2)
  assert.equal(config.engines[0]!.configured, false)
  assert.deepEqual(parseTranslateConfig(undefined), FALLBACK_TRANSLATE_CONFIG)
  assert.equal(parseTranslateConfig({ data: { provider: 'bing' } }).label, 'bing')
})

test('translation identity changes with engine and target, never across papers', () => {
  const base = { provider: 'google', model: '', targetLang: 'zh-CN', presetId: null }
  const a = translationIdentity('papers/a', base)
  assert.notEqual(a, translationIdentity('papers/a', { ...base, targetLang: 'en' }))
  assert.notEqual(a, translationIdentity('papers/a', { ...base, provider: 'bing' }))
  assert.notEqual(a, translationIdentity('papers/b', base))
  assert.equal(a, translationIdentity('papers/a', { ...base }))
})

test('pdf variants keep usable sidecars only', () => {
  const variants = parsePdfVariants({
    paperPath: 'papers/a',
    mainPdf: 'papers/a/paper.pdf',
    variants: [
      { id: 'zh', kind: 'translated', lang: 'zh', path: 'papers/a/paper.zh.pdf', filename: 'paper.zh.pdf' },
      { id: 'dual', kind: 'bilingual', path: 'papers/a/translations/dual.pdf' },
      { id: '', path: 'x.pdf' },
    ],
  })
  assert.equal(variants.length, 2)
  assert.equal(variants[1]!.filename, 'dual.pdf')
  assert.equal(variants[1]!.kind, 'bilingual')
  assert.deepEqual(parsePdfVariants({}), [])
})

test('pages are taken nearest-first from the reader, forward winning ties', () => {
  const done = new Set<number>()
  assert.equal(nextPageIndex(10, i => done.has(i), 4), 4)
  done.add(4)
  assert.equal(nextPageIndex(10, i => done.has(i), 4), 5)
  done.add(5)
  assert.equal(nextPageIndex(10, i => done.has(i), 4), 3)
  for (let i = 0; i < 10; i += 1) done.add(i)
  assert.equal(nextPageIndex(10, i => done.has(i), 4), undefined)
})

test('runPool never exceeds its limit and stops scheduling on abort', async () => {
  let active = 0
  let peak = 0
  const seen: number[] = []
  await runPool([1, 2, 3, 4, 5, 6, 7, 8, 9], 4, new AbortController().signal, async (item) => {
    active += 1
    peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 2))
    seen.push(item)
    active -= 1
  })
  assert.equal(peak, 4)
  assert.equal(seen.length, 9)

  const controller = new AbortController()
  let started = 0
  await assert.rejects(runPool([1, 2, 3, 4, 5, 6], 2, controller.signal, async () => {
    started += 1
    controller.abort()
    await Promise.resolve()
  }), { name: 'AbortError' })
  assert.ok(started <= 2)
})

function page(index: number, failed: string[] = []): TranslatedPage {
  return {
    source: { index, width: 100, height: 100, paragraphs: [], obstacles: [] },
    layouts: [],
    formulas: new Map(),
    translations: new Map([['p1', '译文']]),
    failed: new Set(failed),
    error: failed.length > 0 ? 'boom' : '',
    done: true,
  }
}

test('a shared run reports progress and retry reopens only failed pages', () => {
  const storage = memoryStorage()
  const run = new TranslationRun('papers/a\u0000zh-CN', createTextCache('papers/a\u0000zh-CN', storage))
  let notified = 0
  const off = run.subscribe(() => { notified += 1 })
  run.total = 3
  run.pages.set(0, page(0))
  run.pages.set(1, page(1, ['p2', 'p3']))
  run.publish()
  const before = run.getSnapshot()
  assert.equal(before.done, 2)
  assert.equal(before.total, 3)
  assert.equal(before.failed, 2)
  run.retry()
  const after = run.getSnapshot()
  assert.equal(after.done, 1)
  assert.equal(after.failed, 0)
  assert.equal(after.generation, 1)
  // Already translated paragraphs survive the retry; nothing is re-translated.
  assert.equal(after.pages.get(1)!.translations.get('p1'), '译文')
  assert.equal(after.pages.get(0), before.pages.get(0))
  run.pause()
  assert.equal(run.getSnapshot().paused, true)
  off()
  assert.equal(notified, 3)
})

test('text cache reuses translations across reopen and is keyed by source text', () => {
  const storage = memoryStorage()
  const identity = `papers/x\u0000zh-CN\u0000google\u0000\u0000${Math.random()}`
  const cache = createTextCache(identity, storage)
  cache.set('Hello ⟪F0⟫ world.', '你好 ⟪F0⟫ 世界。')
  cache.flush()
  assert.ok([...storage.data.keys()].some(key => key.endsWith(':index')))
  assert.equal(cache.get('Hello ⟪F0⟫ world.'), '你好 ⟪F0⟫ 世界。')
  assert.equal(cache.get('Hello ⟪F0⟫ world!'), undefined)
  cache.clear()
  assert.equal(cache.get('Hello ⟪F0⟫ world.'), undefined)
  assert.notEqual(textKey('abc'), textKey('abd'))
  assert.equal(textKey('abc'), textKey('abc'))
})

test('text cache restores from browser storage in a fresh page load', () => {
  const storage = memoryStorage()
  const identity = `papers/y\u0000en\u0000bing\u0000\u0000${Math.random()}`
  const first = createTextCache(identity, storage)
  first.set('源文本', 'Source text')
  first.flush()
  // Simulate a reload: a different identity string object, same storage, no memory map.
  const raw = [...storage.data.entries()].find(([key]) => !key.endsWith(':index'))!
  const reloaded = memoryStorage()
  reloaded.setItem(raw[0], raw[1])
  const second = createTextCache(`${identity}`, reloaded)
  assert.equal(second.get('源文本'), 'Source text')
})

test('compare sync: only the driving pane publishes, the follower applies', () => {
  const sync = createCompareSync()
  const toTranslation: unknown[] = []
  const toSource: unknown[] = []
  sync.subscribe('translation', event => toTranslation.push(event))
  sync.subscribe('source', event => toSource.push(event))
  sync.publish({ from: 'source', scroll: { x: 0, y: 0.5 } })
  sync.publish({ from: 'translation', scroll: { x: 0, y: 0.9 } })
  assert.equal(toTranslation.length, 1)
  assert.equal(toSource.length, 0)
  sync.drive('translation')
  sync.publish({ from: 'translation', zoom: 1.5 })
  assert.equal(toSource.length, 1)
  assert.deepEqual(sync.last(), { scroll: { x: 0, y: 0.5 }, zoom: 1.5 })
})

test('scroll share maps between panes with different scroll ranges', () => {
  const share = scrollShare({ scrollTop: 500, scrollLeft: 0, scrollHeight: 2000, scrollWidth: 800, clientHeight: 1000, clientWidth: 800 })
  assert.deepEqual(share, { x: 0, y: 0.5 })
  assert.deepEqual(scrollTarget(share, { scrollHeight: 4000, scrollWidth: 800, clientHeight: 1000, clientWidth: 800 }), { x: 0, y: 1500 })
  assert.deepEqual(scrollShare({ scrollTop: 10, scrollLeft: 0, scrollHeight: 100, scrollWidth: 100, clientHeight: 100, clientWidth: 100 }), { x: 0, y: 0 })
})

test('point jumps anchor to the match rect instead of the page top', () => {
  const calls: unknown[] = []
  const scroll = { scrollToPage: (options: unknown) => { calls.push(options) } }
  scrollToPdfPoint(scroll, 2, { x: 40, y: 300 })
  scrollToPdfPoint(scroll, 0)
  scrollToPdfPoint(null, 0)
  assert.deepEqual(calls[0], { pageNumber: 3, behavior: 'instant', pageCoordinates: { x: 40, y: 300 }, alignX: 0, alignY: 18 })
  assert.deepEqual(calls[1], { pageNumber: 1, behavior: 'instant' })
  assert.equal(calls.length, 2)
})
