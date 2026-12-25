import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'

export type LibraryT = PropsLocale<'agentero.library'>['t']

export type Request = (url: string, init?: RequestInit) => Promise<Response>

export interface VaultInfo {
  path: string
  name: string
  scope: string
  source?: 'workspace' | 'configured' | 'none'
  workspacePath?: string
  followWorkspace?: boolean
  recentVaults: { path: string, name: string }[]
  canPick: boolean
}

export interface PdfImportFile {
  name: string
  dataBase64: string
}

export type CustomPropertyType = 'text' | 'number' | 'select' | 'checkbox' | 'url'

export const CUSTOM_PROPERTY_TYPES: readonly CustomPropertyType[] = ['text', 'number', 'select', 'checkbox', 'url']

export interface CustomPropertyDef {
  id: string
  name: string
  type: CustomPropertyType
  options?: string[]
}

export interface VenueMetrics {
  ccf?: string
  jcr?: string
  cas?: string
  impactFactor?: number
}

export type VenueMetricKey = 'ccf' | 'jcr' | 'cas' | 'if'

export const VENUE_METRIC_KEYS: readonly VenueMetricKey[] = ['ccf', 'jcr', 'cas', 'if']

export interface PaperUpdatePatch {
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

export interface TrashItem {
  id: string
  title: string
  originalPath: string
  deletedAt: string
}

export type RelationDirection = 'references' | 'cited-by'

export interface RelationItem {
  key: string
  title: string
  authors: string
  year: string
  venue: string
  doi: string
  arxivId: string
  citationCount: number | null
  inVault: boolean
  vaultPath: string
}

export interface LibraryFace {
  notifyError(message: string): void
  /** Short success feedback, shown through the same toast as errors. */
  notify(message: string): void
  loadVault(): Promise<VaultInfo>
  loadPapers(): Promise<unknown>
  thumbnail(ref: string, signal: AbortSignal): Promise<Blob | undefined>
  openCitation(uri: string): Promise<void>
  openPaper(id: string): boolean
  /** Open a vault-relative Markdown note; false when no notes opener is loaded. */
  openNote(path: string): boolean
  importId(text: string): Promise<void>
  importBib(text: string): Promise<void>
  /** Import local PDF files encoded in base64 into target vault folder. */
  importPdfs(files: PdfImportFile[], into?: string): Promise<number>
  /** Scoped bibliography / citation export through `POST /agentero/api/export`. */
  exportPapers(request: ExportRequest): Promise<ExportResult>
  discover(keyword: string): Promise<DiscoverItem[]>
  addTag(ref: string, tag: string): Promise<void>
  removeTag(ref: string, tag: string): Promise<void>
  /** Delete a paper and return its trash receipt id when available. */
  deletePaper(ref: string): Promise<string>
  download(ref: string): Promise<void>
  /** Change the reading state of a row listed at `revision`. */
  setRead(ref: string, read: boolean, revision: string): Promise<void>
  /** Update paper catalog metadata & custom frontmatter properties. */
  updatePaper(patch: PaperUpdatePatch): Promise<void>
  /** Custom property column definitions stored per vault. */
  loadProperties(): Promise<CustomPropertyDef[]>
  saveProperties(properties: CustomPropertyDef[]): Promise<CustomPropertyDef[]>
  /** Folder management under `papers/`. */
  createFolder(path: string): Promise<void>
  renameFolder(path: string, to: string): Promise<void>
  deleteFolder(path: string): Promise<void>
  /** Move one or more papers into `targetFolder` (e.g. `papers` or `papers/nlp`). */
  movePapers(refs: string[], targetFolder: string): Promise<void>
  /** Recycle bin listing, restore, and permanent purge. */
  loadTrash(): Promise<TrashItem[]>
  restoreTrash(id: string): Promise<void>
  purgeTrash(id: string): Promise<void>
  /** Citation graph scan (`references` or `cited-by`). */
  loadRelations(ref: string, direction: RelationDirection): Promise<unknown>
  /** Re-run PDF text extraction and layout analysis. */
  analyzePaper(ref: string): Promise<string | undefined>
  /** Queue text as context on this tab's session without sending a turn. */
  activeSession(): string
  addToChat(text: string, target?: string, scope?: string): Promise<void>
  copyText(text: string): Promise<void>
  /** Fetch a rendered PNG cover thumbnail for a paper's main PDF, or null if unavailable. */
  loadThumbnail?(ref: string, signal?: AbortSignal): Promise<Blob | null>
  /** Current session's workspace directory (`cwd`), if available. */
  getWorkspace?(): string
  /** Subscribe to changes in the owning session's workspace directory (`cwd`). */
  subscribeWorkspace?(listener: (cwd: string) => void): () => void
}

export interface DiscoverItem {
  id: string
  title: string
  authors: string
  year: string
}

export interface PaperTag {
  name: string
  color?: string | null
  count?: number
}

export interface PaperRow {
  key: string
  openId: string
  title: string
  authors: string
  year: string
  date: string
  status: string
  tags: PaperTag[]
  /** null means the Host could not tell the reading state. */
  isRead: boolean | null
  /** Catalog revision the row was listed at; changing its reading state requires it. */
  revision: string
  /** Vault-relative parent folder, `papers` at the library root. */
  folder: string
  venue: string
  venueMetrics?: VenueMetrics
  doi: string
  arxivId: string
  /** null when the catalog has no count. */
  citationCount: number | null
  /** null when the Host did not say. */
  hasPdf: boolean | null
  abstract: string
  /** Vault-relative default note path, empty when unknown. */
  notesPath: string
  addedAt: string
  readAt: string
  paperRevision?: string
  desktopProperties?: Record<string, unknown>
  customProperties: Record<string, unknown>
}

export interface LibraryMeta {
  folders: string[]
  allTags: PaperTag[]
}

export function errorText(body: unknown): string | undefined {
  if (body === null || typeof body !== 'object' || !('error' in body)) return undefined
  const error = body.error
  if (typeof error === 'string' && error.trim() !== '') return error
  if (error !== null && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message
  }
  return undefined
}

function recordOf(body: unknown): Record<string, unknown> | undefined {
  return body !== null && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : undefined
}

/** Some Host routes answer `{ ok, data }`; the rest answer the document itself. */
function unwrap(body: unknown): Record<string, unknown> | undefined {
  const record = recordOf(body)
  if (record === undefined) return undefined
  const data = recordOf(record.data)
  return data !== undefined && !('items' in record) && !('content' in record) && !('properties' in record) ? data : record
}

/** Attach `x-agentero-workspace` header when a session `cwd` is known. */
export function withWorkspaceHeader(init: RequestInit | undefined, cwd: string): RequestInit | undefined {
  const trimmed = cwd.trim()
  if (trimmed === '') return init
  const headers = new Headers(init?.headers)
  if (!headers.has('x-agentero-workspace')) {
    headers.set('x-agentero-workspace', encodeURIComponent(trimmed))
  }
  return { ...init, headers }
}

/** Display name for the workspace/vault badge in the library toolbar. */
export function vaultDisplayName(vault: VaultInfo | null, workspaceCwd = ''): string {
  if (vault !== null && vault.name.trim() !== '') return vault.name.trim()
  const raw = (vault?.path || workspaceCwd).trim().replace(/\\/g, '/').replace(/\/+$/, '')
  if (raw === '') return ''
  const idx = raw.lastIndexOf('/')
  return idx >= 0 ? raw.slice(idx + 1) : raw
}

// ---------------------------------------------------------------------------
// Venue Metrics (CCF / JCR / CAS / Impact Factor)

interface BuiltinVenueEntry {
  patterns: RegExp[]
  metrics: VenueMetrics
}

const BUILTIN_VENUE_METRICS: readonly BuiltinVenueEntry[] = [
  // Top AI / ML / CV / NLP / Data Mining Conferences
  { patterns: [/\b(neurips|nips|neural information processing systems)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(icml|international conference on machine learning)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(iclr|international conference on learning representations)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(cvpr|computer vision and pattern recognition)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(iccv|international conference on computer vision)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(eccv|european conference on computer vision)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(acl|annual meeting of the association for computational linguistics)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(emnlp|empirical methods in natural language processing)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(naacl|north american chapter of the association for computational linguistics)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(coling|international conference on computational linguistics)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(aaai|aaai conference on artificial intelligence)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(ijcai|international joint conference on artificial intelligence)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(kdd|sigkdd|knowledge discovery and data mining)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(sigir|research and development in information retrieval)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(www|the web conference|world wide web conference)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(wsdm|web search and data mining)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(cikm|conference on information and knowledge management)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(icassp|acoustics, speech and signal processing)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(interspeech)\b/i], metrics: { ccf: 'C' } },
  // Systems / DB / SE / Security / HCI
  { patterns: [/\b(osdi|operating systems design and implementation)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(sosp|symposium on operating systems principles)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(nsdi|networked systems design and implementation)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(sigcomm)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(sigmod|management of data)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(vldb|pvldb)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(icde|international conference on data engineering)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(pldi|programming language design and implementation)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(popl|principles of programming languages)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(icse|international conference on software engineering)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(fse|esec\/fse|foundations of software engineering)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(ase|automated software engineering)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(ccs|computer and communications security)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(usenix security)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(chi|human factors in computing systems)\b/i], metrics: { ccf: 'A' } },
  // Top CS & Multidisciplinary / Science Journals
  { patterns: [/\b(tpami|pattern analysis and machine intelligence)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '1区', impactFactor: 20.8 } },
  { patterns: [/\b(ijcv|international journal of computer vision)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '1区', impactFactor: 11.6 } },
  { patterns: [/\b(jmlr|journal of machine learning research)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '1区', impactFactor: 6.0 } },
  { patterns: [/\b(tacl|transactions of the association for computational linguistics)\b/i], metrics: { ccf: 'B', jcr: 'Q1', cas: '2区', impactFactor: 9.8 } },
  { patterns: [/\b(tkde|knowledge and data engineering)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '2区', impactFactor: 8.9 } },
  { patterns: [/\bnature catalysis\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 42.8 } },
  { patterns: [/\bnature machine intelligence\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 18.8 } },
  { patterns: [/\bnature chemistry\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 19.2 } },
  { patterns: [/\bnature materials\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 37.2 } },
  { patterns: [/\bnature energy\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 49.7 } },
  { patterns: [/\bnature communications\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 14.7 } },
  { patterns: [/^nature$/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 50.5 } },
  { patterns: [/\bscience advances\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 11.7 } },
  { patterns: [/^science$/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 44.7 } },
  { patterns: [/^cell$/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 45.5 } },
  { patterns: [/\b(jacs|journal of the american chemical society)\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 14.4 } },
  { patterns: [/\b(angewandte chemie)\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 16.1 } },
  { patterns: [/\b(acs catalysis)\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 11.3 } },
  { patterns: [/\b(advanced materials)\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 27.4 } },
  { patterns: [/\b(pnas|proceedings of the national academy of sciences)\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 9.4 } },
]

/** Infer standard academic venue tier metrics when a known venue string is recognized. */
export function inferVenueMetrics(venue: string): VenueMetrics | undefined {
  const cleaned = venue.trim().replace(/\s*\(?\b(19|20)\d{2}\b\)?\s*$/g, '').trim()
  if (cleaned === '') return undefined
  for (const entry of BUILTIN_VENUE_METRICS) {
    if (entry.patterns.some(pattern => pattern.test(cleaned))) {
      return { ...entry.metrics }
    }
  }
  return undefined
}

function normalizeCcf(raw: string): string {
  const m = /([ABC])\b/i.exec(raw.trim())
  return m ? m[1].toUpperCase() : raw.trim()
}

function normalizeJcr(raw: string): string {
  const m = /Q?([1-4])\b/i.exec(raw.trim())
  return m ? `Q${m[1]}` : raw.trim()
}

function normalizeCas(raw: string): string {
  const trimmed = raw.trim().replace(/^中科院\s*/u, '').replace(/^CAS\s*/i, '')
  const m = /^Q?([1-4])(?:区)?$/i.exec(trimmed)
  return m ? `${m[1]}区` : trimmed
}

function venueMetricsFromRecord(record: Record<string, unknown>, venue: string): VenueMetrics | undefined {
  const inferred = inferVenueMetrics(venue)
  const nested = recordOf(record.venueMetrics) ?? recordOf(record.venue_metrics)
  const ccfRaw = text(nested ?? {}, 'ccf') || text(record, 'ccf')
  const jcrRaw = text(nested ?? {}, 'jcr') || text(record, 'jcr')
  const casRaw = text(nested ?? {}, 'cas') || text(record, 'cas')
  const ifRaw = nested?.impactFactor ?? nested?.impact_factor ?? nested?.if ?? record.impactFactor ?? record.impact_factor
  const ifNum = typeof ifRaw === 'number' && Number.isFinite(ifRaw) && ifRaw > 0
    ? Number(ifRaw.toFixed(1))
    : typeof ifRaw === 'string' && /^\d+(\.\d+)?$/.test(ifRaw.trim()) && Number(ifRaw) > 0
      ? Number(Number(ifRaw).toFixed(1))
      : undefined

  const merged: VenueMetrics = {
    ...inferred,
    ...(ccfRaw !== '' ? { ccf: normalizeCcf(ccfRaw) } : {}),
    ...(jcrRaw !== '' ? { jcr: normalizeJcr(jcrRaw) } : {}),
    ...(casRaw !== '' ? { cas: normalizeCas(casRaw) } : {}),
    ...(ifNum !== undefined ? { impactFactor: ifNum } : {}),
  }
  if (!merged.ccf && !merged.jcr && !merged.cas && merged.impactFactor === undefined) return undefined
  return merged
}

export interface VenueMetricPrefs {
  order: VenueMetricKey[]
  hidden: VenueMetricKey[]
}

export const DEFAULT_VENUE_METRIC_PREFS: VenueMetricPrefs = {
  order: ['ccf', 'jcr', 'cas', 'if'],
  hidden: [],
}

export interface VenueBadge {
  key: VenueMetricKey
  label: string
  tier: 'top' | 'mid' | 'base'
}

export function formatVenueBadges(
  metrics: VenueMetrics | undefined,
  prefs: VenueMetricPrefs = DEFAULT_VENUE_METRIC_PREFS,
  formatCas: (tier: string) => string = tier => `中科院 ${tier}`,
): VenueBadge[] {
  if (metrics === undefined) return []
  const hidden = new Set(prefs.hidden)
  const order = prefs.order.length > 0 ? prefs.order : VENUE_METRIC_KEYS
  const badges: VenueBadge[] = []
  for (const key of order) {
    if (hidden.has(key)) continue
    if (key === 'ccf' && metrics.ccf) {
      const tier = metrics.ccf === 'A' ? 'top' : metrics.ccf === 'B' ? 'mid' : 'base'
      badges.push({ key, label: `CCF-${metrics.ccf}`, tier })
    } else if (key === 'jcr' && metrics.jcr) {
      const tier = metrics.jcr === 'Q1' ? 'top' : metrics.jcr === 'Q2' ? 'mid' : 'base'
      badges.push({ key, label: `JCR ${metrics.jcr}`, tier })
    } else if (key === 'cas' && metrics.cas) {
      const tier = metrics.cas.startsWith('1') ? 'top' : metrics.cas.startsWith('2') ? 'mid' : 'base'
      badges.push({ key, label: formatCas(metrics.cas), tier })
    } else if (key === 'if' && metrics.impactFactor !== undefined && metrics.impactFactor > 0) {
      badges.push({ key, label: `IF ${metrics.impactFactor}`, tier: metrics.impactFactor >= 15 ? 'top' : metrics.impactFactor >= 6 ? 'mid' : 'base' })
    }
  }
  return badges
}

// ---------------------------------------------------------------------------
// Paper List Parsing

function paperItems(body: unknown): unknown[] | undefined {
  const items = unwrap(body)?.items
  return Array.isArray(items) ? items : undefined
}

function text(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return ''
}

function authorsText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (!Array.isArray(value)) return ''
  const names: string[] = []
  for (const item of value) {
    if (typeof item === 'string' && item.trim() !== '') names.push(item.trim())
    else {
      const record = recordOf(item)
      const name = record === undefined ? '' : text(record, 'name', 'literal') || [text(record, 'given'), text(record, 'family')].filter(Boolean).join(' ')
      if (name !== '') names.push(name)
    }
  }
  return names.join(', ')
}

/** Parse comma-, semicolon-, or newline-separated author input into clean strings. */
export function parseAuthorsInput(raw: string): string[] {
  return raw
    .split(/[\r\n,;，；]+/)
    .map(name => name.trim())
    .filter(name => name !== '')
}

function tagFrom(value: unknown): PaperTag | undefined {
  if (typeof value === 'string') {
    const name = value.trim()
    return name === '' ? undefined : { name }
  }
  const record = recordOf(value)
  if (record === undefined || typeof record.name !== 'string') return undefined
  const name = record.name.trim()
  if (name === '') return undefined
  const tag: PaperTag = { name }
  if (typeof record.color === 'string' && record.color.trim() !== '') tag.color = record.color.trim()
  if (typeof record.count === 'number' && Number.isFinite(record.count)) tag.count = record.count
  return tag
}

function tagsFrom(value: unknown): PaperTag[] {
  if (typeof value === 'string') {
    return value.split(',').map(name => name.trim()).filter(name => name !== '').map(name => ({ name }))
  }
  if (!Array.isArray(value)) return []
  const tags: PaperTag[] = []
  const seen = new Set<string>()
  for (const item of value) {
    const tag = tagFrom(item)
    if (tag === undefined || seen.has(tag.name.toLowerCase())) continue
    seen.add(tag.name.toLowerCase())
    tags.push(tag)
  }
  return tags
}

/** Vault-relative path without leading/trailing slashes and with forward slashes. */
export function normalizeFolder(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^\.?\/+|\/+$/g, '')
}

/** Parent folder of a paper path; rows that are bare ids live at the root. */
export function folderOf(path: string): string {
  const normalized = normalizeFolder(path)
  const slash = normalized.lastIndexOf('/')
  return slash <= 0 ? 'papers' : normalized.slice(0, slash)
}

function readState(record: Record<string, unknown>): boolean | null {
  if (record.state === 'read') return true
  if (record.state === 'unread') return false
  for (const key of ['read', 'isRead', 'is_read']) {
    if (typeof record[key] === 'boolean') return record[key] as boolean
  }
  return null
}

function countOf(record: Record<string, unknown>): number | null {
  for (const key of ['citationCount', 'citation_count', 'citations']) {
    const value = record[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value)
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value.trim())
  }
  return null
}

function hasPdfOf(record: Record<string, unknown>): boolean | null {
  for (const key of ['hasPdf', 'has_pdf']) {
    if (typeof record[key] === 'boolean') return record[key] as boolean
  }
  if (typeof record.pdfPath === 'string') return record.pdfPath.trim() !== ''
  if (record.pdfPath === null) return false
  return null
}

function yearOf(record: Record<string, unknown>): string {
  const year = text(record, 'year')
  if (year !== '') return year
  const date = text(record, 'date', 'published', 'publicationDate')
  const match = /^(\d{4})/.exec(date)
  return match === null ? '' : match[1]
}

function customPropsOf(record: Record<string, unknown>): Record<string, unknown> {
  const raw = recordOf(record.customProperties) ?? recordOf(record.custom_props) ?? recordOf(record.custom_properties)
  return raw ? { ...raw } : {}
}

function toRow(item: unknown, index: number): PaperRow | undefined {
  const record = recordOf(item)
  if (record === undefined) return undefined
  const path = typeof record.path === 'string' ? normalizeFolder(record.path) : ''
  const id = typeof record.id === 'string' ? record.id : ''
  const openId = path !== '' ? path : id
  const folder = text(record, 'folder')
  const venue = text(record, 'venue', 'publication', 'journal', 'container_title', 'containerTitle')
  const date = text(record, 'date', 'published', 'publicationDate') || yearOf(record)
  const venueMetrics = venueMetricsFromRecord(record, venue)
  return {
    key: openId !== '' ? `${openId}:${index}` : String(index),
    openId,
    title: typeof record.title === 'string' ? record.title : '',
    authors: authorsText(record.authors),
    year: yearOf(record),
    date,
    status: text(record, 'status', 'publicationStatus', 'publication_status'),
    tags: tagsFrom(record.tags),
    isRead: readState(record),
    revision: typeof record.revision === 'string' ? record.revision : '',
    folder: folder !== '' ? normalizeFolder(folder) : path !== '' ? folderOf(path) : 'papers',
    venue,
    ...(venueMetrics !== undefined ? { venueMetrics } : {}),
    doi: text(record, 'doi', 'DOI'),
    arxivId: text(record, 'arxivId', 'arxiv_id', 'arxiv'),
    citationCount: countOf(record),
    hasPdf: hasPdfOf(record),
    abstract: text(record, 'abstract'),
    notesPath: typeof record.notesPath === 'string' ? normalizeFolder(record.notesPath) : '',
    addedAt: text(record, 'addedAt', 'added_at', 'createdAt'),
    readAt: text(record, 'readAt', 'read_at', 'updatedAt', 'updated_at'),
    ...(typeof record.paperRevision === 'string' ? { paperRevision: record.paperRevision } : {}),
    desktopProperties: recordOf(record.desktopProperties) ?? {},
    customProperties: customPropsOf(record),
  }
}

export function papersFrom(body: unknown): PaperRow[] {
  const items = paperItems(body)
  if (items === undefined) throw new Error('invalid papers response')
  const rows: PaperRow[] = []
  for (let index = 0; index < items.length; index += 1) {
    const row = toRow(items[index], index)
    if (row !== undefined) rows.push(row)
  }
  return rows
}

/** Optional `folders` and `allTags` next to `items`; older Hosts omit both. */
export function libraryMetaFrom(body: unknown): LibraryMeta {
  const record = unwrap(body)
  const folders = Array.isArray(record?.folders)
    ? record.folders.filter((value): value is string => typeof value === 'string' && value.trim() !== '').map(normalizeFolder)
    : []
  return { folders, allTags: tagsFrom(record?.allTags) }
}

export function shown(message: string, t: LibraryT): string {
  if (message === 'vault is not configured') return t('vaultMissing')
  if (message === 'invalid vault') return t('invalidVault')
  if (message === 'directory picker unavailable') return t('pickerUnavailable')
  if (message === 'invalid papers response') return t('invalid')
  if (message === '') return t('actionFailed')
  return message
}

export async function readJson(response: Response): Promise<unknown> {
  const body = await response.text()
  if (body.trim() === '') return undefined
  try {
    return JSON.parse(body) as unknown
  } catch {
    return undefined
  }
}

/** POST/PUT JSON; HTTP failures and `{ ok: false, error }` envelopes both reject. */
export async function sendJson(method: 'POST' | 'PUT', url: string, body: unknown, request: Request = fetch): Promise<unknown> {
  const response = await request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  })
  const parsed = await readJson(response)
  if (!response.ok) throw new Error(errorText(parsed) ?? '')
  const record = recordOf(parsed)
  if (record?.ok === false) throw new Error(errorText(parsed) ?? '')
  return parsed
}

/** POST JSON; HTTP failures and `{ ok: false, error }` envelopes both reject. */
export async function postJson(url: string, body: unknown, request: Request = fetch): Promise<unknown> {
  return sendJson('POST', url, body, request)
}

/** GET JSON; HTTP failures and `{ ok: false, error }` envelopes both reject. */
export async function getJson(url: string, request: Request = fetch): Promise<unknown> {
  const response = await request(url, { cache: 'no-store' })
  const parsed = await readJson(response)
  if (!response.ok) throw new Error(errorText(parsed) ?? '')
  const record = recordOf(parsed)
  if (record?.ok === false) throw new Error(errorText(parsed) ?? '')
  return parsed
}

/** Candidates from `paper discover`: each item has an `identifier`, such as an arXiv id. */
export function discoverItems(body: unknown): DiscoverItem[] {
  const items = unwrap(body)?.items
  if (!Array.isArray(items)) return []
  const rows: DiscoverItem[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const record = recordOf(item)
    if (record === undefined) continue
    const id = text(record, 'identifier', 'arxivId', 'id')
    if (id === '' || seen.has(id)) continue
    seen.add(id)
    const title = text(record, 'title') || id
    rows.push({ id, title, authors: authorsText(record.authors), year: yearOf(record) })
  }
  return rows
}

/** BibTeX from `paper export`, which keeps the document in `content`. */
export function bibText(body: unknown): string {
  const content = unwrap(body)?.content
  return typeof content === 'string' ? content : ''
}

// ---------------------------------------------------------------------------
// Local PDF & BibTeX Drag-and-Drop / Base64 Encoding

/** Safe chunked base64 encoder for arbitrary PDF binary sizes without stack overflow. */
export function encodeBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return ''
  const chunkSize = 0x8000
  const chunks: string[] = []
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length))
    chunks.push(String.fromCharCode(...slice))
  }
  return btoa(chunks.join(''))
}

export function isPdfFileName(name: string, mime = ''): boolean {
  return /\.pdf$/i.test(name.trim()) || mime.toLowerCase() === 'application/pdf'
}

export function isBibFileName(name: string): boolean {
  return /\.(bib|bibtex)$/i.test(name.trim())
}

// ---------------------------------------------------------------------------
// Custom Properties Schema & Helpers

export function customPropertiesFrom(body: unknown): CustomPropertyDef[] {
  const record = unwrap(body)
  const rawList = Array.isArray(record?.properties) ? record.properties : Array.isArray(body) ? body : []
  const out: CustomPropertyDef[] = []
  const seen = new Set<string>()
  for (const entry of rawList) {
    const item = recordOf(entry)
    if (item === undefined) continue
    const id = text(item, 'id')
    const name = text(item, 'name')
    if (id === '' || name === '' || seen.has(id)) continue
    seen.add(id)
    const rawType = text(item, 'type')
    const type: CustomPropertyType = (CUSTOM_PROPERTY_TYPES as readonly string[]).includes(rawType)
      ? rawType as CustomPropertyType
      : 'text'
    const options = Array.isArray(item.options)
      ? item.options.filter((opt): opt is string => typeof opt === 'string' && opt.trim() !== '').map(opt => opt.trim())
      : undefined
    out.push(options !== undefined && options.length > 0 ? { id, name, type, options } : { id, name, type })
  }
  return out
}

export function parseOptionsInput(raw: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of raw.split(/[\r\n,，]+/)) {
    const trimmed = part.trim()
    if (trimmed === '' || seen.has(trimmed.toLowerCase())) continue
    seen.add(trimmed.toLowerCase())
    out.push(trimmed)
  }
  return out
}

export function createPropertyId(name: string, existingIds: Iterable<string> = []): string {
  const used = new Set(existingIds)
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'prop'
  if (!used.has(slug)) return slug
  let suffix = 2
  while (used.has(`${slug}_${suffix}`)) suffix += 1
  return `${slug}_${suffix}`
}

export function formatCustomPropertyValue(prop: CustomPropertyDef, value: unknown): string {
  if (value === undefined || value === null) return ''
  if (prop.type === 'checkbox') {
    if (value === true || value === 'true' || value === 1) return '1'
    if (value === false || value === 'false' || value === 0) return '0'
    return ''
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return ''
}

// ---------------------------------------------------------------------------
// Filtering & Folders

export type ReadFilter = 'all' | 'unread' | 'read'

export interface LibraryFilter {
  query: string
  read: ReadFilter
  /** null shows every folder. */
  folder: string | null
  /** Include subfolders of `folder`. */
  recursive: boolean
  /** Every listed tag must be on the paper (ASCII case-insensitive). */
  tags: string[]
}

export const EMPTY_FILTER: LibraryFilter = { query: '', read: 'all', folder: null, recursive: true, tags: [] }

export function filterActive(filter: LibraryFilter): boolean {
  return filter.query.trim() !== '' || filter.read !== 'all' || filter.folder !== null || filter.tags.length !== 0
}

export function inFolder(paper: PaperRow, folder: string | null, recursive = true): boolean {
  if (folder === null) return true
  const scope = normalizeFolder(folder).toLowerCase()
  const own = paper.folder.toLowerCase()
  if (own === scope) return true
  return recursive && own.startsWith(`${scope}/`)
}

/**
 * Compose reading-state, folder, tag, and text filters. Unknown reading states
 * never count as unread or read.
 */
export function filterPapers(papers: PaperRow[], filter: Partial<LibraryFilter>): PaperRow[] {
  const { query = '', read = 'all', folder = null, recursive = true, tags = [] } = filter
  const needle = query.trim().toLowerCase()
  const wanted = tags.map(tag => tag.toLowerCase())
  return papers.filter((paper) => {
    if (read === 'unread' && paper.isRead !== false) return false
    if (read === 'read' && paper.isRead !== true) return false
    if (!inFolder(paper, folder, recursive)) return false
    if (wanted.length !== 0) {
      const own = new Set(paper.tags.map(tag => tag.name.toLowerCase()))
      if (!wanted.every(tag => own.has(tag))) return false
    }
    if (needle === '') return true
    return paper.title.toLowerCase().includes(needle)
      || paper.authors.toLowerCase().includes(needle)
      || paper.venue.toLowerCase().includes(needle)
      || paper.doi.toLowerCase().includes(needle)
      || paper.arxivId.toLowerCase().includes(needle)
      || paper.tags.some(tag => tag.name.toLowerCase().includes(needle))
  })
}

export interface LibraryFolder {
  path: string
  name: string
  depth: number
  /** Papers in this folder and its subfolders. */
  count: number
}

/**
 * Every folder below `papers/` that holds papers, plus the Host's folder list
 * (which can name empty folders). Ancestors are included so the tree has no holes.
 */
export function libraryFolders(papers: PaperRow[], extra: string[] = []): LibraryFolder[] {
  const counts = new Map<string, { path: string, count: number }>()
  const touch = (path: string, add: number): void => {
    const key = path.toLowerCase()
    const current = counts.get(key)
    if (current === undefined) counts.set(key, { path, count: add })
    else current.count += add
  }
  const ancestors = (folder: string): string[] => {
    const segments = normalizeFolder(folder).split('/').filter(Boolean)
    const out: string[] = []
    for (let index = 2; index <= segments.length; index += 1) out.push(segments.slice(0, index).join('/'))
    return out
  }
  for (const folder of extra) for (const path of ancestors(folder)) touch(path, 0)
  for (const paper of papers) for (const path of ancestors(paper.folder)) touch(path, 1)
  return [...counts.values()]
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }))
    .map(({ path, count }) => {
      const segments = path.split('/')
      return { path, name: segments[segments.length - 1], depth: segments.length - 2, count }
    })
}

/** Breadcrumb segments below the library root, e.g. `papers/a/b` → a, a/b. */
export function folderCrumbs(folder: string | null): { name: string, path: string }[] {
  if (folder === null) return []
  const segments = normalizeFolder(folder).split('/').filter(Boolean)
  return segments.slice(1).map((name, index) => ({ name, path: segments.slice(0, index + 2).join('/') }))
}

export function isValidFolderName(name: string): boolean {
  const trimmed = name.trim()
  if (trimmed === '' || trimmed === '.' || trimmed === '..') return false
  if (/[\\/\0]/.test(trimmed) || trimmed.includes('..')) return false
  return true
}

export function buildChildFolderPath(parentFolder: string | null, name: string): string {
  const base = parentFolder === null || normalizeFolder(parentFolder) === '' ? 'papers' : normalizeFolder(parentFolder)
  const safeBase = base.startsWith('papers') ? base : `papers/${base}`
  return `${safeBase}/${name.trim()}`
}

export function buildRenamedFolderPath(currentPath: string, newName: string): string {
  const normalized = normalizeFolder(currentPath)
  const slash = normalized.lastIndexOf('/')
  const parent = slash <= 0 ? 'papers' : normalized.slice(0, slash)
  return `${parent}/${newName.trim()}`
}

/** True when `paper` sits directly inside `currentFolder` (`null` means `papers` root). */
export function paperIsInFolder(paper: PaperRow, currentFolder: string | null): boolean {
  const scope = currentFolder === null || normalizeFolder(currentFolder) === ''
    ? 'papers'
    : normalizeFolder(currentFolder)
  return paper.folder.toLowerCase() === scope.toLowerCase()
}

/** Up to `limit` papers with PDFs under `folderPath` (recursive), newest added first, for folder card previews. */
export function folderPreviewPapers(
  papers: readonly PaperRow[],
  folderPath: string,
  limit = 3,
): PaperRow[] {
  const scope = normalizeFolder(folderPath).toLowerCase()
  const prefix = `${scope}/`
  const matches: PaperRow[] = []
  for (const paper of papers) {
    if (paper.openId === '' || paper.hasPdf === false) continue
    const own = paper.folder.toLowerCase()
    if (own === scope || own.startsWith(prefix)) matches.push(paper)
  }
  matches.sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''))
  return matches.slice(0, limit)
}

/** Direct child folders of `currentFolder` (`null` means direct children of `papers`). */
export function directChildFolders(folders: readonly LibraryFolder[], currentFolder: string | null): LibraryFolder[] {
  const parent = currentFolder === null ? 'papers' : normalizeFolder(currentFolder)
  const prefix = `${parent.toLowerCase()}/`
  return folders.filter((folder) => {
    const lower = folder.path.toLowerCase()
    if (!lower.startsWith(prefix)) return false
    const rest = lower.slice(prefix.length)
    return rest !== '' && !rest.includes('/')
  })
}

/**
 * Tags known to the vault: the Host's `allTags` (with colors) merged with tags
 * seen on rows, each with how many listed papers carry it.
 */
export function vaultTags(papers: PaperRow[], allTags: PaperTag[] = []): PaperTag[] {
  const byName = new Map<string, PaperTag>()
  for (const tag of allTags) byName.set(tag.name.toLowerCase(), { ...tag, count: 0 })
  for (const paper of papers) {
    for (const tag of paper.tags) {
      const key = tag.name.toLowerCase()
      const current = byName.get(key)
      if (current === undefined) byName.set(key, { ...tag, count: 1 })
      else {
        current.count = (current.count ?? 0) + 1
        if ((current.color === undefined || current.color === null) && tag.color) current.color = tag.color
      }
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

// ---------------------------------------------------------------------------
// Trash & Undo Helpers

export function extractTrashId(body: unknown): string {
  const unwrapped = unwrap(body)
  if (unwrapped === undefined) return ''
  const direct = text(unwrapped, 'id', 'trashId', 'trash_id')
  if (direct !== '') return direct
  const nested = recordOf(unwrapped.receipt) ?? recordOf(unwrapped.item) ?? recordOf(unwrapped.trash)
  return nested ? text(nested, 'id', 'trashId', 'trash_id') : ''
}

export function trashItemsFrom(body: unknown): TrashItem[] {
  const unwrapped = unwrap(body)
  const list = Array.isArray(unwrapped?.items) ? unwrapped.items : Array.isArray(body) ? body : []
  const out: TrashItem[] = []
  for (const entry of list) {
    const item = recordOf(entry)
    if (item === undefined) continue
    const id = text(item, 'id', 'trashId', 'trash_id')
    if (id === '') continue
    const originalPath = normalizeFolder(text(item, 'originalPath', 'original_path', 'path', 'from'))
    const fallbackTitle = originalPath.split('/').pop() ?? id
    const title = text(item, 'title', 'name', 'label') || fallbackTitle
    const deletedAt = text(item, 'deletedAt', 'deleted_at', 'trashedAt', 'trashed_at', 'createdAt')
    out.push({ id, title, originalPath, deletedAt })
  }
  return out
}

// ---------------------------------------------------------------------------
// Citation Relations (`references` / `cited-by`)

function normalizeDoi(doi: string): string {
  return doi.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '')
}

function normalizeArxiv(arxiv: string): string {
  return arxiv.trim().toLowerCase().replace(/^arxiv:/, '').replace(/v\d+$/, '')
}

export function relationItemsFrom(body: unknown, vaultPapers: readonly PaperRow[] = []): RelationItem[] {
  const unwrapped = unwrap(body)
  const list = Array.isArray(unwrapped?.items) ? unwrapped.items : Array.isArray(body) ? body : []
  const byPath = new Map<string, string>()
  const byDoi = new Map<string, string>()
  const byArxiv = new Map<string, string>()
  const byTitle = new Map<string, string>()
  for (const paper of vaultPapers) {
    if (paper.openId !== '') byPath.set(paper.openId.toLowerCase(), paper.openId)
    if (paper.doi !== '') byDoi.set(normalizeDoi(paper.doi), paper.openId)
    if (paper.arxivId !== '') byArxiv.set(normalizeArxiv(paper.arxivId), paper.openId)
    if (paper.title.trim() !== '') byTitle.set(paper.title.trim().toLowerCase(), paper.openId)
  }

  const out: RelationItem[] = []
  for (let index = 0; index < list.length; index += 1) {
    const item = recordOf(list[index])
    if (item === undefined) continue
    const title = text(item, 'title')
    const doi = text(item, 'doi', 'DOI')
    const arxivId = text(item, 'arxivId', 'arxiv_id', 'arxiv')
    const rawVaultPath = normalizeFolder(text(item, 'vaultPath', 'vault_path', 'path'))
    const matchedPath = (rawVaultPath !== '' ? byPath.get(rawVaultPath.toLowerCase()) ?? rawVaultPath : undefined)
      ?? (doi !== '' ? byDoi.get(normalizeDoi(doi)) : undefined)
      ?? (arxivId !== '' ? byArxiv.get(normalizeArxiv(arxivId)) : undefined)
      ?? (title !== '' ? byTitle.get(title.toLowerCase()) : undefined)
      ?? ''
    const inVault = item.inVault === true || item.in_vault === true || matchedPath !== ''
    const key = matchedPath || doi || arxivId || `${title}:${index}`
    if (title === '' && doi === '' && arxivId === '' && matchedPath === '') continue
    out.push({
      key: `${key}:${index}`,
      title: title || doi || arxivId || matchedPath,
      authors: authorsText(item.authors),
      year: yearOf(item),
      venue: text(item, 'venue', 'publication', 'journal', 'containerTitle'),
      doi,
      arxivId,
      citationCount: countOf(item),
      inVault,
      vaultPath: matchedPath || rawVaultPath,
    })
  }
  return out
}

/** Best identifier to pass to `importId` for an external relation candidate. */
export function relationImportId(item: RelationItem): string {
  if (item.arxivId !== '') return item.arxivId
  if (item.doi !== '') return item.doi
  return ''
}

// ---------------------------------------------------------------------------
// Reading Heatmap Aggregation

export interface HeatmapDay {
  date: string
  added: number
  read: number
  total: number
  level: 0 | 1 | 2 | 3 | 4
}

export interface ReadingHeatmapData {
  /** Columns of 7 days (Sunday..Saturday), oldest week first. */
  weeks: HeatmapDay[][]
  totalPapers: number
  readPapers: number
  activeDays: number
  recentAdded: number
  recentRead: number
}

function toIsoDateKey(raw: string): string | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const prefix = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed)
  if (prefix !== null) return prefix[1]
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) return null
  const y = parsed.getFullYear()
  const m = String(parsed.getMonth() + 1).padStart(2, '0')
  const d = String(parsed.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function buildReadingHeatmap(
  papers: readonly PaperRow[],
  weeksCount = 12,
  now: Date = new Date(),
): ReadingHeatmapData {
  const safeWeeks = Math.max(4, Math.min(52, Math.trunc(weeksCount)))
  const addedByDay = new Map<string, number>()
  const readByDay = new Map<string, number>()
  let readPapers = 0

  for (const paper of papers) {
    if (paper.isRead === true) readPapers += 1
    const addedKey = toIsoDateKey(paper.addedAt)
    if (addedKey !== null) {
      addedByDay.set(addedKey, (addedByDay.get(addedKey) ?? 0) + 1)
    }
    if (paper.isRead === true) {
      const readKey = toIsoDateKey(paper.readAt) ?? addedKey
      if (readKey !== null) {
        readByDay.set(readKey, (readByDay.get(readKey) ?? 0) + 1)
      }
    }
  }

  // Align end of grid to the Saturday of `now`'s week so every column has 7 days.
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const endDayOfWeek = end.getDay() // 0 = Sun .. 6 = Sat
  const gridEnd = new Date(end)
  gridEnd.setDate(end.getDate() + (6 - endDayOfWeek))

  const totalDays = safeWeeks * 7
  const gridStart = new Date(gridEnd)
  gridStart.setDate(gridEnd.getDate() - (totalDays - 1))

  const rawDays: Omit<HeatmapDay, 'level'>[] = []
  let maxTotal = 0
  let activeDays = 0
  let recentAdded = 0
  let recentRead = 0
  const todayKey = formatLocalDateKey(end)

  for (let i = 0; i < totalDays; i += 1) {
    const cur = new Date(gridStart)
    cur.setDate(gridStart.getDate() + i)
    const key = formatLocalDateKey(cur)
    const isFuture = key > todayKey
    const added = isFuture ? 0 : (addedByDay.get(key) ?? 0)
    const read = isFuture ? 0 : (readByDay.get(key) ?? 0)
    const total = added + read
    if (total > 0) activeDays += 1
    if (total > maxTotal) maxTotal = total
    recentAdded += added
    recentRead += read
    rawDays.push({ date: key, added, read, total })
  }

  const levelOf = (total: number): 0 | 1 | 2 | 3 | 4 => {
    if (total <= 0 || maxTotal <= 0) return 0
    if (maxTotal <= 1) return 2
    const ratio = total / maxTotal
    if (ratio <= 0.25) return 1
    if (ratio <= 0.5) return 2
    if (ratio <= 0.75) return 3
    return 4
  }

  const weeks: HeatmapDay[][] = []
  for (let w = 0; w < safeWeeks; w += 1) {
    const slice = rawDays.slice(w * 7, (w + 1) * 7).map(day => ({
      ...day,
      level: levelOf(day.total),
    }))
    weeks.push(slice)
  }

  return {
    weeks,
    totalPapers: papers.length,
    readPapers,
    activeDays,
    recentAdded,
    recentRead,
  }
}

// ---------------------------------------------------------------------------
// Export

export type ExportFormat = 'bibtex' | 'biblatex' | 'ris' | 'csl-json' | 'text'
export type CitationStyle = 'apa' | 'mla' | 'ieee' | 'gbt7714' | 'chicago'
export type QuickCopyFormat = 'bibtex' | CitationStyle

export const EXPORT_FORMATS: readonly ExportFormat[] = ['bibtex', 'biblatex', 'ris', 'csl-json', 'text']
export const CITATION_STYLES: readonly CitationStyle[] = ['apa', 'mla', 'ieee', 'gbt7714', 'chicago']
export const QUICK_COPY_FORMATS: readonly QuickCopyFormat[] = ['bibtex', ...CITATION_STYLES]

export type ExportScope =
  | { kind: 'all' }
  | { kind: 'folder', path: string, recursive: boolean }
  | { kind: 'paths', paths: string[] }

export interface ExportRequest {
  format: ExportFormat
  style?: CitationStyle
  scope: ExportScope
}

export interface ExportIssue {
  path: string
  title: string
  code: string
  message: string
  fields: string[]
}

export interface ExportResult {
  backend?: 'cli' | 'local'
  preflight?: boolean
  content: string
  count: number
  filename: string
  ext: string
  warnings: ExportIssue[]
  skipped: { path: string, title: string }[]
}

/** Body for `POST /agentero/api/export`, with both `scope` and the CLI-style shorthands. */
export function exportRequestBody(request: ExportRequest): Record<string, unknown> {
  const body: Record<string, unknown> = { format: request.format, scope: request.scope }
  if (request.format === 'text') body.style = request.style ?? 'apa'
  if (request.scope.kind === 'paths') body.refs = request.scope.paths
  if (request.scope.kind === 'folder') {
    body.folder = request.scope.path
    if (!request.scope.recursive) body.flat = true
  }
  return body
}

export function exportExtension(format: ExportFormat): string {
  if (format === 'bibtex' || format === 'biblatex') return 'bib'
  if (format === 'ris') return 'ris'
  if (format === 'csl-json') return 'json'
  return 'txt'
}

export function exportMime(ext: string): string {
  if (ext === 'bib') return 'application/x-bibtex'
  if (ext === 'ris') return 'application/x-research-info-systems'
  if (ext === 'json') return 'application/json'
  return 'text/plain'
}

function issues(value: unknown): ExportIssue[] {
  if (!Array.isArray(value)) return []
  const out: ExportIssue[] = []
  for (const item of value) {
    const record = recordOf(item)
    if (record === undefined) continue
    out.push({
      path: text(record, 'path'),
      title: text(record, 'title'),
      code: text(record, 'code'),
      message: text(record, 'message'),
      fields: Array.isArray(record.fields) ? record.fields.filter((field): field is string => typeof field === 'string') : [],
    })
  }
  return out
}

export function exportResultFrom(body: unknown, request: ExportRequest): ExportResult {
  const record = unwrap(body)
  const content = typeof record?.content === 'string' ? record.content : ''
  const report = recordOf(record?.report)
  const ext = typeof record?.ext === 'string' && /^[a-z]{2,5}$/.test(record.ext) ? record.ext : exportExtension(request.format)
  const filename = typeof record?.filename === 'string' && record.filename.trim() !== '' && !/[\\/]/.test(record.filename)
    ? record.filename.trim()
    : `library.${ext}`
  const count = typeof record?.count === 'number' && Number.isFinite(record.count) ? record.count : -1
  return {
    content,
    count,
    filename,
    ext,
    ...(record?.backend === 'cli' || record?.backend === 'local' ? { backend: record.backend } : {}),
    ...(typeof record?.preflight === 'boolean' ? { preflight: record.preflight } : {}),
    warnings: issues(report?.warnings),
    skipped: issues(report?.skipped).map(({ path, title }) => ({ path, title })),
  }
}

/** Export a scope; Hosts without `POST /export` still serve whole-library BibTeX. */
export async function requestExport(request: ExportRequest, call: Request): Promise<ExportResult> {
  const response = await call('/agentero/api/export', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(exportRequestBody(request)),
    cache: 'no-store',
  })
  if ((response.status === 404 || response.status === 405) && request.format === 'bibtex' && request.scope.kind === 'all') {
    const legacy = await call('/agentero/api/export/bib', { cache: 'no-store' })
    const body = await readJson(legacy)
    if (!legacy.ok) throw new Error(errorText(body) ?? '')
    return exportResultFrom(body, request)
  }
  const body = await readJson(response)
  if (!response.ok || recordOf(body)?.ok === false) throw new Error(errorText(body) ?? '')
  return exportResultFrom(body, request)
}

export function quickCopyRequest(format: QuickCopyFormat, paths: string[]): ExportRequest {
  return format === 'bibtex'
    ? { format: 'bibtex', scope: { kind: 'paths', paths } }
    : { format: 'text', style: format, scope: { kind: 'paths', paths } }
}

/** Display name of a format or style; only `text` needs translated copy. */
export function formatLabel(format: ExportFormat | QuickCopyFormat): string {
  switch (format) {
    case 'bibtex': return 'BibTeX'
    case 'biblatex': return 'BibLaTeX'
    case 'ris': return 'RIS'
    case 'csl-json': return 'CSL-JSON'
    case 'apa': return 'APA 7'
    case 'mla': return 'MLA 9'
    case 'ieee': return 'IEEE'
    case 'gbt7714': return 'GB/T 7714'
    case 'chicago': return 'Chicago'
    default: return format
  }
}

// ---------------------------------------------------------------------------
// Preferences (Export, View Mode, Column Widths, Venue Metrics)

export interface ExportPrefs {
  panelFormat: ExportFormat
  panelStyle: CitationStyle
  quickCopy: QuickCopyFormat
}

export const DEFAULT_EXPORT_PREFS: ExportPrefs = { panelFormat: 'bibtex', panelStyle: 'apa', quickCopy: 'bibtex' }

const PREFS_KEY = 'agentero-dsh-library.export-prefs.v1'
const VIEW_PREFS_KEY = 'agentero-dsh-library.view-prefs.v1'
const COL_WIDTHS_KEY = 'agentero-dsh-library.column-widths.v1'
const VENUE_PREFS_KEY = 'agentero-dsh-library.venue-metrics.v1'

export type LibraryViewMode = 'table' | 'card'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function defaultStorage(): StorageLike | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : fallback
}

export function loadExportPrefs(storage: StorageLike | undefined = defaultStorage()): ExportPrefs {
  let raw: Record<string, unknown> = {}
  try {
    raw = recordOf(JSON.parse(storage?.getItem(PREFS_KEY) ?? '{}')) ?? {}
  } catch {
    raw = {}
  }
  return {
    panelFormat: oneOf(raw.panelFormat, EXPORT_FORMATS, DEFAULT_EXPORT_PREFS.panelFormat),
    panelStyle: oneOf(raw.panelStyle, CITATION_STYLES, DEFAULT_EXPORT_PREFS.panelStyle),
    quickCopy: oneOf(raw.quickCopy, QUICK_COPY_FORMATS, DEFAULT_EXPORT_PREFS.quickCopy),
  }
}

export function saveExportPrefs(patch: Partial<ExportPrefs>, storage: StorageLike | undefined = defaultStorage()): ExportPrefs {
  const next = { ...loadExportPrefs(storage), ...patch }
  try {
    storage?.setItem(PREFS_KEY, JSON.stringify(next))
  } catch {
    // Private mode or a full quota: preferences are best effort.
  }
  return next
}

/** Quick-copy formats in menu order: the remembered one first. */
export function quickCopyOrder(prefs: ExportPrefs): QuickCopyFormat[] {
  return [prefs.quickCopy, ...QUICK_COPY_FORMATS.filter(format => format !== prefs.quickCopy)]
}

export function loadViewMode(storage: StorageLike | undefined = defaultStorage()): LibraryViewMode {
  try {
    const raw = recordOf(JSON.parse(storage?.getItem(VIEW_PREFS_KEY) ?? '{}'))
    return oneOf(raw?.viewMode, ['table', 'card'] as const, 'table')
  } catch {
    return 'table'
  }
}

export function saveViewMode(viewMode: LibraryViewMode, storage: StorageLike | undefined = defaultStorage()): LibraryViewMode {
  try {
    storage?.setItem(VIEW_PREFS_KEY, JSON.stringify({ viewMode }))
  } catch {
    // Best effort.
  }
  return viewMode
}

export const MIN_COLUMN_WIDTH_REM = 4.5
export const MAX_COLUMN_WIDTH_REM = 60

export function clampColumnWidth(widthRem: number): number {
  if (!Number.isFinite(widthRem)) return MIN_COLUMN_WIDTH_REM
  return Number(Math.min(MAX_COLUMN_WIDTH_REM, Math.max(MIN_COLUMN_WIDTH_REM, widthRem)).toFixed(2))
}

export function loadColumnWidths(storage: StorageLike | undefined = defaultStorage()): Record<string, number> {
  try {
    const raw = recordOf(JSON.parse(storage?.getItem(COL_WIDTHS_KEY) ?? '{}')) ?? {}
    const out: Record<string, number> = {}
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        out[key] = clampColumnWidth(value)
      }
    }
    return out
  } catch {
    return {}
  }
}

export function saveColumnWidths(widths: Record<string, number>, storage: StorageLike | undefined = defaultStorage()): Record<string, number> {
  const clean: Record<string, number> = {}
  for (const [key, value] of Object.entries(widths)) {
    if (typeof value === 'number' && Number.isFinite(value)) clean[key] = clampColumnWidth(value)
  }
  try {
    storage?.setItem(COL_WIDTHS_KEY, JSON.stringify(clean))
  } catch {
    // Best effort.
  }
  return clean
}

export function loadVenueMetricPrefs(storage: StorageLike | undefined = defaultStorage()): VenueMetricPrefs {
  try {
    const raw = recordOf(JSON.parse(storage?.getItem(VENUE_PREFS_KEY) ?? '{}')) ?? {}
    const allowed = new Set<string>(VENUE_METRIC_KEYS)
    const seen = new Set<VenueMetricKey>()
    const order: VenueMetricKey[] = []
    if (Array.isArray(raw.order)) {
      for (const item of raw.order) {
        if (typeof item === 'string' && allowed.has(item) && !seen.has(item as VenueMetricKey)) {
          seen.add(item as VenueMetricKey)
          order.push(item as VenueMetricKey)
        }
      }
    }
    for (const key of VENUE_METRIC_KEYS) {
      if (!seen.has(key)) order.push(key)
    }
    const hidden = Array.isArray(raw.hidden)
      ? raw.hidden.filter((item): item is VenueMetricKey => typeof item === 'string' && allowed.has(item))
      : []
    return { order, hidden: [...new Set(hidden)] }
  } catch {
    return { order: [...DEFAULT_VENUE_METRIC_PREFS.order], hidden: [] }
  }
}

export function saveVenueMetricPrefs(prefs: VenueMetricPrefs, storage: StorageLike | undefined = defaultStorage()): VenueMetricPrefs {
  try {
    storage?.setItem(VENUE_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // Best effort.
  }
  return prefs
}

// ---------------------------------------------------------------------------
// Chat context and batches

/** Structured paper references for the conversation, one block per paper. */
export function chatContextText(papers: PaperRow[]): string {
  const lines = papers.map((paper, index) => {
    const head = `${index + 1}. ${paper.title || paper.openId}`
    const meta = [
      paper.authors,
      paper.year,
      paper.venue,
      paper.doi === '' ? '' : `DOI: ${paper.doi}`,
      paper.arxivId === '' ? '' : `arXiv: ${paper.arxivId}`,
    ].filter(Boolean).join(' · ')
    return [head, meta === '' ? '' : `   ${meta}`, `   ref: ${paper.openId}`].filter(Boolean).join('\n')
  })
  return [`Agentero papers (${papers.length}):`, ...lines].join('\n')
}

export interface BatchOutcome<T> {
  done: T[]
  failed: { item: T, error: string }[]
}

/** Run `task` over `items`, at most `limit` at a time, collecting failures instead of stopping. */
export async function runBatch<T>(items: readonly T[], task: (item: T) => Promise<void>, limit = 4): Promise<BatchOutcome<T>> {
  const done: T[] = []
  const failed: { item: T, error: string }[] = []
  let next = 0
  const worker = async (): Promise<void> => {
    for (let index = next++; index < items.length; index = next++) {
      const item = items[index]
      try {
        await task(item)
        done.push(item)
      } catch (error) {
        failed.push({ item, error: error instanceof Error ? error.message : String(error) })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
  return { done, failed }
}

export async function setPaperRead(
  ref: string,
  read: boolean,
  revision: string,
  request: Request,
): Promise<void> {
  await postJson('/agentero/api/papers/read', { ref, read, revision }, request)
}
