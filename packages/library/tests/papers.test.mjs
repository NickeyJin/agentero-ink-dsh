import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  chatContextText,
  discoverItems,
  exportRequestBody,
  exportResultFrom,
  filterPapers,
  folderCrumbs,
  libraryFolders,
  libraryMetaFrom,
  loadExportPrefs,
  papersFrom,
  quickCopyOrder,
  quickCopyRequest,
  requestExport,
  runBatch,
  saveExportPrefs,
  setPaperRead,
  vaultTags,
} from '../src/client/papers.ts'

test('reads reading state from the Host state field and legacy booleans', () => {
  const papers = papersFrom({ items: [
    { id: 'read', state: 'read' },
    { id: 'unread', state: 'unread' },
    { id: 'legacy', is_read: true },
    { id: 'missing' },
    { id: 'invalid', is_read: 'false' },
  ] })
  assert.deepEqual(papers.map(paper => paper.isRead), [true, false, true, null, null])
})

test('minimal rows never crash and get safe defaults', () => {
  const [row] = papersFrom({ items: [{ id: 'x' }, null, 42] })
  assert.equal(row.openId, 'x')
  assert.equal(row.folder, 'papers')
  assert.equal(row.venue, '')
  assert.equal(row.citationCount, null)
  assert.equal(row.hasPdf, null)
  assert.deepEqual(row.tags, [])
  assert.throws(() => papersFrom({ nope: [] }), /invalid papers response/)
})

test('enriched rows expose folder, venue, citations, PDF availability, and notes', () => {
  const [a, b] = papersFrom({ items: [
    { id: '1', path: 'papers/nlp/attn', title: 'Attention', authors: ['A', { name: 'B' }], date: '2017-06-12', venue: 'NeurIPS', citationCount: 120000, hasPdf: false, notesPath: 'papers/nlp/attn/NOTES.md', tags: [{ name: 'nlp', color: 'blue' }, 'nlp'] },
    { id: '2', path: 'papers/bert', folder: 'papers', citation_count: '42', pdfPath: 'papers/bert/paper.pdf', container_title: 'NAACL' },
  ] })
  assert.equal(a.folder, 'papers/nlp')
  assert.equal(a.year, '2017')
  assert.equal(a.authors, 'A, B')
  assert.equal(a.citationCount, 120000)
  assert.equal(a.hasPdf, false)
  assert.equal(a.notesPath, 'papers/nlp/attn/NOTES.md')
  assert.deepEqual(a.tags, [{ name: 'nlp', color: 'blue' }])
  assert.equal(b.folder, 'papers')
  assert.equal(b.citationCount, 42)
  assert.equal(b.hasPdf, true)
  assert.equal(b.venue, 'NAACL')
})

test('library meta is optional', () => {
  assert.deepEqual(libraryMetaFrom({ items: [] }), { folders: [], allTags: [] })
  assert.deepEqual(libraryMetaFrom({ items: [], folders: ['papers/a/', 3], allTags: [{ name: 'x', color: 'red', count: 2 }] }), {
    folders: ['papers/a'], allTags: [{ name: 'x', color: 'red', count: 2 }],
  })
})

const sample = () => papersFrom({ items: [
  { id: 'a', path: 'papers/nlp/a', title: 'Attention', authors: ['Alice'], state: 'unread', tags: ['nlp', 'Survey'] },
  { id: 'b', path: 'papers/nlp/deep/b', title: 'Attention', authors: ['Bob'], state: 'read', tags: ['nlp'] },
  { id: 'c', path: 'papers/c', title: 'Other', authors: ['Alice'], state: 'unread', venue: 'ICML' },
  { id: 'd', path: 'papers/vision/d', title: 'Attention' },
] })

test('filters compose and unknown reading state is neither read nor unread', () => {
  const papers = sample()
  assert.equal(filterPapers(papers, {}).length, 4)
  assert.deepEqual(filterPapers(papers, { query: ' ATTENTION ', read: 'unread' }).map(p => p.openId), ['papers/nlp/a'])
  assert.deepEqual(filterPapers(papers, { read: 'read' }).map(p => p.openId), ['papers/nlp/deep/b'])
  assert.deepEqual(filterPapers(papers, { query: 'icml' }).map(p => p.openId), ['papers/c'])
  assert.deepEqual(filterPapers(papers, { folder: 'papers/nlp' }).map(p => p.openId), ['papers/nlp/a', 'papers/nlp/deep/b'])
  assert.deepEqual(filterPapers(papers, { folder: 'papers/nlp', recursive: false }).map(p => p.openId), ['papers/nlp/a'])
  assert.deepEqual(filterPapers(papers, { tags: ['NLP', 'survey'] }).map(p => p.openId), ['papers/nlp/a'])
  assert.deepEqual(papers.map(p => p.openId), ['papers/nlp/a', 'papers/nlp/deep/b', 'papers/c', 'papers/vision/d'])
})

test('folders include ancestors, Host-only folders, and recursive counts', () => {
  const folders = libraryFolders(sample(), ['papers/empty'])
  assert.deepEqual(folders.map(f => [f.path, f.depth, f.count]), [
    ['papers/empty', 0, 0],
    ['papers/nlp', 0, 2],
    ['papers/nlp/deep', 1, 1],
    ['papers/vision', 0, 1],
  ])
  assert.deepEqual(folderCrumbs('papers/nlp/deep'), [{ name: 'nlp', path: 'papers/nlp' }, { name: 'deep', path: 'papers/nlp/deep' }])
  assert.deepEqual(folderCrumbs(null), [])
})

test('vault tags merge catalog colors with counts from rows', () => {
  const tags = vaultTags(sample(), [{ name: 'nlp', color: 'blue' }, { name: 'unused' }])
  assert.deepEqual(tags, [
    { name: 'nlp', color: 'blue', count: 2 },
    { name: 'Survey', count: 1 },
    { name: 'unused', count: 0 },
  ])
})

test('export bodies carry scope plus CLI shorthands', () => {
  assert.deepEqual(exportRequestBody({ format: 'bibtex', scope: { kind: 'all' } }), { format: 'bibtex', scope: { kind: 'all' } })
  assert.deepEqual(exportRequestBody({ format: 'text', style: 'gbt7714', scope: { kind: 'paths', paths: ['papers/a'] } }), {
    format: 'text', style: 'gbt7714', scope: { kind: 'paths', paths: ['papers/a'] }, refs: ['papers/a'],
  })
  assert.deepEqual(exportRequestBody({ format: 'ris', scope: { kind: 'folder', path: 'papers/nlp', recursive: false } }), {
    format: 'ris', scope: { kind: 'folder', path: 'papers/nlp', recursive: false }, folder: 'papers/nlp', flat: true,
  })
  assert.deepEqual(quickCopyRequest('apa', ['p']), { format: 'text', style: 'apa', scope: { kind: 'paths', paths: ['p'] } })
  assert.deepEqual(quickCopyRequest('bibtex', ['p']), { format: 'bibtex', scope: { kind: 'paths', paths: ['p'] } })
})

test('export results tolerate minimal documents and reject unsafe filenames', () => {
  const request = { format: 'csl-json', scope: { kind: 'all' } }
  const minimal = exportResultFrom({ content: '[]' }, request)
  assert.deepEqual(minimal, { content: '[]', count: -1, filename: 'library.json', ext: 'json', warnings: [], skipped: [] })
  const full = exportResultFrom({ ok: true, data: {
    content: 'x', count: 2, ext: 'bib', filename: '../evil.bib',
    report: { warnings: [{ path: 'papers/a', title: 'A', code: 'missing_fields', fields: ['year'] }], skipped: [{ path: 'papers/b', title: '' }] },
  } }, request)
  assert.equal(full.filename, 'library.bib')
  assert.equal(full.count, 2)
  assert.deepEqual(full.warnings[0].fields, ['year'])
  assert.deepEqual(full.skipped, [{ path: 'papers/b', title: '' }])
})

test('export posts to the scoped route and falls back to legacy BibTeX', async () => {
  const calls = []
  const modern = async (url, init) => {
    calls.push({ url, body: init?.body === undefined ? undefined : JSON.parse(init.body) })
    return Response.json({ content: '@article{a}', count: 1, ext: 'bib', filename: 'nlp.bib' })
  }
  const result = await requestExport({ format: 'bibtex', scope: { kind: 'folder', path: 'papers/nlp', recursive: true } }, modern)
  assert.equal(result.filename, 'nlp.bib')
  assert.deepEqual(calls[0], { url: '/agentero/api/export', body: { format: 'bibtex', scope: { kind: 'folder', path: 'papers/nlp', recursive: true }, folder: 'papers/nlp' } })

  const legacy = async url => url === '/agentero/api/export'
    ? new Response(null, { status: 404 })
    : Response.json({ content: '@misc{all}' })
  assert.equal((await requestExport({ format: 'bibtex', scope: { kind: 'all' } }, legacy)).content, '@misc{all}')
  await assert.rejects(requestExport({ format: 'ris', scope: { kind: 'all' } }, async () => Response.json({ error: 'translator offline' }, { status: 502 })), /translator offline/)
})

test('export preferences validate stored values and keep the last quick-copy first', () => {
  const store = new Map()
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value) } }
  assert.deepEqual(loadExportPrefs(storage), { panelFormat: 'bibtex', panelStyle: 'apa', quickCopy: 'bibtex' })
  saveExportPrefs({ quickCopy: 'gbt7714', panelFormat: 'text' }, storage)
  const prefs = loadExportPrefs(storage)
  assert.equal(prefs.quickCopy, 'gbt7714')
  assert.equal(prefs.panelFormat, 'text')
  assert.equal(quickCopyOrder(prefs)[0], 'gbt7714')
  assert.equal(new Set(quickCopyOrder(prefs)).size, quickCopyOrder(prefs).length)
  store.set([...store.keys()][0], '{"quickCopy":"nope","panelStyle":"chicago"}')
  assert.deepEqual(loadExportPrefs(storage), { panelFormat: 'bibtex', panelStyle: 'chicago', quickCopy: 'bibtex' })
  store.set([...store.keys()][0], 'not json')
  assert.equal(loadExportPrefs(storage).quickCopy, 'bibtex')
  assert.equal(loadExportPrefs(undefined).quickCopy, 'bibtex')
})

test('chat context lists every paper with its vault ref', () => {
  const text = chatContextText(papersFrom({ items: [
    { id: '1', path: 'papers/a', title: 'A', authors: ['X'], year: '2020', doi: '10.1/a' },
    { id: '2', path: 'papers/b' },
  ] }))
  assert.match(text, /^Agentero papers \(2\):/)
  assert.match(text, /1\. A\n {3}X · 2020 · DOI: 10\.1\/a\n {3}ref: papers\/a/)
  assert.match(text, /2\. papers\/b\n {3}ref: papers\/b/)
})

test('batches collect failures without stopping', async () => {
  const outcome = await runBatch([1, 2, 3, 4, 5], async (n) => { if (n % 2 === 0) throw new Error(`bad ${n}`) }, 2)
  assert.deepEqual(outcome.done.sort(), [1, 3, 5])
  assert.deepEqual(outcome.failed.map(f => f.error).sort(), ['bad 2', 'bad 4'])
  assert.deepEqual(await runBatch([], async () => {}), { done: [], failed: [] })
})

test('discovery tolerates missing fields and duplicates', () => {
  assert.deepEqual(discoverItems({ items: [
    { identifier: '2401.1', title: 'T', authors: ['A'], published: '2024-01-02' },
    { identifier: '2401.1' },
    { title: 'no id' },
    { identifier: ' 2402.2 ' },
  ] }), [
    { id: '2401.1', title: 'T', authors: 'A', year: '2024' },
    { id: '2402.2', title: '2402.2', authors: '', year: '' },
  ])
  assert.deepEqual(discoverItems(undefined), [])
})

test('read and unread mutations send the listed revision', async () => {
  const calls = []
  const request = async (url, init) => {
    calls.push({ url, init })
    return Response.json({ ok: true })
  }
  await setPaperRead('papers/论文', true, 'r1', request)
  await setPaperRead('papers/论文', false, 'r2', request)
  assert.deepEqual(calls.map(({ url, init }) => ({ url, method: init.method, body: JSON.parse(init.body) })), [
    { url: '/agentero/api/papers/read', method: 'POST', body: { ref: 'papers/论文', read: true, revision: 'r1' } },
    { url: '/agentero/api/papers/read', method: 'POST', body: { ref: 'papers/论文', read: false, revision: 'r2' } },
  ])
})

test('mutations surface both HTTP and CLI envelope failures', async () => {
  await assert.rejects(setPaperRead('paper', true, 'r', async () => Response.json({ error: 'CLI unavailable' }, { status: 502 })), /CLI unavailable/)
  await assert.rejects(setPaperRead('paper', false, 'r', async () => Response.json({ ok: false, error: { message: 'paper missing' } })), /paper missing/)
})
