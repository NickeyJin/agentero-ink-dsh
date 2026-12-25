/**
 * Observe the CLI boundary against a disposable, two-paper Vault.
 * From the repository root, after pnpm build, pass exactly one CLI executable.
 * The JSON describes observed behavior. See compatibility.md for expectations.
 */
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const host = new URL('../../packages/host/', import.meta.url)
const { PDFDocument } = createRequire(new URL('package.json', host))('pdf-lib')
if (process.argv.length !== 3) throw new Error('Usage: node docs/desktop-parity/probe.mjs /absolute/path/to/agentero')
const agenteroBin = resolve(process.argv[2])
const tmp = await mkdtemp(join(tmpdir(), 'agentero-parity-'))
const vault = join(tmp, 'Test Vault')
const settings = { vault, agenteroBin }
const children = new Set()
const output = {}
const folder = 'papers/group'
const ref = folder + '/Alpha'
const second = 'papers/Beta'

function cli(...args) {
  const call = spawnSync(agenteroBin, ['--json', '--no-input', ...args], { encoding: 'utf8', timeout: 30000 })
  if (call.error) throw call.error
  const text = call.status === 0 ? call.stdout : call.stderr
  const value = JSON.parse(text.trim().split(/\r?\n/).at(-1))
  if (call.status !== 0 && !value.error) throw new Error('Unexpected CLI response')
  return value
}
const run = (...args) => cli('--vault', vault, ...args)

async function check() {
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME']) {
    process.env[key] = tmp
  }
  const catalog = await import(new URL('lib/catalog.js', host))
  const pdf = await import(new URL('lib/pdf-citations.js', host))
  const { updatePaperFrontmatter } = await import(new URL('lib/venue-metrics.js', host))
  const version = spawnSync(agenteroBin, ['--version'], { encoding: 'utf8', timeout: 5000 })
  if (version.error) throw version.error
  output.version = version.stdout.trim()
  const created = cli('vault', 'create', vault)
  if (created.error || !created.path) throw new Error(JSON.stringify(created.error ?? created))

  for (const [name, into] of [['Alpha', folder], ['Beta', 'papers']]) {
    const document = await PDFDocument.create()
    document.addPage().drawText('Example study ' + name, { x: 50, y: 600, size: 18 })
    const files = [{ name: name + '.pdf', dataBase64: await document.saveAsBase64() }]
    const imported = await catalog.importPdfFiles(settings, { files, into, recognize: false }, children)
    if (imported.status !== 200) throw new Error(JSON.stringify(imported))
  }
  const paper = run('paper', 'get', ref)
  if (!paper.revision || !run('paper', 'get', second).revision) throw new Error('Missing fixture paper')
  for (const title of ['New Title', 'Stale Title']) {
    const res = await catalog.updatePaperMetadata(settings, { ref, title, revision: paper.revision }, children)
    output[title] = res.status
  }
  output.finalTitle = run('paper', 'get', ref).title
  output.read = {}
  for (const n of [6000, 20000, 20001, 24000, 60000]) {
    const response = run('read', ref, '--part', 'notes', '--max-chars', String(n))
    output.read[n] = response.error?.code ?? (typeof response.text === 'string' ? 'ok' : 'unexpected')
  }
  const raw = run('paper', 'export', '--folder', folder, '--flat', '--format', 'text', '--style', 'apa', '--output', '-')
  output.cliExport = raw.error?.message ?? { count: raw.count, report: !!raw.report }
  output.hostExport = []
  for (const scope of [{ kind: 'folder', path: folder }, { kind: 'paths', paths: [second] }, { kind: 'paths', paths: [] }]) {
    const result = await catalog.exportPapers(settings, { format: 'text', style: 'apa', scope }, children)
    output.hostExport.push({ scope, status: result.status, count: result.payload?.count, content: result.payload?.content })
  }

  const source = { mode: 'sidebar', from: 'layout.json', generatedAt: '2026-01-01T00:00:00.000Z', minScore: 0.3, fingerprint: 'test' }
  const dir = join(vault, ref, 'source')
  await mkdir(dir, { recursive: true })
  const items = [{ id: 'figure-1', stableKey: 'a', kind: 'image', section: 'figure', page: 1, pageIndex: 0,
    bbox: { x: 0.1, y: 0.2, w: 0.5, h: 0.3 }, score: 0.9, title: 'Figure 1', layoutRegionId: 'raw-fig-1' }]
  const citations = [{ id: 'ref1', source: 'bib', status: 'resolved',
    metadata: { title: 'Alternate title', doi: '10.0000/example', year: 2021 }, localMatch: { paperPath: second, matchBy: 'doi' } }]
  await writeFile(join(dir, 'layout-index.json'), JSON.stringify({ schemaVersion: 1, source, items }))
  await writeFile(join(dir, 'agentero-cite.json'), JSON.stringify({ schemaVersion: 1, source, citations }))
  const region = run('paper', 'regions', ref)
  output.cliRegion = region.items?.map(({ box, cite }) => ({ box, cite: !!cite })) ?? region.error
  output.hostRegion = (await pdf.getPaperRegions(settings, ref, children)).payload?.items
  output.cliRelation = run('paper', 'relations', ref, '--direction', 'references').items
  const offline = () => { throw new Error('External lookup disabled in this example') }
  output.hostRelation = (await catalog.getPaperRelations(settings, ref, 'references', children, offline)).payload?.items
  output.hostReference = (await pdf.getPaperReferences(settings, ref, children)).payload?.items
  output.frontmatter = updatePaperFrontmatter('---\n# keep\nother:\n  a: b\n---\nBody', { customProperties: { score: 2 } })
  console.log(JSON.stringify(output, null, 2))
}

try {
  await check()
} finally {
  for (const child of children) child.kill()
  await rm(tmp, { recursive: true, force: true })
}
