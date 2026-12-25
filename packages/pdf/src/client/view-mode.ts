/**
 * Per-paper PDF reading view, kept in localStorage so reopening a paper returns
 * to the mode the reader last used (motif `src/lib/pdf/view-mode.ts`). DSH has
 * no dock workspace to derive the dual pane from, so `compare` persists too.
 */

export type PdfViewMode = 'original' | 'translated' | 'compare'

export const PDF_VIEW_MODES: readonly PdfViewMode[] = ['original', 'translated', 'compare']

/** Where the compare pane's right side comes from. */
export type CompareSource = { kind: 'live' } | { kind: 'variant', id: string }

const KEY = 'agentero-dsh-pdf-view-mode'
const SOURCE_KEY = 'agentero-dsh-pdf-compare-source'
const LIMIT = 200

export interface KeyValueStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function defaultStorage(): KeyValueStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

function readMap(storage: KeyValueStorage | undefined, key: string): Record<string, string> {
  if (storage === undefined) return {}
  try {
    const parsed = JSON.parse(storage.getItem(key) ?? '{}') as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  } catch {
    return {}
  }
}

function writeMap(storage: KeyValueStorage | undefined, key: string, entry: string, value: string): void {
  if (storage === undefined) return
  // Newest first so the map cannot grow without bound on large vaults.
  const others = Object.entries(readMap(storage, key)).filter(([name]) => name !== entry)
  try {
    storage.setItem(key, JSON.stringify(Object.fromEntries([[entry, value], ...others.slice(0, LIMIT - 1)])))
  } catch {
    // Quota or privacy mode: the mode simply is not remembered.
  }
}

export function isPdfViewMode(value: unknown): value is PdfViewMode {
  return value === 'original' || value === 'translated' || value === 'compare'
}

/** Last reading view for this paper; loose PDFs without a key open on the original. */
export function readPdfViewMode(paperKey: string, storage = defaultStorage()): PdfViewMode {
  if (paperKey === '') return 'original'
  const stored = readMap(storage, KEY)[paperKey]
  return isPdfViewMode(stored) ? stored : 'original'
}

export function writePdfViewMode(paperKey: string, mode: PdfViewMode, storage = defaultStorage()): void {
  if (paperKey === '') return
  writeMap(storage, KEY, paperKey, mode)
}

export function readCompareSource(paperKey: string, storage = defaultStorage()): CompareSource {
  const stored = paperKey === '' ? undefined : readMap(storage, SOURCE_KEY)[paperKey]
  if (stored === undefined || !stored.startsWith('variant:')) return { kind: 'live' }
  const id = stored.slice('variant:'.length)
  return id === '' ? { kind: 'live' } : { kind: 'variant', id }
}

export function writeCompareSource(paperKey: string, source: CompareSource, storage = defaultStorage()): void {
  if (paperKey === '') return
  writeMap(storage, SOURCE_KEY, paperKey, source.kind === 'live' ? 'live' : `variant:${source.id}`)
}

/**
 * Side-by-side when the pane is wide enough for two readable pages, stacked
 * otherwise (motif `pdf-comparison-layout.ts` keeps the split following the
 * pane width rather than a fixed orientation).
 */
export const COMPARE_SIDE_BY_SIDE_MIN_WIDTH = 720

export function compareOrientation(width: number): 'horizontal' | 'vertical' {
  return width >= COMPARE_SIDE_BY_SIDE_MIN_WIDTH ? 'horizontal' : 'vertical'
}
