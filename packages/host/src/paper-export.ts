// Ported & extended from motif crates/agentero-core/src/features/paper/export (Copyright (c) 2026 poco-ai, MIT).

export type ExportFormatId = 'bibtex' | 'biblatex' | 'ris' | 'csl-json' | 'text'
export type CitationStyleId = 'apa' | 'gbt7714' | 'mla' | 'ieee' | 'chicago'

export type ExportScope =
  | { kind: 'all' }
  | { kind: 'folder', path: string, recursive?: boolean }
  | { kind: 'paths', paths: string[] }

export interface ExportRequestInput {
  format?: string
  style?: string
  scope?: ExportScope
  papers?: string[]
  refs?: string[]
  folder?: string
  flat?: boolean
  tags?: string[]
}

export interface ExportablePaperRecord {
  id: string
  path: string
  title: string
  authors: string[]
  creators?: unknown[]
  year?: number | string
  date?: string
  publication?: string
  venue?: string
  volume?: string
  issue?: string
  pages?: string
  publisher?: string
  place?: string
  series?: string
  language?: string
  doi?: string
  arxivId?: string
  isbn?: string
  issn?: string
  pmid?: string
  sourceUrl?: string
  htmlUrl?: string
  pdfUrl?: string
  abstract?: string
  bibtexKey?: string
  zoteroItemType?: string
  paperType?: string
  tags?: { name: string }[]
}

export interface ExportIssueItem {
  path: string
  title: string
  code: string
  message: string
  fields: string[]
  renamedKey?: string
  otherPath?: string
}

export interface ExportPreflightReport {
  exportable: number
  skipped: { path: string, title: string }[]
  warnings: ExportIssueItem[]
}

export interface ExportPayload {
  backend: 'cli' | 'local'
  preflight: boolean
  format: ExportFormatId
  style?: CitationStyleId
  content: string
  filename: string
  ext: 'bib' | 'ris' | 'json' | 'txt'
  count: number
  report: ExportPreflightReport
}

export interface AuthorName {
  family: string
  given: string
  literal: boolean
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const

export function normalizeExportFormatAndStyle(
  rawFormat: string | undefined,
  rawStyle: string | undefined,
): { format: ExportFormatId, style?: CitationStyleId } {
  const f = (rawFormat ?? 'bibtex').trim().toLowerCase()
  const parseStyle = (s: string | undefined): CitationStyleId => {
    const norm = (s ?? 'apa').trim().toLowerCase()
    if (norm === 'apa' || norm === 'apa7') return 'apa'
    if (norm === 'gbt7714' || norm === 'gb-t-7714' || norm === 'gbt-7714' || norm === 'gb/t 7714') return 'gbt7714'
    if (norm === 'mla' || norm === 'mla9') return 'mla'
    if (norm === 'ieee') return 'ieee'
    if (norm === 'chicago') return 'chicago'
    throw new Error(`Unsupported citation style '${s ?? ''}'; expected apa, gbt7714, mla, ieee, or chicago`)
  }
  if (f === 'bibtex' || f === 'bib') return { format: 'bibtex' }
  if (f === 'biblatex') return { format: 'biblatex' }
  if (f === 'ris') return { format: 'ris' }
  if (f === 'csl-json' || f === 'csljson' || f === 'csl') return { format: 'csl-json' }
  if (f === 'text' || f === 'citation') return { format: 'text', style: parseStyle(rawStyle) }
  if (['apa', 'apa7', 'gbt7714', 'gb-t-7714', 'gbt-7714', 'gb/t 7714', 'mla', 'mla9', 'ieee', 'chicago'].includes(f)) {
    return { format: 'text', style: parseStyle(f) }
  }
  throw new Error(`Unsupported export format '${rawFormat ?? ''}'`)
}

export function scopeKey(rawPath: string): string {
  return rawPath.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '').toLowerCase()
}

export function pathInFolderScope(paperPath: string, folder: string, recursive: boolean): boolean {
  const p = scopeKey(paperPath)
  const s = scopeKey(folder)
  if (s === '') return true
  if (recursive) {
    return p === s || p.startsWith(`${s}/`)
  }
  const idx = p.lastIndexOf('/')
  const parent = idx >= 0 ? p.slice(0, idx) : ''
  return parent === s
}

export function filterRecordsForExport(
  records: readonly ExportablePaperRecord[],
  request: ExportRequestInput,
): { selected: ExportablePaperRecord[], effectiveScope: ExportScope } {
  const explicitPaths = request.scope?.kind === 'paths'
    ? request.scope.paths
    : (request.refs ?? request.papers)
  const folder = request.scope?.kind === 'folder'
    ? request.scope.path
    : request.folder
  const recursive = request.scope?.kind === 'folder'
    ? (request.scope.recursive ?? true)
    : !(request.flat ?? false)
  const tags = (request.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean)

  if ((request.tags && !tags.length) || (folder !== undefined && !folder.trim())) {
    return { selected: [], effectiveScope: { kind: 'paths', paths: [] } }
  }
  let effectiveScope: ExportScope = { kind: 'all' }
  let rows: ExportablePaperRecord[]
  if (Array.isArray(explicitPaths)) {
    effectiveScope = { kind: 'paths', paths: explicitPaths }
    const byPath = new Map<string, ExportablePaperRecord>()
    const byId = new Map<string, ExportablePaperRecord>()
    for (const r of records) {
      byPath.set(scopeKey(r.path), r)
      if (r.id.trim() !== '' && !byId.has(r.id.trim().toLowerCase())) {
        byId.set(r.id.trim().toLowerCase(), r)
      }
    }
    rows = []
    const seen = new Set<string>()
    for (const ref of explicitPaths) {
      const key = scopeKey(ref)
      if (key === '') continue
      const hit = byPath.get(key) ?? byId.get(ref.trim().toLowerCase())
      if (hit !== undefined && !seen.has(scopeKey(hit.path))) {
        seen.add(scopeKey(hit.path))
        rows.push(hit)
      }
    }
    if (folder !== undefined && folder.trim() !== '') {
      rows = rows.filter((r) => pathInFolderScope(r.path, folder, recursive))
    }
  } else if (folder !== undefined && folder.trim() !== '') {
    effectiveScope = { kind: 'folder', path: folder.trim(), recursive }
    rows = records.filter((r) => pathInFolderScope(r.path, folder, recursive))
  } else {
    rows = [...records]
  }

  if (tags.length > 0) {
    rows = rows.filter((row) =>
      tags.every((tag) => (row.tags ?? []).some((t) => t.name.toLowerCase() === tag)))
  }

  return { selected: rows, effectiveScope }
}

export function hasCjk(text: string): boolean {
  return /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef\u{20000}-\u{2fa1f}]/u.test(text)
}

export function decodeHtmlEntities(raw: string): string {
  const named: Record<string, string> = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    ndash: '–', mdash: '—', hellip: '…',
  }
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16)
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10)
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full
    }
    return named[entity] ?? full
  })
}

function cleanText(raw: string | undefined): string {
  if (raw === undefined) return ''
  const decoded = decodeHtmlEntities(raw)
  let out = ''
  for (const ch of decoded) {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0x20 || ch === '\n' || ch === '\t') out += ch
  }
  return out
}

function isInternalTag(name: string): boolean {
  const n = name.trim().toLowerCase()
  if (n.startsWith('@zotero:') || n.startsWith('@arxiv:')) return true
  const prefixes = [
    'computer science - ', 'economics - ', 'electrical engineering and systems science - ',
    'mathematics - ', 'nonlinear sciences - ', 'physics - ', 'quantitative finance - ',
    'statistics - ', 'astrophysics - ', 'condensed matter - ', 'quantitative biology - ',
    'high energy physics - ',
  ]
  return prefixes.some((p) => n.startsWith(p))
}

function parseYear(record: ExportablePaperRecord): number | undefined {
  if (typeof record.year === 'number' && record.year >= 1000 && record.year <= 9999) {
    return record.year
  }
  if (typeof record.year === 'string') {
    const y = Number.parseInt(record.year.trim(), 10)
    if (Number.isFinite(y) && y >= 1000 && y <= 9999) return y
  }
  const d = (record.date ?? '').trim()
  const match = /^(\d{4})/.exec(d)
  if (match?.[1] !== undefined) {
    const y = Number.parseInt(match[1], 10)
    if (y >= 1000 && y <= 9999) return y
  }
  return undefined
}

function parseMonth(record: ExportablePaperRecord): number | undefined {
  const y = parseYear(record)
  const d = (record.date ?? '').trim()
  if (y === undefined || !d.startsWith(String(y))) return undefined
  const rest = d.slice(String(y).length).replace(/^-+/, '')
  const match = /^(\d{1,2})/.exec(rest)
  if (match?.[1] === undefined) return undefined
  const m = Number.parseInt(match[1], 10)
  return m >= 1 && m <= 12 ? m : undefined
}

function exportLink(record: ExportablePaperRecord): string | undefined {
  const doi = (record.doi ?? '').trim()
  if (doi !== '') {
    const bare = doi.replace(/^https?:\/\/doi\.org\//i, '')
    return `https://doi.org/${bare}`
  }
  const aid = (record.arxivId ?? '').trim()
  if (aid !== '') {
    const stripped = aid.replace(/^arxiv:/i, '')
    const bare = stripped.replace(/v\d+$/, '')
    return `https://arxiv.org/abs/${bare}`
  }
  for (const candidate of [record.sourceUrl, record.htmlUrl, record.pdfUrl]) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate.trim()
  }
  return undefined
}

function authorFromString(raw: string): AuthorName | undefined {
  const s = cleanText(raw).trim()
  if (s === '') return undefined
  if (hasCjk(s)) return { family: s, given: '', literal: true }
  const commaIdx = s.indexOf(',')
  if (commaIdx >= 0) {
    const family = s.slice(0, commaIdx).trim()
    const given = s.slice(commaIdx + 1).trim()
    return family === '' ? undefined : { family, given, literal: false }
  }
  const tokens = s.split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return undefined
  if (tokens.length === 1) return { family: tokens[0]!, given: '', literal: true }
  return {
    family: tokens[tokens.length - 1]!,
    given: tokens.slice(0, -1).join(' '),
    literal: false,
  }
}

export function parseAuthors(record: ExportablePaperRecord): AuthorName[] {
  if (Array.isArray(record.creators) && record.creators.length > 0) {
    const objs = record.creators.filter((c): c is Record<string, unknown> => c !== null && typeof c === 'object')
    const authorsOnly = objs.filter((c) => c.creatorType === 'author')
    const pool = authorsOnly.length > 0 ? authorsOnly : objs
    const out: AuthorName[] = []
    for (const c of pool) {
      if (typeof c.name === 'string' && c.name.trim() !== '') {
        out.push({ family: cleanText(c.name.trim()), given: '', literal: true })
        continue
      }
      const family = typeof c.lastName === 'string' ? cleanText(c.lastName.trim()) : ''
      const given = typeof c.firstName === 'string' ? cleanText(c.firstName.trim()) : ''
      if (family !== '' || given !== '') out.push({ family, given, literal: false })
    }
    if (out.length > 0) return out
  }
  return record.authors.map(authorFromString).filter((a): a is AuthorName => a !== undefined)
}

function effectiveZoteroType(record: ExportablePaperRecord): string {
  const stored = (record.zoteroItemType ?? '').trim()
  if (stored !== '') return stored
  const pt = (record.paperType ?? '').trim().toLowerCase()
  if (pt === 'arxiv' || ((record.arxivId ?? '').trim() !== '' && (record.publication ?? record.venue ?? '').trim() === '')) {
    return 'preprint'
  }
  if (pt === 'html') return 'webpage'
  return 'journalArticle'
}

function knownBibtexEntryType(zoteroType: string): string | undefined {
  switch (zoteroType) {
    case 'journalArticle':
    case 'magazineArticle':
    case 'newspaperArticle':
      return 'article'
    case 'book':
      return 'book'
    case 'conferencePaper':
      return 'inproceedings'
    case 'bookSection':
      return 'incollection'
    case 'thesis':
      return 'phdthesis'
    case 'report':
      return 'techreport'
    case 'preprint':
    case 'webpage':
    case 'document':
    case 'presentation':
    case 'email':
    case 'letter':
    case 'forumPost':
    case 'blogPost':
    case 'manuscript':
    case 'map':
    case 'artwork':
    case 'patent':
      return 'misc'
    default:
      return undefined
  }
}

interface PreparedEntry {
  record: ExportablePaperRecord
  publication: string
  authors: AuthorName[]
  year: number | undefined
  month: number | undefined
  key: string
  zoteroType: string
  entryType: string
  warnings: ExportIssueItem[]
}

function alnumLower(raw: string): string {
  let out = ''
  for (const ch of raw) {
    if (/[\p{L}\p{N}]/u.test(ch)) out += ch.toLowerCase()
  }
  return out
}

function capKeyFragment(raw: string): string {
  const limit = hasCjk(raw) ? 6 : 24
  return Array.from(raw).slice(0, limit).join('')
}

function significantWords(title: string): string[] {
  const words = title.trim().split(/\s+/).filter(Boolean)
  let start = 0
  while (start + 1 < words.length && ['a', 'an', 'the'].includes(words[start]!.toLowerCase())) {
    start += 1
  }
  return words.slice(start)
}

function validCiteKey(key: string): boolean {
  return key.length > 0 && !/[\s\u0000-\u001f{},#"%@\\]/.test(key)
}

export function generateCitationKey(record: ExportablePaperRecord, authors: readonly AuthorName[], year: number | undefined): string {
  const stored = (record.bibtexKey ?? '').trim()
  if (validCiteKey(stored)) return stored
  const words = significantWords(record.title)
  let namePart = ''
  let wordPart = ''
  if (authors.length > 0) {
    namePart = alnumLower(authors[0]!.family)
    wordPart = words[0] !== undefined ? capKeyFragment(alnumLower(words[0])) : ''
  } else {
    namePart = words[0] !== undefined ? capKeyFragment(alnumLower(words[0])) : ''
    wordPart = words[1] !== undefined ? capKeyFragment(alnumLower(words[1])) : ''
  }
  const yearPart = year !== undefined ? String(year) : ''
  const key = `${namePart}${yearPart}${wordPart}`
  return key === '' ? 'paper' : key
}

function suffixLetters(index: number): string {
  const chars: string[] = []
  let n = index
  for (;;) {
    chars.push(String.fromCharCode(97 + (n % 26)))
    if (n < 26) break
    n = Math.floor(n / 26) - 1
  }
  return chars.reverse().join('')
}

function prepareEntries(rows: readonly ExportablePaperRecord[]): { entries: PreparedEntry[], report: ExportPreflightReport } {
  const entries: PreparedEntry[] = []
  const skipped: { path: string, title: string }[] = []

  for (const row of rows) {
    const cleanedTitle = cleanText(row.title).trim()
    const cleanedPub = cleanText(row.publication ?? row.venue).trim()
    const record: ExportablePaperRecord = {
      ...row,
      title: cleanedTitle,
      publication: cleanedPub,
      venue: cleanedPub,
      authors: row.authors.map((a) => cleanText(a)),
      volume: cleanText(row.volume).trim(),
      issue: cleanText(row.issue).trim(),
      pages: cleanText(row.pages).trim(),
      publisher: cleanText(row.publisher).trim(),
      place: cleanText(row.place).trim(),
      series: cleanText(row.series).trim(),
      language: cleanText(row.language).trim(),
      abstract: cleanText(row.abstract).trim(),
    }
    const authors = parseAuthors(record)
    if (cleanedTitle === '' && authors.length === 0) {
      skipped.push({ path: record.path, title: cleanedTitle })
      continue
    }
    const zoteroType = effectiveZoteroType(record)
    const known = knownBibtexEntryType(zoteroType)
    const entryType = known ?? 'misc'
    const year = parseYear(record)
    const month = parseMonth(record)
    const warnings: ExportIssueItem[] = []

    const missing: string[] = []
    if (authors.length === 0) missing.push('author')
    if (cleanedTitle === '') missing.push('title')
    if (zoteroType === 'journalArticle' && cleanedPub === '') missing.push('journal')
    if (zoteroType === 'conferencePaper' && cleanedPub === '') missing.push('booktitle')
    if (year === undefined) missing.push('year')
    if (missing.length > 0) {
      warnings.push({
        path: record.path,
        title: cleanedTitle,
        code: 'missing_fields',
        message: `missing ${missing.join(', ')}`,
        fields: missing,
      })
    }
    if (known === undefined) {
      warnings.push({
        path: record.path,
        title: cleanedTitle,
        code: 'unknown_type',
        message: `unknown entry type '${zoteroType}' — exported as @misc`,
        fields: [zoteroType],
      })
    }
    if (cleanedTitle !== row.title.trim()) {
      warnings.push({
        path: record.path,
        title: cleanedTitle,
        code: 'cleaned_field',
        message: 'decoded HTML entities / control chars in title',
        fields: ['title'],
      })
    }

    entries.push({
      record,
      publication: cleanedPub,
      authors,
      year,
      month,
      key: '',
      zoteroType,
      entryType,
      warnings,
    })
  }

  // Flag duplicate DOIs / arXiv IDs.
  const seenDoi = new Map<string, string>()
  const seenArxiv = new Map<string, string>()
  for (const entry of entries) {
    const doi = (entry.record.doi ?? '').trim().toLowerCase()
    const arxiv = (entry.record.arxivId ?? '').trim().toLowerCase()
    if (doi !== '') {
      const prev = seenDoi.get(doi)
      if (prev !== undefined) {
        entry.warnings.push({
          path: entry.record.path,
          title: entry.record.title,
          code: 'duplicate',
          message: `duplicate doi with ${prev}`,
          fields: ['doi'],
          otherPath: prev,
        })
      } else {
        seenDoi.set(doi, entry.record.path)
      }
    } else if (arxiv !== '') {
      const prev = seenArxiv.get(arxiv)
      if (prev !== undefined) {
        entry.warnings.push({
          path: entry.record.path,
          title: entry.record.title,
          code: 'duplicate',
          message: `duplicate arxiv with ${prev}`,
          fields: ['arxiv'],
          otherPath: prev,
        })
      } else {
        seenArxiv.set(arxiv, entry.record.path)
      }
    }
  }

  // Deterministic citekeys with `-a`, `-b` conflict disambiguation.
  const taken = new Map<string, string>()
  for (const entry of entries) {
    const base = generateCitationKey(entry.record, entry.authors, entry.year)
    const identity = alnumLower(base)
    let finalKey = base
    if (taken.has(identity)) {
      let idx = 0
      for (;;) {
        const candidate = `${base}-${suffixLetters(idx)}`
        if (!taken.has(alnumLower(candidate))) {
          finalKey = candidate
          break
        }
        idx += 1
      }
    }
    taken.set(alnumLower(finalKey), finalKey)
    if (finalKey !== base) {
      entry.warnings.push({
        path: entry.record.path,
        title: entry.record.title,
        code: 'key_conflict',
        message: `citekey '${base}' renamed to '${finalKey}'`,
        fields: [],
        renamedKey: finalKey,
      })
    }
    entry.key = finalKey
  }

  const allWarnings = entries.flatMap((e) => e.warnings)
  return {
    entries,
    report: {
      exportable: entries.length,
      skipped,
      warnings: allWarnings,
    },
  }
}

// ---------- BibTeX / BibLaTeX Renderer ----------

export function escapeBibtexValue(raw: string): string {
  let out = ''
  for (const c of raw) {
    if (c === '\n' || c === '\r' || c === '\t') out += ' '
    else if ('&%$#_{}'.includes(c)) out += `\\${c}`
    else if (c === '\\') out += '\\textbackslash{}'
    else if (c === '~') out += '\\textasciitilde{}'
    else if (c === '^') out += '\\textasciicircum{}'
    else out += c
  }
  return out
}

function normalizeBibtexPages(raw: string): string {
  const chars = Array.from(raw)
  let out = ''
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i]!
    if (c !== '-' && c !== '–' && c !== '—') {
      out += c
      continue
    }
    const prev = i > 0 && ![' ', ',', ';'].includes(chars[i - 1]!)
    const next = i + 1 < chars.length && ![' ', ',', ';'].includes(chars[i + 1]!)
    out += prev && next ? '--' : '-'
  }
  return out
}

function renderBibtexEntry(e: PreparedEntry, biblatex: boolean): string {
  const r = e.record
  const fields: [string, string][] = []
  if (e.authors.length > 0) {
    const authors = e.authors
      .map((a) => `{${a.literal || a.given === '' ? a.family : `${a.family}, ${a.given}`}}`)
      .join(' and ')
    fields.push(['author', authors])
  }
  if (r.title !== '') {
    fields.push(['title', `{${escapeBibtexValue(r.title)}}`])
  }
  const pushOpt = (name: string, val: string | undefined): void => {
    const v = (val ?? '').trim()
    if (v !== '') fields.push([name, escapeBibtexValue(v)])
  }
  const doi = (r.doi ?? '').trim()
  const arxiv = (r.arxivId ?? '').trim()
  const link = exportLink(r)
  const url = doi === '' ? link : undefined
  const pages = (r.pages ?? '').trim() !== '' ? normalizeBibtexPages(r.pages!.trim()) : undefined
  const year = e.year !== undefined ? String(e.year) : undefined
  const month = e.month !== undefined ? MONTHS[e.month - 1] : undefined
  const keywords = (r.tags ?? [])
    .map((t) => t.name.trim())
    .filter((n) => n !== '' && !isInternalTag(n))
    .join(', ')

  const pushDoiUrl = (): void => {
    if (doi !== '') pushOpt('doi', doi)
    else if (url !== undefined) pushOpt('url', url)
  }
  const pushTail = (): void => {
    if ((r.pmid ?? '').trim() !== '') pushOpt('note', `PMID: ${r.pmid!.trim()}`)
    pushOpt('keywords', keywords)
    pushOpt('language', r.language)
    pushOpt('abstract', r.abstract)
  }

  const entryType = biblatex && e.zoteroType === 'preprint' ? 'online' : e.entryType
  const journalField = biblatex ? 'journaltitle' : 'journal'
  if (e.entryType === 'article') {
    pushOpt(journalField, e.publication)
    if (biblatex && (r.date ?? '').trim() !== '') pushOpt('date', r.date)
    else { pushOpt('year', year); pushOpt('month', month) }
    pushOpt('volume', r.volume)
    pushOpt('number', r.issue)
    pushOpt('pages', pages)
    pushOpt('issn', r.issn)
    pushDoiUrl()
    pushTail()
  } else if (e.entryType === 'book') {
    pushOpt('publisher', r.publisher)
    pushOpt('year', year)
    pushOpt('month', month)
    pushOpt('address', r.place)
    pushOpt('series', r.series)
    pushOpt('isbn', r.isbn)
    pushDoiUrl()
    pushTail()
  } else if (e.entryType === 'inproceedings' || e.entryType === 'incollection') {
    pushOpt('booktitle', e.publication)
    pushOpt('year', year)
    pushOpt('month', month)
    pushOpt('publisher', r.publisher)
    pushOpt('address', r.place)
    pushOpt('pages', pages)
    pushOpt('series', r.series)
    pushOpt('isbn', r.isbn)
    pushDoiUrl()
    pushTail()
  } else if (e.entryType === 'phdthesis') {
    pushOpt('school', r.publisher)
    pushOpt('year', year)
    pushOpt('month', month)
    pushOpt('address', r.place)
    pushOpt('pages', pages)
    pushDoiUrl()
    pushTail()
  } else if (e.entryType === 'techreport') {
    pushOpt('institution', r.publisher)
    pushOpt('year', year)
    pushOpt('month', month)
    pushOpt('number', r.issue)
    pushOpt('address', r.place)
    pushDoiUrl()
    pushTail()
  } else {
    if (e.zoteroType === 'preprint' && arxiv !== '') {
      pushOpt('eprint', arxiv)
      fields.push([biblatex ? 'eprinttype' : 'archivePrefix', 'arXiv'])
    }
    pushOpt('year', year)
    pushOpt('month', month)
    if (e.zoteroType !== 'preprint' && link !== undefined && doi === '' && !biblatex) {
      fields.push(['howpublished', `\\url{${escapeBibtexValue(link)}}`])
    }
    pushDoiUrl()
    pushTail()
  }

  const body = fields
    .map(([name, value], idx) => `  ${name} = {${value}}${idx + 1 < fields.length ? ',' : ''}`)
    .join('\n')
  return `@${entryType}{${e.key},\n${body}\n}`
}

// ---------- RIS Renderer ----------

function renderRisEntry(e: PreparedEntry): string {
  const r = e.record
  const ty = e.entryType === 'article' ? 'JOUR'
    : e.entryType === 'inproceedings' ? 'CONF'
      : e.entryType === 'book' ? 'BOOK'
        : e.entryType === 'incollection' ? 'CHAP'
          : e.entryType === 'phdthesis' ? 'THES'
            : e.entryType === 'techreport' ? 'RPRT'
              : 'GEN'
  const lines: string[] = [`TY  - ${ty}`]
  for (const a of e.authors) {
    lines.push(`AU  - ${a.literal || a.given === '' ? a.family : `${a.family}, ${a.given}`}`)
  }
  if (r.title !== '') lines.push(`TI  - ${r.title.replace(/\s+/g, ' ')}`)
  if (e.publication !== '') lines.push(`${ty === 'CONF' || ty === 'CHAP' ? 'T2' : 'JO'}  - ${e.publication}`)
  if (e.year !== undefined) lines.push(`PY  - ${e.year}`)
  if ((r.date ?? '').trim() !== '') lines.push(`DA  - ${r.date!.trim()}`)
  if ((r.volume ?? '').trim() !== '') lines.push(`VL  - ${r.volume!.trim()}`)
  if ((r.issue ?? '').trim() !== '') lines.push(`IS  - ${r.issue!.trim()}`)
  const pages = (r.pages ?? '').trim()
  if (pages !== '') {
    const [sp, ep] = pages.split(/[-–—]+/)
    if (sp?.trim()) lines.push(`SP  - ${sp.trim()}`)
    if (ep?.trim()) lines.push(`EP  - ${ep.trim()}`)
  }
  if ((r.publisher ?? '').trim() !== '') lines.push(`PB  - ${r.publisher!.trim()}`)
  if ((r.place ?? '').trim() !== '') lines.push(`CY  - ${r.place!.trim()}`)
  if ((r.doi ?? '').trim() !== '') lines.push(`DO  - ${r.doi!.trim()}`)
  const link = exportLink(r)
  if (link !== undefined) lines.push(`UR  - ${link}`)
  for (const tag of r.tags ?? []) {
    const n = tag.name.trim()
    if (n !== '' && !isInternalTag(n)) lines.push(`KW  - ${n}`)
  }
  if ((r.abstract ?? '').trim() !== '') lines.push(`AB  - ${r.abstract!.trim().replace(/\s+/g, ' ')}`)
  lines.push('ER  - ')
  return lines.join('\n')
}

// ---------- CSL-JSON Renderer ----------

function renderCslJson(entries: readonly PreparedEntry[]): string {
  const items = entries.map((e) => {
    const r = e.record
    const cslType = e.entryType === 'article' ? 'article-journal'
      : e.entryType === 'inproceedings' ? 'paper-conference'
        : e.entryType === 'book' ? 'book'
          : e.entryType === 'incollection' ? 'chapter'
            : e.entryType === 'phdthesis' ? 'thesis'
              : e.entryType === 'techreport' ? 'report'
                : 'article'
    const item: Record<string, unknown> = {
      id: e.key,
      type: cslType,
    }
    if (r.title !== '') item.title = r.title
    if (e.authors.length > 0) {
      item.author = e.authors.map((a) =>
        a.literal ? { literal: a.family } : { family: a.family, ...(a.given ? { given: a.given } : {}) })
    }
    if (e.year !== undefined) {
      item.issued = {
        'date-parts': [e.month !== undefined ? [e.year, e.month] : [e.year]],
      }
    }
    if (e.publication !== '') item['container-title'] = e.publication
    else if (e.zoteroType === 'preprint' && (r.arxivId ?? '').trim() !== '') item['container-title'] = 'arXiv'
    if ((r.volume ?? '').trim() !== '') item.volume = r.volume!.trim()
    if ((r.issue ?? '').trim() !== '') item.issue = r.issue!.trim()
    if ((r.pages ?? '').trim() !== '') item.page = r.pages!.trim().replace(/[-–—]+/g, '-')
    if ((r.publisher ?? '').trim() !== '') item.publisher = r.publisher!.trim()
    if ((r.place ?? '').trim() !== '') item['publisher-place'] = r.place!.trim()
    if ((r.doi ?? '').trim() !== '') item.DOI = r.doi!.trim()
    const link = exportLink(r)
    if (link !== undefined) item.URL = link
    if ((r.abstract ?? '').trim() !== '') item.abstract = r.abstract!.trim()
    return item
  })
  return JSON.stringify(items, null, 2)
}

// ---------- Text Citation Styles (APA 7, GB/T 7714-2015, MLA 9, IEEE, Chicago) ----------

function stripTerminal(text: string): string {
  const t = text.trimEnd()
  if (t.endsWith('。')) return t.slice(0, -1)
  if (t.endsWith('.')) return t.slice(0, -1)
  return t
}

function enDashPages(pages: string): string {
  return pages.replaceAll('-', '–')
}

function apaAuthor(a: AuthorName): string {
  if (a.literal || a.given === '') return a.family
  const initials = a.given
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => tok.split('-').filter(Boolean).map((p) => `${(p[0] ?? '').toUpperCase()}.`).join('-'))
    .join(' ')
  return `${a.family}, ${initials}`
}

function renderApa(e: PreparedEntry): string {
  const r = e.record
  const title = stripTerminal(r.title)
  const year = e.year !== undefined ? String(e.year) : 'n.d.'
  const authorsStr = e.authors.length === 0
    ? ''
    : e.authors.length === 1
      ? apaAuthor(e.authors[0]!)
      : e.authors.length > 20
        ? `${e.authors.slice(0, 19).map(apaAuthor).join(', ')}, ... ${apaAuthor(e.authors[e.authors.length - 1]!)}`
        : `${e.authors.slice(0, -1).map(apaAuthor).join(', ')}, & ${apaAuthor(e.authors[e.authors.length - 1]!)}`
  const head = authorsStr === '' ? `${title} (${year})` : `${authorsStr} (${year})`
  const parts: string[] = [authorsStr === '' ? head : `${head}. ${title}`]
  const journal = e.publication
  const volume = (r.volume ?? '').trim()
  const issue = (r.issue ?? '').trim()
  const pages = (r.pages ?? '').trim()
  const publisher = (r.publisher ?? '').trim()
  const link = exportLink(r)

  let tail = ''
  if (['journalArticle', 'magazineArticle', 'newspaperArticle'].includes(e.zoteroType)) {
    if (journal !== '') {
      tail += journal
      if (volume !== '' && issue !== '') tail += `, ${volume}(${issue})`
      else if (volume !== '') tail += `, ${volume}`
      else if (issue !== '') tail += ` (${issue})`
      if (pages !== '') tail += `, ${enDashPages(pages)}`
    }
  } else if (e.zoteroType === 'conferencePaper' || e.zoteroType === 'bookSection') {
    if (journal !== '') {
      tail += `In ${journal}`
      if (pages !== '') tail += ` (pp. ${enDashPages(pages)})`
    }
    if (publisher !== '') tail += tail !== '' ? `. ${publisher}` : publisher
  } else if (e.zoteroType === 'preprint') {
    tail = 'arXiv'
  } else if (e.zoteroType === 'book') {
    tail = publisher
  } else if (e.zoteroType === 'thesis') {
    tail = `${title !== '' ? '(Thesis). ' : ''}${publisher}`.trim()
  } else if (e.zoteroType === 'webpage') {
    tail = journal
  } else {
    tail = publisher || (r.sourceUrl ?? '').trim()
  }
  if (tail.trim() !== '') parts.push(tail.trim())
  let out = `${parts.join('. ')}.`
  if (link !== undefined) out = `${out} ${link}.`
  return out
}

function gbtAuthor(a: AuthorName): string {
  if (a.literal || hasCjk(a.family)) return a.family
  const initials = a.given
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => tok.split('-').filter(Boolean).map((p) => (p[0] ?? '').toUpperCase()).join('-'))
    .join(' ')
  return initials === '' ? a.family.toUpperCase() : `${a.family.toUpperCase()} ${initials}`
}

function gbtTypeMarker(zoteroType: string): string {
  switch (zoteroType) {
    case 'journalArticle':
    case 'magazineArticle':
    case 'newspaperArticle':
      return '[J].'
    case 'conferencePaper':
      return '[C]//'
    case 'book':
      return '[M].'
    case 'bookSection':
      return '[M]//'
    case 'thesis':
      return '[D].'
    case 'report':
      return '[R].'
    case 'preprint':
    case 'webpage':
      return '[EB/OL].'
    default:
      return '[Z].'
  }
}

function renderGbt(e: PreparedEntry): string {
  const r = e.record
  const chinese = hasCjk(r.title) || e.authors.some((a) => hasCjk(a.family))
  const title = stripTerminal(r.title)
  const names = e.authors.map(gbtAuthor)
  const authors = names.length === 0
    ? ''
    : names.length > 3
      ? `${names.slice(0, 3).join(', ')}, ${chinese ? '等' : 'et al'}`
      : names.join(', ')
  const year = e.year !== undefined ? String(e.year) : undefined
  const journal = e.publication
  const volume = (r.volume ?? '').trim()
  const issue = (r.issue ?? '').trim()
  const pages = (r.pages ?? '').trim()
  const publisher = (r.publisher ?? '').trim()
  const place = (r.place ?? '').trim()
  const link = exportLink(r)

  let out = authors !== '' ? `${authors}. ` : ''
  out += `${title}${gbtTypeMarker(e.zoteroType)}`

  if (['journalArticle', 'magazineArticle', 'newspaperArticle'].includes(e.zoteroType)) {
    let seg = journal
    if (year !== undefined) seg += seg !== '' ? `, ${year}` : year
    if (volume !== '') {
      seg += `, ${volume}`
      if (issue !== '') seg += `(${issue})`
    }
    if (pages !== '') seg += `: ${pages}`
    out += seg === '' ? '.' : ` ${seg}.`
  } else if (e.zoteroType === 'conferencePaper' || e.zoteroType === 'bookSection') {
    let seg = journal
    if (place !== '' || publisher !== '') {
      if (seg !== '') seg += '. '
      if (place !== '') seg += `${place}: `
      if (publisher !== '') seg += publisher
    }
    if (year !== undefined) seg += seg !== '' ? `, ${year}` : year
    if (pages !== '') seg += `: ${pages}`
    out += seg === '' ? '.' : `${seg}.`
  } else if (e.zoteroType === 'preprint') {
    const aid = (r.arxivId ?? '').trim()
    let seg = aid !== '' ? `arXiv:${aid}` : ''
    if (year !== undefined) seg += seg !== '' ? `, ${year}` : year
    if (seg !== '') out += ` ${seg}.`
    if (link !== undefined) out += ` ${link}.`
    else if (seg === '') out += '.'
  } else if (e.zoteroType === 'webpage') {
    out += ' '
    const dt = (r.date ?? '').trim() || year
    if (dt) out += `(${dt}). `
    if (link !== undefined) out += link
  } else {
    let seg = ''
    if (place !== '' || publisher !== '') {
      if (place !== '') seg += `${place}: `
      if (publisher !== '') seg += publisher
    }
    if (year !== undefined) seg += seg !== '' ? `, ${year}` : year
    out += seg === '' ? '.' : ` ${seg}.`
    if (e.zoteroType === 'report' && link !== undefined) out += ` ${link}`
  }
  return out
}

function mlaAuthor(a: AuthorName): string {
  return a.literal || a.given === '' ? a.family : `${a.family}, ${a.given}`
}

function renderMla(e: PreparedEntry): string {
  const r = e.record
  const title = stripTerminal(r.title)
  const year = e.year !== undefined ? String(e.year) : undefined
  const journal = e.publication
  const volume = (r.volume ?? '').trim()
  const issue = (r.issue ?? '').trim()
  const pages = (r.pages ?? '').trim()
  const publisher = (r.publisher ?? '').trim()
  const link = exportLink(r)
  const authors = e.authors.length === 0
    ? ''
    : e.authors.length === 1
      ? mlaAuthor(e.authors[0]!)
      : e.authors.length === 2
        ? `${mlaAuthor(e.authors[0]!)}, and ${mlaAuthor(e.authors[1]!)}`
        : `${mlaAuthor(e.authors[0]!)}, et al`

  let out = authors !== '' ? `${authors}. ` : ''
  if (e.zoteroType === 'preprint') {
    out += `"${title}." arXiv`
    if (year !== undefined) out += `, ${year}`
    if ((r.arxivId ?? '').trim() !== '') out += `, arXiv:${r.arxivId!.trim()}`
    out += '.'
    if (link !== undefined) out += ` ${link}`
  } else if (e.zoteroType === 'book') {
    out += `${title}. `
    const seg = [publisher, year].filter(Boolean).join(', ')
    out += `${seg}.`
    if (link !== undefined) out += ` ${link}`
  } else {
    out += `"${title}." `
    const parts: string[] = []
    if (journal !== '') {
      let j = journal
      if (volume !== '') j += `, vol. ${volume}`
      if (issue !== '') j += `, no. ${issue}`
      parts.push(j)
    }
    if (publisher !== '' && ['conferencePaper', 'bookSection', 'report', 'thesis'].includes(e.zoteroType)) {
      parts.push(publisher)
    }
    if (year !== undefined) parts.push(year)
    if (pages !== '') parts.push(`pp. ${enDashPages(pages)}`)
    out += `${parts.join(', ')}.`
    if (link !== undefined) out += ` ${link}`
  }
  return out.trim()
}

function ieeeAuthor(a: AuthorName): string {
  if (a.literal || a.given === '') return a.family
  const initials = a.given
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => tok.split('-').filter(Boolean).map((p) => `${(p[0] ?? '').toUpperCase()}.`).join('-'))
    .join(' ')
  return `${initials} ${a.family}`
}

function renderIeee(e: PreparedEntry): string {
  const r = e.record
  const title = stripTerminal(r.title)
  const names = e.authors.map(ieeeAuthor)
  const authors = names.length === 0
    ? ''
    : names.length > 6
      ? `${names[0]} et al.`
      : names.length === 1
        ? names[0]!
        : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]!}`
  const year = e.year !== undefined ? String(e.year) : undefined
  const parts: string[] = []
  if (authors !== '') parts.push(authors)
  if (title !== '') parts.push(`"${title}"`)
  if (e.zoteroType === 'preprint' && (r.arxivId ?? '').trim() !== '') {
    parts.push(`arXiv:${r.arxivId!.trim()}`)
  } else if (e.publication !== '') {
    parts.push(e.zoteroType === 'conferencePaper' ? `in ${e.publication}` : e.publication)
  }
  if ((r.volume ?? '').trim() !== '') parts.push(`vol. ${r.volume!.trim()}`)
  if ((r.issue ?? '').trim() !== '') parts.push(`no. ${r.issue!.trim()}`)
  if ((r.pages ?? '').trim() !== '') parts.push(`pp. ${enDashPages(r.pages!.trim())}`)
  if (year !== undefined) parts.push(year)
  if ((r.doi ?? '').trim() !== '') parts.push(`doi: ${r.doi!.trim()}`)
  return `${parts.join(', ')}.`
}

function chicagoAuthor(a: AuthorName, first: boolean): string {
  if (a.literal || a.given === '') return a.family
  return first ? `${a.family}, ${a.given}` : `${a.given} ${a.family}`
}

function renderChicago(e: PreparedEntry): string {
  const r = e.record
  const title = stripTerminal(r.title)
  const year = e.year !== undefined ? String(e.year) : 'n.d.'
  const authors = e.authors.length === 0
    ? ''
    : e.authors.length === 1
      ? chicagoAuthor(e.authors[0]!, true)
      : e.authors.length <= 3
        ? `${e.authors.slice(0, -1).map((a, idx) => chicagoAuthor(a, idx === 0)).join(', ')}, and ${chicagoAuthor(e.authors[e.authors.length - 1]!, false)}`
        : `${chicagoAuthor(e.authors[0]!, true)} et al.`
  const head = authors !== '' ? `${authors.replace(/\.$/, '')}. ${year}.` : `${year}.`
  const link = exportLink(r)
  const containerParts: string[] = []
  if (e.publication !== '') {
    let c = e.publication
    if ((r.volume ?? '').trim() !== '') {
      c += ` ${r.volume!.trim()}`
      if ((r.issue ?? '').trim() !== '') c += `, no. ${r.issue!.trim()}`
    }
    if ((r.pages ?? '').trim() !== '') c += `: ${enDashPages(r.pages!.trim())}`
    containerParts.push(`${c}.`)
  } else if (e.zoteroType === 'preprint' && (r.arxivId ?? '').trim() !== '') {
    containerParts.push(`arXiv:${r.arxivId!.trim()}.`)
  } else if ((r.publisher ?? '').trim() !== '') {
    containerParts.push(`${r.publisher!.trim()}.`)
  }
  const chunks = [head, `"${title}."`, ...containerParts]
  if (link !== undefined) chunks.push(`${link}.`)
  return chunks.join(' ').trim()
}

function renderTextCitations(entries: readonly PreparedEntry[], style: CitationStyleId): string {
  return entries
    .map((e) => {
      switch (style) {
        case 'apa': return renderApa(e)
        case 'gbt7714': return renderGbt(e)
        case 'mla': return renderMla(e)
        case 'ieee': return renderIeee(e)
        case 'chicago': return renderChicago(e)
      }
    })
    .filter((s) => s.trim() !== '')
    .join('\n\n')
}

export function suggestedExportFilename(
  scope: ExportScope,
  format: ExportFormatId,
  style?: CitationStyleId,
  today = new Date().toISOString().slice(0, 10),
): { filename: string, ext: 'bib' | 'ris' | 'json' | 'txt' } {
  const stem = scope.kind === 'all'
    ? 'library'
    : scope.kind === 'folder'
      ? (scopeKey(scope.path).replaceAll('/', '-').replace(/^-+|-+$/g, '') || 'papers')
      : 'papers-selection'
  const ext: 'bib' | 'ris' | 'json' | 'txt' = format === 'bibtex' || format === 'biblatex' ? 'bib'
    : format === 'ris' ? 'ris'
      : format === 'csl-json' ? 'json'
        : 'txt'
  const filename = format === 'text' && style !== undefined
    ? `${stem}-${style}-${today}.txt`
    : `${stem}-${today}.${ext}`
  return { filename, ext }
}

export function generateLocalExport(
  records: readonly ExportablePaperRecord[],
  request: ExportRequestInput,
): ExportPayload {
  const { format, style } = normalizeExportFormatAndStyle(request.format, request.style)
  const { selected, effectiveScope } = filterRecordsForExport(records, request)
  const { entries, report } = prepareEntries(selected)
  let content: string
  switch (format) {
    case 'bibtex':
      content = entries.map((e) => renderBibtexEntry(e, false)).join('\n\n')
      break
    case 'biblatex':
      content = entries.map((e) => renderBibtexEntry(e, true)).join('\n\n')
      break
    case 'ris':
      content = entries.map(renderRisEntry).join('\n\n')
      break
    case 'csl-json':
      content = renderCslJson(entries)
      break
    case 'text':
      content = renderTextCitations(entries, style ?? 'apa')
      break
  }
  const { filename, ext } = suggestedExportFilename(effectiveScope, format, style)
  return {
    backend: 'local',
    preflight: true,
    format,
    ...(style !== undefined ? { style } : {}),
    content,
    filename,
    ext,
    count: entries.length,
    report,
  }
}
