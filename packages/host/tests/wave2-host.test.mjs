import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { chmod, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument } from 'pdf-lib'
import { apply as applyHost } from '../lib/index.js'
import { ttcToTtf } from '../lib/cjk-font.js'
import { createWorkspaceVaultResolver, vaultScope } from '../lib/vault.js'
import { checkPaperCitations, parseBibliographyFromText } from '../lib/pdf-citations.js'

function buildSyntheticTtcBuffer() {
  // Build a 2-face TrueType Collection (`ttcf`) with `head` and `name` tables per face.
  const makeHeadTable = (magicSeed) => {
    const buf = Buffer.alloc(18)
    buf.writeUInt32BE(0x00010000, 0) // version 1.0
    buf.writeUInt32BE(magicSeed, 4) // fontRevision
    buf.writeUInt32BE(0, 8) // checkSumAdjustment
    buf.writeUInt32BE(0x5f0f3cf5, 12) // magicNumber
    buf.writeUInt16BE(1000, 16) // unitsPerEm
    return buf
  }
  const head0 = makeHeadTable(0x00011111)
  const cmap0 = Buffer.from('FACE0_CMAP_DATA')
  const head1 = makeHeadTable(0x00022222)
  const cmap1 = Buffer.from('FACE1_CMAP_PAYLOAD_LONGER')

  // TTC header: 'ttcf' (4) + major/minor 1.0 (4) + numFonts=2 (4) + offsets[2] (8) = 20 bytes
  // Face 0 dir at 20: 12 + 2*16 = 44 bytes -> ends at 64
  // Face 1 dir at 64: 12 + 2*16 = 44 bytes -> ends at 108
  const face0Offset = 20
  const face1Offset = 64
  const dataStart = 108
  const offHead0 = dataStart
  const offCmap0 = offHead0 + ((head0.length + 3) & ~3)
  const offHead1 = offCmap0 + ((cmap0.length + 3) & ~3)
  const offCmap1 = offHead1 + ((head1.length + 3) & ~3)
  const totalLen = offCmap1 + ((cmap1.length + 3) & ~3)

  const ttc = Buffer.alloc(totalLen)
  ttc.write('ttcf', 0, 'ascii')
  ttc.writeUInt16BE(1, 4)
  ttc.writeUInt16BE(0, 6)
  ttc.writeUInt32BE(2, 8)
  ttc.writeUInt32BE(face0Offset, 12)
  ttc.writeUInt32BE(face1Offset, 16)

  const writeFaceDir = (dirOff, headOff, headLen, cmapOff, cmapLen) => {
    ttc.writeUInt32BE(0x00010000, dirOff)
    ttc.writeUInt16BE(2, dirOff + 4) // numTables
    ttc.writeUInt16BE(32, dirOff + 6)
    ttc.writeUInt16BE(1, dirOff + 8)
    ttc.writeUInt16BE(0, dirOff + 10)
    // Record 0: cmap
    ttc.write('cmap', dirOff + 12, 'ascii')
    ttc.writeUInt32BE(0x12345678, dirOff + 16)
    ttc.writeUInt32BE(cmapOff, dirOff + 20)
    ttc.writeUInt32BE(cmapLen, dirOff + 24)
    // Record 1: head
    ttc.write('head', dirOff + 28, 'ascii')
    ttc.writeUInt32BE(0x87654321, dirOff + 32)
    ttc.writeUInt32BE(headOff, dirOff + 36)
    ttc.writeUInt32BE(headLen, dirOff + 40)
  }

  writeFaceDir(face0Offset, offHead0, head0.length, offCmap0, cmap0.length)
  writeFaceDir(face1Offset, offHead1, head1.length, offCmap1, cmap1.length)
  head0.copy(ttc, offHead0)
  cmap0.copy(ttc, offCmap0)
  head1.copy(ttc, offHead1)
  cmap1.copy(ttc, offCmap1)
  return ttc
}

test('ttcToTtf unpacks TrueType Collection faces with valid checksums and embeds macOS TTC in pdf-lib', async () => {
  const synthetic = buildSyntheticTtcBuffer()
  const face0 = ttcToTtf(synthetic, 0)
  const face1 = ttcToTtf(synthetic, 1)

  assert.equal(face0.readUInt32BE(0), 0x00010000)
  assert.equal(face0.readUInt16BE(4), 2)
  assert.equal(face1.readUInt32BE(0), 0x00010000)

  // Whole-font SFNT checksum must sum to 0xB1B0AFBA mod 2^32
  let sum0 = 0
  for (let i = 0; i < face0.length; i += 4) {
    sum0 = (sum0 + face0.readUInt32BE(i)) >>> 0
  }
  assert.equal(sum0, 0xb1b0afba)

  const cmap1Off = face1.readUInt32BE(12 + 8)
  const cmap1Len = face1.readUInt32BE(12 + 12)
  assert.equal(face1.subarray(cmap1Off, cmap1Off + cmap1Len).toString('utf8'), 'FACE1_CMAP_PAYLOAD_LONGER')
  assert.throws(() => ttcToTtf(synthetic, 2), /out of range/)

  // Verify real macOS `.ttc` unpacks into a standalone `.ttf` that `pdf-lib` + `@pdf-lib/fontkit` embeds cleanly!
  const macTtcCandidates = [
    '/System/Library/Fonts/STHeiti Light.ttc',
    '/System/Library/Fonts/Supplemental/Songti.ttc',
  ]
  const foundMacTtc = macTtcCandidates.find(p => existsSync(p))
  if (foundMacTtc !== undefined) {
    const ttcBytes = await readFile(foundMacTtc)
    assert.equal(ttcBytes.subarray(0, 4).toString('ascii'), 'ttcf')
    const unpackedTtf = ttcToTtf(ttcBytes, 0)
    assert.notEqual(unpackedTtf.subarray(0, 4).toString('ascii'), 'ttcf')

    const pdf = await PDFDocument.create()
    pdf.registerFontkit(fontkit)
    const font = await pdf.embedFont(unpackedTtf, { subset: true })
    const page = pdf.addPage([300, 120])
    page.drawText('注意力机制 Transformer 论文译文', { x: 20, y: 60, size: 14, font })
    const saved = await pdf.save()
    assert.ok(saved.byteLength > 500)
  }
})

test('workspace vault resolver walks ancestors, coalesces concurrent auto-init, and falls back to active session cwd', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'agentero-ws-resolver-'))
  try {
    const existingVault = path.join(root, 'vault-a')
    const nestedSubdir = path.join(existingVault, 'src', 'experiments')
    await mkdir(path.join(existingVault, '.agentero'), { recursive: true })
    await mkdir(path.join(existingVault, 'papers'), { recursive: true })
    await mkdir(path.join(existingVault, 'notes'), { recursive: true })
    await mkdir(nestedSubdir, { recursive: true })

    const freshWorkspace = path.join(root, 'fresh-b')
    await mkdir(freshWorkspace, { recursive: true })

    const activeSessionDir = path.join(root, 'session-c')
    await mkdir(activeSessionDir, { recursive: true })

    let initCalls = 0
    const resolver = createWorkspaceVaultResolver({
      async initVault(realDir) {
        initCalls += 1
        await new Promise(resolve => setTimeout(resolve, 25))
        await mkdir(path.join(realDir, '.agentero'), { recursive: true })
        await mkdir(path.join(realDir, 'papers'), { recursive: true })
        await mkdir(path.join(realDir, 'notes'), { recursive: true })
        await writeFile(path.join(realDir, '.agentero', 'catalog.sqlite'), '')
        return realDir
      },
      async getActiveSessionCwd() {
        return activeSessionDir
      },
    })

    const baseSettings = { vault: '', recentVaults: [], followWorkspace: true }

    // 1. Subdirectory inside an existing vault resolves upward without running `initVault`
    const subResolved = await resolver.resolve(baseSettings, nestedSubdir)
    assert.equal(subResolved.source, 'workspace')
    assert.equal(path.basename(subResolved.path), 'vault-a')
    assert.equal(initCalls, 0)

    // 2. Concurrent requests to a brand-new plain workspace coalesce into a single `initVault` call
    const concurrent = await Promise.all(
      Array.from({ length: 5 }, () => resolver.resolve(baseSettings, freshWorkspace)),
    )
    assert.equal(initCalls, 1)
    for (const res of concurrent) {
      assert.equal(res.source, 'workspace')
      assert.equal(path.basename(res.path), 'fresh-b')
    }

    // 3. No request workspace + empty `settings.vault` auto-discovers & initializes active session `cwd`
    const fromSession = await resolver.resolve(baseSettings, '')
    assert.equal(fromSession.source, 'workspace')
    assert.equal(path.basename(fromSession.path), 'session-c')
    assert.equal(initCalls, 2)

    // 4. `followWorkspace: false` uses configured fallback vault instead of workspace header
    const configured = await resolver.resolve(
      { vault: existingVault, recentVaults: [], followWorkspace: false },
      freshWorkspace,
    )
    assert.equal(configured.source, 'configured')
    assert.equal(configured.path, existingVault)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/**
 * Create a lightweight fake `agentero` CLI executable script so every HTTP route and
 * model tool in `packages/host` can be exercised end-to-end over real HTTP!
 */
async function createStubCliScript(dir) {
  const cliPath = path.join(dir, 'fake-agentero-cli.mjs')
  const stateFile = path.join(dir, 'cli-state.json')
  await writeFile(stateFile, JSON.stringify({ calls: [], trashed: [] }))

  const script = `#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'

const stateFile = ${JSON.stringify(stateFile)}
const args = process.argv.slice(2)
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
state.calls.push(args)

let vault = ''
const rest = []
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--vault') { vault = args[++i] || ''; continue }
  if (args[i] === '--json' || args[i] === '--no-input' || args[i] === '--quiet') continue
  rest.push(args[i])
}

const saveState = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 2))
const dbPath = () => path.join(vault, '.agentero', 'stub-papers.json')
const loadPapers = () => {
  try { return JSON.parse(fs.readFileSync(dbPath(), 'utf8')) } catch { return [] }
}
const savePapers = (list) => {
  fs.mkdirSync(path.join(vault, '.agentero'), { recursive: true })
  fs.writeFileSync(dbPath(), JSON.stringify(list, null, 2))
}

if (rest[0] === '--version' || rest[0] === '-V') {
  console.log('agentero 0.20.3')
  saveState()
  process.exit(0)
}

if (rest[0] === 'vault' && rest[1] === 'create') {
  const target = rest[2]
  fs.mkdirSync(path.join(target, '.agentero'), { recursive: true })
  fs.mkdirSync(path.join(target, 'papers'), { recursive: true })
  fs.mkdirSync(path.join(target, 'notes'), { recursive: true })
  fs.writeFileSync(path.join(target, '.agentero', 'catalog.sqlite'), '')
  saveState()
  console.log(JSON.stringify({ id: 'v1', name: path.basename(target), path: target, outcome: 'created' }))
  process.exit(0)
}

if (rest[0] === 'paper' && rest[1] === 'list') {
  saveState()
  console.log(JSON.stringify({ items: loadPapers(), next_cursor: null }))
  process.exit(0)
}

if (rest[0] === 'paper' && rest[1] === 'tag' && rest[2] === 'list') {
  saveState()
  console.log(JSON.stringify({ items: [{ name: 'Catalysis', color: 'green', count: 1 }], next_cursor: null }))
  process.exit(0)
}

if (rest[0] === 'paper' && rest[1] === 'get') {
  const ref = rest[2]
  const found = loadPapers().find(p => p.path === ref || p.id === ref || p.path === 'papers/' + ref)
  saveState()
  if (!found) {
    console.error(JSON.stringify({ error: { code: 'paper_not_found', message: 'not found: ' + ref } }))
    process.exit(1)
  }
  console.log(JSON.stringify(found))
  process.exit(0)
}

if (rest[0] === 'paper' && rest[1] === 'import' && rest[2] === 'pdf') {
  let into = 'papers'
  const files = []
  let afterSep = false
  for (let i = 3; i < rest.length; i += 1) {
    if (afterSep) { files.push(rest[i]); continue }
    if (rest[i] === '--') { afterSep = true; continue }
    if (rest[i] === '--into') { into = rest[++i]; continue }
  }
  const papers = loadPapers()
  const imported = []
  for (const f of files) {
    if (!fs.existsSync(f)) {
      console.error(JSON.stringify({ error: { code: 'io', message: 'missing temp file ' + f } }))
      process.exit(1)
    }
    const slug = path.basename(f, '.pdf')
    const relPath = into + '/' + slug
    const destDir = path.join(vault, ...relPath.split('/'))
    fs.mkdirSync(destDir, { recursive: true })
    fs.copyFileSync(f, path.join(destDir, slug + '.pdf'))
    const row = {
      id: slug,
      path: relPath,
      title: slug,
      authors: ['Imported Author'],
      venue: 'NeurIPS',
      date: '2025-05',
      doi: '',
      arxiv: '',
      status: 'active',
      state: 'unread',
      tags: [],
      abstract: 'Imported abstract',
      revision: 'rev-1',
    }
    papers.push(row)
    imported.push({ id: slug, path: relPath, title: slug })
  }
  savePapers(papers)
  saveState()
  console.log(JSON.stringify({ items: imported }))
  process.exit(0)
}

if (rest[0] === 'paper' && rest[1] === 'update') {
  const ref = rest[2]
  const papers = loadPapers()
  const idx = papers.findIndex(p => p.path === ref || p.id === ref)
  if (idx < 0) {
    saveState()
    console.error(JSON.stringify({ error: { code: 'paper_not_found', message: 'not found' } }))
    process.exit(1)
  }
  const row = papers[idx]
  const revIdx = rest.indexOf('--if-revision')
  const givenRev = revIdx >= 0 ? rest[revIdx + 1] : ''
  if (givenRev !== row.revision) {
    saveState()
    console.error(JSON.stringify({ error: { code: 'revision_conflict', message: 'conflict' } }))
    process.exit(4)
  }
  const newAuthors = []
  let touchedAuthors = false
  for (let i = 3; i < rest.length; i += 1) {
    const flag = rest[i]
    if (flag === '--title') row.title = rest[++i]
    else if (flag === '--venue') row.venue = rest[++i]
    else if (flag === '--date') row.date = rest[++i]
    else if (flag === '--doi') row.doi = rest[++i]
    else if (flag === '--arxiv') row.arxiv = rest[++i]
    else if (flag === '--status') row.status = rest[++i]
    else if (flag === '--state') row.state = rest[++i]
    else if (flag === '--author') { touchedAuthors = true; newAuthors.push(rest[++i]) }
    else if (flag === '--clear') {
      const target = rest[++i]
      if (target === 'authors') { touchedAuthors = true; newAuthors.length = 0 }
      else if (target === 'venue') row.venue = ''
      else if (target === 'doi') row.doi = ''
    }
  }
  if (touchedAuthors) row.authors = newAuthors
  row.revision = 'rev-' + (Number(row.revision.split('-')[1] || '1') + 1)
  savePapers(papers)
  saveState()
  console.log(JSON.stringify(row))
  process.exit(0)
}

if (rest[0] === 'file' && rest[1] === 'move') {
  const from = rest[2]
  const to = rest[3]
  const papers = loadPapers()
  for (const p of papers) {
    if (p.path === from) {
      const srcDir = path.join(vault, ...from.split('/'))
      const dstDir = path.join(vault, ...to.split('/'))
      if (fs.existsSync(srcDir)) {
        fs.mkdirSync(path.dirname(dstDir), { recursive: true })
        fs.renameSync(srcDir, dstDir)
      }
      p.path = to
    }
  }
  savePapers(papers)
  saveState()
  console.log(JSON.stringify({ changed: true, items: [{ from, to }] }))
  process.exit(0)
}

if (rest[0] === 'file' && rest[1] === 'remove') {
  const sep = rest.indexOf('--')
  const targets = sep >= 0 ? rest.slice(sep + 1) : rest.slice(2)
  let papers = loadPapers()
  const items = []
  for (const t of targets) {
    const idx = papers.findIndex(p => p.path === t || p.id === t)
    if (idx >= 0) {
      const [removed] = papers.splice(idx, 1)
      const tid = 'trash-' + (state.trashed.length + 1)
      state.trashed.push({ id: tid, title: removed.title, originalPath: removed.path, deletedAt: '2026-12-12T12:00:00Z', row: removed })
      items.push({ id: tid, path: removed.path })
    }
  }
  savePapers(papers)
  saveState()
  console.log(JSON.stringify({ items }))
  process.exit(0)
}

if (rest[0] === 'file' && rest[1] === 'trash' && rest[2] === 'list') {
  saveState()
  console.log(JSON.stringify({ items: state.trashed, next_cursor: null }))
  process.exit(0)
}

if (rest[0] === 'file' && rest[1] === 'trash' && rest[2] === 'restore') {
  const id = rest[rest.length - 1]
  const idx = state.trashed.findIndex(t => t.id === id)
  if (idx >= 0) {
    const [restored] = state.trashed.splice(idx, 1)
    const papers = loadPapers()
    papers.push(restored.row)
    savePapers(papers)
  }
  saveState()
  console.log(JSON.stringify({ changed: true, items: [{ id }] }))
  process.exit(0)
}

if (rest[0] === 'file' && rest[1] === 'trash' && rest[2] === 'purge') {
  if (!rest.includes('--yes')) {
    console.error(JSON.stringify({ error: { code: 'confirmation_required', message: '--yes required' } }))
    process.exit(1)
  }
  const id = rest[rest.length - 1]
  state.trashed = state.trashed.filter(t => t.id !== id)
  saveState()
  console.log(JSON.stringify({ changed: true, items: [{ id }] }))
  process.exit(0)
}

if (rest[0] === 'paper' && rest[1] === 'relations') {
  saveState()
  console.log(JSON.stringify({
    items: [
      { title: 'Catalytic CO2 Hydrogenation', authors: ['Jane Doe'], year: '2024', venue: 'Nature Catalysis', doi: '10.1038/s41929-024-0001-x', citationCount: 42 },
    ],
    next_cursor: null,
  }))
  process.exit(0)
}

if (rest[0] === 'paper' && (rest[1] === 'extract' || rest[1] === 'analyze')) {
  saveState()
  console.log(JSON.stringify({ paper: rest[2], assets: { markdown: 'PAPER.md' } }))
  process.exit(0)
}

if (rest[0] === 'paper' && rest[1] === 'regions') {
  saveState()
  console.log(JSON.stringify({ items: [], next_cursor: null }))
  process.exit(0)
}

if (rest[0] === 'search') {
  saveState()
  const q = rest[rest.length - 1]
  console.log(JSON.stringify({ items: [{ source: 'papers/cat-paper', snippet: 'Matched: ' + q }], next_cursor: null }))
  process.exit(0)
}

if (rest[0] === 'read') {
  saveState()
  const src = rest[rest.length - 1]
  console.log(JSON.stringify({ source: src, text: 'Page passage from ' + src, truncated: false }))
  process.exit(0)
}

saveState()
console.error(JSON.stringify({ error: { code: 'unsupported_stub', message: 'unhandled: ' + rest.join(' ') } }))
process.exit(1)
`
  await writeFile(cliPath, script, 'utf8')
  await chmod(cliPath, 0o755)
  return { cliPath, stateFile }
}

test('Wave-2 HTTP endpoints & model tools work end-to-end across workspace switching, PDF import, custom properties, visual marks, wiki resolve, mermaid, and citations', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'agentero-wave2-e2e-'))
  const { cliPath } = await createStubCliScript(root)

  // Workspace A: pre-populated vault
  const wsA = path.join(root, 'workspace-a')
  await mkdir(path.join(wsA, '.agentero'), { recursive: true })
  await mkdir(path.join(wsA, 'papers', 'cat-paper', 'source'), { recursive: true })
  await mkdir(path.join(wsA, 'notes'), { recursive: true })
  await writeFile(path.join(wsA, '.agentero', 'catalog.sqlite'), '')
  await writeFile(path.join(wsA, 'papers', 'cat-paper', 'cat-paper.pdf'), '%PDF-1.4-CAT')
  await writeFile(
    path.join(wsA, 'papers', 'cat-paper', 'PAPER.md'),
    [
      '# Single-Atom Catalysis',
      '',
      'Main text citing [1] and [2].',
      '',
      '## References',
      '[1] A. Vaswani, N. Shazeer. "Attention Is All You Need." NeurIPS, 2017. arXiv:1706.03762',
      '[2] J. Doe. "Catalytic CO2 Hydrogenation." Nature Catalysis, 2024. doi:10.1038/s41929-024-0001-x',
      '',
    ].join('\n'),
  )
  await writeFile(
    path.join(wsA, 'papers', 'cat-paper', 'source', 'layout-index.json'),
    JSON.stringify({
      schemaVersion: 1,
      items: [
        { id: 'fig-1', kind: 'figure', page: 2, bbox: { x: 0.1, y: 0.15, w: 0.8, h: 0.35 }, title: 'Figure 1: Active site' },
      ],
    }),
  )
  await writeFile(
    path.join(wsA, 'notes', 'overview.md'),
    '---\naliases: [CatOverview]\n---\n# Catalysis Overview\n\n## Mechanism\n\nKey mechanism details.\n',
  )
  await writeFile(
    path.join(wsA, '.agentero', 'stub-papers.json'),
    JSON.stringify([
      {
        id: 'cat-paper',
        path: 'papers/cat-paper',
        title: 'Catalytic CO2 Hydrogenation',
        authors: ['Jane Doe'],
        venue: 'Nature Catalysis',
        date: '2024-08',
        doi: '10.1038/s41929-024-0001-x',
        arxiv: '',
        status: 'published',
        state: 'unread',
        tags: ['Catalysis'],
        abstract: 'Original catalog abstract.',
        revision: 'rev-1',
      },
    ]),
  )

  // Workspace B: brand-new uninitialized plain folder!
  const wsB = path.join(root, 'workspace-b')
  await mkdir(wsB, { recursive: true })

  let registeredRoute
  let cleanupEffect
  const registeredTools = new Map()
  const liveConfig = {
    followWorkspace: true,
    vault: '',
    agenteroBin: cliPath,
    translationEngine: 'auto',
    translationTargetLang: 'zh-CN',
  }

  const fakeCtx = {
    agents: { get: () => undefined },
    tools: {
      register(def) {
        registeredTools.set(def.name, def)
        return () => { registeredTools.delete(def.name) }
      },
    },
    webServer: {
      host: '127.0.0.1',
      register(route) {
        registeredRoute = route
        return () => {}
      },
    },
    get(service) {
      if (service === 'settings') {
        return {
          async mutate(_ns, ops) {
            for (const op of ops) {
              liveConfig[op.path[0]] = op.value
            }
          },
        }
      }
      if (service === 'sessionController') {
        return {
          async list() {
            return { items: [{ cwd: wsA, running: true, updatedAt: 100 }] }
          },
        }
      }
      return undefined
    },
    effect(fn) {
      cleanupEffect = fn()
    },
  }

  applyHost(fakeCtx, liveConfig)
  const server = createServer((req, res) => registeredRoute.handler(req, res))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}`

  try {
    // 1. Workspace A & Workspace B switching without setting `config.vault` (and 0 false 409s!)
    const vaultARes = await fetch(`${base}/agentero/api/vault`, {
      headers: { 'x-agentero-workspace': encodeURIComponent(wsA) },
    })
    assert.equal(vaultARes.status, 200)
    const vaultA = await vaultARes.json()
    assert.equal(vaultA.source, 'workspace')
    assert.equal(vaultA.followWorkspace, true)
    assert.equal(vaultA.name, 'workspace-a')

    const vaultBRes = await fetch(`${base}/agentero/api/vault`, {
      headers: { 'x-agentero-workspace': encodeURIComponent(wsB) },
    })
    assert.equal(vaultBRes.status, 200)
    assert.equal((await vaultBRes.json()).source, 'none')
    await assert.rejects(stat(path.join(wsB, '.agentero')), { code: 'ENOENT' })
    await mkdir(path.join(wsB, '.agentero'))
    await mkdir(path.join(wsB, 'papers'))
    await mkdir(path.join(wsB, 'notes'))
    await writeFile(path.join(wsB, '.agentero', 'catalog.sqlite'), '')
    const vaultB = await (await fetch(`${base}/agentero/api/vault`, {
      headers: { 'x-agentero-workspace': encodeURIComponent(wsB) },
    })).json()
    assert.equal(vaultB.source, 'workspace')
    assert.equal(vaultB.name, 'workspace-b')
    assert.notEqual(vaultA.scope, vaultB.scope)
    assert.ok(await stat(path.join(wsB, '.agentero', 'catalog.sqlite')))

    const headersA = {
      'x-agentero-workspace': encodeURIComponent(wsA),
      'x-agentero-vault': vaultA.scope,
      'content-type': 'application/json',
    }
    const headersB = {
      'x-agentero-workspace': encodeURIComponent(wsB),
      'x-agentero-vault': vaultB.scope,
      'content-type': 'application/json',
    }

    // Interleaved requests across Session A and Session B both succeed with 200!
    const listA1 = await fetch(`${base}/agentero/api/papers`, { headers: headersA })
    const listB1 = await fetch(`${base}/agentero/api/papers`, { headers: headersB })
    assert.equal(listA1.status, 200)
    assert.equal(listB1.status, 200)
    assert.equal((await listA1.json()).items.length, 1)
    assert.equal((await listB1.json()).items.length, 0)

    // 2. Local PDF Import into Workspace B
    const importRes = await fetch(`${base}/agentero/api/import/pdf`, {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({
        files: [{ name: 'Attention 2017!.pdf', dataBase64: Buffer.from('%PDF-1.4-IMPORTED').toString('base64') }],
        into: 'papers/transformers',
        recognize: false,
      }),
    })
    assert.equal(importRes.status, 200)
    const importedJson = await importRes.json()
    assert.equal(importedJson.items.length, 1)

    // 3. Custom Properties + Paper Metadata Update + Venue Metrics + Folder CRUD + Move + Trash Undo
    const putProps = await fetch(`${base}/agentero/api/papers/properties`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({
        properties: [
          { id: 'dataset', name: 'Dataset', type: 'select', options: ['CO2-Bench', 'OC20'] },
          { id: 'reproduced', name: 'Reproduced', type: 'checkbox' },
        ],
      }),
    })
    assert.equal(putProps.status, 200)
    assert.equal((await putProps.json()).properties.length, 2)

    // Update metadata omitting revision (auto-fetches current revision) + updates PAPER.md abstract & customProperties
    const updRes = await fetch(`${base}/agentero/api/papers/update`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        ref: 'papers/cat-paper',
        title: 'Catalytic CO2 Hydrogenation (Updated)',
        state: 'read',
        abstract: 'Updated frontmatter abstract.',
        customProperties: { dataset: 'OC20', reproduced: true },
      }),
    })
    assert.equal(updRes.status, 200)

    // Create an empty folder `papers/electro` -> should appear in `GET /agentero/api/papers` `folders`
    const mkdirRes = await fetch(`${base}/agentero/api/papers/folders`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ op: 'create', path: 'papers/electro' }),
    })
    assert.equal(mkdirRes.status, 200)

    const enrichedRes = await fetch(`${base}/agentero/api/papers`, { headers: headersA })
    const enriched = await enrichedRes.json()
    assert.ok(enriched.folders.includes('papers/electro'))
    const catRow = enriched.items[0]
    assert.equal(catRow.title, 'Catalytic CO2 Hydrogenation (Updated)')
    assert.equal(catRow.abstract, 'Updated frontmatter abstract.')
    assert.deepEqual(catRow.customProperties, { dataset: 'OC20', reproduced: true })
    assert.deepEqual(catRow.venueMetrics, { jcr: 'Q1', cas: '1区', impactFactor: 42.8 })
    assert.ok(typeof catRow.readAt === 'string' && catRow.readAt.length > 0)

    // Move paper into `papers/electro`, then rename folder to `papers/photo`
    const moveRes = await fetch(`${base}/agentero/api/papers/move`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ refs: ['papers/cat-paper'], targetFolder: 'papers/electro' }),
    })
    assert.equal(moveRes.status, 200)

    const renFolderRes = await fetch(`${base}/agentero/api/papers/folders`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ op: 'rename', path: 'papers/electro', to: 'papers/photo' }),
    })
    assert.equal(renFolderRes.status, 200)

    // Delete paper -> returns top-level `id` for Undo bar -> list trash -> restore!
    const delPaperRes = await fetch(`${base}/agentero/api/papers/delete`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ ref: 'papers/photo/cat-paper' }),
    })
    assert.equal(delPaperRes.status, 200)
    const delReceipt = await delPaperRes.json()
    assert.equal(delReceipt.id, 'trash-1')

    const trashList = await (await fetch(`${base}/agentero/api/trash`, { headers: headersA })).json()
    assert.equal(trashList.items.length, 1)

    const restoreRes = await fetch(`${base}/agentero/api/trash/restore`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ id: 'trash-1' }),
    })
    assert.equal(restoreRes.status, 200)

    // Move back to `papers/cat-paper` for PDF & Wiki tests
    await fetch(`${base}/agentero/api/papers/move`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ refs: ['papers/photo/cat-paper'], targetFolder: 'papers' }),
    })

    // 4. PDF Wave-2: CJK Font, Save Translated PDF, Visual Region Marks + PATCH, Regions, References & Citation Check
    if (process.platform === 'darwin') {
      const fontRes = await fetch(`${base}/agentero/api/pdf/cjk-font`)
      assert.equal(fontRes.status, 200)
      assert.equal(fontRes.headers.get('content-type'), 'application/octet-stream')
      const fontBytes = Buffer.from(await fontRes.arrayBuffer())
      assert.ok(fontBytes.length > 10_000)
    }

    const saveTrRes = await fetch(`${base}/agentero/api/pdf/translations`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        ref: 'papers/cat-paper',
        lang: 'zh',
        kind: 'translated',
        dataBase64: Buffer.from('%PDF-1.4-STANDALONE-ZH').toString('base64'),
      }),
    })
    assert.equal(saveTrRes.status, 200)
    const savedTr = await saveTrRes.json()
    assert.equal(savedTr.path, 'papers/cat-paper/translations/cat-paper.zh.pdf')
    assert.equal(savedTr.variant.kind, 'translated')

    // Visual region mark (`kind: 'region'`, `imageBase64` -> `<paperDir>/marks/<id>.png`) + PATCH comment/color
    const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    const markAddRes = await fetch(`${base}/agentero/api/marks`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        ref: 'papers/cat-paper',
        kind: 'region',
        quote: '',
        page: 2,
        rects: [{ x: 50, y: 100, w: 200, h: 120 }],
        pageSize: { width: 600, height: 800 },
        comment: 'Figure 1 reaction pathway',
        imageBase64: `data:image/png;base64,${tinyPngBase64}`,
      }),
    })
    assert.equal(markAddRes.status, 200)
    const addedMark = await markAddRes.json()
    assert.ok(addedMark.id)
    assert.equal(addedMark.asset, `papers/cat-paper/marks/${addedMark.id}.png`)

    const markAssetRes = await fetch(`${base}/agentero/api/marks/asset?path=${encodeURIComponent(addedMark.asset)}&workspace=${encodeURIComponent(wsA)}`)
    assert.equal(markAssetRes.status, 200)
    assert.equal(markAssetRes.headers.get('content-type'), 'image/png')

    const patchMarkRes = await fetch(`${base}/agentero/api/marks`, {
      method: 'PATCH',
      headers: headersA,
      body: JSON.stringify({
        ref: 'papers/cat-paper',
        id: addedMark.id,
        comment: 'Edited visual annotation comment',
        color: 'purple',
      }),
    })
    assert.equal(patchMarkRes.status, 200)

    const marksList = await (await fetch(`${base}/agentero/api/marks?ref=papers/cat-paper`, { headers: headersA })).json()
    assert.equal(marksList.marks.length, 1)
    assert.equal(marksList.marks[0].note, 'Edited visual annotation comment')
    assert.equal(marksList.marks[0].color, 'purple')

    // Regions (falls back to `source/layout-index.json`) & References (parses `PAPER.md` + `inVault` match!)
    const regionsJson = await (await fetch(`${base}/agentero/api/pdf/regions?ref=papers/cat-paper`, { headers: headersA })).json()
    assert.equal(regionsJson.items.length, 1)
    assert.equal(regionsJson.items[0].id, 'fig-1')

    const refsJson = await (await fetch(`${base}/agentero/api/pdf/references?ref=papers/cat-paper`, { headers: headersA })).json()
    assert.equal(refsJson.items.length, 2)
    assert.equal(refsJson.items[0].arxivId, '1706.03762')
    assert.equal(refsJson.items[1].inVault, true)
    assert.equal(refsJson.items[1].vaultPath, 'papers/cat-paper')

    // Citation check (verifies local vault match + OpenAlex mock)
    let networkCalls = 0
    const offline = await checkPaperCitations({ vault: wsA, agenteroBin: cliPath },
      [{ id: 'offline', raw: 'Unknown unpublished reference' }], new Set(),
      async () => { networkCalls++; throw new Error('offline') })
    assert.equal(networkCalls, 0)
    assert.equal(offline.results[0].status, 'offline')
    const citationDirect = await checkPaperCitations(
      { vault: wsA, agenteroBin: cliPath },
      [
        { id: 'ref-2', raw: refsJson.items[1].raw, doi: '10.1038/s41929-024-0001-x', year: '2024' },
        { id: 'ref-1', raw: refsJson.items[0].raw, title: 'Attention Is All You Need', arxivId: '1706.03762', year: '2017' },
      ],
      new Set(),
      async () => new Response(JSON.stringify({
        display_name: 'Attention Is All You Need',
        publication_year: 2017,
        doi: 'https://doi.org/10.48550/arXiv.1706.03762',
        cited_by_count: 135000,
        authorships: [{ author: { display_name: 'Ashish Vaswani' } }],
        primary_location: { source: { display_name: 'NeurIPS' } },
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
      true,
    )
    assert.equal(citationDirect.results[0].status, 'verified')
    assert.equal(citationDirect.results[0].inVault, true)
    assert.equal(citationDirect.results[1].status, 'verified')
    assert.equal(citationDirect.results[1].citationCount, 135000)

    // 5. Mermaid, Notes Asset Upload/Stream, Wiki Targets & Wiki Resolve
    const mermaidRes = await fetch(`${base}/agentero/api/mermaid.js`)
    assert.equal(mermaidRes.status, 200)
    assert.match(mermaidRes.headers.get('content-type') ?? '', /application\/javascript/)
    const mermaidHead = (await mermaidRes.text()).slice(0, 120)
    assert.ok(mermaidHead.includes('mermaid'))

    const uploadAssetRes = await fetch(`${base}/agentero/api/notes/asset`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        name: 'Cycle Diagram.png',
        dataBase64: `data:image/png;base64,${tinyPngBase64}`,
      }),
    })
    assert.equal(uploadAssetRes.status, 200)
    const uploadedAsset = await uploadAssetRes.json()
    assert.ok(uploadedAsset.path.startsWith('notes/assets/'))

    // `<img>` GET without `x-agentero-vault` header streams cleanly!
    const imgStreamRes = await fetch(`${base}/agentero/api/notes/asset?path=${encodeURIComponent(uploadedAsset.path)}&workspace=${encodeURIComponent(wsA)}`)
    assert.equal(imgStreamRes.status, 200)
    assert.equal(imgStreamRes.headers.get('content-type'), 'image/png')

    const wikiTargets = await (await fetch(`${base}/agentero/api/wiki/targets`, { headers: headersA })).json()
    assert.ok(wikiTargets.items.some(t => t.kind === 'note' && t.target === 'notes/overview.md'))
    assert.ok(wikiTargets.items.some(t => t.kind === 'paper' && t.target === 'papers/cat-paper'))
    assert.ok(wikiTargets.items.some(t => t.kind === 'annotation' && t.markId === addedMark.id))

    const resolvedNote = await (await fetch(
      `${base}/agentero/api/wiki/resolve?target=${encodeURIComponent('[[CatOverview#Mechanism|mechanism]]')}`,
      { headers: headersA },
    )).json()
    assert.equal(resolvedNote.kind, 'note')
    assert.equal(resolvedNote.path, 'notes/overview.md')
    assert.ok(resolvedNote.content.includes('Key mechanism details.'))

    const resolvedPage = await (await fetch(
      `${base}/agentero/api/wiki/resolve?target=${encodeURIComponent('papers/cat-paper#page=3')}`,
      { headers: headersA },
    )).json()
    assert.equal(resolvedPage.kind, 'paper')
    assert.equal(resolvedPage.paperPath, 'papers/cat-paper')
    assert.equal(resolvedPage.page, 3)

    const resolvedEmbedMark = await (await fetch(
      `${base}/agentero/api/wiki/resolve?target=${encodeURIComponent(`![[papers/cat-paper#mark=${addedMark.id}]]`)}`,
      { headers: headersA },
    )).json()
    assert.equal(resolvedEmbedMark.kind, 'annotation')
    assert.equal(resolvedEmbedMark.page, 2)
    assert.ok(resolvedEmbedMark.assetUrl.includes('/agentero/api/marks/asset'))

    const resolvedImage = await (await fetch(
      `${base}/agentero/api/wiki/resolve?target=${encodeURIComponent(`![[${path.posix.basename(uploadedAsset.path)}]]`)}`,
      { headers: headersA },
    )).json()
    assert.equal(resolvedImage.kind, 'image')
    assert.equal(resolvedImage.path, uploadedAsset.path)

    // 6. Expanded Model Tools (`agentero_search`, `agentero_read_paper`, `agentero_paper_annotations`)
    // An unrelated active session cannot implicitly supply a tool's target.
    const execution = { agent: { session: { header: { cwd: wsA } } } }
    await assert.rejects(registeredTools.get('agentero_search').execute({ query: 'hydrogenation' }))
    assert.ok(registeredTools.has('agentero_search'))
    assert.ok(registeredTools.has('agentero_read_paper'))
    assert.ok(registeredTools.has('agentero_paper_annotations'))

    const searchToolOut = await registeredTools.get('agentero_search').execute({ query: 'hydrogenation' }, execution)
    assert.equal(searchToolOut.items[0].source, 'papers/cat-paper')

    const readToolOut = await registeredTools.get('agentero_read_paper').execute({ source: 'papers/cat-paper', page: '2' }, execution)
    assert.match(readToolOut.text, /papers\/cat-paper/)

    const annToolOut = await registeredTools.get('agentero_paper_annotations').execute({ ref: 'papers/cat-paper' }, execution)
    assert.equal(annToolOut.count, 1)
    assert.equal(annToolOut.annotations[0].id, addedMark.id)
  } finally {
    cleanupEffect?.()
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  }
})

test('parseBibliographyFromText extracts numbered references and matches vault entries', () => {
  const sample = [
    '# Conclusion',
    'Works well.',
    '',
    'References',
    '[1] Vaswani, A., Shazeer, N. (2017). Attention Is All You Need. NeurIPS. arXiv:1706.03762v5',
    '[2] Devlin, J. et al. "BERT: Pre-training of Deep Bidirectional Transformers." NAACL, 2019. doi:10.18653/v1/N19-1423.',
  ].join('\n')
  const parsed = parseBibliographyFromText(sample, c => (c.arxivId === '1706.03762' ? 'papers/attention' : ''))
  assert.equal(parsed.length, 2)
  assert.equal(parsed[0].number, 1)
  assert.equal(parsed[0].arxivId, '1706.03762')
  assert.equal(parsed[0].inVault, true)
  assert.equal(parsed[0].vaultPath, 'papers/attention')
  assert.equal(parsed[1].number, 2)
  assert.equal(parsed[1].doi, '10.18653/v1/N19-1423')
  assert.equal(parsed[1].inVault, false)
})
