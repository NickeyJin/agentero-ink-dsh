/**
 * React-free translation run state shared by every pane showing one paper ×
 * engine × target, so 译文 and 对照 reuse the same translated pages.
 */
import type { PdfLayoutRegion } from './regions'
import { createTextCache, type TextCache } from './text-cache'
import type { listTranslatableLayoutRegions } from './translatable'
import type { ParagraphLayout, ReflowPage } from './types'

export interface TranslatedPage {
  source: ReflowPage
  layouts: ParagraphLayout[]
  formulas: Map<string, string>
  translations: Map<string, string>
  /** Paragraphs that failed this round; they keep their source pixels. */
  failed: Set<string>
  error: string
  done: boolean
}

export interface TranslationSnapshot {
  pages: ReadonlyMap<number, TranslatedPage>
  running: boolean
  /** Fonts and semantic layout are loading; no page has started yet. */
  preparing: boolean
  paused: boolean
  error: string
  /** Pages finished in this run identity, out of `total`. */
  done: number
  total: number
  /** Paragraphs left in their source language after their page finished. */
  failed: number
  /** Bumps when retry reopens finished pages, restarting an idle runner. */
  generation: number
}

/** Paragraph requests in flight at once; free MT engines rate-limit beyond this. */
export const PARAGRAPH_CONCURRENCY = 4
/** Consecutive failures with no success before the run pauses instead of hammering the host. */
export const FAILURE_BREAKER = 6
/** Translation runs kept in memory (one per paper × engine × target). */
const RUN_LIMIT = 8

export const EMPTY_SNAPSHOT: TranslationSnapshot = {
  pages: new Map(),
  running: false,
  preparing: false,
  paused: false,
  error: '',
  done: 0,
  total: 0,
  failed: 0,
  generation: 0,
}

/**
 * Next page to translate: the reader's page first, then forward, then back.
 * Forward pages win ties so scrolling down keeps translating ahead.
 */
export function nextPageIndex(total: number, isDone: (index: number) => boolean, current: number): number | undefined {
  let best: number | undefined
  let bestScore = Number.POSITIVE_INFINITY
  for (let index = 0; index < total; index += 1) {
    if (isDone(index)) continue
    const score = index >= current ? index - current : (current - index) + 0.5
    if (score < bestScore) {
      best = index
      bestScore = score
    }
  }
  return best
}

/** Run `work` over `items` with at most `limit` in flight; stops scheduling when aborted. */
export async function runPool<T>(items: readonly T[], limit: number, signal: AbortSignal, work: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (cursor < items.length) {
      signal.throwIfAborted()
      const item = items[cursor]!
      cursor += 1
      await work(item)
    }
  })
  await Promise.all(lanes)
}

/** Shared per-identity translation state, so 译文 and 对照 never translate a page twice. */
export class TranslationRun {
  readonly pages = new Map<number, TranslatedPage>()
  readonly cache: TextCache
  regions: PdfLayoutRegion[] | undefined
  /** Translatable, non-preserved regions of the whole document (header and front-matter detection compare pages). */
  items: ReturnType<typeof listTranslatableLayoutRegions> = []
  total = 0
  running = false
  preparing = false
  paused = false
  error = ''
  generation = 0
  private snapshot: TranslationSnapshot = EMPTY_SNAPSHOT
  private readonly listeners = new Set<() => void>()

  constructor(readonly identity: string, cache?: TextCache) {
    this.cache = cache ?? createTextCache(identity)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot = (): TranslationSnapshot => this.snapshot

  publish(): void {
    let done = 0
    let failed = 0
    for (const page of this.pages.values()) {
      if (page.done) {
        done += 1
        failed += page.failed.size
      }
    }
    this.snapshot = {
      pages: new Map(this.pages),
      running: this.running,
      preparing: this.preparing,
      paused: this.paused,
      error: this.error,
      done,
      total: this.total,
      failed,
      generation: this.generation,
    }
    for (const listener of this.listeners) listener()
  }

  /** Clear failures so the next run repeats only what is missing. */
  retry(): void {
    this.paused = false
    this.error = ''
    for (const [index, page] of this.pages) {
      if (page.failed.size === 0 && page.error === '') continue
      this.pages.set(index, { ...page, failed: new Set(), error: '', done: false })
    }
    this.generation += 1
    this.publish()
  }

  pause(): void {
    this.paused = true
    this.publish()
  }
}

const runs = new Map<string, TranslationRun>()

export function translationRun(identity: string): TranslationRun {
  let run = runs.get(identity)
  if (run !== undefined) {
    // Refresh recency.
    runs.delete(identity)
    runs.set(identity, run)
    return run
  }
  run = new TranslationRun(identity)
  runs.set(identity, run)
  for (const [key, stale] of runs) {
    if (runs.size <= RUN_LIMIT) break
    if (stale.running || key === identity) continue
    stale.cache.flush()
    runs.delete(key)
  }
  return run
}

