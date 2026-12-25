import { createHash } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import { lstat, readFile, readdir } from 'node:fs/promises'
import * as path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { resolveCliBin } from './cli-install.js'
import type { CatalogSettings } from './catalog.js'
import { CLI_PAGE_LIMIT, collectPages, runCliJson, type CliCall, type CliFailure } from './cli-run.js'
import { listVaultPdfVariants } from './pdf-file.js'
import type { ExportablePaperRecord } from './paper-export.js'
import {
  extractCustomPropertiesFromFrontmatter,
  parsePaperFrontmatter,
  readCustomPropertiesSchema,
  readPaperReadingLog,
  resolveVenueMetrics,
  type VenueMetrics,
} from './venue-metrics.js'

/** Bound for one listing page or one `paper get`. */
const CALL_TIMEOUT_MS = 20_000

/** `paper get` processes that run at once. */
const DETAIL_CONCURRENCY = 8

/** Cached details, dropped together once this many revisions are held. */
const DETAIL_CACHE_LIMIT = 4096

export interface PaperTag {
  name: string
  /** Palette id from the tag vocabulary, when the tag has one. */
  color?: string
}

export interface VaultTagInfo {
  name: string
  color?: string
  count?: number
}

/** One catalog row as the panels and tools receive it. */
export interface PaperRow {
  id: string
  /** Vault-relative paper folder, such as `papers/1706.03762`. */
  path: string
  title: string
  authors: string[]
  /** Publication year, empty when the catalog has no date. */
  year: string
  tags: PaperTag[]
  state: 'read' | 'unread'
  /** Catalog revision; `paper update` requires it as `--if-revision`. */
  revision: string
}

/** Enriched catalog row exposed by `GET /agentero/api/papers` and export tools. */
export interface EnrichedPaperRow extends PaperRow {
  /** Vault-relative parent folder under `papers/`, e.g. `papers/nlp` or `papers`. */
  folder: string
  venue: string
  venueMetrics?: VenueMetrics
  date: string
  doi: string
  arxivId: string
  status: string
  abstract: string
  addedAt?: string
  updatedAt?: string
  readAt?: string
  citationCount?: number
  hasPdf: boolean
  pdfPath: string | null
  translatedPdfs: string[]
  noteCount: number
  notesPath: string | null
  paperRevision?: string
  desktopProperties?: Record<string, unknown>
  customProperties: Record<string, unknown>
}

export type PaperList =
  | { ok: true, rows: PaperRow[], truncated: boolean }
  | { ok: false, failure: CliFailure }

export type EnrichedPaperList =
  | {
    ok: true
    rows: EnrichedPaperRow[]
    exportRecords: ExportablePaperRecord[]
    folders: string[]
    allTags: VaultTagInfo[]
    truncated: boolean
  }
  | { ok: false, failure: CliFailure }

export interface PaperListOptions {
  /** Substring the CLI matches against titles, authors, identifiers, paths, and tags. */
  query?: string
  /** Stop after this many rows, newest first. */
  limit?: number
}

/** What `paper list` carries: identity, reading state, tag names, and a revision. */
interface Brief {
  id: string
  path: string
  title: string
  tagNames: string[]
  state: PaperRow['state']
  revision: string
}

interface Detail {
  authors: string[]
  year: string
  date: string
  venue: string
  doi: string
  arxivId: string
  status: string
  abstract: string
  pdfAsset: string | null
  notesAsset: string | null
}

interface SqliteSupplement {
  desktop?: Record<string, unknown>
  detail?: Detail
  citationCount?: number
  addedAt?: string
  updatedAt?: string
  volume?: string
  issue?: string
  pages?: string
  publisher?: string
  place?: string
  series?: string
  language?: string
  isbn?: string
  issn?: string
  pmid?: string
  pdfUrl?: string
  htmlUrl?: string
  sourceUrl?: string
  bibtexKey?: string
  zoteroItemType?: string
  paperType?: string
  creators?: unknown[]
}

const details = new Map<string, Detail>()

export function invalidatePaperDetailCache(revision?: string): void {
  if (revision !== undefined && revision !== '') {
    for (const key of details.keys()) if (key.endsWith('\0' + revision)) details.delete(key)
  } else {
    details.clear()
  }
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : []
}

function briefOf(value: unknown): Brief | undefined {
  const record = recordOf(value)
  if (record === undefined) return undefined
  const paperPath = textOf(record.path)
  const revision = textOf(record.revision)
  const state = record.state
  if (paperPath === '' || revision === '' || (state !== 'read' && state !== 'unread')) return undefined
  return {
    id: textOf(record.id),
    path: paperPath,
    title: textOf(record.title),
    tagNames: stringsOf(record.tags),
    state,
    revision,
  }
}

async function detailOf(call: CliCall, brief: Brief, vault = ''): Promise<Detail | undefined> {
  const key = [vault, brief.path, brief.revision].join('\0')
  const cached = details.get(key)
  if (cached !== undefined) return cached
  const result = await call(['paper', 'get', brief.path], 'agentero paper get')
  if (!result.ok) return undefined
  const record = recordOf(result.data)
  const assets = recordOf(record?.assets)
  const rawDate = record === undefined ? '' : textOf(record.date)
  const detail: Detail = {
    authors: record === undefined ? [] : stringsOf(record.authors),
    year: /^\d{4}/.exec(rawDate)?.[0] ?? '',
    date: rawDate,
    venue: record === undefined ? '' : (textOf(record.venue) || textOf(record.publication)),
    doi: record === undefined ? '' : textOf(record.doi),
    arxivId: record === undefined ? '' : (textOf(record.arxiv) || textOf(record.arxivId) || textOf(record.arxiv_id)),
    status: record === undefined ? '' : textOf(record.status),
    abstract: record === undefined ? '' : textOf(record.abstract),
    pdfAsset: assets !== undefined && textOf(assets.pdf) !== '' ? textOf(assets.pdf) : null,
    notesAsset: assets !== undefined && textOf(assets.notes) !== '' ? textOf(assets.notes) : null,
  }
  if (details.size >= DETAIL_CACHE_LIMIT) details.clear()
  details.set(key, detail)
  return detail
}

async function fetchVaultTags(call: CliCall): Promise<{ colors: Map<string, string>, list: VaultTagInfo[] }> {
  const colors = new Map<string, string>()
  const list: VaultTagInfo[] = []
  const listed = await collectPages(
    call,
    ['paper', 'tag', 'list', '--limit', String(CLI_PAGE_LIMIT)],
    'agentero paper tag list',
  )
  if (!listed.ok) return { colors, list }
  for (const value of listed.items) {
    const record = recordOf(value)
    const name = record === undefined ? '' : textOf(record.name)
    if (name === '') continue
    const color = record === undefined ? '' : textOf(record.color)
    const count = record !== undefined && typeof record.count === 'number' && Number.isFinite(record.count)
      ? record.count
      : undefined
    if (color !== '') colors.set(name.toLowerCase(), color)
    list.push({
      name,
      ...(color !== '' ? { color } : {}),
      ...(count !== undefined ? { count } : {}),
    })
  }
  return { colors, list }
}

async function mapConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    for (let index = next++; index < items.length; index = next++) {
      results[index] = await task(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
  return results
}

function rowOf(brief: Brief, detail: Detail | undefined, colors: ReadonlyMap<string, string>): PaperRow {
  return {
    id: brief.id,
    path: brief.path,
    title: brief.title,
    authors: detail?.authors ?? [],
    year: detail?.year ?? '',
    tags: brief.tagNames.map((name) => {
      const color = colors.get(name.toLowerCase())
      return color === undefined ? { name } : { name, color }
    }),
    state: brief.state,
    revision: brief.revision,
  }
}

export function paperFolderOf(paperPath: string): string {
  const normalized = paperPath.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
  const dir = path.posix.dirname(normalized)
  return dir === '.' || dir === '' ? 'papers' : dir
}

export function collectPaperFolders(paperPaths: readonly string[], extraFolders: readonly string[] = []): string[] {
  const set = new Set<string>()
  const addWithAncestors = (folder: string): void => {
    let cur = folder.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
    while (cur.startsWith('papers/') && cur.length > 'papers/'.length) {
      set.add(cur)
      cur = path.posix.dirname(cur)
    }
  }
  for (const rawPath of paperPaths) {
    addWithAncestors(paperFolderOf(rawPath))
  }
  for (const rawFolder of extraFolders) {
    addWithAncestors(rawFolder)
  }
  return [...set].sort((a, b) => a.localeCompare(b))
}

const PAPER_ITEM_MARKERS = new Set(['PAPER.md', 'NOTES.md', 'metadata.json', 'marks', 'translations', 'source', 'attachments'])

async function scanDiskPaperCollectionFolders(
  vault: string,
  catalogPaperPaths: ReadonlySet<string>,
): Promise<string[]> {
  if (vault.trim() === '') return []
  const papersDir = path.join(vault, 'papers')
  const discovered: string[] = []

  const walk = async (dirLexical: string, relPosix: string, depth: number): Promise<void> => {
    if (depth > 8 || discovered.length >= 400) return
    let entries
    try {
      entries = await readdir(dirLexical, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.')) continue
      const childRel = `${relPosix}/${entry.name}`
      if (catalogPaperPaths.has(childRel)) continue
      const childLexical = path.join(dirLexical, entry.name)
      let childEntries
      try {
        childEntries = await readdir(childLexical, { withFileTypes: true })
      } catch {
        continue
      }
      const looksLikePaper = childEntries.some(sub =>
        PAPER_ITEM_MARKERS.has(sub.name)
        || (sub.isFile() && sub.name.toLowerCase().endsWith('.pdf')))
      if (looksLikePaper) continue
      discovered.push(childRel)
      await walk(childLexical, childRel, depth + 1)
    }
  }

  await walk(papersDir, 'papers', 0)
  return discovered
}

function readCatalogSupplements(vault: string): Map<string, SqliteSupplement> {
  const map = new Map<string, SqliteSupplement>()
  if (vault.trim() === '') return map
  const dbFile = path.join(vault, '.agentero', 'catalog.sqlite')
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(dbFile, { readOnly: true })
    const columns = new Set(db.prepare('PRAGMA table_info(papers)').all().map(row => row.name))
    const fields = ['authors_json','date','publication','doi','arxiv_id','status','abstract']
    const full = fields.every(field => columns.has(field))
    const rows = db.prepare(`
      SELECT ${columns.has('custom_props_json') ? 'custom_props_json,' : ''}
        ${full ? fields.join(',') + ',' : ''}
        path, type, citation_count, added_at, updated_at,
        volume, issue, pages, publisher, place, series, language,
        isbn, issn, pmid, pdf_url, html_url, source_url,
        bibtex_key, zotero_item_type, creators_json
      FROM papers
    `).all() as Record<string, unknown>[]
    for (const r of rows) {
      const p = textOf(r.path)
      if (p === '') continue
      let creators: unknown[] | undefined
      if (typeof r.creators_json === 'string' && r.creators_json.trim() !== '') {
        try {
          const parsed: unknown = JSON.parse(r.creators_json)
          if (Array.isArray(parsed)) creators = parsed
        } catch {
          creators = undefined
        }
      }
      const citationCount = typeof r.citation_count === 'number' && Number.isFinite(r.citation_count)
        ? r.citation_count
        : undefined
      let detail: Detail | undefined
      if (full) {
        try {
          const date = textOf(r.date)
          detail = { date, year: /^\d{4}/.exec(date)?.[0] ?? '', authors: stringsOf(JSON.parse(String(r.authors_json))),
            venue: textOf(r.publication), doi: textOf(r.doi), arxivId: textOf(r.arxiv_id),
            status: textOf(r.status), abstract: textOf(r.abstract), pdfAsset: null, notesAsset: null }
        } catch { /* malformed rows fall back to paper get */ }
      }
      let desktop: Record<string, unknown> | undefined
      try { desktop = recordOf(JSON.parse(String(r.custom_props_json ?? '{}'))) } catch { /* invalid sidecar */ }
      map.set(p, {
        ...(desktop ? { desktop } : {}),
        ...(detail ? { detail } : {}),
        ...(citationCount !== undefined ? { citationCount } : {}),
        ...(textOf(r.added_at) !== '' ? { addedAt: textOf(r.added_at) } : {}),
        ...(textOf(r.updated_at) !== '' ? { updatedAt: textOf(r.updated_at) } : {}),
        ...(textOf(r.volume) !== '' ? { volume: textOf(r.volume) } : {}),
        ...(textOf(r.issue) !== '' ? { issue: textOf(r.issue) } : {}),
        ...(textOf(r.pages) !== '' ? { pages: textOf(r.pages) } : {}),
        ...(textOf(r.publisher) !== '' ? { publisher: textOf(r.publisher) } : {}),
        ...(textOf(r.place) !== '' ? { place: textOf(r.place) } : {}),
        ...(textOf(r.series) !== '' ? { series: textOf(r.series) } : {}),
        ...(textOf(r.language) !== '' ? { language: textOf(r.language) } : {}),
        ...(textOf(r.isbn) !== '' ? { isbn: textOf(r.isbn) } : {}),
        ...(textOf(r.issn) !== '' ? { issn: textOf(r.issn) } : {}),
        ...(textOf(r.pmid) !== '' ? { pmid: textOf(r.pmid) } : {}),
        ...(textOf(r.pdf_url) !== '' ? { pdfUrl: textOf(r.pdf_url) } : {}),
        ...(textOf(r.html_url) !== '' ? { htmlUrl: textOf(r.html_url) } : {}),
        ...(textOf(r.source_url) !== '' ? { sourceUrl: textOf(r.source_url) } : {}),
        ...(textOf(r.bibtex_key) !== '' ? { bibtexKey: textOf(r.bibtex_key) } : {}),
        ...(textOf(r.zotero_item_type) !== '' ? { zoteroItemType: textOf(r.zotero_item_type) } : {}),
        ...(textOf(r.type) !== '' ? { paperType: textOf(r.type) } : {}),
        ...(creators !== undefined ? { creators } : {}),
      })
    }
  } catch {
    // SQLite supplement is best-effort; CLI data remains authoritative.
  } finally {
    try { db?.close() } catch { /* ignore */ }
  }
  return map
}

async function probeDiskPaperAssets(
  vault: string,
  paperPath: string,
  detail: Detail | undefined,
  definedPropertyIds: ReadonlySet<string>,
): Promise<{
  pdfPath: string | null
  translatedPdfs: string[]
  noteCount: number
  notesPath: string | null
  frontmatterFields: Record<string, unknown>
  frontmatterAbstract?: string
  frontmatterReadAt?: string
  paperRevision?: string
  desktopProperties?: Record<string, unknown>
  customProperties: Record<string, unknown>
}> {
  if (vault.trim() === '') {
    return {
      pdfPath: detail?.pdfAsset ?? null,
      translatedPdfs: [],
      noteCount: detail?.notesAsset ? 1 : 0,
      notesPath: detail?.notesAsset ?? null,
      frontmatterFields: {},
      customProperties: {},
    }
  }
  const pdfVariants = await listVaultPdfVariants(vault, paperPath)
  const pdfPath = pdfVariants.status === 200
    ? (pdfVariants.mainPdf ?? detail?.pdfAsset ?? null)
    : (detail?.pdfAsset ?? null)
  const translatedPdfs = pdfVariants.status === 200
    ? pdfVariants.variants.map((v) => v.path)
    : []

  let noteCount = 0
  let notesPath: string | null = detail?.notesAsset ?? null
  let frontmatterFields: Record<string, unknown> = {}
  let frontmatterAbstract: string | undefined
  let frontmatterReadAt: string | undefined
  let paperRevision = 'missing'
  let customProperties: Record<string, unknown> = {}

  const dirLexical = path.join(vault, ...paperPath.split('/'))
  try {
    const stat = await lstat(dirLexical)
    if (stat.isDirectory()) {
      const entries = await readdir(dirLexical, { withFileTypes: true })
      const mdNames = entries
        .filter((e) => e.isFile() && !e.isSymbolicLink() && e.name.endsWith('.md') && e.name !== 'PAPER.md')
        .map((e) => e.name)
        .sort((a, b) => (a === 'NOTES.md' ? -1 : b === 'NOTES.md' ? 1 : a.localeCompare(b)))
      noteCount = mdNames.length
      if (mdNames[0] !== undefined) {
        notesPath = `${paperPath}/${mdNames[0]}`
      }
      const hasPaperMd = entries.some((e) => e.isFile() && !e.isSymbolicLink() && e.name === 'PAPER.md')
      if (hasPaperMd) {
        try {
          const rawPaperMd = await readFile(path.join(dirLexical, 'PAPER.md'), 'utf8')
          paperRevision = createHash('sha256').update(rawPaperMd).digest('hex')
          if (rawPaperMd.startsWith('---') || rawPaperMd.startsWith('\ufeff---')) {
            const parsed = parsePaperFrontmatter(rawPaperMd)
            if (parsed.hasFrontmatter) {
              frontmatterFields = parsed.fields
              if (typeof parsed.fields.abstract === 'string' && parsed.fields.abstract.trim() !== '') {
                frontmatterAbstract = parsed.fields.abstract.trim()
              }
              const rawReadAt = parsed.fields.readAt ?? parsed.fields.read_at
              if (typeof rawReadAt === 'string' && rawReadAt.trim() !== '') {
                frontmatterReadAt = rawReadAt.trim()
              }
              customProperties = extractCustomPropertiesFromFrontmatter(parsed.fields, definedPropertyIds)
            }
          }
        } catch {
          // Ignore unreadable PAPER.md
        }
      }
    }
  } catch {
    // Directory missing or inaccessible.
  }

  return {
    pdfPath,
    translatedPdfs,
    noteCount,
    notesPath,
    frontmatterFields,
    ...(frontmatterAbstract !== undefined ? { frontmatterAbstract } : {}),
    ...(frontmatterReadAt !== undefined ? { frontmatterReadAt } : {}),
    customProperties, paperRevision,
  }
}

/**
 * List the catalog with the 8 minimal fields (`id, path, title, authors, year, tags, state, revision`).
 * Kept 100% shape-compatible with existing tests and minimal consumers.
 */
export async function queryPapers(call: CliCall, options: PaperListOptions = {}): Promise<PaperList> {
  const args = ['paper', 'list', '--limit', String(CLI_PAGE_LIMIT)]
  const query = options.query?.trim() ?? ''
  if (query !== '') args.push('--query', query)
  const limit = options.limit ?? Number.POSITIVE_INFINITY
  const listed = await collectPages(call, args, 'agentero paper list', (count) => count >= limit)
  if (!listed.ok) return listed
  const briefs: Brief[] = []
  for (const value of listed.items) {
    const brief = briefOf(value)
    if (brief !== undefined) briefs.push(brief)
  }
  const selected = briefs.slice(0, limit)
  const [found, tagData] = await Promise.all([
    mapConcurrent(selected, DETAIL_CONCURRENCY, (brief) => detailOf(call, brief)),
    fetchVaultTags(call),
  ])
  return {
    ok: true,
    rows: selected.map((brief, index) => rowOf(brief, found[index], tagData.colors)),
    truncated: listed.more || briefs.length > selected.length,
  }
}

/**
 * Enriched catalog listing combining `paper list`, cached `paper get`, `paper tag list`,
 * optional read-only `.agentero/catalog.sqlite` supplements, custom properties, venue metrics,
 * and on-disk PDF/note/folder probes.
 */
export async function queryEnrichedPapers(
  call: CliCall,
  vault = '',
  options: PaperListOptions = {},
): Promise<EnrichedPaperList> {
  const args = ['paper', 'list', '--limit', String(CLI_PAGE_LIMIT)]
  const query = options.query?.trim() ?? ''
  if (query !== '') args.push('--query', query)
  const limit = options.limit ?? Number.POSITIVE_INFINITY
  const listed = await collectPages(call, args, 'agentero paper list', (count) => count >= limit)
  if (!listed.ok) return listed
  const briefs: Brief[] = []
  for (const value of listed.items) {
    const brief = briefOf(value)
    if (brief !== undefined) briefs.push(brief)
  }
  const selected = briefs.slice(0, limit)
  const supplements = readCatalogSupplements(vault)
  const [found, tagData, customSchema, readingLog] = await Promise.all([
    mapConcurrent(selected, DETAIL_CONCURRENCY, async (brief) => supplements.get(brief.path)?.detail ?? detailOf(call, brief, vault)),
    fetchVaultTags(call),
    readCustomPropertiesSchema(vault),
    readPaperReadingLog(vault),
  ])
  // Read desktop option IDs without copying display names into PAPER.md.
  const labels = new Map<string, { name: string, options: Map<string, string> }>()
  try {
    const file = path.join(vault, '.agentero', 'properties.json')
    const stat = await lstat(file)
    if (stat.isFile() && stat.size < 2_000_000) {
      for (const def of JSON.parse(await readFile(file, 'utf8')).properties) {
        if (typeof def.id !== 'string' || typeof def.name !== 'string') continue
        const options = new Map<string, string>()
        for (const opt of def.options ?? []) {
          if (typeof opt.id === 'string' && typeof opt.name === 'string') options.set(opt.id, opt.name)
        }
        labels.set(def.id, { name: def.name, options })
      }
    }
  } catch { /* Desktop definitions are optional. */ }
  const definedPropIds = new Set(customSchema.map(prop => prop.id))
  const diskAssets = await mapConcurrent(selected, DETAIL_CONCURRENCY, (brief, idx) => {
    return probeDiskPaperAssets(vault, brief.path, found[idx], definedPropIds)
  })
  const allCatalogPaths = new Set(briefs.map(b => b.path))
  const extraDiskFolders = await scanDiskPaperCollectionFolders(vault, allCatalogPaths)

  const seenTags = new Map<string, VaultTagInfo>()
  for (const tag of tagData.list) {
    seenTags.set(tag.name.toLowerCase(), tag)
  }

  const rows: EnrichedPaperRow[] = []
  const exportRecords: ExportablePaperRecord[] = []

  selected.forEach((brief, index) => {
    const base = rowOf(brief, found[index], tagData.colors)
    const detail = found[index]
    const supp = supplements.get(brief.path)
    const assets = diskAssets[index]!
    for (const tag of base.tags) {
      if (!seenTags.has(tag.name.toLowerCase())) {
        seenTags.set(tag.name.toLowerCase(), { name: tag.name, ...(tag.color ? { color: tag.color } : {}) })
      }
    }
    const venue = detail?.venue ?? ''
    const venueMetrics = resolveVenueMetrics(venue, brief.tagNames, assets.frontmatterFields)
    const abstract = assets.frontmatterAbstract ?? detail?.abstract ?? ''
    const readAt = assets.frontmatterReadAt
      ?? readingLog[brief.path]
      ?? (brief.id !== '' ? readingLog[brief.id] : undefined)
      ?? (brief.state === 'read' ? supp?.updatedAt : undefined)

    const enriched: EnrichedPaperRow = {
      ...base,
      folder: paperFolderOf(brief.path),
      venue,
      ...(venueMetrics !== undefined ? { venueMetrics } : {}),
      date: detail?.date ?? '',
      doi: detail?.doi ?? '',
      arxivId: detail?.arxivId ?? '',
      status: detail?.status ?? '',
      abstract,
      ...(supp?.addedAt !== undefined ? { addedAt: supp.addedAt } : {}),
      ...(supp?.updatedAt !== undefined ? { updatedAt: supp.updatedAt } : {}),
      ...(readAt !== undefined ? { readAt } : {}),
      ...(supp?.citationCount !== undefined ? { citationCount: supp.citationCount } : {}),
      hasPdf: assets.pdfPath !== null,
      pdfPath: assets.pdfPath,
      translatedPdfs: assets.translatedPdfs,
      noteCount: assets.noteCount,
      notesPath: assets.notesPath,
      paperRevision: assets.paperRevision ?? 'missing',
      desktopProperties: Object.fromEntries(Object.entries(supp?.desktop ?? {}).map(([id, value]) => {
        const def = labels.get(id)
        return [def ? def.name + ' (' + id + ')' : id, def?.options.get(String(value)) ?? value]
      })),
      customProperties: assets.customProperties,
    }
    rows.push(enriched)
    exportRecords.push({
      id: enriched.id,
      path: enriched.path,
      title: enriched.title,
      authors: enriched.authors,
      year: enriched.year,
      date: enriched.date,
      publication: enriched.venue,
      venue: enriched.venue,
      doi: enriched.doi,
      arxivId: enriched.arxivId,
      abstract: enriched.abstract,
      tags: enriched.tags,
      ...(supp?.creators !== undefined ? { creators: supp.creators } : {}),
      ...(supp?.volume !== undefined ? { volume: supp.volume } : {}),
      ...(supp?.issue !== undefined ? { issue: supp.issue } : {}),
      ...(supp?.pages !== undefined ? { pages: supp.pages } : {}),
      ...(supp?.publisher !== undefined ? { publisher: supp.publisher } : {}),
      ...(supp?.place !== undefined ? { place: supp.place } : {}),
      ...(supp?.series !== undefined ? { series: supp.series } : {}),
      ...(supp?.language !== undefined ? { language: supp.language } : {}),
      ...(supp?.isbn !== undefined ? { isbn: supp.isbn } : {}),
      ...(supp?.issn !== undefined ? { issn: supp.issn } : {}),
      ...(supp?.pmid !== undefined ? { pmid: supp.pmid } : {}),
      ...(supp?.pdfUrl !== undefined ? { pdfUrl: supp.pdfUrl } : {}),
      ...(supp?.htmlUrl !== undefined ? { htmlUrl: supp.htmlUrl } : {}),
      ...(supp?.sourceUrl !== undefined ? { sourceUrl: supp.sourceUrl } : {}),
      ...(supp?.bibtexKey !== undefined ? { bibtexKey: supp.bibtexKey } : {}),
      ...(supp?.zoteroItemType !== undefined ? { zoteroItemType: supp.zoteroItemType } : {}),
      ...(supp?.paperType !== undefined ? { paperType: supp.paperType } : {}),
    })
  })

  return {
    ok: true,
    rows,
    exportRecords,
    folders: collectPaperFolders(rows.map((r) => r.path), extraDiskFolders),
    allTags: [...seenTags.values()],
    truncated: listed.more || briefs.length > selected.length,
  }
}

/** List the minimal catalog rows of the configured vault. */
export async function listPapers(
  settings: CatalogSettings,
  children: Set<ChildProcess>,
  options: PaperListOptions = {},
): Promise<PaperList> {
  const bin = await resolveCliBin(settings.agenteroBin)
  return queryPapers(
    (args, label) => runCliJson(bin, ['--vault', settings.vault, '--json', ...args], CALL_TIMEOUT_MS, children, label),
    options,
  )
}

/** List the enriched catalog rows, folder tree, and tag vocabulary of the configured vault. */
export async function listEnrichedPapers(
  settings: CatalogSettings,
  children: Set<ChildProcess>,
  options: PaperListOptions = {},
): Promise<EnrichedPaperList> {
  const bin = await resolveCliBin(settings.agenteroBin)
  return queryEnrichedPapers(
    (args, label) => runCliJson(bin, ['--vault', settings.vault, '--json', ...args], CALL_TIMEOUT_MS, children, label),
    settings.vault,
    options,
  )
}
