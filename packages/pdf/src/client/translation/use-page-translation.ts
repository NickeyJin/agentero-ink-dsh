import type { PdfDocumentObject, PdfEngine } from '@embedpdf/models'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { extractReflowDocument } from './extract'
import { browserReflowFontResolver } from './fonts'
import { layoutReflowDocument, type ReflowFontResolver } from './layout'
import { parseLayoutRegions, regionsFromRuns, type PdfLayoutRegion } from './regions'
import { listTranslatableLayoutRegions } from './translatable'
import { validReflowTranslation, type Paragraph, type ReflowPage } from './types'
import {
  EMPTY_SNAPSHOT,
  FAILURE_BREAKER,
  nextPageIndex,
  PARAGRAPH_CONCURRENCY,
  runPool,
  translationRun,
  type TranslatedPage,
  type TranslationRun,
  type TranslationSnapshot,
} from './run-store'

import { translateParagraph } from './translate-paragraph'

export { translationRun, type TranslatedPage, type TranslationRun, type TranslationSnapshot } from './run-store'

type Translate = (text: string, signal?: AbortSignal) => Promise<string>

function noopSubscribe(): () => void {
  return () => {}
}

function emptySnapshot(): TranslationSnapshot {
  return EMPTY_SNAPSHOT
}

/** Subscribe to one identity's pages and progress; an empty identity reads as idle. */
export function useTranslationSnapshot(identity: string): TranslationSnapshot & { run: TranslationRun | undefined } {
  const run = identity === '' ? undefined : translationRun(identity)
  const snapshot = useSyncExternalStore(run?.subscribe ?? noopSubscribe, run?.getSnapshot ?? emptySnapshot)
  return { ...snapshot, run }
}

/** Crop formula pixels once; formula layout uses original dimensions and baselines. */
async function formulaImages(engine: PdfEngine, document: PdfDocumentObject, source: ReflowPage, signal: AbortSignal): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  if (!source.paragraphs.some(p => p.formulas.length)) return result
  const blob = await engine.renderPage(document, document.pages[source.index]!, { scaleFactor: 2, imageType: 'image/png', withAnnotations: false }).toPromise()
  signal.throwIfAborted()
  const bitmap = await createImageBitmap(blob)
  try {
    const sx = bitmap.width / source.width, sy = bitmap.height / source.height
    for (const p of source.paragraphs) for (const f of p.formulas) {
      const canvas = window.document.createElement('canvas')
      canvas.width = Math.max(1, Math.ceil(f.box.w * sx))
      canvas.height = Math.max(1, Math.ceil(f.box.h * sy))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Formula rendering is unavailable')
      ctx.drawImage(bitmap, f.box.x * sx, f.box.y * sy, f.box.w * sx, f.box.h * sy, 0, 0, canvas.width, canvas.height)
      result.set(`${p.id}:${f.id}`, canvas.toDataURL('image/png'))
    }
  } finally { bitmap.close() }
  return result
}

function isAbort(cause: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (cause instanceof Error && cause.name === 'AbortError')
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function emptyPage(pageIndex: number): TranslatedPage {
  return {
    source: { index: pageIndex, width: 1, height: 1, paragraphs: [], obstacles: [] },
    layouts: [],
    formulas: new Map(),
    translations: new Map(),
    failed: new Set(),
    error: '',
    done: true,
  }
}

async function extractPage(
  engine: PdfEngine,
  document: PdfDocumentObject,
  pageIndex: number,
  run: Pick<TranslationRun, 'regions' | 'items'>,
  signal: AbortSignal,
): Promise<TranslatedPage | undefined> {
  const page = document.pages[pageIndex]
  if (page === undefined) return undefined
  const regions = run.regions ?? []
  const semantic = regions.some(r => r.pageIndex === pageIndex)
  let allRegions: readonly PdfLayoutRegion[] = regions
  let items = run.items.filter(item => item.pageIndex === pageIndex)
  if (!semantic) {
    const { runs: textRuns } = await engine.getPageTextRuns(document, page).toPromise()
    signal.throwIfAborted()
    allRegions = regionsFromRuns(textRuns, pageIndex, page.size.width, page.size.height)
    items = listTranslatableLayoutRegions(allRegions)
  }
  // A zero-sized seed lets motif's character coverage recover text when layout has no prose regions.
  const seed = items.length ? items : [{ id: `${pageIndex}:seed`, pageIndex, kind: 'text', bbox: { x: 0, y: 0, w: 0, h: 0 } }]
  const ir = await extractReflowDocument(engine, { ...document, pages: [page] }, seed, allRegions, signal)
  signal.throwIfAborted()
  const source = ir.pages[0]
  if (source === undefined) return undefined
  // Without semantic layout, do not expand over an undetected figure or table.
  if (!semantic) for (const p of source.paragraphs) p.fixedBox = true
  const formulas = await formulaImages(engine, document, source, signal)
  signal.throwIfAborted()
  return { source, layouts: [], formulas, translations: new Map(), failed: new Set(), error: '', done: false }
}

export interface PageTranslationOptions {
  /** Run identity (paper × target × engine); empty disables the runner. */
  identity: string
  active: boolean
  currentPage: number
  document: PdfDocumentObject | null | undefined
  engine: PdfEngine
  loadLayout: (signal?: AbortSignal) => Promise<unknown>
  translate: Translate
}

/**
 * Drive one identity's translation from the reader that owns the document.
 * Pages are taken nearest-first from the reader's page and paragraphs go out
 * {@link PARAGRAPH_CONCURRENCY} at a time. Scrolling re-prioritizes without
 * aborting requests already in flight, and pages finished in 译文 are reused
 * as-is by 对照 (motif 3d4fa8318).
 */
export function usePageTranslation(options: PageTranslationOptions): TranslationSnapshot & { run: TranslationRun | undefined } {
  const { identity, active, currentPage, document, engine } = options
  const snapshot = useTranslationSnapshot(identity)
  const { run, paused, generation } = snapshot
  const currentRef = useRef(currentPage)
  currentRef.current = currentPage
  const loadRef = useRef(options.loadLayout)
  loadRef.current = options.loadLayout
  const translateRef = useRef(options.translate)
  translateRef.current = options.translate

  useEffect(() => {
    if (run === undefined || !active || !document || paused) return undefined
    const controller = new AbortController()
    const { signal } = controller
    const translate: Translate = (text, requestSignal) => translateRef.current(text, requestSignal ?? signal)
    let fonts: ReflowFontResolver | undefined
    let streak = 0

    // Pages are replaced, never mutated, so memoized overlays repaint only the page that changed.
    const translateOne = async (pageIndex: number, paragraph: Paragraph): Promise<void> => {
      try {
        const cached = run.cache.get(paragraph.protectedText)
        const result = cached !== undefined && validReflowTranslation(paragraph, cached)
          ? cached
          : await translateParagraph(paragraph, translate, signal)
        signal.throwIfAborted()
        const state = run.pages.get(pageIndex)!
        const next = new Map(state.translations).set(paragraph.id, result)
        const layouts = layoutReflowDocument({ version: 1, pages: [state.source] }, next, fonts!)[0]?.paragraphs ?? []
        if (layouts.find(layout => layout.id === paragraph.id)?.fits !== true) {
          throw new Error('Translation does not fit its page region')
        }
        run.pages.set(pageIndex, { ...state, translations: next, layouts })
        run.cache.set(paragraph.protectedText, result)
        streak = 0
        run.publish()
      } catch (cause) {
        if (isAbort(cause, signal)) throw cause
        // A failed paragraph keeps its original pixels; continue with the rest.
        const state = run.pages.get(pageIndex)!
        const error = messageOf(cause)
        run.pages.set(pageIndex, { ...state, failed: new Set(state.failed).add(paragraph.id), error })
        streak += 1
        if (streak >= FAILURE_BREAKER) {
          run.error = error
          run.paused = true
          controller.abort()
          run.publish()
          throw cause
        }
      }
    }

    const go = async (): Promise<void> => {
      run.running = true
      run.error = ''
      run.total = document.pages.length
      if (run.regions === undefined) run.preparing = true
      run.publish()
      await window.document.fonts.ready
      signal.throwIfAborted()
      fonts = browserReflowFontResolver()
      if (run.regions === undefined) {
        const regions = parseLayoutRegions(await loadRef.current(signal))
        signal.throwIfAborted()
        run.regions = regions
        run.items = listTranslatableLayoutRegions(regions)
      }
      run.preparing = false
      run.publish()
      for (;;) {
        signal.throwIfAborted()
        const pageIndex = nextPageIndex(
          document.pages.length,
          index => run.pages.get(index)?.done === true,
          Math.max(0, currentRef.current - 1),
        )
        if (pageIndex === undefined) break
        let state = run.pages.get(pageIndex)
        if (state === undefined) {
          state = await extractPage(engine, document, pageIndex, run, signal)
          if (state === undefined) {
            run.pages.set(pageIndex, emptyPage(pageIndex))
            run.publish()
            continue
          }
          run.pages.set(pageIndex, state)
          run.publish()
        }
        const page = state
        const pending = page.source.paragraphs.filter(p => !page.translations.has(p.id) && !page.failed.has(p.id))
        await runPool(pending, PARAGRAPH_CONCURRENCY, signal, paragraph => translateOne(pageIndex, paragraph))
        const finished = run.pages.get(pageIndex)!
        run.pages.set(pageIndex, { ...finished, done: true, error: finished.failed.size === 0 ? '' : finished.error })
        run.publish()
      }
      run.cache.flush()
    }

    void go().catch((cause: unknown) => {
      if (!isAbort(cause, signal)) run.error = messageOf(cause)
    }).finally(() => {
      run.running = false
      run.preparing = false
      run.publish()
    })
    return () => {
      controller.abort()
      run.cache.flush()
    }
  }, [run, active, document, engine, paused, generation])

  return snapshot
}

export interface EnsureAllPagesOptions {
  identity: string
  engine: PdfEngine
  bytes: ArrayBuffer
  loadLayout: (signal?: AbortSignal) => Promise<unknown>
  translate: Translate
  signal: AbortSignal
  onProgress?: (done: number, total: number) => void
}

/**
 * Ensure every page in `bytes` is extracted and translated in `translationRun(identity)`,
 * reusing any pages/paragraphs already in `run.pages` or `run.cache`.
 */
export async function ensureAllPagesTranslated(
  options: EnsureAllPagesOptions,
): Promise<{ ir: { version: number, pages: ReflowPage[] }, translations: Map<string, string> }> {
  const { identity, engine, bytes, loadLayout, translate, signal, onProgress } = options
  const run = translationRun(identity)
  if (typeof window !== 'undefined' && window.document?.fonts?.ready) {
    await window.document.fonts.ready
  }
  signal.throwIfAborted()
  const fonts = browserReflowFontResolver()
  if (run.regions === undefined) {
    const regions = parseLayoutRegions(await loadLayout(signal))
    signal.throwIfAborted()
    run.regions = regions
    run.items = listTranslatableLayoutRegions(regions)
  }

  const doc = await engine.openDocumentBuffer({
    id: `export-${crypto.randomUUID()}`,
    content: bytes.slice(0),
  }).toPromise()

  try {
    const total = doc.pages.length
    run.total = total
    let completed = 0
    for (let i = 0; i < total; i += 1) {
      const existing = run.pages.get(i)
      if (existing?.done && existing.failed.size === 0) completed += 1
    }
    onProgress?.(completed, total)

    for (let pageIndex = 0; pageIndex < total; pageIndex += 1) {
      signal.throwIfAborted()
      let state = run.pages.get(pageIndex)
      if (state === undefined) {
        state = await extractPage(engine, doc, pageIndex, run, signal) ?? emptyPage(pageIndex)
        run.pages.set(pageIndex, state)
        run.publish()
      }
      const pending = state.source.paragraphs.filter(p => !state!.translations.has(p.id))
      if (pending.length > 0) {
        await runPool(pending, PARAGRAPH_CONCURRENCY, signal, async (paragraph) => {
          const cached = run.cache.get(paragraph.protectedText)
          const result = cached !== undefined && validReflowTranslation(paragraph, cached)
            ? cached
            : await translateParagraph(paragraph, translate, signal)
          signal.throwIfAborted()
          const current = run.pages.get(pageIndex)!
          const nextTranslations = new Map(current.translations).set(paragraph.id, result)
          const nextFailed = new Set(current.failed)
          nextFailed.delete(paragraph.id)
          const layouts = layoutReflowDocument({ version: 1, pages: [current.source] }, nextTranslations, fonts)[0]?.paragraphs ?? []
          run.pages.set(pageIndex, { ...current, translations: nextTranslations, failed: nextFailed, layouts })
          run.cache.set(paragraph.protectedText, result)
          run.publish()
        })
      }
      const finished = run.pages.get(pageIndex)!
      const wasCounted = state.done && state.failed.size === 0
      run.pages.set(pageIndex, { ...finished, done: true, error: finished.failed.size === 0 ? '' : finished.error })
      run.publish()
      if (!wasCounted) {
        completed = Math.min(total, completed + 1)
      }
      onProgress?.(completed, total)
    }

    run.cache.flush()
    const irPages: ReflowPage[] = []
    const allTranslations = new Map<string, string>()
    for (let pageIndex = 0; pageIndex < total; pageIndex += 1) {
      const pageState = run.pages.get(pageIndex)
      if (!pageState) continue
      irPages.push(pageState.source)
      for (const [pid, tr] of pageState.translations) {
        allTranslations.set(pid, tr)
      }
    }
    return { ir: { version: 2, pages: irPages }, translations: allTranslations }
  } finally {
    await engine.closeDocument(doc).toPromise().catch(() => undefined)
  }
}
