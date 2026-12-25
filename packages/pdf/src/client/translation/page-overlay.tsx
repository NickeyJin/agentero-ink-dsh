import { memo, useCallback, useEffect, useMemo, useRef, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { fontFamilyFor, fontStyleFor, fontWeightFor } from './fonts'
import {
  buildParagraphPairingModel,
  hitTestSourceSentence,
  mapPairedSentenceIndexes,
  type ParagraphPairingModel,
  type SentenceHoverBus,
} from './sentence-pairing'
import type { TranslatedPage } from './use-page-translation'
import type { PdfPaperTone } from '../page-theme'

function noopSubscribe(): () => void {
  return () => {}
}

function nullSnapshot(): null {
  return null
}

/**
 * Same page boxes and reflow units as motif; source PDF pixels stay underneath.
 * Supports sentence-level hover highlighting (for `译文` Source Peek & `对照`
 * synchronous dual-pane sentence pairing).
 */
export const PageTranslationOverlay = memo(function PageTranslationOverlay({
  state,
  width,
  height,
  tone,
  hoverBus,
}: {
  state: TranslatedPage | undefined
  width: number
  height: number
  tone: PdfPaperTone
  hoverBus?: SentenceHoverBus
}): ReactNode {
  const hover = useSyncExternalStore(hoverBus?.subscribe ?? noopSubscribe, hoverBus?.getSnapshot ?? nullSnapshot)
  const sourceParagraphMap = useMemo(
    () => new Map((state?.source.paragraphs ?? []).map(paragraph => [paragraph.id, paragraph])),
    [state?.source],
  )
  const sourceFonts = useMemo(
    () => new Map((state?.source.paragraphs ?? []).map(paragraph => [paragraph.id, paragraph.style.font])),
    [state?.source],
  )
  const pairingModels = useMemo(() => {
    const map = new Map<string, ParagraphPairingModel>()
    if (!state) return map
    for (const layout of state.layouts) {
      if (!layout.fits) continue
      const tr = state.translations.get(layout.id)
      const src = sourceParagraphMap.get(layout.id)
      if (tr === undefined || src === undefined) continue
      map.set(layout.id, buildParagraphPairingModel(src, tr, layout))
    }
    return map
  }, [state, sourceParagraphMap])

  const handleParagraphMove = useCallback((
    event: ReactPointerEvent<HTMLDivElement>,
    paragraphId: string,
  ) => {
    if (!hoverBus || !state || width <= 0 || height <= 0) return
    const sel = typeof window !== 'undefined' ? window.getSelection() : null
    if (sel && !sel.isCollapsed && sel.toString().trim() !== '') return
    const model = pairingModels.get(paragraphId)
    if (!model || model.translatedSentences.length === 0) return

    const pageEl = event.currentTarget.parentElement
    if (!pageEl) return
    const pageRect = pageEl.getBoundingClientRect()
    if (pageRect.width <= 0 || pageRect.height <= 0) return
    const ptX = ((event.clientX - pageRect.left) / pageRect.width) * state.source.width
    const ptY = ((event.clientY - pageRect.top) / pageRect.height) * state.source.height

    let hitSentenceIdx: number | undefined
    const targetSpan = (event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-tr-sentence]') : null)
    if (targetSpan?.dataset.trSentence !== undefined) {
      const parsed = Number.parseInt(targetSpan.dataset.trSentence, 10)
      if (Number.isInteger(parsed) && parsed >= 0) hitSentenceIdx = parsed
    }
    if (hitSentenceIdx === undefined) {
      for (const span of model.translatedSentences) {
        for (const box of span.boxes) {
          if (ptX >= box.x - 3 && ptX <= box.x + box.w + 3 && ptY >= box.y - 3 && ptY <= box.y + box.h + 3) {
            hitSentenceIdx = span.index
            break
          }
        }
        if (hitSentenceIdx !== undefined) break
      }
    }
    if (hitSentenceIdx === undefined) {
      hoverBus.setHover(null)
      return
    }

    const trSpan = model.translatedSentences[hitSentenceIdx]
    const pairedSourceIndexes = mapPairedSentenceIndexes(
      hitSentenceIdx,
      model.translatedSentences.length,
      model.sourceSentences.length,
    )
    const firstSource = pairedSourceIndexes[0] !== undefined ? model.sourceSentences[pairedSourceIndexes[0]] : undefined
    const lastSource = pairedSourceIndexes.length > 0
      ? model.sourceSentences[pairedSourceIndexes[pairedSourceIndexes.length - 1]!]
      : undefined
    const sourceRange = firstSource && lastSource
      ? { start: firstSource.start, end: lastSource.end }
      : null
    const sourceQuote = pairedSourceIndexes
      .map(i => model.sourceSentences[i]?.text ?? '')
      .filter(Boolean)
      .join(' ')

    let anchorRect: { left: number, top: number, right: number, bottom: number } | undefined
    if (trSpan && trSpan.boxes.length > 0) {
      const sx = pageRect.width / state.source.width
      const sy = pageRect.height / state.source.height
      const minX = Math.min(...trSpan.boxes.map(b => b.x))
      const minY = Math.min(...trSpan.boxes.map(b => b.y))
      const maxX = Math.max(...trSpan.boxes.map(b => b.x + b.w))
      const maxY = Math.max(...trSpan.boxes.map(b => b.y + b.h))
      anchorRect = {
        left: pageRect.left + minX * sx,
        top: pageRect.top + minY * sy,
        right: pageRect.left + maxX * sx,
        bottom: pageRect.top + maxY * sy,
      }
    }

    hoverBus.setHover({
      pageIndex: state.source.index,
      paragraphId,
      fromRole: 'translation',
      sourceSentenceIndexes: pairedSourceIndexes,
      translatedSentenceIndexes: [hitSentenceIdx],
      sourceFull: model.sourceFull,
      sourceRange,
      sourceQuote,
      ...(anchorRect === undefined ? {} : { anchorRect }),
    })
  }, [hoverBus, state, width, height, pairingModels])

  if (!state || state.layouts.length === 0) return null
  const sx = width / state.source.width
  const sy = height / state.source.height
  const dark = tone === 'dark'

  return (
    <div className="pointer-events-none absolute inset-0 z-[2]" data-page-translation>
      {state.layouts.filter(p => p.fits && state.translations.has(p.id)).map((layout) => {
        const model = pairingModels.get(layout.id)
        const activeSentenceSet =
          hover !== null && hover.pageIndex === state.source.index && hover.paragraphId === layout.id
            ? new Set(hover.translatedSentenceIndexes)
            : undefined
        const activeBoxes = activeSentenceSet && model
          ? model.translatedSentences
              .filter(span => activeSentenceSet.has(span.index))
              .flatMap(span => span.boxes)
          : []

        return (
          <div
            key={layout.id}
            data-translation-region={layout.id}
            className="pointer-events-auto absolute select-text"
            onPointerDown={event => event.stopPropagation()}
            onPointerUp={event => event.stopPropagation()}
            onPointerMove={hoverBus ? event => handleParagraphMove(event, layout.id) : undefined}
            onPointerLeave={hoverBus ? () => hoverBus.setHover(null) : undefined}
            style={{
              left: layout.sourceBox.x * sx,
              top: layout.sourceBox.y * sy,
              width: layout.sourceBox.w * sx,
              height: layout.sourceBox.h * sy,
              background: dark ? '#000' : '#fff',
              color: dark ? '#fff' : '#000',
            }}
          >
            {activeBoxes.map((box, bIdx) => (
              <span
                key={`hl-${bIdx}`}
                data-sentence-highlight
                aria-hidden
                className="pointer-events-none absolute rounded-[2px] bg-amber-300/35 ring-1 ring-amber-500/40 transition-colors dark:bg-amber-400/25 dark:ring-amber-300/40"
                style={{
                  left: (box.x - layout.sourceBox.x) * sx - 1,
                  top: (box.y - layout.sourceBox.y) * sy - 1,
                  width: box.w * sx + 2,
                  height: box.h * sy + 2,
                }}
              />
            ))}
            {layout.units.map((unit, index) => {
              const sentenceIdx = model?.unitToTranslatedSentence.get(index)
              const style = {
                position: 'absolute' as const,
                left: (unit.x - layout.sourceBox.x) * sx,
                top: (unit.y - layout.sourceBox.y - (unit.formula ? unit.height : unit.fontSize * 0.8)) * sy,
                width: unit.width * sx,
                height: unit.height * sy,
                fontSize: unit.fontSize * sy,
                lineHeight: 1,
                fontFamily: fontFamilyFor(unit.font, sourceFonts.get(layout.id)),
                fontWeight: fontWeightFor(unit.font),
                fontStyle: fontStyleFor(unit.font),
                whiteSpace: 'pre' as const,
                color: dark ? '#fff' : `rgb(${unit.color.r}, ${unit.color.g}, ${unit.color.b})`,
              }
              if (unit.formula) {
                return (
                  <img
                    key={index}
                    alt={unit.text}
                    draggable={false}
                    data-tr-sentence={sentenceIdx}
                    src={state.formulas.get(`${layout.id}:${unit.formula.id}`)}
                    style={{ ...style, filter: dark ? 'invert(1) hue-rotate(180deg)' : undefined }}
                  />
                )
              }
              return (
                <span key={index} data-tr-sentence={sentenceIdx} style={style}>
                  {unit.text}
                </span>
              )
            })}
          </div>
        )
      })}
    </div>
  )
})

/**
 * Paired sentence hover detector + highlight layer for the Original (`source`)
 * pane when viewing in Side-by-Side Comparison (`对照`) mode.
 */
export const SourceSentencePairingOverlay = memo(function SourceSentencePairingOverlay({
  state,
  width,
  height,
  hoverBus,
}: {
  state: TranslatedPage | undefined
  width: number
  height: number
  hoverBus: SentenceHoverBus | undefined
}): ReactNode {
  const layerRef = useRef<HTMLDivElement>(null)
  const hover = useSyncExternalStore(hoverBus?.subscribe ?? noopSubscribe, hoverBus?.getSnapshot ?? nullSnapshot)

  const models = useMemo(() => {
    if (!state) return []
    const srcMap = new Map(state.source.paragraphs.map(p => [p.id, p]))
    const list: ParagraphPairingModel[] = []
    for (const layout of state.layouts) {
      if (!layout.fits) continue
      const tr = state.translations.get(layout.id)
      const src = srcMap.get(layout.id)
      if (tr === undefined || src === undefined) continue
      list.push(buildParagraphPairingModel(src, tr, layout))
    }
    return list
  }, [state])

  useEffect(() => {
    if (!hoverBus || !state || models.length === 0) return undefined
    const pageEl = layerRef.current?.parentElement
    if (!pageEl) return undefined

    const onMove = (event: PointerEvent): void => {
      if (event.buttons !== 0) return
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed && sel.toString().trim() !== '') return
      if (event.target instanceof Element && event.target.closest('[data-pdf-chrome]')) return
      const rect = pageEl.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const ptX = ((event.clientX - rect.left) / rect.width) * state.source.width
      const ptY = ((event.clientY - rect.top) / rect.height) * state.source.height
      const hit = hitTestSourceSentence(models, ptX, ptY)
      if (!hit) {
        const cur = hoverBus.getSnapshot()
        if (cur && cur.fromRole === 'source' && cur.pageIndex === state.source.index) {
          hoverBus.setHover(null)
        }
        return
      }
      const { model, sourceSentenceIndex } = hit
      const pairedTr = mapPairedSentenceIndexes(
        sourceSentenceIndex,
        model.sourceSentences.length,
        model.translatedSentences.length,
      )
      const span = model.sourceSentences[sourceSentenceIndex]
      hoverBus.setHover({
        pageIndex: state.source.index,
        paragraphId: model.paragraphId,
        fromRole: 'source',
        sourceSentenceIndexes: [sourceSentenceIndex],
        translatedSentenceIndexes: pairedTr,
        sourceFull: model.sourceFull,
        sourceRange: span ? { start: span.start, end: span.end } : null,
        sourceQuote: span?.text ?? '',
      })
    }

    const onLeave = (): void => {
      const cur = hoverBus.getSnapshot()
      if (cur && cur.fromRole === 'source' && cur.pageIndex === state.source.index) {
        hoverBus.setHover(null)
      }
    }

    pageEl.addEventListener('pointermove', onMove, { passive: true })
    pageEl.addEventListener('pointerleave', onLeave)
    return () => {
      pageEl.removeEventListener('pointermove', onMove)
      pageEl.removeEventListener('pointerleave', onLeave)
    }
  }, [hoverBus, state, models])

  if (!state || !hoverBus || width <= 0 || height <= 0) return null
  const sx = width / state.source.width
  const sy = height / state.source.height

  const activeBoxes =
    hover !== null && hover.pageIndex === state.source.index
      ? models
          .filter(m => m.paragraphId === hover.paragraphId)
          .flatMap((m) => {
            const set = new Set(hover.sourceSentenceIndexes)
            return m.sourceSentences.filter(s => set.has(s.index)).flatMap(s => s.boxes)
          })
      : []

  return (
    <div ref={layerRef} className="pointer-events-none absolute inset-0 z-[2]" data-source-sentence-pairing>
      {activeBoxes.map((box, idx) => (
        <span
          key={idx}
          data-source-sentence-highlight
          aria-hidden
          className="pointer-events-none absolute rounded-[2px] bg-amber-300/35 ring-1 ring-amber-500/45 dark:bg-amber-400/25 dark:ring-amber-300/45"
          style={{
            left: box.x * sx - 1,
            top: box.y * sy - 1,
            width: box.w * sx + 2,
            height: box.h * sy + 2,
          }}
        />
      ))}
    </div>
  )
})
