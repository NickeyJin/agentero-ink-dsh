export type CitationVerdictStatus = 'offline' | 'unavailable' | 'verified' | 'suspect' | 'not_found'

export interface PdfReferenceItem {
  id: string
  /** Optional 1-based bibliography number (`[1]`, `1.`). */
  number?: number
  /** Display label such as `[1]` or `[Vas17]`. */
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
  /** 1-based PDF page where this bibliography entry sits, when located. */
  page?: number
  /** Normalized (0..1) or pt bounding box on `page`, when located. */
  rect?: { x: number, y: number, w: number, h: number, space: 'norm' | 'pt' }
}

export interface PdfCitationCheckRequestItem {
  id: string
  raw: string
  title?: string
  doi?: string
  arxivId?: string
  year?: string
}

export interface PdfCitationCheckResult {
  id: string
  status: CitationVerdictStatus
  matchedTitle?: string
  authors?: string[]
  year?: string
  venue?: string
  doi?: string
  arxivId?: string
  citationCount?: number
  inVault?: boolean
  vaultPath?: string
  message?: string
}

const DASH = '[-‐‑‒–—−]'
const NUMBER_GROUP = new RegExp(
  `^\\s*\\d+(?:\\s*${DASH}\\s*\\d+)?(?:\\s*,\\s*\\d+(?:\\s*${DASH}\\s*\\d+)?)*\\s*$`,
)
const YEAR_RE = /\b(?:18|19|20)\d{2}[a-z]?\b/gu
const REFERENCE_HEADING_RE =
  /^\s*(?:(?:\d+|[IVXLCDM]+)\.?\s+)?(?:references|bibliography|literature\s+cited|参考文献)\s*$/iu

function recordOf(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

function stringOf(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value.trim())
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === 'string') return item.trim()
        const rec = recordOf(item)
        return stringOf(rec?.name) ?? ''
      })
      .filter(Boolean)
  }
  if (typeof value === 'string' && value.trim() !== '') {
    return value.split(/\s*(?:;|and|\band\b)\s*/i).map(s => s.trim()).filter(Boolean)
  }
  return []
}

export function extractDoiFromText(raw: string): string | undefined {
  const match = raw.match(/\b10\.\d{4,9}\/[^\s<>)\]]+/i)?.[0]
  return match?.replace(/[.,;:)\]]+$/, '')
}

export function extractArxivFromText(raw: string): string | undefined {
  const match =
    /(?:arxiv(?:\.org\/(?:abs|pdf)\/|:)\s*|CoRR,\s*abs\/)(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)/i.exec(raw)
  return match?.[1]?.replace(/v\d+$/i, '')
}

export function parsePdfReferences(body: unknown): PdfReferenceItem[] {
  const root = recordOf(body)
  const data = recordOf(root?.data) ?? root
  const list = Array.isArray(body)
    ? body
    : Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.references)
        ? data.references
        : Array.isArray(data?.citations)
          ? data.citations
          : []

  const items: PdfReferenceItem[] = []
  list.forEach((rawItem, idx) => {
    const rec = recordOf(rawItem)
    if (rec === undefined) return
    const meta = recordOf(rec.metadata)
    const localMatch = recordOf(rec.localMatch)
    const raw = stringOf(rec.raw) ?? stringOf(rec.text) ?? stringOf(rec.title) ?? stringOf(meta?.title) ?? ''
    const explicitNum = numberOf(rec.number) ?? numberOf(rec.index) ?? numberOf(rec.ordinal)
    const leadingMatch = /^\s*(?:\[\s*(\d+)\s*\]|(\d+)\.\s+)/.exec(raw)
    const inferredNum = explicitNum ?? (leadingMatch ? Number.parseInt(leadingMatch[1] ?? leadingMatch[2] ?? '', 10) : undefined)
    const number = inferredNum !== undefined && Number.isInteger(inferredNum) && inferredNum > 0 ? inferredNum : undefined
    const id = stringOf(rec.id) ?? (number !== undefined ? `ref-${number}` : `ref-idx-${idx + 1}`)
    const display = stringOf(rec.display) ?? stringOf(rec.label) ?? (number !== undefined ? `[${number}]` : `[${idx + 1}]`)
    const title = stringOf(rec.title) ?? stringOf(meta?.title)
    const authors = stringList(rec.authors ?? meta?.authors)
    const year = stringOf(rec.year ?? meta?.year) ?? [...raw.matchAll(YEAR_RE)][0]?.[0]
    const venue = stringOf(rec.venue ?? rec.publication ?? meta?.venue)
    const doi = stringOf(rec.doi ?? meta?.doi) ?? (raw !== '' ? extractDoiFromText(raw) : undefined)
    const arxivId = stringOf(rec.arxivId ?? rec.arxiv_id ?? meta?.arxivId) ?? (raw !== '' ? extractArxivFromText(raw) : undefined)
    const url = stringOf(rec.url)
    const citationCount = numberOf(rec.citationCount ?? rec.citation_count ?? meta?.citationCount)
    const vaultPath = stringOf(rec.vaultPath ?? rec.paperPath ?? localMatch?.paperPath)
    const inVault = Boolean(rec.inVault ?? (vaultPath !== undefined && vaultPath !== ''))
    const page = numberOf(rec.page) ?? (numberOf(rec.pageIndex) !== undefined ? numberOf(rec.pageIndex)! + 1 : undefined)
    const bbox = recordOf(rec.bbox ?? rec.rect)
    const bx = numberOf(bbox?.x)
    const by = numberOf(bbox?.y)
    const bw = numberOf(bbox?.w ?? bbox?.width)
    const bh = numberOf(bbox?.h ?? bbox?.height)
    const rect = bx !== undefined && by !== undefined && bw !== undefined && bh !== undefined && bw > 0 && bh > 0
      ? { x: bx, y: by, w: bw, h: bh, space: (rec.space === 'pt' || bx > 1.5 || by > 1.5 || bw > 1.5 ? 'pt' : 'norm') as 'norm' | 'pt' }
      : undefined

    if (raw === '' && title === undefined) return
    items.push({
      id,
      ...(number === undefined ? {} : { number }),
      display,
      raw: raw || title || id,
      ...(title === undefined ? {} : { title }),
      authors,
      ...(year === undefined ? {} : { year }),
      ...(venue === undefined ? {} : { venue }),
      ...(doi === undefined ? {} : { doi }),
      ...(arxivId === undefined ? {} : { arxivId }),
      ...(url === undefined ? {} : { url }),
      ...(citationCount === undefined ? {} : { citationCount }),
      inVault,
      ...(vaultPath === undefined ? {} : { vaultPath }),
      ...(page === undefined || page < 1 ? {} : { page }),
      ...(rect === undefined ? {} : { rect }),
    })
  })
  return items
}

function normalizeVerdictStatus(raw: unknown): CitationVerdictStatus {
  const text = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (text === 'verified' || text === 'ok' || text === 'valid' || text === 'matched') return 'verified'
  if (text === 'suspect' || text === 'minor' || text === 'mismatch' || text === 'warning') return 'suspect'
  if (text === 'offline' || text === 'unavailable') return text
  return 'not_found'
}

export function parseCitationCheckResults(body: unknown): PdfCitationCheckResult[] {
  const root = recordOf(body)
  const data = recordOf(root?.data) ?? root
  const list = Array.isArray(body)
    ? body
    : Array.isArray(data?.results)
      ? data.results
      : Array.isArray(data?.entries)
        ? data.entries
        : Array.isArray(data?.items)
          ? data.items
          : []

  const results: PdfCitationCheckResult[] = []
  for (const rawItem of list) {
    const rec = recordOf(rawItem)
    if (rec === undefined) continue
    const id = stringOf(rec.id ?? rec.citationId)
    if (id === undefined) continue
    const matched = recordOf(rec.matched)
    const issues = Array.isArray(rec.issues) ? rec.issues : []
    const firstIssue = issues.map(issue => stringOf(recordOf(issue)?.message)).find(Boolean)
    results.push({
      id,
      status: normalizeVerdictStatus(rec.status),
      ...(stringOf(rec.matchedTitle ?? matched?.title) === undefined ? {} : { matchedTitle: stringOf(rec.matchedTitle ?? matched?.title) }),
      ...(stringList(rec.authors ?? matched?.authors).length === 0 ? {} : { authors: stringList(rec.authors ?? matched?.authors) }),
      ...(stringOf(rec.year ?? matched?.year) === undefined ? {} : { year: stringOf(rec.year ?? matched?.year) }),
      ...(stringOf(rec.venue ?? matched?.venue) === undefined ? {} : { venue: stringOf(rec.venue ?? matched?.venue) }),
      ...(stringOf(rec.doi ?? matched?.doi) === undefined ? {} : { doi: stringOf(rec.doi ?? matched?.doi) }),
      ...(stringOf(rec.arxivId ?? matched?.arxivId) === undefined ? {} : { arxivId: stringOf(rec.arxivId ?? matched?.arxivId) }),
      ...(numberOf(rec.citationCount ?? matched?.citationCount) === undefined ? {} : { citationCount: numberOf(rec.citationCount ?? matched?.citationCount) }),
      ...(typeof rec.inVault === 'boolean' ? { inVault: rec.inVault } : {}),
      ...(stringOf(rec.vaultPath) === undefined ? {} : { vaultPath: stringOf(rec.vaultPath) }),
      ...(stringOf(rec.message) ?? firstIssue ? { message: stringOf(rec.message) ?? firstIssue } : {}),
    })
  }
  return results
}

/**
 * Parse bracketed numeric citation groups like `[1]`, `[1, 3-5]`, `12–14`.
 */
export function citationNumbers(text: string): number[] {
  const body = text.trim().replace(/^[[［(（]|[\]］)）]$/g, '')
  if (!NUMBER_GROUP.test(body)) return []
  const result = new Set<number>()
  for (const part of body.split(',')) {
    const bounds = part
      .trim()
      .split(new RegExp(`\\s*${DASH}\\s*`))
      .map(Number)
    const first = bounds[0]
    const last = bounds[1] ?? first
    if (!first || !last || first > last || last - first > 30 || last > 9999) return []
    for (let n = first; n <= last; n += 1) result.add(n)
  }
  return [...result]
}

function foldWord(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
}

/**
 * Parse author-year citations like `(Vaswani et al., 2017; Devlin et al., 2019)` or `Vaswani et al. (2017)`.
 */
export function citationAuthors(text: string): { author: string, year: string }[] {
  const result: { author: string, year: string }[] = []
  const cleaned = text.trim().replace(/^[（([\s]+|[）)\]\s]+$/g, '')
  for (const part of cleaned.split(';')) {
    const yearMatch = [...part.matchAll(YEAR_RE)][0]
    if (!yearMatch) continue
    const before = part.slice(0, yearMatch.index).replace(/[([,\s]+$/g, '').trim()
    const author = before.match(
      /([\p{L}][\p{L}'’‐–-]*(?:\s+(?:de|van|von|der)\s+[\p{L}'’‐–-]+)?)(?:\s+et\s+al\.?|\s*(?:&|and)\s*[\p{L}][\p{L}'’‐–-]*)?$/iu,
    )?.[1] ?? before.match(/^([\p{L}][\p{L}'’‐–-]*)/u)?.[1]
    if (author) result.push({ author, year: yearMatch[0] })
  }
  return result
}

/**
 * Match in-text link text (`[12]`, `[3-5]`, `Vaswani et al., 2017`) against parsed references.
 */
export function matchCitationText(
  linkText: string,
  references: readonly PdfReferenceItem[],
): PdfReferenceItem[] {
  if (references.length === 0) return []
  const trimmed = linkText.trim()
  if (trimmed === '') return []

  const numbers = citationNumbers(trimmed)
  if (numbers.length > 0) {
    const matched: PdfReferenceItem[] = []
    const seen = new Set<string>()
    for (const num of numbers) {
      for (const ref of references) {
        if (
          ref.number === num
          || ref.display.trim() === `[${num}]`
          || ref.id === `ref-${num}`
          || ref.id === `ref${num}`
          || ref.id === String(num)
        ) {
          if (!seen.has(ref.id)) {
            seen.add(ref.id)
            matched.push(ref)
          }
        }
      }
    }
    return matched
  }

  const authorYears = citationAuthors(trimmed)
  if (authorYears.length > 0) {
    const matched: PdfReferenceItem[] = []
    const seen = new Set<string>()
    for (const { author, year } of authorYears) {
      const targetAuthor = foldWord(author)
      const baseYear = year.replace(/[a-z]$/i, '')
      for (const ref of references) {
        const rawYears = [...ref.raw.matchAll(YEAR_RE)].map(m => m[0])
        const refYearMatches =
          ref.year === year
          || ref.year === baseYear
          || rawYears.includes(year)
          || (!/[a-z]$/i.test(year) && rawYears.some(y => y.replace(/[a-z]$/i, '') === baseYear))
        if (!refYearMatches) continue
        const candidateNames = [
          ref.authors[0],
          ref.title,
          ref.raw.replace(/^\s*(?:\[\d+\]|\d+\.)\s*/, '').split(/[,.(]/)[0],
        ]
        const authorMatches = candidateNames.some(
          name => name !== undefined && foldWord(name).split(/[^\p{L}'’-]+/u).includes(targetAuthor),
        )
        if (authorMatches && !seen.has(ref.id)) {
          seen.add(ref.id)
          matched.push(ref)
        }
      }
    }
    return matched
  }

  return []
}

export interface SimpleTextRun {
  text: string
  rect: { x: number, y: number, w: number, h: number }
}

/**
 * Extract fallback bibliography entries (with exact PDF page & point rect!) from
 * PDF text runs, and enrich existing host references with PDF jump coordinates.
 */
export function extractBibliographyFromPages(
  pages: readonly { pageIndex: number, pageWidth: number, pageHeight: number, runs: readonly SimpleTextRun[] }[],
): PdfReferenceItem[] {
  const entries: PdfReferenceItem[] = []
  let active = false
  let current: {
    item: PdfReferenceItem
    leftX: number
    lineH: number
  } | null = null

  for (const page of pages) {
    // Cluster runs into reading-order lines (supporting 1-column and 2-column bibliographies).
    const valid = page.runs.filter(r => r.text.trim() !== '' && r.rect.w > 0 && r.rect.h > 0 && r.rect.h < 80)
    if (valid.length === 0) continue
    const midX = page.pageWidth * 0.5
    const hasLeft = valid.some(r => r.rect.x + r.rect.w < midX * 0.98 && r.rect.x < page.pageWidth * 0.25)
    const hasRight = valid.some(r => r.rect.x > midX * 0.96)
    const columns = hasLeft && hasRight
      ? [valid.filter(r => r.rect.x < midX * 0.96), valid.filter(r => r.rect.x >= midX * 0.96)]
      : [valid]

    for (const colRuns of columns) {
      const sorted = [...colRuns].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x)
      const lines: { x: number, y: number, w: number, h: number, text: string }[] = []
      for (const run of sorted) {
        const prev = lines[lines.length - 1]
        if (prev && Math.abs((run.rect.y + run.rect.h / 2) - (prev.y + prev.h / 2)) <= Math.max(4, prev.h * 0.45)) {
          const right = Math.max(prev.x + prev.w, run.rect.x + run.rect.w)
          const gap = run.rect.x - (prev.x + prev.w)
          prev.text += (gap > prev.h * 0.18 && !prev.text.endsWith(' ') && !run.text.startsWith(' ') ? ' ' : '') + run.text
          prev.x = Math.min(prev.x, run.rect.x)
          prev.y = Math.min(prev.y, run.rect.y)
          prev.w = right - prev.x
          prev.h = Math.max(prev.h, run.rect.h)
        } else {
          lines.push({ ...run.rect, text: run.text })
        }
      }

      for (const line of lines) {
        const text = line.text.replace(/\s+/g, ' ').trim()
        if (text === '') continue
        if (REFERENCE_HEADING_RE.test(text)) {
          active = true
          current = null
          continue
        }
        if (!active) continue
        if (/^(?:appendix|supporting\s+information|supplementary\s+materials?|acknowledg(?:e)?ments?)\b/iu.test(text)) {
          active = false
          current = null
          continue
        }
        const numMatch = /^\s*(?:\[\s*(\d+)\s*\]|(\d+)\.\s+)/.exec(text)
        const indent = current ? line.x - current.leftX : 0
        const isContinuation = current !== null && indent > current.lineH * 0.45 && indent < current.lineH * 5
        const authorStart = !isContinuation && /^[\p{Lu}][\p{L}'’‐-]+(?:,\s*[\p{Lu}]|\s+et\s+al\.|\s+\((?:19|20)\d{2})/u.test(text)
        if (numMatch || authorStart) {
          const rawNum = numMatch?.[1] ?? numMatch?.[2]
          const num = rawNum ? Number.parseInt(rawNum, 10) : undefined
          const ordinal = num ?? entries.length + 1
          const item: PdfReferenceItem = {
            id: num !== undefined ? `ref-${num}` : `pdf-ref-${entries.length + 1}`,
            ...(num === undefined ? {} : { number: num }),
            display: num !== undefined ? `[${num}]` : `[${ordinal}]`,
            raw: text,
            authors: [],
            inVault: false,
            page: page.pageIndex + 1,
            rect: { x: line.x, y: line.y, w: line.w, h: line.h, space: 'pt' },
          }
          current = { item, leftX: line.x, lineH: line.h }
          entries.push(item)
        } else if (current !== null && text.length > 2) {
          const prevRaw = current.item.raw
          const hyphenated = prevRaw.endsWith('-') || prevRaw.endsWith('\u00ad')
          current.item.raw = (hyphenated ? prevRaw.slice(0, -1) : `${prevRaw} `) + text
          if (current.item.rect && current.item.page === page.pageIndex + 1) {
            const right = Math.max(current.item.rect.x + current.item.rect.w, line.x + line.w)
            const bottom = Math.max(current.item.rect.y + current.item.rect.h, line.y + line.h)
            current.item.rect.x = Math.min(current.item.rect.x, line.x)
            current.item.rect.w = right - current.item.rect.x
            current.item.rect.h = bottom - current.item.rect.y
          }
        }
      }
    }
  }

  for (const item of entries) {
    const body = item.raw.replace(/^\s*(?:\[\s*\d+\s*\]|\d+\.\s*)/, '').trim()
    const year = [...body.matchAll(YEAR_RE)][0]?.[0]
    const doi = extractDoiFromText(body)
    const arxivId = extractArxivFromText(body)
    if (year !== undefined) item.year = year
    if (doi !== undefined) item.doi = doi
    if (arxivId !== undefined) item.arxivId = arxivId
    // Best-effort split of "Authors. Title. Venue, Year"
    const segments = body.split(/\.\s+/).map(s => s.trim()).filter(Boolean)
    if (segments.length >= 2) {
      const authorPart = segments[0] ?? ''
      item.authors = authorPart
        .split(/,\s*(?:and\s+)?|\s+and\s+/i)
        .map(s => s.trim())
        .filter(s => s.length > 1 && !/^\d+$/.test(s))
        .slice(0, 6)
      item.title = segments[1]
      if (segments.length >= 3) {
        item.venue = segments[2]?.replace(/[,.\s]*(?:19|20)\d{2}.*$/, '').trim() || undefined
      }
    } else {
      item.title = body
    }
  }

  return entries
}

/**
 * Merge host `/agentero/api/pdf/references` items with PDF-located entries so
 * host metadata (`inVault`, `vaultPath`, clean `title`/`venue`) gets exact PDF
 * jump coordinates (`page`, `rect`), and papers without host sidecars still work!
 */
export function mergeReferencesWithPdfLocations(
  hostItems: readonly PdfReferenceItem[],
  pdfItems: readonly PdfReferenceItem[],
): PdfReferenceItem[] {
  if (hostItems.length === 0) return [...pdfItems]
  if (pdfItems.length === 0) return [...hostItems]
  const byNum = new Map<number, PdfReferenceItem>()
  for (const pdfItem of pdfItems) {
    if (pdfItem.number !== undefined && !byNum.has(pdfItem.number)) {
      byNum.set(pdfItem.number, pdfItem)
    }
  }
  return hostItems.map((item, index) => {
    if (item.page !== undefined && item.rect !== undefined) return item
    const located = (item.number !== undefined ? byNum.get(item.number) : undefined)
      ?? pdfItems.find(p => p.doi !== undefined && p.doi === item.doi)
      ?? (hostItems.length === pdfItems.length ? pdfItems[index] : undefined)
    if (located === undefined) return item
    return {
      ...item,
      page: item.page ?? located.page,
      rect: item.rect ?? located.rect,
    }
  })
}

/**
 * Match a PDF GoTo destination `(pageIndex, topYInPt)` to the nearest bibliography entry on that page.
 */
export function matchDestinationToReference(
  destination: { pageIndex: number, topY: number, leftX?: number | null },
  references: readonly PdfReferenceItem[],
): PdfReferenceItem | undefined {
  const targetPage = destination.pageIndex + 1
  const onPage = references.filter(ref => ref.page === targetPage && ref.rect !== undefined)
  if (onPage.length === 0) return undefined
  let best: { ref: PdfReferenceItem, dist: number } | undefined
  for (const ref of onPage) {
    const r = ref.rect!
    if (destination.leftX != null && destination.leftX > 0) {
      if (destination.leftX < r.x - 36 || destination.leftX > r.x + r.w + 36) continue
    }
    const dist = Math.abs(r.y - destination.topY)
    if (dist <= 36 && (best === undefined || dist < best.dist)) {
      best = { ref, dist }
    }
  }
  return best?.ref
}

/**
 * Identifier suitable for `POST /agentero/api/import` (`{ text }`), or undefined.
 */
export function referenceImportIdentifier(ref: PdfReferenceItem): string | undefined {
  if (ref.doi && ref.doi.trim() !== '') return ref.doi.trim()
  if (ref.arxivId && ref.arxivId.trim() !== '') return `arXiv:${ref.arxivId.trim()}`
  if (ref.url && /^https?:\/\//i.test(ref.url.trim())) return ref.url.trim()
  return undefined
}

/**
 * Build a minimal BibTeX record when a reference has no DOI/arXiv so
 * `POST /agentero/api/import/bib` can still import it into the vault!
 */
export function referenceFallbackBibtex(ref: PdfReferenceItem): string {
  const firstAuthor = (ref.authors[0]?.split(/\s+/).pop() ?? 'ref').replace(/[^A-Za-z0-9]/g, '').toLowerCase() || 'ref'
  const year = (ref.year ?? '2025').replace(/[^0-9]/g, '') || '2025'
  const key = `${firstAuthor}${year}_${ref.id.replace(/[^A-Za-z0-9]/g, '')}`
  const title = (ref.title ?? ref.raw).replace(/[{}]/g, '')
  const author = (ref.authors.length > 0 ? ref.authors.join(' and ') : 'Unknown').replace(/[{}]/g, '')
  const lines = [
    `@misc{${key},`,
    `  title = {${title}},`,
    `  author = {${author}},`,
    `  year = {${year}},`,
  ]
  if (ref.venue) lines.push(`  howpublished = {${ref.venue.replace(/[{}]/g, '')}},`)
  if (ref.doi) lines.push(`  doi = {${ref.doi}},`)
  lines.push('}')
  return lines.join('\n')
}
