import { createHash } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import {
  buildVaultPaperMatcher,
  normalizeArxivKey,
  normalizeDoiKey,
  normalizeTitleKey,
  type CatalogSettings,
} from './catalog.js'
import { resolveCliBin } from './cli-install.js'
import { pagedCommand, runCliJson } from './cli-run.js'
import { listEnrichedPapers, type EnrichedPaperRow } from './paper-list.js'
import { resolvePaperDirFromRef } from './pdf-file.js'
import { parsePaperFrontmatter } from './venue-metrics.js'

const CLI_TIMEOUT_MS = 30_000
const CITATION_CHECK_TIMEOUT_MS = 8_000
const CITATION_CHECK_CONCURRENCY = 4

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

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value.trim())
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

// ---------------------------------------------------------------------------
// 1. Paper Regions (`GET /agentero/api/pdf/regions?ref=<paper>`)

export interface PaperRegionItem {
  id: string
  region: string
  kind: string
  section?: string
  page: number
  pageIndex: number
  cite?: string
  bbox?: { x: number, y: number, w: number, h: number }
  score?: number
  title?: string
  caption?: string
}

function normalizeRegionItem(raw: unknown, idx: number): PaperRegionItem | null {
  const rec = recordOf(raw)
  if (rec === undefined) return null
  const id = textOf(rec.id) || textOf(rec.region) || `region-${idx + 1}`
  const region = textOf(rec.region) || id
  const kind = textOf(rec.kind) || textOf(rec.section) || 'figure'
  const section = textOf(rec.section) || undefined
  const rawPage = numberOf(rec.page)
  const rawPageIdx = numberOf(rec.pageIndex ?? rec.page_index)
  const page = rawPage !== undefined && rawPage >= 1
    ? Math.trunc(rawPage)
    : rawPageIdx !== undefined && rawPageIdx >= 0
      ? Math.trunc(rawPageIdx) + 1
      : 1
  const pageIndex = Math.max(0, page - 1)
  const bboxRec = Array.isArray(rec.box)
    ? { x: rec.box[0], y: rec.box[1], w: rec.box[2], h: rec.box[3] } as Record<string, unknown>
    : recordOf(rec.bbox ?? rec.rect ?? rec.locator)
  const innerBbox = recordOf(bboxRec?.bbox) ?? bboxRec
  const bx = numberOf(innerBbox?.x)
  const by = numberOf(innerBbox?.y)
  const bw = numberOf(innerBbox?.w ?? innerBbox?.width)
  const bh = numberOf(innerBbox?.h ?? innerBbox?.height)
  const bbox = bx !== undefined && by !== undefined && bw !== undefined && bh !== undefined && bw > 0 && bh > 0
    ? { x: bx, y: by, w: bw, h: bh }
    : undefined
  const score = numberOf(rec.score)
  const title = textOf(rec.title ?? rec.label) || undefined
  const caption = textOf(rec.caption ?? rec.text ?? rec.quote) || undefined

  return {
    id,
    region,
    kind,
    ...(section !== undefined ? { section } : {}),
    page,
    pageIndex,
    ...(textOf(rec.cite) ? { cite: textOf(rec.cite) } : {}),
    ...(bbox !== undefined ? { bbox } : {}),
    ...(score !== undefined ? { score } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(caption !== undefined ? { caption } : {}),
  }
}

async function readRegionsFromDiskSidecar(vault: string, ref: string): Promise<PaperRegionItem[]> {
  const resolved = await resolvePaperDirFromRef(vault, ref)
  if (resolved.status !== 200) return []
  const candidates = [
    path.join(resolved.paperReal, 'source', 'layout-index.json'),
    path.join(resolved.paperReal, 'source', 'layout.json'),
  ]
  for (const file of candidates) {
    try {
      const parsed = recordOf(JSON.parse(await readFile(file, 'utf8')))
      const list = Array.isArray(parsed?.items)
        ? parsed.items
        : Array.isArray(parsed?.regions)
          ? parsed.regions
          : []
      const items = list
        .map((item, index) => normalizeRegionItem(item, index))
        .filter((item): item is PaperRegionItem => item !== null)
      if (items.length > 0) return items.slice(0, 200)
    } catch {
      // Try next sidecar
    }
  }
  return []
}

export async function getPaperRegions(
  settings: CatalogSettings,
  ref: string,
  children: Set<ChildProcess>,
  options: { kind?: string, page?: string } = {},
): Promise<{ status: 200, payload: { items: PaperRegionItem[] } } | { status: 400, error: string }> {
  const cleanRef = ref.trim()
  if (cleanRef === '') return { status: 400, error: 'ref is required' }

  const args = ['--vault', settings.vault, '--json', '--no-input', 'paper', 'regions', cleanRef, '--limit', '200']
  if (options.kind && options.kind.trim() !== '') args.push('--kind', options.kind.trim())
  if (options.page && /^\d+$/.test(options.page.trim())) args.push('--page', options.page.trim())

  const bin = await resolveCliBin(settings.agenteroBin)
  const cliRes = await pagedCommand(bin, args, CLI_TIMEOUT_MS, children, 'agentero paper regions')
  if (cliRes.ok) {
    const data = recordOf(cliRes.data)
    const rawItems = Array.isArray(data?.items) ? data.items : []
    const items = rawItems
      .map((item, index) => normalizeRegionItem(item, index))
      .filter((item): item is PaperRegionItem => item !== null)
    if (items.length > 0) {
      return { status: 200, payload: { items } }
    }
  }

  const fallback = await readRegionsFromDiskSidecar(settings.vault, cleanRef)
  return { status: 200, payload: { items: fallback } }
}

// ---------------------------------------------------------------------------
// 2. Paper References (`GET /agentero/api/pdf/references?ref=<paper>`)

export interface PdfReferenceEntry {
  id: string
  number?: number
  display: string
  raw: string
  title?: string
  authors: string[]
  year?: string
  venue?: string
  doi?: string
  arxivId?: string
  url?: string
  citationCount?: number
  inVault: boolean
  vaultPath?: string
}

const YEAR_RE = /\b(?:18|19|20)\d{2}[a-z]?\b/g
const REF_HEADING_RE =
  /^\s*(?:#{1,6}\s+)?(?:(?:\d+|[IVXLCDM]+)\.?\s+)?(?:references|bibliography|literature\s+cited|参考文献)\s*$/iu

function extractDoi(raw: string): string | undefined {
  const m = raw.match(/\b10\.\d{4,9}\/[^\s<>)\]]+/i)?.[0]
  return m?.replace(/[.,;:)\]]+$/, '')
}

function extractArxiv(raw: string): string | undefined {
  const m =
    /(?:arxiv(?:\.org\/(?:abs|pdf)\/|:)\s*|CoRR,\s*abs\/)(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)/i.exec(raw)
  return m?.[1]?.replace(/v\d+$/i, '')
}

export function parseBibliographyFromText(
  text: string,
  matchVault: (c: { doi?: string, arxivId?: string, title?: string }) => string,
): PdfReferenceEntry[] {
  const lines = text.split(/\r?\n/)
  let inRefs = false
  const rawBlocks: { num?: number, text: string }[] = []
  let current: { num?: number, text: string } | null = null

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (line === '') {
      if (inRefs && current !== null) {
        rawBlocks.push(current)
        current = null
      }
      continue
    }
    if (REF_HEADING_RE.test(line)) {
      inRefs = true
      if (current !== null) {
        rawBlocks.push(current)
        current = null
      }
      continue
    }
    if (!inRefs) continue
    if (/^(?:#{1,3}\s+)?(?:appendix|supplementary|supporting\s+information|acknowledg(?:e)?ments?)\b/iu.test(line)) {
      break
    }

    const cleanLine = line.replace(/^[-*]\s+/, '')
    const numMatch = /^(?:\[\s*(\d+)\s*\]|(\d+)\.\s+)(.+)$/.exec(cleanLine)
    if (numMatch !== null) {
      if (current !== null) rawBlocks.push(current)
      const num = Number.parseInt(numMatch[1] ?? numMatch[2] ?? '', 10)
      current = {
        ...(Number.isInteger(num) && num > 0 ? { num } : {}),
        text: cleanLine,
      }
    } else if (current !== null) {
      const prev = current.text
      current.text = (prev.endsWith('-') ? prev.slice(0, -1) : `${prev} `) + cleanLine
    } else if (/^[\p{Lu}][\p{L}'’‐-]+,?\s+/u.test(cleanLine) && /\b(?:19|20)\d{2}\b/.test(cleanLine)) {
      current = { text: cleanLine }
    }
  }
  if (current !== null) rawBlocks.push(current)

  return rawBlocks.map((block, index) => {
    const num = block.num
    const body = block.text.replace(/^\s*(?:\[\s*\d+\s*\]|\d+\.\s+)/, '').trim()
    const year = [...body.matchAll(YEAR_RE)][0]?.[0]?.replace(/[a-z]$/i, '')
    const doi = extractDoi(body)
    const arxivId = extractArxiv(body)
    let authors: string[] = []
    let title: string | undefined
    let venue: string | undefined

    const quotedTitle = /[“"]([^”"]{8,240})[”"]/.exec(body)
    if (quotedTitle?.[1]) {
      title = quotedTitle[1].trim().replace(/[.,;]+$/, '')
      const before = body.slice(0, quotedTitle.index).replace(/[.,;(\s]+$/, '').trim()
      if (before !== '') {
        authors = before
          .replace(/\(\d{4}[a-z]?\)/g, '')
          .split(/,\s*(?:and\s+|&\s+)?|\s+(?:and|&)\s+/i)
          .map(s => s.trim())
          .filter(s => s.length > 1 && !/^\d+$/.test(s))
          .slice(0, 8)
      }
      const after = body.slice(quotedTitle.index + quotedTitle[0].length).replace(/^[.,;\s]+/, '').trim()
      if (after !== '') {
        venue = after.split(/[.,]/)[0]?.trim() || undefined
      }
    } else {
      // Split "Authors (2017). Title. Venue." or "Authors. Title. Venue, 2017."
      const normalizedBody = body.replace(/\(\s*(?:19|20)\d{2}[a-z]?\s*\)\.\s+/, '. ')
      const segments = normalizedBody.split(/\.\s+/).map(s => s.trim()).filter(Boolean)
      if (segments.length >= 2) {
        authors = (segments[0] ?? '')
          .split(/,\s*(?:and\s+|&\s+)?|\s+(?:and|&)\s+/i)
          .map(s => s.trim())
          .filter(s => s.length > 1 && !/^\d+$/.test(s))
          .slice(0, 8)
        title = segments[1]?.replace(/[.,;]+$/, '')
        if (segments.length >= 3) {
          venue = segments[2]?.replace(/[,.\s]*(?:19|20)\d{2}.*$/, '').trim() || undefined
        }
      } else {
        title = body
      }
    }

    const vaultPath = matchVault({ doi, arxivId, title })
    const id = num !== undefined ? `ref-${num}` : `ref-${index + 1}`
    const display = num !== undefined ? `[${num}]` : `[${index + 1}]`
    return {
      id,
      ...(num !== undefined ? { number: num } : {}),
      display,
      raw: block.text,
      ...(title !== undefined && title !== '' ? { title } : {}),
      authors,
      ...(year !== undefined && year !== '' ? { year } : {}),
      ...(venue !== undefined && venue !== '' ? { venue } : {}),
      ...(doi !== undefined ? { doi } : {}),
      ...(arxivId !== undefined ? { arxivId } : {}),
      inVault: vaultPath !== '',
      ...(vaultPath !== '' ? { vaultPath } : {}),
    }
  })
}

async function readCiteSidecar(
  paperReal: string,
  matchVault: (c: { doi?: string, arxivId?: string, title?: string, path?: string }) => string,
): Promise<PdfReferenceEntry[]> {
  try {
    const raw = JSON.parse(await readFile(path.join(paperReal, 'source', 'agentero-cite.json'), 'utf8'))
    const rec = recordOf(raw)
    const citations = Array.isArray(rec?.citations) ? rec.citations : []
    const out: PdfReferenceEntry[] = []
    citations.forEach((entry, index) => {
      const c = recordOf(entry)
      if (c === undefined) return
      const meta = recordOf(c.metadata)
      const localMatch = recordOf(c.localMatch)
      const display = textOf(c.display) || `[${index + 1}]`
      const numMatch = /^\[\s*(\d+)\s*\]$/.exec(display)
      const number = numMatch ? Number.parseInt(numMatch[1]!, 10) : undefined
      const title = textOf(meta?.title ?? c.title) || undefined
      const rawText = textOf(c.raw) || title || display
      const authors = Array.isArray(meta?.authors)
        ? meta.authors.filter((a): a is string => typeof a === 'string' && a.trim() !== '').map(a => a.trim())
        : []
      const year = textOf(meta?.year) || undefined
      const venue = textOf(meta?.venue) || undefined
      const doi = textOf(meta?.doi) || (rawText ? extractDoi(rawText) : undefined)
      const arxivId = textOf(meta?.arxivId) || (rawText ? extractArxiv(rawText) : undefined)
      const url = textOf(meta?.url) || undefined
      const matched = matchVault({
        doi,
        arxivId,
        title,
        path: textOf(localMatch?.paperPath),
      }) || textOf(localMatch?.paperPath)
      out.push({
        id: textOf(c.id) || (number !== undefined ? `ref-${number}` : `ref-${index + 1}`),
        ...(number !== undefined ? { number } : {}),
        display,
        raw: rawText,
        ...(title !== undefined ? { title } : {}),
        authors,
        ...(year !== undefined ? { year } : {}),
        ...(venue !== undefined ? { venue } : {}),
        ...(doi !== undefined ? { doi } : {}),
        ...(arxivId !== undefined ? { arxivId } : {}),
        ...(url !== undefined ? { url } : {}),
        inVault: matched !== '',
        ...(matched !== '' ? { vaultPath: matched } : {}),
      })
    })
    return out
  } catch {
    return []
  }
}

export async function getPaperReferences(
  settings: CatalogSettings,
  ref: string,
  children: Set<ChildProcess>,
): Promise<{ status: 200, payload: { items: PdfReferenceEntry[], paperPath: string } } | { status: 400 | 404, error: string }> {
  const cleanRef = ref.trim()
  if (cleanRef === '') return { status: 400, error: 'ref is required' }

  const [resolved, listed] = await Promise.all([
    resolvePaperDirFromRef(settings.vault, cleanRef),
    listEnrichedPapers(settings, children),
  ])
  const vaultRows = listed.ok ? listed.rows : []
  const matchVault = buildVaultPaperMatcher(vaultRows)
  const paperPath = resolved.status === 200 ? resolved.paperRel : cleanRef

  // 1. Motif citation sidecar (`source/agentero-cite.json`)
  if (resolved.status === 200) {
    const sidecarItems = await readCiteSidecar(resolved.paperReal, matchVault)
    if (sidecarItems.length > 0) {
      return { status: 200, payload: { items: sidecarItems, paperPath } }
    }
  }

  // 2. Extracted `PAPER.md` body bibliography
  if (resolved.status === 200) {
    try {
      const rawPaperMd = await readFile(path.join(resolved.paperReal, 'PAPER.md'), 'utf8')
      const body = parsePaperFrontmatter(rawPaperMd).body
      const mdRefs = parseBibliographyFromText(body, matchVault)
      if (mdRefs.length > 0) {
        return { status: 200, payload: { items: mdRefs, paperPath } }
      }
    } catch {
      // Fall through
    }
  }

  // 3. CLI `agentero read <ref> --part body` (extracts via PDFium if PAPER.md absent)
  const bin = await resolveCliBin(settings.agenteroBin)
  let body = ''
  const seen = new Set<string>()
  let cursor = ''
  for (let page = 0; page < 6; page++) {
    const args = ['--vault', settings.vault, '--json', '--no-input', 'read', cleanRef, '--part', 'body', '--max-chars', '20000']
    if (cursor) args.push('--cursor', cursor)
    const read = await runCliJson(bin, args, CLI_TIMEOUT_MS, children, 'agentero read')
    if (!read.ok) break
    const part = recordOf(read.data)
    if (typeof part?.text !== 'string') break
    body += part.text
    cursor = textOf(part.next_cursor)
    if (!cursor || seen.has(cursor)) break
    seen.add(cursor)
  }
  const parsed = parseBibliographyFromText(body, matchVault)
  if (parsed.length) return { status: 200, payload: { items: parsed, paperPath } }

  // 4. CLI `agentero paper relations <ref> --direction references`
  const relRes = await pagedCommand(
    bin,
    ['--vault', settings.vault, '--json', '--no-input', 'paper', 'relations', cleanRef, '--direction', 'references', '--limit', '200'],
    CLI_TIMEOUT_MS,
    children,
    'agentero paper relations',
  )
  if (relRes.ok) {
    const list = Array.isArray(recordOf(relRes.data)?.items) ? (recordOf(relRes.data)!.items as unknown[]) : []
    const items: PdfReferenceEntry[] = []
    list.forEach((rawItem, idx) => {
      const rec = recordOf(rawItem)
      if (rec === undefined) return
      const title = textOf(rec.title)
      const doi = textOf(rec.doi) || (textOf(rec.identifier).startsWith("10.") ? textOf(rec.identifier) : undefined)
      const arxivId = textOf(rec.arxivId ?? rec.arxiv_id ?? rec.arxiv) || undefined
      const authors = Array.isArray(rec.authors)
        ? rec.authors.filter((a): a is string => typeof a === 'string' && a.trim() !== '').map(a => a.trim())
        : []
      const year = textOf(rec.year) || (/^\d{4}/.exec(textOf(rec.date))?.[0] ?? undefined)
      const venue = textOf(rec.venue ?? rec.publication) || undefined
      const citationCount = numberOf(rec.citationCount ?? rec.citation_count)
      const vaultPath = matchVault({ doi, arxivId, title, path: textOf(rec.paper ?? rec.vaultPath ?? rec.path) })
      if (title === '' && doi === undefined && arxivId === undefined) return
      const num = idx + 1
      items.push({
        id: `ref-${num}`,
        number: num,
        display: `[${num}]`,
        raw: [authors.join(', '), year ? `(${year})` : '', title, venue].filter(Boolean).join('. '),
        ...(title !== '' ? { title } : {}),
        authors,
        ...(year !== undefined ? { year } : {}),
        ...(venue !== undefined ? { venue } : {}),
        ...(doi !== undefined ? { doi } : {}),
        ...(arxivId !== undefined ? { arxivId } : {}),
        ...(citationCount !== undefined ? { citationCount: Math.round(citationCount) } : {}),
        inVault: vaultPath !== '',
        ...(vaultPath !== '' ? { vaultPath } : {}),
      })
    })
    return { status: 200, payload: { items, paperPath } }
  }

  if (resolved.status !== 200) return resolved
  return { status: 200, payload: { items: [], paperPath } }
}

// ---------------------------------------------------------------------------
// 3. Citation Check (`POST /agentero/api/pdf/citation-check`)

export interface CitationCheckInputItem {
  id: string
  raw: string
  title?: string
  doi?: string
  arxivId?: string
  year?: string
}

export interface CitationCheckResultItem {
  id: string
  status: 'verified' | 'suspect' | 'not_found' | 'offline' | 'unavailable'
  checkedAt?: number
  matchedTitle?: string
  authors?: string[]
  year?: string
  venue?: string
  doi?: string
  arxivId?: string
  citationCount?: number
  inVault?: boolean
  vaultPath?: string
}

export function titleSimilarity(a: string, b: string): number {
  const na = normalizeTitleKey(a)
  const nb = normalizeTitleKey(b)
  if (na === '' || nb === '') return 0
  if (na === nb) return 1
  if (na.length >= 16 && nb.length >= 16 && (na.includes(nb) || nb.includes(na))) {
    return Math.min(na.length, nb.length) / Math.max(na.length, nb.length) >= 0.7 ? 0.92 : 0.75
  }
  const tokensA = new Set(na.split(' ').filter(t => t.length >= 2))
  const tokensB = new Set(nb.split(' ').filter(t => t.length >= 2))
  if (tokensA.size === 0 || tokensB.size === 0) return 0
  let shared = 0
  for (const tok of tokensA) {
    if (tokensB.has(tok)) shared += 1
  }
  return (2 * shared) / (tokensA.size + tokensB.size)
}

function yearMatches(claimed: string | undefined, matched: string | undefined): boolean {
  if (!claimed || !matched) return true
  const cy = Number.parseInt(claimed.slice(0, 4), 10)
  const my = Number.parseInt(matched.slice(0, 4), 10)
  if (!Number.isFinite(cy) || !Number.isFinite(my)) return true
  return Math.abs(cy - my) <= 2
}

interface ExternalCandidate {
  title: string
  authors: string[]
  year?: string
  venue?: string
  doi?: string
  arxivId?: string
  citationCount?: number
  exactIdentifierMatch: boolean
}

async function queryOpenAlexCandidate(
  item: CitationCheckInputItem,
  fetchImpl: typeof fetch,
): Promise<ExternalCandidate | null> {
  const headers = { 'user-agent': 'Agentero-DSH/0.4.0 (https://github.com/poco-ai/Agentero)' }
  const getJson = async (url: string): Promise<Record<string, unknown> | undefined> => {
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(CITATION_CHECK_TIMEOUT_MS) })
    if (!res.ok) return undefined
    return recordOf(await res.json())
  }

  const fromWork = (work: Record<string, unknown>, exactIdentifierMatch: boolean): ExternalCandidate | null => {
    const title = textOf(work.display_name ?? work.title)
    if (title === '') return null
    const rawDoi = textOf(work.doi)
    const doi = rawDoi !== '' ? normalizeDoiKey(rawDoi) : undefined
    const arxivUrl = textOf(recordOf(work.ids)?.arxiv)
    const arxivId = arxivUrl !== ''
      ? normalizeArxivKey(arxivUrl)
      : doi?.startsWith('10.48550/arxiv.')
        ? normalizeArxivKey(doi.slice('10.48550/arxiv.'.length))
        : undefined
    const authors = (Array.isArray(work.authorships) ? work.authorships : [])
      .map(a => textOf(recordOf(recordOf(a)?.author)?.display_name))
      .filter(Boolean)
    const year = textOf(work.publication_year) || undefined
    const venue = textOf(recordOf(recordOf(work.primary_location)?.source)?.display_name) || undefined
    const count = numberOf(work.cited_by_count)
    return {
      title,
      authors,
      ...(year !== undefined ? { year } : {}),
      ...(venue !== undefined ? { venue } : {}),
      ...(doi !== undefined ? { doi } : {}),
      ...(arxivId !== undefined ? { arxivId } : {}),
      ...(count !== undefined ? { citationCount: Math.round(count) } : {}),
      exactIdentifierMatch,
    }
  }

  const doi = item.doi?.trim() || extractDoi(item.raw)
  if (doi) {
    const clean = normalizeDoiKey(doi)
    const work = await getJson(`https://api.openalex.org/works/${encodeURIComponent(`https://doi.org/${clean}`)}`)
    if (work) {
      const parsed = fromWork(work, true)
      if (parsed) return parsed
    }
  }

  const arxiv = item.arxivId?.trim() || extractArxiv(item.raw)
  if (arxiv) {
    const clean = normalizeArxivKey(arxiv)
    const work = await getJson(`https://api.openalex.org/works/${encodeURIComponent(`https://doi.org/10.48550/arXiv.${clean}`)}`)
    if (work) {
      const parsed = fromWork(work, true)
      if (parsed) return parsed
    }
  }

  const queryText = (item.title?.trim() || item.raw.replace(/^\s*(?:\[\d+\]|\d+\.)\s*/, '').trim()).slice(0, 220)
  if (queryText.length >= 6) {
    const search = await getJson(`https://api.openalex.org/works?search=${encodeURIComponent(queryText)}&per-page=3`)
    const results = Array.isArray(search?.results) ? search.results : []
    let best: { cand: ExternalCandidate, score: number } | undefined
    for (const raw of results) {
      const rec = recordOf(raw)
      if (!rec) continue
      const cand = fromWork(rec, false)
      if (!cand) continue
      const score = titleSimilarity(item.title || queryText, cand.title)
      if (best === undefined || score > best.score) best = { cand, score }
    }
    if (best !== undefined) return best.cand
  }
  return null
}

async function queryCrossRefCandidate(
  item: CitationCheckInputItem,
  fetchImpl: typeof fetch,
): Promise<ExternalCandidate | null> {
  const headers = { 'user-agent': 'Agentero-DSH/0.4.0 (mailto:support@agentero.ai)' }
  const getJson = async (url: string): Promise<Record<string, unknown> | undefined> => {
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(CITATION_CHECK_TIMEOUT_MS) })
    if (!res.ok) return undefined
    return recordOf(await res.json())
  }

  const fromItem = (msg: Record<string, unknown>, exactIdentifierMatch: boolean): ExternalCandidate | null => {
    const titles = Array.isArray(msg.title) ? msg.title : []
    const title = textOf(titles[0])
    if (title === '') return null
    const doi = textOf(msg.DOI) !== '' ? normalizeDoiKey(textOf(msg.DOI)) : undefined
    const authors = (Array.isArray(msg.author) ? msg.author : [])
      .map((a) => {
        const rec = recordOf(a)
        if (!rec) return ''
        return textOf(rec.name) || [textOf(rec.given), textOf(rec.family)].filter(Boolean).join(' ')
      })
      .filter(Boolean)
    const issued = recordOf(msg.issued) ?? recordOf(msg['published-print']) ?? recordOf(msg['published-online'])
    const parts = Array.isArray(issued?.['date-parts']) && Array.isArray(issued['date-parts'][0])
      ? (issued['date-parts'][0] as unknown[])
      : []
    const year = parts[0] !== undefined ? textOf(parts[0]) : undefined
    const containers = Array.isArray(msg['container-title']) ? msg['container-title'] : []
    const venue = textOf(containers[0]) || undefined
    const count = numberOf(msg['is-referenced-by-count'])
    return {
      title,
      authors,
      ...(year !== undefined && year !== '' ? { year } : {}),
      ...(venue !== undefined ? { venue } : {}),
      ...(doi !== undefined ? { doi } : {}),
      ...(count !== undefined ? { citationCount: Math.round(count) } : {}),
      exactIdentifierMatch,
    }
  }

  const doi = item.doi?.trim() || extractDoi(item.raw)
  if (doi) {
    const clean = normalizeDoiKey(doi)
    const res = await getJson(`https://api.crossref.org/works/${encodeURIComponent(clean)}`)
    const msg = recordOf(res?.message)
    if (msg) {
      const parsed = fromItem(msg, true)
      if (parsed) return parsed
    }
  }

  const queryText = (item.title?.trim() || item.raw.replace(/^\s*(?:\[\d+\]|\d+\.)\s*/, '').trim()).slice(0, 220)
  if (queryText.length >= 6) {
    const res = await getJson(`https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(queryText)}&rows=3`)
    const items = Array.isArray(recordOf(res?.message)?.items) ? (recordOf(res?.message)!.items as unknown[]) : []
    let best: { cand: ExternalCandidate, score: number } | undefined
    for (const raw of items) {
      const rec = recordOf(raw)
      if (!rec) continue
      const cand = fromItem(rec, false)
      if (!cand) continue
      const score = titleSimilarity(item.title || queryText, cand.title)
      if (best === undefined || score > best.score) best = { cand, score }
    }
    if (best !== undefined) return best.cand
  }
  return null
}

function matchAgainstLocalVault(
  item: CitationCheckInputItem,
  vaultRows: readonly EnrichedPaperRow[],
): CitationCheckResultItem | null {
  const doi = item.doi?.trim() || extractDoi(item.raw)
  const arxiv = item.arxivId?.trim() || extractArxiv(item.raw)
  const claimedTitle = item.title?.trim() || ''

  for (const row of vaultRows) {
    const doiHit = Boolean(doi && row.doi && normalizeDoiKey(doi) === normalizeDoiKey(row.doi))
    const arxivHit = Boolean(arxiv && row.arxivId && normalizeArxivKey(arxiv) === normalizeArxivKey(row.arxivId))
    const sim = claimedTitle !== ''
      ? titleSimilarity(claimedTitle, row.title)
      : titleSimilarity(item.raw, row.title)
    if (doiHit || arxivHit || sim >= 0.85) {
      const yearOk = yearMatches(item.year, row.year)
      const titleOk = claimedTitle === '' || sim >= 0.55 || row.title === ''
      const status: 'verified' | 'suspect' = yearOk && titleOk ? 'verified' : 'suspect'
      return {
        id: item.id,
        status,
        matchedTitle: row.title,
        ...(row.authors.length > 0 ? { authors: row.authors } : {}),
        ...(row.year !== '' ? { year: row.year } : {}),
        ...(row.venue !== '' ? { venue: row.venue } : {}),
        ...(row.doi !== '' ? { doi: row.doi } : {}),
        ...(row.arxivId !== '' ? { arxivId: row.arxivId } : {}),
        ...(row.citationCount !== undefined ? { citationCount: row.citationCount } : {}),
        inVault: true,
        vaultPath: row.path,
      }
    }
  }
  return null
}

function evaluateCandidate(
  item: CitationCheckInputItem,
  cand: ExternalCandidate,
  matchVault: ReturnType<typeof buildVaultPaperMatcher>,
): CitationCheckResultItem {
  const claimedTitle = item.title?.trim() || ''
  const sim = claimedTitle !== ''
    ? titleSimilarity(claimedTitle, cand.title)
    : Math.max(titleSimilarity(item.raw, cand.title), item.raw.toLowerCase().includes(cand.title.toLowerCase()) ? 0.9 : 0)
  const yearOk = yearMatches(item.year, cand.year)

  let status: 'verified' | 'suspect' | 'not_found'
  if (cand.exactIdentifierMatch) {
    status = (claimedTitle === '' || sim >= 0.6) && yearOk ? 'verified' : 'suspect'
  } else if (sim >= 0.8 && yearOk) {
    status = 'verified'
  } else if (sim >= 0.52) {
    status = 'suspect'
  } else {
    return { id: item.id, status: 'not_found', inVault: false }
  }

  const vaultPath = matchVault({ doi: cand.doi, arxivId: cand.arxivId, title: cand.title })
  return {
    id: item.id,
    status,
    matchedTitle: cand.title,
    ...(cand.authors.length > 0 ? { authors: cand.authors } : {}),
    ...(cand.year !== undefined ? { year: cand.year } : {}),
    ...(cand.venue !== undefined ? { venue: cand.venue } : {}),
    ...(cand.doi !== undefined ? { doi: cand.doi } : {}),
    ...(cand.arxivId !== undefined ? { arxivId: cand.arxivId } : {}),
    ...(cand.citationCount !== undefined ? { citationCount: cand.citationCount } : {}),
    inVault: vaultPath !== '',
    ...(vaultPath !== '' ? { vaultPath } : {}),
  }
}

export async function checkPaperCitations(
  settings: CatalogSettings,
  items: readonly CitationCheckInputItem[],
  children: Set<ChildProcess>,
  fetchImpl: typeof fetch = fetch,
  online = false,
): Promise<{ results: CitationCheckResultItem[] }> {
  if (items.length === 0) return { results: [] }
  const listed = await listEnrichedPapers(settings, children)
  const vaultRows = listed.ok ? listed.rows : []
  const matchVault = buildVaultPaperMatcher(vaultRows)
  const cacheDir = path.join(settings.vault, '.agentero', 'cache', 'dsh-citations')

  const verifyOne = async (item: CitationCheckInputItem): Promise<CitationCheckResultItem> => {
    const localHit = matchAgainstLocalVault(item, vaultRows)
    if (localHit !== null) return localHit

    const cacheKey = createHash('sha256')
      .update(JSON.stringify({
        v: 1,
        doi: item.doi ? normalizeDoiKey(item.doi) : '',
        arxiv: item.arxivId ? normalizeArxivKey(item.arxivId) : '',
        title: item.title ? normalizeTitleKey(item.title) : '',
        year: item.year ?? '',
        raw: normalizeTitleKey(item.raw).slice(0, 300),
      }))
      .digest('hex')
    const cacheFile = path.join(cacheDir, `${cacheKey}.json`)

    try {
      const cached = recordOf(JSON.parse(await readFile(cacheFile, 'utf8')))
      if (cached !== undefined && ['verified', 'suspect', 'not_found'].includes(String(cached.status))
          && typeof cached.checkedAt === 'number' && cached.checkedAt <= Date.now()
          && Date.now() - cached.checkedAt < 7 * 86400_000) {
        const vp = matchVault({
          doi: textOf(cached.doi),
          arxivId: textOf(cached.arxivId),
          title: textOf(cached.matchedTitle),
        })
        return {
          ...(cached as unknown as CitationCheckResultItem),
          id: item.id,
          inVault: vp !== '',
          ...(vp !== '' ? { vaultPath: vp } : {}),
        }
      }
    } catch {
      // Cache miss
    }

    if (!online) return { id: item.id, status: 'offline', inVault: false }
    let networkReached = false
    let bestCand: ExternalCandidate | null = null
    try {
      bestCand = await queryOpenAlexCandidate(item, fetchImpl)
      networkReached = true
    } catch {
      // Fall through to CrossRef
    }

    if (bestCand === null || (!bestCand.exactIdentifierMatch && titleSimilarity(item.title || item.raw, bestCand.title) < 0.78)) {
      try {
        const cr = await queryCrossRefCandidate(item, fetchImpl)
        networkReached = true
        if (cr !== null) {
          if (bestCand === null || cr.exactIdentifierMatch) {
            bestCand = cr
          } else {
            const s1 = titleSimilarity(item.title || item.raw, bestCand.title)
            const s2 = titleSimilarity(item.title || item.raw, cr.title)
            if (s2 > s1) bestCand = cr
          }
        }
      } catch {
        // Offline or timeout
      }
    }

    if (!networkReached) return { id: item.id, status: 'unavailable', inVault: false }
    const result: CitationCheckResultItem = bestCand !== null
      ? evaluateCandidate(item, bestCand, matchVault)
      : { id: item.id, status: 'not_found', inVault: false }

    result.checkedAt = Date.now()
    if (settings.vault.trim() !== '') {
      try {
        await mkdir(cacheDir, { recursive: true })
        await writeFile(cacheFile, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
      } catch {
        // Non-fatal
      }
    }
    return result
  }

  const results: CitationCheckResultItem[] = new Array(items.length)
  let cursor = 0
  const worker = async (): Promise<void> => {
    for (let idx = cursor++; idx < items.length; idx = cursor++) {
      results[idx] = await verifyOne(items[idx]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(CITATION_CHECK_CONCURRENCY, items.length) }, () => worker()))
  return { results }
}
