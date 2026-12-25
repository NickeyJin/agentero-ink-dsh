import { createHash, randomUUID } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { resolveCliBin, supportsExtendedExport } from './cli-install.js'
import { CLI_PAGE_LIMIT, collectPages, pagedCommand, runCliJson, type CliCall, type CliJson } from './cli-run.js'
import { within } from './notes-files.js'
import {
  generateLocalExport,
  normalizeExportFormatAndStyle,
  suggestedExportFilename,
  type ExportIssueItem,
  type ExportPayload,
  type ExportPreflightReport,
  type ExportRequestInput,
  type ExportScope,
} from './paper-export.js'
import { invalidatePaperDetailCache, listEnrichedPapers, type EnrichedPaperRow } from './paper-list.js'
import { parsePaperFrontmatter, recordPaperReadTimestamp, updatePaperFrontmatter } from './venue-metrics.js'

/** Network-backed CLI calls: import, download, BibTeX, arXiv discovery. */
const NETWORK_MS = 120_000

/** Local catalog edits. */
const LOCAL_MS = 30_000

/** OpenAlex fallback request timeout. */
const OPENALEX_TIMEOUT_MS = 10_000

export interface CatalogSettings {
  vault: string
  agenteroBin: string
}

export type CatalogResult =
  | { status: 200, raw: string }
  | { status: 502, error: string }

function sent(result: CliJson): CatalogResult {
  return result.ok ? { status: 200, raw: result.raw } : { status: 502, error: result.failure.message }
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

/** Run one `--json` command against the configured vault and keep its document as the response body. */
async function catalogJson(
  settings: CatalogSettings,
  args: readonly string[],
  timeoutMs: number,
  label: string,
  children: Set<ChildProcess>,
  stdin?: string,
): Promise<CatalogResult> {
  const bin = await resolveCliBin(settings.agenteroBin)
  return sent(await runCliJson(bin, [
    '--vault', settings.vault,
    '--json',
    '--no-input',
    ...args,
  ], timeoutMs, children, label, stdin))
}

/** `paper import id`. `text` is an arXiv id, DOI, or URL. */
export function importId(
  settings: CatalogSettings,
  text: string,
  children: Set<ChildProcess>,
): Promise<CatalogResult> {
  return catalogJson(settings, ['paper', 'import', 'id', '--', text], NETWORK_MS, 'agentero paper import id', children)
}

/** `paper import bib -`, with the bibliography document on stdin. */
export function importBib(
  settings: CatalogSettings,
  text: string,
  children: Set<ChildProcess>,
): Promise<CatalogResult> {
  return catalogJson(settings, ['paper', 'import', 'bib', '-'], NETWORK_MS, 'agentero paper import bib', children, text)
}

export interface PdfImportInputFile {
  name: string
  dataBase64: string
}

export interface PdfImportRequest {
  files: readonly PdfImportInputFile[]
  into?: string
  analyze?: boolean
  recognize?: boolean
}

function sanitizePdfBasename(rawName: string, used: Set<string>, index: number): string {
  const base = path.posix.basename(rawName.replaceAll('\\', '/')).trim()
  const stemRaw = base.replace(/\.pdf$/i, '')
  const cleanedStem = stemRaw
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .trim() || `paper-${index + 1}`
  let candidate = `${cleanedStem}.pdf`
  let counter = 2
  while (used.has(candidate.toLowerCase())) {
    candidate = `${cleanedStem}-${counter}.pdf`
    counter += 1
  }
  used.add(candidate.toLowerCase())
  return candidate
}

function stripDataUrlBase64(raw: string): string {
  return raw.trim().replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '')
}

function normalizePapersSubfolder(raw: string | undefined, allowRoot: boolean): string | null {
  const cleaned = (raw ?? '').trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
  if (cleaned === '') return allowRoot ? 'papers' : null
  if (/[\u0000-\u001f]/.test(cleaned)) return null
  const prefixed = cleaned === 'papers' || cleaned.startsWith('papers/')
    ? cleaned
    : `papers/${cleaned}`
  const segments = prefixed.split('/')
  if (segments[0] !== 'papers') return null
  if (segments.some(seg => seg === '' || seg === '.' || seg === '..' || seg.startsWith('.'))) return null
  if (!allowRoot && segments.length < 2) return null
  return segments.join('/')
}

/**
 * `POST /agentero/api/import/pdf`: write uploaded base64 PDFs to a fresh temp directory
 * preserving sanitized `.pdf` basenames, run `agentero paper import pdf`, clean up temp dir,
 * and return `{ items }`.
 */
export async function importPdfFiles(
  settings: CatalogSettings,
  request: PdfImportRequest,
  children: Set<ChildProcess>,
): Promise<{ status: 200, payload: Record<string, unknown> } | { status: 400 | 502, error: string }> {
  if (!Array.isArray(request.files) || request.files.length === 0) {
    return { status: 400, error: 'files are required' }
  }
  const into = normalizePapersSubfolder(request.into ?? 'papers', true)
  if (into === null) {
    return { status: 400, error: 'invalid target folder' }
  }

  const tempDir = await mkdtemp(path.join(tmpdir(), 'agentero-import-pdf-'))
  try {
    const usedNames = new Set<string>()
    const filePaths: string[] = []
    for (let i = 0; i < request.files.length; i += 1) {
      const entry = request.files[i]!
      const encoded = stripDataUrlBase64(entry.dataBase64)
      if (encoded === '') {
        return { status: 400, error: `empty PDF data for ${entry.name || `file ${i + 1}`}` }
      }
      const bytes = Buffer.from(encoded, 'base64')
      if (bytes.length === 0) {
        return { status: 400, error: `invalid base64 PDF data for ${entry.name || `file ${i + 1}`}` }
      }
      const filename = sanitizePdfBasename(entry.name, usedNames, i)
      const dest = path.join(tempDir, filename)
      await writeFile(dest, bytes)
      filePaths.push(dest)
    }

    const args: string[] = ['paper', 'import', 'pdf', '--into', into]
    if (request.analyze === true) args.push('--analyze')
    if (request.recognize === false) args.push('--no-recognize')
    args.push('--', ...filePaths)

    const bin = await resolveCliBin(settings.agenteroBin)
    const res = await runCliJson(
      bin,
      ['--vault', settings.vault, '--json', '--no-input', ...args],
      NETWORK_MS,
      children,
      'agentero paper import pdf',
    )
    if (!res.ok) {
      return { status: 502, error: res.failure.message }
    }
    invalidatePaperDetailCache()
    const data = recordOf(res.data) ?? {}
    const items = Array.isArray(data.items) ? data.items : []
    return { status: 200, payload: { ...data, items } }
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** `paper export`. The document's `content` member is the BibTeX. */
export async function exportBib(
  settings: CatalogSettings,
  children: Set<ChildProcess>,
): Promise<CatalogResult> {
  const direct = await catalogJson(
    settings,
    ['paper', 'export', '--format', 'bibtex', '--output', '-'],
    NETWORK_MS,
    'agentero paper export',
    children,
  )
  if (direct.status === 200) return direct
  const fallback = await exportPapers(settings, { format: 'bibtex' }, children)
  if (fallback.status !== 200) return { status: 502, error: fallback.error }
  return { status: 200, raw: JSON.stringify(fallback.payload) }
}

function cliArgsForScopedExport(request: ExportRequestInput): string[] | null {
  const { format, style } = normalizeExportFormatAndStyle(request.format, request.style)
  if (format === 'csl-json') return null
  if (format === 'text' && style !== undefined && !['apa', 'gbt7714', 'mla'].includes(style)) return null
  const args: string[] = ['paper', 'export', '--format', format, '--output', '-']
  if (format === 'text' && style !== undefined) {
    args.push('--style', style)
  }
  const explicitPaths = request.scope?.kind === 'paths'
    ? request.scope.paths
    : (request.refs ?? request.papers)
  const folder = request.scope?.kind === 'folder'
    ? request.scope.path
    : request.folder
  const flat = request.scope?.kind === 'folder'
    ? request.scope.recursive === false
    : request.flat === true
  if (Array.isArray(explicitPaths)) {
    for (const ref of explicitPaths) {
      if (typeof ref === 'string' && ref.trim() !== '') {
        args.push('--paper', ref.trim())
      }
    }
  }
  if (typeof folder === 'string' && folder.trim() !== '') {
    args.push('--folder', folder.trim())
    if (flat) args.push('--flat')
  }
  if (Array.isArray(request.tags)) {
    for (const tag of request.tags) {
      if (typeof tag === 'string' && tag.trim() !== '') {
        args.push('--tag', tag.trim())
      }
    }
  }
  return args
}

function effectiveScopeOf(request: ExportRequestInput): ExportScope {
  const explicitPaths = request.scope?.kind === 'paths'
    ? request.scope.paths
    : (request.refs ?? request.papers)
  if (Array.isArray(explicitPaths) && explicitPaths.length > 0) {
    return { kind: 'paths', paths: explicitPaths }
  }
  const folder = request.scope?.kind === 'folder'
    ? request.scope.path
    : request.folder
  if (typeof folder === 'string' && folder.trim() !== '') {
    const recursive = request.scope?.kind === 'folder'
      ? (request.scope.recursive ?? true)
      : !(request.flat ?? false)
    return { kind: 'folder', path: folder.trim(), recursive }
  }
  return { kind: 'all' }
}

function parseCliExportReport(raw: unknown, count: number): ExportPreflightReport {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { exportable: count, skipped: [], warnings: [] }
  }
  const rec = raw as Record<string, unknown>
  const skipped = Array.isArray(rec.skipped)
    ? rec.skipped.flatMap((item) => {
      if (item === null || typeof item !== 'object') return []
      const r = item as Record<string, unknown>
      return typeof r.path === 'string' ? [{ path: r.path, title: typeof r.title === 'string' ? r.title : '' }] : []
    })
    : []
  const warnings = Array.isArray(rec.warnings)
    ? rec.warnings.flatMap((item): ExportIssueItem[] => {
      if (item === null || typeof item !== 'object') return []
      const r = item as Record<string, unknown>
      if (typeof r.path !== 'string' || typeof r.code !== 'string' || typeof r.message !== 'string') return []
      return [{
        path: r.path,
        title: typeof r.title === 'string' ? r.title : '',
        code: r.code,
        message: r.message,
        fields: Array.isArray(r.fields) ? r.fields.filter((f): f is string => typeof f === 'string') : [],
        ...(typeof r.renamedKey === 'string' ? { renamedKey: r.renamedKey }
          : typeof r.renamed_key === 'string' ? { renamedKey: r.renamed_key } : {}),
        ...(typeof r.otherPath === 'string' ? { otherPath: r.otherPath }
          : typeof r.other_path === 'string' ? { otherPath: r.other_path } : {}),
      }]
    })
    : []
  const exportable = typeof rec.exportable === 'number' ? rec.exportable : count
  return { exportable, skipped, warnings }
}

/**
 * Scoped bibliography / formatted-citation export (`POST /agentero/api/export`).
 */
export async function exportPapers(
  settings: CatalogSettings,
  request: ExportRequestInput,
  children: Set<ChildProcess>,
): Promise<{ status: 200, payload: ExportPayload } | { status: 400 | 502, error: string }> {
  let normalized: ReturnType<typeof normalizeExportFormatAndStyle>
  try {
    normalized = normalizeExportFormatAndStyle(request.format, request.style)
  } catch (error) {
    return { status: 400, error: error instanceof Error ? error.message : 'invalid export format' }
  }

  const lists = [request.scope?.kind === 'paths' ? request.scope.paths : undefined, request.refs, request.papers, request.tags]
  if (lists.some(list => list !== undefined && !list.some(x => x.trim()))
      || (request.folder !== undefined && !request.folder.trim())
      || (request.scope?.kind === 'folder' && !request.scope.path.trim())) {
    return { status: 400, error: 'Empty export selection' }
  }
  const cliArgs = cliArgsForScopedExport(request)
  const bin = await resolveCliBin(settings.agenteroBin)
  if (cliArgs !== null && await supportsExtendedExport(bin)) {
    const cliRes = await runCliJson(
      bin,
      ['--vault', settings.vault, '--json', ...cliArgs],
      LOCAL_MS,
      children,
      'agentero paper export',
    )
    if (!cliRes.ok) return { status: 502, error: cliRes.failure.message }
    if (cliRes.ok && cliRes.data !== null && typeof cliRes.data === 'object' && !Array.isArray(cliRes.data)) {
      const data = cliRes.data as Record<string, unknown>
      if (typeof data.content === 'string') {
        const count = typeof data.count === 'number' ? data.count : 0
        const scope = effectiveScopeOf(request)
        const { filename, ext } = suggestedExportFilename(scope, normalized.format, normalized.style)
        return {
          status: 200,
          payload: {
            format: normalized.format,
            ...(normalized.style !== undefined ? { style: normalized.style } : {}),
            content: data.content,
            filename,
            ext,
            count,
            backend: 'cli',
            preflight: !!recordOf(data.report),
            report: parseCliExportReport(data.report, count),
          },
        }
      }
    }
    return { status: 502, error: 'Invalid CLI export response' }
  }

  const listed = await listEnrichedPapers(settings, children)
  if (!listed.ok) {
    return { status: 502, error: listed.failure.message }
  }
  const payload = generateLocalExport(listed.exportRecords, request)
  return { status: 200, payload }
}

/** Append or remove tags. The ref is a vault-relative paper path or id. */
export async function changeTag(
  settings: CatalogSettings,
  ref: string,
  op: 'add' | 'rm',
  tag: string,
  children: Set<ChildProcess>,
): Promise<CatalogResult> {
  const res = await catalogJson(
    settings,
    ['paper', 'tag', op === 'add' ? 'add' : 'remove', ref, '--', tag],
    LOCAL_MS,
    'agentero paper tag',
    children,
  )
  if (res.status === 200) invalidatePaperDetailCache()
  return res
}

function firstTrashIdFromReceipt(data: unknown): string | undefined {
  const rec = recordOf(data)
  if (rec === undefined) return undefined
  const direct = textOf(rec.id) || textOf(rec.trashId) || textOf(rec.trash_id)
  if (direct !== '') return direct
  if (Array.isArray(rec.items)) {
    for (const item of rec.items) {
      const itemRec = recordOf(item)
      const id = itemRec ? (textOf(itemRec.id) || textOf(itemRec.trashId) || textOf(itemRec.trash_id)) : ''
      if (id !== '') return id
    }
  }
  return undefined
}

/** Move a paper folder to the vault trash through `file remove`. Ensures top-level `id` is populated for Undo bar. */
export async function deletePaper(
  settings: CatalogSettings,
  ref: string,
  children: Set<ChildProcess>,
): Promise<CatalogResult> {
  const bin = await resolveCliBin(settings.agenteroBin)
  const result = await runCliJson(
    bin,
    ['--vault', settings.vault, '--json', '--no-input', 'file', 'remove', '--', ref],
    LOCAL_MS,
    children,
    'agentero file remove',
  )
  if (!result.ok) {
    return { status: 502, error: result.failure.message }
  }
  invalidatePaperDetailCache()
  const rec = recordOf(result.data)
  if (rec !== undefined) {
    const id = firstTrashIdFromReceipt(rec)
    return {
      status: 200,
      raw: JSON.stringify({
        ...rec,
        ...(id !== undefined && textOf(rec.id) === '' ? { id } : {}),
      }),
    }
  }
  return { status: 200, raw: result.raw }
}

function revisionOf(data: unknown): string | undefined {
  const revision = data !== null && typeof data === 'object' ? (data as { revision?: unknown }).revision : undefined
  return typeof revision === 'string' && revision !== '' ? revision : undefined
}

export async function updateReadState(call: CliCall, ref: string, read: boolean, revision: string): Promise<CliJson> {
  const update = (token: string): Promise<CliJson> => call([
    'paper', 'update', ref,
    '--state', read ? 'read' : 'unread',
    '--if-revision', token,
  ], 'agentero paper update')
  const first = await update(revision)
  if (first.ok || first.failure.code !== 'revision_conflict') return first
  const current = await call(['paper', 'get', ref], 'agentero paper get')
  const token = current.ok ? revisionOf(current.data) : undefined
  return token === undefined ? first : update(token)
}

export async function setRead(
  settings: CatalogSettings,
  ref: string,
  read: boolean,
  revision: string,
  children: Set<ChildProcess>,
): Promise<CatalogResult> {
  const bin = await resolveCliBin(settings.agenteroBin)
  const call: CliCall = (args, label) => runCliJson(
    bin,
    ['--vault', settings.vault, '--json', ...args],
    LOCAL_MS,
    children,
    label,
  )
  const updated = await updateReadState(call, ref, read, revision)
  if (updated.ok) {
    const rec = recordOf(updated.data)
    const paperPath = (rec ? textOf(rec.path) : '') || ref
    await recordPaperReadTimestamp(settings.vault, paperPath, read)
  }
  return sent(updated)
}

// ---------------------------------------------------------------------------
// Wave-2: Paper Metadata & Custom Properties Update (`POST /agentero/api/papers/update`)

export interface PaperUpdateInput {
  ref: string
  revision?: string
  paperRevision?: string
  title?: string
  authors?: string[]
  venue?: string
  date?: string
  doi?: string
  arxivId?: string
  status?: string
  state?: 'read' | 'unread'
  abstract?: string
  customProperties?: Record<string, unknown>
}

export function buildPaperUpdateCliFlags(patch: PaperUpdateInput): string[] {
  const flags: string[] = []
  if (patch.title !== undefined && patch.title.trim() !== '') {
    flags.push('--title', patch.title.trim())
  }
  if (patch.authors !== undefined) {
    const cleanAuthors = patch.authors.map(a => a.trim()).filter(Boolean)
    if (cleanAuthors.length === 0) {
      flags.push('--clear', 'authors')
    } else {
      for (const author of cleanAuthors) {
        flags.push('--author', author)
      }
    }
  }
  if (patch.venue !== undefined) {
    if (patch.venue.trim() === '') flags.push('--clear', 'venue')
    else flags.push('--venue', patch.venue.trim())
  }
  if (patch.date !== undefined) {
    if (patch.date.trim() === '') flags.push('--clear', 'date')
    else flags.push('--date', patch.date.trim())
  }
  if (patch.doi !== undefined) {
    if (patch.doi.trim() === '') flags.push('--clear', 'doi')
    else flags.push('--doi', patch.doi.trim())
  }
  if (patch.arxivId !== undefined) {
    if (patch.arxivId.trim() === '') flags.push('--clear', 'arxiv')
    else flags.push('--arxiv', patch.arxivId.trim())
  }
  if (patch.status !== undefined) {
    if (patch.status.trim() === '') flags.push('--clear', 'status')
    else flags.push('--status', patch.status.trim())
  }
  if (patch.state === 'read' || patch.state === 'unread') {
    flags.push('--state', patch.state)
  }
  return flags
}

async function resolvePaperFolderOnDisk(vault: string, refOrPath: string): Promise<string | null> {
  if (vault.trim() === '') return null
  let rootReal: string
  try {
    rootReal = await realpath(vault)
  } catch {
    return null
  }
  const cleaned = refOrPath.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
  if (cleaned === '' || cleaned.includes('..')) return null
  const candidates = cleaned.startsWith('papers/') ? [cleaned] : [`papers/${cleaned}`, cleaned]
  for (const rel of candidates) {
    const lexical = path.join(rootReal, ...rel.split('/'))
    try {
      const real = await realpath(lexical)
      const stat = await lstat(real)
      if (stat.isDirectory() && within(rootReal, real, false)) {
        const verifiedRel = path.relative(rootReal, real).split(path.sep).join('/')
        if (verifiedRel.startsWith('papers/')) return real
      }
    } catch {
      // Try next candidate.
    }
  }
  return null
}

export async function updatePaperWithCall(
  call: CliCall,
  vault: string,
  patch: PaperUpdateInput,
): Promise<{ status: 200, payload: Record<string, unknown> } | { status: 400 | 404 | 409 | 502, error: string }> {
  const ref = patch.ref.trim()
  if (ref === '') return { status: 400, error: 'ref is required' }

  const checkPaper = async (file: string): Promise<string> => {
    try {
      if (!(await lstat(file)).isFile()) return 'invalid'
      return createHash('sha256').update(await readFile(file)).digest('hex')
    } catch (err) { return (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'invalid' }
  }
  if (patch.paperRevision && (patch.abstract !== undefined || patch.customProperties !== undefined)) {
    const dir = await resolvePaperFolderOnDisk(vault, ref)
    if (!dir || await checkPaper(path.join(dir, 'PAPER.md')) !== patch.paperRevision) {
      return { status: 409, error: 'PAPER.md changed. Reload before saving.' }
    }
  }
  const cliFlags = buildPaperUpdateCliFlags(patch)
  let cliPaperData: Record<string, unknown> | undefined
  let resolvedPaperRel = ''

  if (cliFlags.length > 0) {
    let revision = patch.revision?.trim() ?? ''
    if (revision === '') {
      const current = await call(['paper', 'get', ref], 'agentero paper get')
      if (!current.ok) {
        return { status: 502, error: current.failure.message }
      }
      revision = revisionOf(current.data) ?? ''
      resolvedPaperRel = textOf(recordOf(current.data)?.path)
    }
    if (revision === '') {
      return { status: 502, error: 'could not determine paper revision' }
    }

    const runUpdate = (rev: string): Promise<CliJson> => call(
      ['paper', 'update', ref, ...cliFlags, '--if-revision', rev],
      'agentero paper update',
    )
    const updated = await runUpdate(revision)
    if (!updated.ok && updated.failure.code === 'revision_conflict') {
      return { status: 409, error: 'Paper changed. Reload before saving.' }
    }
    if (!updated.ok) {
      return { status: 502, error: updated.failure.message }
    }
    cliPaperData = recordOf(updated.data)
    if (cliPaperData !== undefined && textOf(cliPaperData.path) !== '') {
      resolvedPaperRel = textOf(cliPaperData.path)
    }
  } else {
    // Only frontmatter fields (`abstract` / `customProperties`) changed; try resolving paper folder on disk or via `paper get`.
    const onDisk = await resolvePaperFolderOnDisk(vault, ref)
    if (onDisk === null) {
      const current = await call(['paper', 'get', ref], 'agentero paper get')
      if (current.ok) {
        cliPaperData = recordOf(current.data)
        resolvedPaperRel = textOf(cliPaperData?.path)
      }
    }
  }

  if (patch.abstract !== undefined || patch.customProperties !== undefined) {
    const paperDirReal = await resolvePaperFolderOnDisk(vault, resolvedPaperRel || ref)
    if (paperDirReal === null) {
      return cliFlags.length ? { status: 409, error: 'Catalog saved. PAPER.md missing.' } : { status: 404, error: 'paper folder not found' }
    }
    const file = path.join(paperDirReal, 'PAPER.md')
    const tmp = file + '.' + randomUUID() + '.tmp'
    try {
      const expected = patch.paperRevision ?? await checkPaper(file)
      if (expected === 'invalid' || await checkPaper(file) !== expected) throw new Error('PAPER.md changed')
      const existing = expected === 'missing' ? '' : await readFile(file, 'utf8')
      const next = updatePaperFrontmatter(existing, patch)
      if (next !== existing) {
        await writeFile(tmp, next, { flag: 'wx', mode: expected === 'missing' ? 0o600 : (await lstat(file)).mode })
        if (await checkPaper(file) !== expected) throw new Error('PAPER.md changed')
        await rename(tmp, file)
      }
    } catch (error) {
      invalidatePaperDetailCache()
      return { status: 409, error: (cliFlags.length ? 'Catalog saved. ' : '') + 'PAPER.md not saved. ' + String(error) }
    } finally { await rm(tmp, { force: true }).catch(() => undefined) }
  }

  if (patch.state === 'read' || patch.state === 'unread') {
    await recordPaperReadTimestamp(vault, resolvedPaperRel || ref, patch.state === 'read')
  }

  invalidatePaperDetailCache()
  return {
    status: 200,
    payload: {
      ok: true,
      ...(cliPaperData ?? { ref: resolvedPaperRel || ref }),
    },
  }
}

export async function updatePaperMetadata(
  settings: CatalogSettings,
  patch: PaperUpdateInput,
  children: Set<ChildProcess>,
): Promise<{ status: 200, payload: Record<string, unknown> } | { status: 400 | 404 | 409 | 502, error: string }> {
  const bin = await resolveCliBin(settings.agenteroBin)
  const call: CliCall = (args, label) => runCliJson(
    bin,
    ['--vault', settings.vault, '--json', '--no-input', ...args],
    LOCAL_MS,
    children,
    label,
  )
  return updatePaperWithCall(call, settings.vault, patch)
}

// ---------------------------------------------------------------------------
// Wave-2: Folder CRUD & Move Papers (`POST /agentero/api/papers/folders`, `POST /agentero/api/papers/move`)

export interface PaperFolderOpInput {
  op: 'create' | 'rename' | 'delete'
  path: string
  to?: string
}

async function verifiedVaultRoot(vault: string): Promise<string | null> {
  try {
    const root = await realpath(vault)
    const stat = await lstat(root)
    return stat.isDirectory() ? root : null
  } catch {
    return null
  }
}

export async function managePaperFolder(
  settings: CatalogSettings,
  input: PaperFolderOpInput,
  children: Set<ChildProcess>,
): Promise<{ status: 200, payload: Record<string, unknown> } | { status: 400 | 404 | 409 | 502, error: string }> {
  const folderRel = normalizePapersSubfolder(input.path, false)
  if (folderRel === null) return { status: 400, error: 'invalid folder path' }
  const root = await verifiedVaultRoot(settings.vault)
  if (root === null) return { status: 404, error: 'vault not found' }
  const papersRoot = path.join(root, 'papers')
  const folderLexical = path.join(root, ...folderRel.split('/'))
  if (!within(papersRoot, folderLexical, false)) {
    return { status: 400, error: 'invalid folder path' }
  }

  if (input.op === 'create') {
    try {
      const existing = await lstat(folderLexical)
      if (!existing.isDirectory()) return { status: 409, error: 'path already exists' }
    } catch {
      await mkdir(folderLexical, { recursive: true })
    }
    return { status: 200, payload: { ok: true, path: folderRel } }
  }

  const bin = await resolveCliBin(settings.agenteroBin)
  const call: CliCall = (args, label) => runCliJson(
    bin,
    ['--vault', settings.vault, '--json', '--no-input', ...args],
    LOCAL_MS,
    children,
    label,
  )

  const listed = await collectPages(call, ['paper', 'list', '--limit', String(CLI_PAGE_LIMIT)], 'agentero paper list')
  const affectedPapers: string[] = []
  if (listed.ok) {
    for (const raw of listed.items) {
      const p = textOf(recordOf(raw)?.path).replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
      if (p.startsWith(`${folderRel}/`)) {
        affectedPapers.push(p)
      }
    }
  }

  if (input.op === 'rename') {
    const toRel = normalizePapersSubfolder(input.to, false)
    if (toRel === null) return { status: 400, error: 'invalid destination folder path' }
    if (toRel === folderRel) return { status: 200, payload: { ok: true, from: folderRel, to: toRel, path: toRel } }
    if (toRel.startsWith(`${folderRel}/`)) {
      return { status: 400, error: 'cannot move folder inside itself' }
    }
    const toLexical = path.join(root, ...toRel.split('/'))
    if (!within(papersRoot, toLexical, false)) {
      return { status: 400, error: 'invalid destination folder path' }
    }
    await mkdir(path.dirname(toLexical), { recursive: true })

    if (affectedPapers.length === 0) {
      // Pure empty folder or subfolder hierarchy without catalog papers
      let exists = false
      try {
        const st = await lstat(folderLexical)
        exists = st.isDirectory()
      } catch {
        exists = false
      }
      if (!exists) return { status: 404, error: 'folder not found' }
      try {
        await lstat(toLexical)
        return { status: 409, error: 'destination folder already exists' }
      } catch {
        // OK
      }
      await rename(folderLexical, toLexical)
      return { status: 200, payload: { ok: true, from: folderRel, to: toRel, path: toRel, moved: 0 } }
    }

    await mkdir(toLexical, { recursive: true })
    for (const paperPath of affectedPapers) {
      const suffix = paperPath.slice(folderRel.length + 1)
      const destPaperPath = `${toRel}/${suffix}`
      await mkdir(path.join(root, ...path.posix.dirname(destPaperPath).split('/')), { recursive: true })
      const moved = await call(['file', 'move', paperPath, destPaperPath], 'agentero file move')
      if (!moved.ok) {
        return { status: 502, error: moved.failure.message }
      }
    }
    // Remove leftover empty source directory tree best-effort
    await removeEmptyDirTree(folderLexical, papersRoot)
    invalidatePaperDetailCache()
    return {
      status: 200,
      payload: { ok: true, from: folderRel, to: toRel, path: toRel, moved: affectedPapers.length },
    }
  }

  if (input.op === 'delete') {
    const trashedIds: string[] = []
    if (affectedPapers.length > 0) {
      const removed = await call(['file', 'remove', '--', ...affectedPapers], 'agentero file remove')
      if (!removed.ok) {
        return { status: 502, error: removed.failure.message }
      }
      const rec = recordOf(removed.data)
      if (Array.isArray(rec?.items)) {
        for (const item of rec.items) {
          const id = textOf(recordOf(item)?.id)
          if (id !== '') trashedIds.push(id)
        }
      }
    } else {
      // Try CLI `file remove` first; if folder is an empty untracked dir, remove directory directly.
      const cliRemove = await call(['file', 'remove', '--', folderRel], 'agentero file remove')
      if (cliRemove.ok) {
        const id = firstTrashIdFromReceipt(cliRemove.data)
        if (id !== undefined) trashedIds.push(id)
      }
    }
    await removeEmptyDirTree(folderLexical, papersRoot)
    invalidatePaperDetailCache()
    return {
      status: 200,
      payload: {
        ok: true,
        path: folderRel,
        ...(trashedIds[0] !== undefined ? { id: trashedIds[0] } : {}),
        ids: trashedIds,
      },
    }
  }

  return { status: 400, error: 'invalid op' }
}

async function removeEmptyDirTree(dirLexical: string, stopAtExclusive: string): Promise<void> {
  let current = dirLexical
  while (within(stopAtExclusive, current, false)) {
    try {
      const entries = await readdir(current)
      const visible = entries.filter(name => name !== '.DS_Store')
      if (visible.length > 0) {
        // Recursively prune empty child directories first
        for (const child of entries) {
          if (child === '.DS_Store') {
            await rm(path.join(current, child), { force: true }).catch(() => undefined)
          } else {
            const childPath = path.join(current, child)
            const st = await lstat(childPath).catch(() => null)
            if (st?.isDirectory() && !st.isSymbolicLink()) {
              await removeEmptyDirTree(childPath, current)
            }
          }
        }
        const remaining = await readdir(current)
        if (remaining.length > 0) break
      }
      await rm(current, { recursive: true, force: true })
      current = path.dirname(current)
    } catch {
      break
    }
  }
}

export async function movePapersToFolder(
  settings: CatalogSettings,
  input: { refs: readonly string[], targetFolder: string },
  children: Set<ChildProcess>,
): Promise<{ status: 200, payload: Record<string, unknown> } | { status: 400 | 404 | 409 | 502, error: string }> {
  if (!Array.isArray(input.refs) || input.refs.length === 0) {
    return { status: 400, error: 'refs are required' }
  }
  const targetFolder = normalizePapersSubfolder(input.targetFolder, true)
  if (targetFolder === null) {
    return { status: 400, error: 'invalid target folder' }
  }
  const root = await verifiedVaultRoot(settings.vault)
  if (root === null) return { status: 404, error: 'vault not found' }

  const targetDirLexical = path.join(root, ...targetFolder.split('/'))
  if (!within(root, targetDirLexical, false)) {
    return { status: 400, error: 'invalid target folder' }
  }
  // Validate every destination before moving the first item.
  const destinations = new Set<string>()
  let parent = root
  for (const segment of targetFolder.split('/')) {
    parent = path.join(parent, segment)
    const stat = await lstat(parent).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err
      return null
    })
    if (stat && !stat.isDirectory()) return { status: 409, error: 'invalid target directory' }
  }
  for (const raw of input.refs) {
    const ref = typeof raw === 'string' ? raw.trim().replaceAll('\\', '/') : ''
    if (!ref || ref.split('/').some(s => !s || s === '.' || s === '..') || ref.includes('..')) {
      return { status: 400, error: 'invalid paper ref' }
    }
    const dest = targetFolder + '/' + path.posix.basename(ref)
    const key = dest.normalize('NFC').toLowerCase()
    if (destinations.has(key) || (ref !== dest && await lstat(path.join(root, dest)).then(() => true, err => err.code !== 'ENOENT'))) {
      return { status: 409, error: 'Destination already exists: ' + dest }
    }
    destinations.add(key)
  }
  await mkdir(targetDirLexical, { recursive: true })

  const bin = await resolveCliBin(settings.agenteroBin)
  const call: CliCall = (args, label) => runCliJson(
    bin,
    ['--vault', settings.vault, '--json', '--no-input', ...args],
    LOCAL_MS,
    children,
    label,
  )

  const moved: { from: string, to: string }[] = []
  for (const rawRef of input.refs) {
    const ref = rawRef.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
    if (ref === '' || ref.includes('..')) {
      return { status: 400, error: 'invalid paper ref' }
    }
    const slug = path.posix.basename(ref)
    const destination = `${targetFolder}/${slug}`
    if (ref === destination) {
      moved.push({ from: ref, to: destination })
      continue
    }
    const res = await call(['file', 'move', ref, destination], 'agentero file move')
    if (!res.ok) {
      invalidatePaperDetailCache()
      return { status: 502, error: JSON.stringify({ failed: ref, moved, message: res.failure.message }) }
    }
    moved.push({ from: ref, to: destination })
  }

  invalidatePaperDetailCache()
  return { status: 200, payload: { ok: true, targetFolder, moved } }
}

// ---------------------------------------------------------------------------
// Wave-2: Trash List / Restore / Purge (`GET /agentero/api/trash`, `POST .../restore`, `POST .../purge`)

export async function listTrash(
  settings: CatalogSettings,
  children: Set<ChildProcess>,
): Promise<{ status: 200, payload: { items: unknown[] } } | { status: 502, error: string }> {
  const bin = await resolveCliBin(settings.agenteroBin)
  const call: CliCall = (args, label) => runCliJson(
    bin,
    ['--vault', settings.vault, '--json', '--no-input', ...args],
    LOCAL_MS,
    children,
    label,
  )
  const listed = await collectPages(
    call,
    ['file', 'trash', 'list', '--limit', String(CLI_PAGE_LIMIT)],
    'agentero file trash list',
  )
  if (!listed.ok) return { status: 502, error: listed.failure.message }
  return { status: 200, payload: { items: listed.items } }
}

export async function restoreTrash(
  settings: CatalogSettings,
  id: string,
  children: Set<ChildProcess>,
): Promise<CatalogResult> {
  const res = await catalogJson(settings, ['file', 'trash', 'restore', '--', id], LOCAL_MS, 'agentero file trash restore', children)
  if (res.status === 200) invalidatePaperDetailCache()
  return res
}

export function purgeTrash(
  settings: CatalogSettings,
  id: string,
  children: Set<ChildProcess>,
): Promise<CatalogResult> {
  return catalogJson(settings, ['file', 'trash', 'purge', '--yes', '--', id], LOCAL_MS, 'agentero file trash purge', children)
}

// ---------------------------------------------------------------------------
// Wave-2: Paper Citation Relations (`GET /agentero/api/papers/relations`)

export type PaperRelationDirection = 'references' | 'cited-by' | 'related'

export interface PaperRelationItem {
  title: string
  authors: string[]
  year: string
  venue: string
  doi: string
  arxivId: string
  citationCount: number | null
  inVault: boolean
  vaultPath: string
}

export function normalizeDoiKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '').replace(/[.,;)\]]+$/, '')
}

export function normalizeArxivKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/arxiv\.org\/(?:abs|pdf)\//, '')
    .replace(/^arxiv:\s*/, '')
    .replace(/\.pdf$/, '')
    .replace(/v\d+$/, '')
}

export function normalizeTitleKey(raw: string): string {
  return raw.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export function buildVaultPaperMatcher(papers: readonly EnrichedPaperRow[]): (candidate: {
  doi?: string
  arxivId?: string
  title?: string
  path?: string
}) => string {
  const byPath = new Map<string, string>()
  const byDoi = new Map<string, string>()
  const byArxiv = new Map<string, string>()
  const byTitle = new Map<string, string>()
  for (const paper of papers) {
    if (paper.path !== '') byPath.set(paper.path.toLowerCase(), paper.path)
    if (paper.doi !== '') byDoi.set(normalizeDoiKey(paper.doi), paper.path)
    if (paper.arxivId !== '') byArxiv.set(normalizeArxivKey(paper.arxivId), paper.path)
    if (paper.title !== '') {
      const tk = normalizeTitleKey(paper.title)
      if (tk.length >= 6) byTitle.set(tk, paper.path)
    }
  }
  return (candidate) => {
    if (candidate.path && candidate.path.trim() !== '') {
      const hit = byPath.get(candidate.path.trim().toLowerCase())
      if (hit !== undefined) return hit
    }
    if (candidate.doi && candidate.doi.trim() !== '') {
      const hit = byDoi.get(normalizeDoiKey(candidate.doi))
      if (hit !== undefined) return hit
    }
    if (candidate.arxivId && candidate.arxivId.trim() !== '') {
      const hit = byArxiv.get(normalizeArxivKey(candidate.arxivId))
      if (hit !== undefined) return hit
    }
    if (candidate.title && candidate.title.trim() !== '') {
      const tk = normalizeTitleKey(candidate.title)
      if (tk.length >= 6) {
        const hit = byTitle.get(tk)
        if (hit !== undefined) return hit
      }
    }
    return ''
  }
}

function relationItemFromCli(
  raw: unknown,
  matchVault: ReturnType<typeof buildVaultPaperMatcher>,
): PaperRelationItem | null {
  const rec = recordOf(raw)
  if (rec === undefined) return null
  const title = textOf(rec.title)
  const identifier = textOf(rec.identifier)
  const doi = textOf(rec.doi ?? rec.DOI) || (identifier.startsWith('10.') ? identifier : '')
  const arxivId = textOf(rec.arxivId ?? rec.arxiv_id ?? rec.arxiv) || (doi ? '' : identifier)
  const rawVaultPath = textOf(rec.paper ?? rec.vaultPath ?? rec.vault_path ?? rec.path)
  const authors = Array.isArray(rec.authors)
    ? rec.authors.map((a) => (typeof a === 'string' ? a.trim() : textOf(recordOf(a)?.name))).filter(Boolean)
    : typeof rec.authors === 'string' && rec.authors.trim() !== ''
      ? rec.authors.split(/,\s*/).map(s => s.trim()).filter(Boolean)
      : []
  const year = textOf(rec.year) || (/^\d{4}/.exec(textOf(rec.date))?.[0] ?? '')
  const venue = textOf(rec.venue ?? rec.publication ?? rec.journal)
  const rawCount = rec.citationCount ?? rec.citation_count ?? rec.cited_by_count
  const citationCount = typeof rawCount === 'number' && Number.isFinite(rawCount) ? Math.round(rawCount) : null

  const matchedPath = matchVault({ doi, arxivId, title, path: rawVaultPath }) || rawVaultPath
  const inVault = rec.inVault === true || rec.in_vault === true || matchedPath !== ''
  if (title === '' && doi === '' && arxivId === '' && matchedPath === '') return null
  return {
    title: title || doi || arxivId || matchedPath,
    authors,
    year,
    venue,
    doi,
    arxivId,
    citationCount,
    inVault,
    vaultPath: matchedPath,
  }
}

function parseOpenAlexWork(
  work: Record<string, unknown>,
  matchVault: ReturnType<typeof buildVaultPaperMatcher>,
): PaperRelationItem | null {
  const title = textOf(work.display_name ?? work.title)
  const rawDoi = textOf(work.doi)
  const doi = rawDoi !== '' ? normalizeDoiKey(rawDoi) : ''
  const ids = recordOf(work.ids)
  const arxivUrl = textOf(ids?.arxiv)
  let arxivId = arxivUrl !== '' ? normalizeArxivKey(arxivUrl) : ''
  if (arxivId === '' && doi.startsWith('10.48550/arxiv.')) {
    arxivId = normalizeArxivKey(doi.slice('10.48550/arxiv.'.length))
  }
  const authorships = Array.isArray(work.authorships) ? work.authorships : []
  const authors = authorships
    .map(a => textOf(recordOf(recordOf(a)?.author)?.display_name))
    .filter(Boolean)
  const year = textOf(work.publication_year)
  const primaryLoc = recordOf(work.primary_location)
  const source = recordOf(primaryLoc?.source)
  const venue = textOf(source?.display_name)
  const rawCount = work.cited_by_count
  const citationCount = typeof rawCount === 'number' && Number.isFinite(rawCount) ? Math.round(rawCount) : null

  if (title === '' && doi === '' && arxivId === '') return null
  const vaultPath = matchVault({ doi, arxivId, title })
  return {
    title: title || doi || arxivId,
    authors,
    year,
    venue,
    doi,
    arxivId,
    citationCount,
    inVault: vaultPath !== '',
    vaultPath,
  }
}

async function fetchOpenAlexRelations(
  vault: string,
  seed: { doi: string, arxivId: string },
  direction: PaperRelationDirection,
  matchVault: ReturnType<typeof buildVaultPaperMatcher>,
  fetchImpl: typeof fetch,
): Promise<PaperRelationItem[]> {
  const cacheKey = createHash('sha256')
    .update(`v1:${direction}:${normalizeDoiKey(seed.doi)}:${normalizeArxivKey(seed.arxivId)}`)
    .digest('hex')
  const cacheDir = path.join(vault, '.agentero', 'cache', 'dsh-relations')
  const cacheFile = path.join(cacheDir, `${cacheKey}.json`)

  try {
    const cached: unknown = JSON.parse(await readFile(cacheFile, 'utf8'))
    if (Array.isArray(cached)) {
      return cached
        .map(item => relationItemFromCli(item, matchVault))
        .filter((x): x is PaperRelationItem => x !== null)
    }
  } catch {
    // Cache miss
  }

  const headers = { 'user-agent': 'Agentero-DSH/0.4.0 (https://github.com/poco-ai/Agentero)' }
  const fetchJson = async (url: string): Promise<Record<string, unknown> | undefined> => {
    const response = await fetchImpl(url, {
      headers,
      signal: AbortSignal.timeout(OPENALEX_TIMEOUT_MS),
    })
    if (!response.ok) return undefined
    const json: unknown = await response.json()
    return recordOf(json)
  }

  let work: Record<string, unknown> | undefined
  if (seed.doi.trim() !== '') {
    const cleanDoi = normalizeDoiKey(seed.doi)
    work = await fetchJson(`https://api.openalex.org/works/${encodeURIComponent(`https://doi.org/${cleanDoi}`)}`)
  }
  if (work === undefined && seed.arxivId.trim() !== '') {
    const cleanArxiv = normalizeArxivKey(seed.arxivId)
    work = await fetchJson(`https://api.openalex.org/works/${encodeURIComponent(`https://doi.org/10.48550/arXiv.${cleanArxiv}`)}`)
    if (work === undefined) {
      const search = await fetchJson(`https://api.openalex.org/works?filter=ids.arxiv:${encodeURIComponent(`https://arxiv.org/abs/${cleanArxiv}`)}&per-page=1`)
      const first = Array.isArray(search?.results) ? recordOf(search.results[0]) : undefined
      work = first
    }
  }
  if (work === undefined) return []

  let rawWorks: Record<string, unknown>[] = []
  if (direction === 'cited-by') {
    const workId = textOf(work.id).replace(/^https?:\/\/openalex\.org\//, '')
    if (workId !== '') {
      const res = await fetchJson(`https://api.openalex.org/works?filter=cites:${encodeURIComponent(workId)}&sort=cited_by_count:desc&per-page=40`)
      if (Array.isArray(res?.results)) {
        rawWorks = res.results.map(r => recordOf(r)).filter((r): r is Record<string, unknown> => r !== undefined)
      }
    }
  } else {
    const keyField = direction === 'related' ? 'related_works' : 'referenced_works'
    const ids = (Array.isArray(work[keyField]) ? work[keyField] : [])
      .filter((id): id is string => typeof id === 'string' && id.trim() !== '')
      .map(id => id.replace(/^https?:\/\/openalex\.org\//, '').trim())
      .filter(Boolean)
      .slice(0, 40)
    if (ids.length > 0) {
      const res = await fetchJson(`https://api.openalex.org/works?filter=openalex_id:${encodeURIComponent(ids.join('|'))}&per-page=40`)
      if (Array.isArray(res?.results)) {
        rawWorks = res.results.map(r => recordOf(r)).filter((r): r is Record<string, unknown> => r !== undefined)
      }
    }
  }

  const items = rawWorks
    .map(w => parseOpenAlexWork(w, matchVault))
    .filter((x): x is PaperRelationItem => x !== null)

  try {
    await mkdir(cacheDir, { recursive: true })
    await writeFile(cacheFile, `${JSON.stringify(items, null, 2)}\n`, 'utf8')
  } catch {
    // Non-fatal cache write failure
  }
  return items
}

export async function getPaperRelations(
  settings: CatalogSettings,
  ref: string,
  direction: PaperRelationDirection,
  children: Set<ChildProcess>,
  fetchImpl: typeof fetch = fetch,
): Promise<{ status: 200, payload: { items: PaperRelationItem[], direction: PaperRelationDirection } } | { status: 400 | 502, error: string }> {
  const cleanRef = ref.trim()
  if (cleanRef === '') return { status: 400, error: 'ref is required' }

  const bin = await resolveCliBin(settings.agenteroBin)
  const [cliRes, listed] = await Promise.all([
    pagedCommand(
      bin,
      ['--vault', settings.vault, '--json', '--no-input', 'paper', 'relations', cleanRef, '--direction', direction, '--limit', '100'],
      LOCAL_MS,
      children,
      'agentero paper relations',
    ),
    listEnrichedPapers(settings, children),
  ])

  const vaultRows = listed.ok ? listed.rows : []
  const matchVault = buildVaultPaperMatcher(vaultRows)

  const cliItems: PaperRelationItem[] = []
  if (cliRes.ok) {
    const data = recordOf(cliRes.data)
    const list = Array.isArray(data?.items) ? data.items : []
    for (const rawItem of list) {
      const parsed = relationItemFromCli(rawItem, matchVault)
      if (parsed !== null) cliItems.push(parsed)
    }
  }

  if (cliItems.length > 0) {
    return { status: 200, payload: { items: cliItems, direction } }
  }

  // Enrich from OpenAlex if local relation cache is empty/cold and DOI/arXiv is known.
  const targetPaper = vaultRows.find(r =>
    r.path === cleanRef || r.id === cleanRef || r.path === `papers/${cleanRef}`)
  let doi = targetPaper?.doi ?? ''
  let arxivId = targetPaper?.arxivId ?? ''
  if (doi === '' && arxivId === '') {
    const getRes = await runCliJson(
      bin,
      ['--vault', settings.vault, '--json', '--no-input', 'paper', 'get', cleanRef],
      LOCAL_MS,
      children,
      'agentero paper get',
    )
    if (getRes.ok) {
      const rec = recordOf(getRes.data)
      doi = textOf(rec?.doi)
      arxivId = textOf(rec?.arxiv ?? rec?.arxivId ?? rec?.arxiv_id)
    }
  }

  if (doi !== '' || arxivId !== '') {
    try {
      const enriched = await fetchOpenAlexRelations(settings.vault, { doi, arxivId }, direction, matchVault, fetchImpl)
      return { status: 200, payload: { items: enriched, direction } }
    } catch {
      // Offline or timed out; return empty items cleanly rather than failing the dialog.
      return { status: 200, payload: { items: [], direction } }
    }
  }

  if (!cliRes.ok && !listed.ok) {
    return { status: 502, error: cliRes.failure.message }
  }
  return { status: 200, payload: { items: [], direction } }
}

// ---------------------------------------------------------------------------
// Wave-2: Re-Analyze & Extract Paper (`POST /agentero/api/papers/analyze`)

export async function analyzePaperAssets(
  settings: CatalogSettings,
  ref: string,
  refresh: boolean,
  children: Set<ChildProcess>,
): Promise<{ status: 200, payload: { ok: true, assets: unknown, extractError?: string, analyzeError?: string } } | { status: 400 | 502, error: string }> {
  const cleanRef = ref.trim()
  if (cleanRef === '') return { status: 400, error: 'ref is required' }

  // If `PAPER.md` exists with only YAML frontmatter and an empty body, force `--refresh` so CLI extracts the body.
  let shouldRefresh = refresh
  let preservedFrontmatter: Record<string, unknown> | null = null
  const paperDirReal = await resolvePaperFolderOnDisk(settings.vault, cleanRef)
  if (paperDirReal !== null) {
    try {
      const rawMd = await readFile(path.join(paperDirReal, 'PAPER.md'), 'utf8')
      const parsed = parsePaperFrontmatter(rawMd)
      if (parsed.hasFrontmatter) {
        preservedFrontmatter = parsed.fields
        if (parsed.body.trim() === '') shouldRefresh = true
      }
    } catch {
      // No PAPER.md yet
    }
  }

  const bin = await resolveCliBin(settings.agenteroBin)
  const extractArgs = ['--vault', settings.vault, '--json', '--no-input', 'paper', 'extract', cleanRef]
  if (shouldRefresh) extractArgs.push('--refresh')
  const extracted = await runCliJson(bin, extractArgs, NETWORK_MS, children, 'agentero paper extract')

  // Re-attach custom YAML frontmatter if `--refresh` overwrote `PAPER.md` without it.
  if (extracted.ok && preservedFrontmatter !== null && Object.keys(preservedFrontmatter).length > 0 && paperDirReal !== null) {
    try {
      const paperMdFile = path.join(paperDirReal, 'PAPER.md')
      const freshMd = await readFile(paperMdFile, 'utf8')
      const parsedFresh = parsePaperFrontmatter(freshMd)
      if (!parsedFresh.hasFrontmatter) {
        const merged = updatePaperFrontmatter(freshMd, { customProperties: preservedFrontmatter })
        await writeFile(paperMdFile, merged, 'utf8')
      }
    } catch {
      // Best effort
    }
  }

  // Try `paper analyze` as well when configured; fall back cleanly to `paper extract` result.
  const analyzeArgs = ['--vault', settings.vault, '--json', '--no-input', 'paper', 'analyze', cleanRef]
  if (refresh) analyzeArgs.push('--refresh')
  const analyzed = await runCliJson(bin, analyzeArgs, NETWORK_MS, children, 'agentero paper analyze')

  if (!extracted.ok && !analyzed.ok) {
    return { status: 502, error: extracted.failure.message }
  }

  invalidatePaperDetailCache()
  const extractRec = extracted.ok ? recordOf(extracted.data) : undefined
  const analyzeRec = analyzed.ok ? recordOf(analyzed.data) : undefined
  const assets = analyzeRec?.assets ?? extractRec?.assets ?? analyzeRec ?? extractRec ?? {}
  return { status: 200, payload: {
    ok: true, assets,
    ...(!extracted.ok && { extractError: extracted.failure.message }),
    ...(!analyzed.ok && { analyzeError: analyzed.failure.message }),
  } }
}

/** Download the missing assets of a paper already in the catalog. */
export function downloadPaper(
  settings: CatalogSettings,
  ref: string,
  children: Set<ChildProcess>,
): Promise<CatalogResult> {
  return catalogJson(settings, ['paper', 'download', ref], NETWORK_MS, 'agentero paper download', children)
}

/** Rank a short arXiv list for one keyword. Already-imported ids are dropped by the CLI. */
export function discoverArxiv(
  settings: CatalogSettings,
  keyword: string,
  children: Set<ChildProcess>,
): Promise<CatalogResult> {
  return catalogJson(
    settings,
    ['paper', 'discover', '--keyword', keyword, '--limit', '8'],
    NETWORK_MS,
    'agentero paper discover',
    children,
  )
}
