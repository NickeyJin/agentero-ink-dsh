/**
 * Paragraph translations remembered across reopen and paper switches.
 *
 * The host keeps the authoritative disk cache keyed by text, engine and target
 * (`<vault>/.agentero/cache/dsh-translate/`); this browser copy only saves the
 * round trips, so reopening a translated paper repaints without one request per
 * paragraph. Entries are keyed by the run identity plus a hash of the protected
 * source text, so a changed extraction never reuses a mismatched translation.
 */
import type { KeyValueStorage } from '../view-mode'

const PREFIX = 'agentero-dsh-pdf-tr:v1:'
const INDEX = 'agentero-dsh-pdf-tr:v1:index'
/** Papers kept in browser storage; older ones fall back to the host cache. */
const PAPER_LIMIT = 24
/** Per-paper soft cap in characters; localStorage quotas are a few MB. */
const PAPER_CHAR_LIMIT = 600_000
const FLUSH_MS = 400

/** FNV-1a over UTF-16 units plus the length: short, stable, collision-safe enough per paper. */
export function textKey(source: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return `${(hash >>> 0).toString(36)}.${source.length.toString(36)}`
}

function identityKey(identity: string): string {
  return PREFIX + textKey(identity)
}

function defaultStorage(): KeyValueStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

export interface TextCache {
  get(source: string): string | undefined
  set(source: string, translated: string): void
  /** Forget everything for this identity (retranslate). */
  clear(): void
  flush(): void
}

/** In-memory maps survive pane remounts within one page load. */
const memory = new Map<string, Map<string, string>>()

export function createTextCache(identity: string, storage: KeyValueStorage | undefined = defaultStorage()): TextCache {
  const key = identityKey(identity)
  let entries = memory.get(key)
  if (entries === undefined) {
    entries = new Map()
    try {
      const raw = storage?.getItem(key)
      const parsed = raw === null || raw === undefined ? undefined : JSON.parse(raw) as unknown
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [hash, value] of Object.entries(parsed)) if (typeof value === 'string') entries.set(hash, value)
      }
    } catch {
      // A corrupt entry only costs host requests.
    }
    memory.set(key, entries)
  }
  const map = entries
  let timer: ReturnType<typeof setTimeout> | undefined

  const touchIndex = (): void => {
    if (storage === undefined) return
    try {
      const parsed = JSON.parse(storage.getItem(INDEX) ?? '[]') as unknown
      const list = Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string' && item !== key) : []
      const next = [key, ...list]
      for (const stale of next.slice(PAPER_LIMIT)) {
        storage.removeItem(stale)
        memory.delete(stale)
      }
      storage.setItem(INDEX, JSON.stringify(next.slice(0, PAPER_LIMIT)))
    } catch {
      // Index loss only affects eviction order.
    }
  }

  const flush = (): void => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (storage === undefined) return
    let size = 0
    const kept: [string, string][] = []
    // Newest entries are at the end of insertion order; keep from the end.
    for (const entry of [...map].reverse()) {
      size += entry[0].length + entry[1].length
      if (size > PAPER_CHAR_LIMIT) break
      kept.push(entry)
    }
    try {
      storage.setItem(key, JSON.stringify(Object.fromEntries(kept.reverse())))
      touchIndex()
    } catch {
      // Quota exceeded: drop the oldest paper and keep going without browser storage.
      try {
        const parsed = JSON.parse(storage.getItem(INDEX) ?? '[]') as unknown
        const list = Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
        const oldest = list.filter(item => item !== key).at(-1)
        if (oldest !== undefined) storage.removeItem(oldest)
      } catch {
        // Nothing else to free.
      }
    }
  }

  return {
    get: source => map.get(textKey(source)),
    set(source, translated) {
      const hash = textKey(source)
      map.delete(hash)
      map.set(hash, translated)
      if (timer === undefined) timer = setTimeout(flush, FLUSH_MS)
    },
    clear() {
      map.clear()
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
      try { storage?.removeItem(key) } catch { /* ignore */ }
    },
    flush,
  }
}
