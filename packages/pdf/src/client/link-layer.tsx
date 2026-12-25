/**
 * Per-page overlay for PDF link annotations (citations, figure/section refs,
 * external URLs), augmented with:
 * - Citation Hover Cards (`[1]`, `[12]`, author-year bibliography links)
 * - Internal Destination Floating Previews (cropped snapshot around target Y)
 * - Jump-Back stack origin recording on internal link navigation
 */
import {
  PdfActionType,
  PdfAnnotationSubtype,
  PdfZoomMode,
} from '@embedpdf/models'
import type {
  PdfAnnotationObject,
  PdfDestinationObject,
  PdfDocumentObject,
  PdfEngine,
  PdfLinkAnnoObject,
  PdfLinkTarget,
} from '@embedpdf/models'
import { useDocumentState } from '@embedpdf/core/react'
import { useAnnotation } from '@embedpdf/plugin-annotation/react'
import { useScroll } from '@embedpdf/plugin-scroll/react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { CitationHoverCard } from './citation-hover-card'
import {
  matchCitationText,
  matchDestinationToReference,
  type PdfCitationCheckResult,
  type PdfReferenceItem,
  type SimpleTextRun,
} from './citations'
import { computeDestinationPreviewRegion } from './link-preview'
import { LinkPreviewCard } from './link-preview-card'
import { linkTargetUrl } from './link-target'
import type { PdfPaperTone } from './page-theme'
import { renderPdfRegionCrop } from './region-crop'
import { scrollToPdfPoint } from './scroll-point'

type PdfT = PropsLocale<'agentero.pdf'>['t']

export function isLinkObject(
  object: PdfAnnotationObject,
): object is PdfLinkAnnoObject {
  return object.type === PdfAnnotationSubtype.LINK
}

function externalUrl(link: PdfLinkAnnoObject): string | null {
  const target = link.target
  if (target?.type !== 'action' || target.action.type !== PdfActionType.URI) {
    return null
  }
  return linkTargetUrl(target)
}

/**
 * Extract the destination page + anchor position from a link target, if any.
 * Coordinates are PDF-native (origin bottom-left).
 */
export function getLinkDestination(
  target: PdfLinkTarget | undefined,
): { pageIndex: number; pdfX: number | null; pdfY: number } | null {
  if (!target) return null
  let destination: PdfDestinationObject | null = null
  if (target.type === 'destination') {
    destination = target.destination
  } else if (
    target.type === 'action' &&
    target.action.type === PdfActionType.Goto
  ) {
    destination = target.action.destination
  }
  if (!destination) return null
  if (destination.zoom.mode === PdfZoomMode.XYZ) {
    return {
      pageIndex: destination.pageIndex,
      pdfX: destination.zoom.params.x ?? null,
      pdfY: destination.zoom.params.y,
    }
  }
  const view = destination.view
  if (destination.zoom.mode === PdfZoomMode.FitRectangle && view.length >= 4) {
    return { pageIndex: destination.pageIndex, pdfX: view[0]!, pdfY: view[3]! }
  }
  if (destination.zoom.mode === PdfZoomMode.FitHorizontal && view.length >= 1) {
    return { pageIndex: destination.pageIndex, pdfX: null, pdfY: view[0]! }
  }
  return { pageIndex: destination.pageIndex, pdfX: null, pdfY: 0 }
}

const pageRunsCache = new Map<string, Promise<SimpleTextRun[]>>()
const previewImageCache = new Map<string, string>()

function getCachedPageRuns(
  engine: PdfEngine,
  docId: string,
  document: PdfDocumentObject,
  pageIndex: number,
): Promise<SimpleTextRun[]> {
  const key = `${docId}::${pageIndex}`
  const existing = pageRunsCache.get(key)
  if (existing) return existing
  const page = document.pages[pageIndex]
  if (!page) return Promise.resolve([])
  const promise = engine
    .getPageTextRuns(document, page)
    .toPromise()
    .then(({ runs }) =>
      (runs ?? []).map(r => ({
        text: r.text,
        rect: {
          x: r.rect.origin.x,
          y: r.rect.origin.y,
          w: r.rect.size.width,
          h: r.rect.size.height,
        },
      })),
    )
    .catch(() => [])
  if (pageRunsCache.size > 120) {
    const oldest = pageRunsCache.keys().next().value
    if (oldest !== undefined) pageRunsCache.delete(oldest)
  }
  pageRunsCache.set(key, promise)
  return promise
}

function textInsideLinkRect(
  runs: readonly SimpleTextRun[],
  linkRect: { origin: { x: number, y: number }, size: { width: number, height: number } },
): string {
  const lx0 = linkRect.origin.x - 2
  const ly0 = linkRect.origin.y - 2
  const lx1 = linkRect.origin.x + linkRect.size.width + 2
  const ly1 = linkRect.origin.y + linkRect.size.height + 2

  const hits = runs.filter((run) => {
    const cx = run.rect.x + run.rect.w / 2
    const cy = run.rect.y + run.rect.h / 2
    if (cx >= lx0 && cx <= lx1 && cy >= ly0 && cy <= ly1) return true
    const overlapW = Math.min(lx1, run.rect.x + run.rect.w) - Math.max(lx0, run.rect.x)
    const overlapH = Math.min(ly1, run.rect.y + run.rect.h) - Math.max(ly0, run.rect.y)
    return overlapW > 1 && overlapH > Math.min(linkRect.size.height, run.rect.h) * 0.45
  })
  if (hits.length === 0) return ''
  // If a run spans a full line containing `[12]`, slice or extract bracketed tokens near link X
  const joined = hits
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x)
    .map((run) => {
      if (run.rect.w <= linkRect.size.width * 2.4 + 14) return run.text
      // Long merged run: estimate character slice corresponding to [linkRect.origin.x, lx1]
      const ratio0 = Math.max(0, (linkRect.origin.x - run.rect.x) / Math.max(1, run.rect.w))
      const ratio1 = Math.min(1, (linkRect.origin.x + linkRect.size.width - run.rect.x) / Math.max(1, run.rect.w))
      const start = Math.max(0, Math.floor(ratio0 * run.text.length) - 2)
      const end = Math.min(run.text.length, Math.ceil(ratio1 * run.text.length) + 2)
      return run.text.slice(start, end)
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()

  const bracketMatch = /\[[\d\s,–—-]+\]|\([^()]*(?:19|20)\d{2}[a-z]?[^()]*\)/.exec(joined)
  return bracketMatch ? bracketMatch[0] : joined
}

type HoverCardState =
  | {
      kind: 'citation'
      anchor: { x: number, y: number }
      matched: PdfReferenceItem[]
      destination: { pageIndex: number, pdfX: number | null, pdfY: number }
    }
  | {
      kind: 'preview'
      anchor: { x: number, y: number }
      targetPage: number
      destination: { pageIndex: number, pdfX: number | null, pdfY: number }
      imageDataUrl?: string
      loading: boolean
    }

export function PdfLinkLayer({
  docId,
  pageIndex,
  pageWidth,
  pageHeight,
  engine,
  pdfTone = 'white',
  references = [],
  verdicts,
  onRecordJumpOrigin,
  onImportReference,
  onOpenPaper,
  t,
}: {
  docId: string
  pageIndex: number
  pageWidth: number
  pageHeight: number
  engine?: PdfEngine
  pdfTone?: PdfPaperTone
  references?: readonly PdfReferenceItem[]
  verdicts?: ReadonlyMap<string, PdfCitationCheckResult>
  onRecordJumpOrigin?: () => void
  onImportReference?: (ref: PdfReferenceItem) => Promise<void>
  onOpenPaper?: (paperPath: string) => void
  t: PdfT
}): ReactNode {
  const { state } = useAnnotation(docId)
  const scroll = useScroll(docId)
  const documentState = useDocumentState(docId)
  const [hoverState, setHoverState] = useState<HoverCardState | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoverSeqRef = useRef(0)

  const clearTimers = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
  }, [])

  useEffect(() => () => {
    clearTimers()
    hoverSeqRef.current += 1
  }, [clearTimers])

  const scheduleClose = useCallback(() => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      hoverSeqRef.current += 1
      setHoverState(null)
    }, 160)
  }, [])

  const keepCardOpen = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const navigateToDestination = useCallback((destination: { pageIndex: number, pdfX: number | null, pdfY: number }) => {
    clearTimers()
    hoverSeqRef.current += 1
    setHoverState(null)
    onRecordJumpOrigin?.()
    const height = documentState?.document?.pages[destination.pageIndex]?.size.height
    scrollToPdfPoint(
      scroll.provides,
      destination.pageIndex,
      height === undefined || !Number.isFinite(destination.pdfY) || destination.pdfY <= 0
        ? undefined
        : { x: destination.pdfX ?? 0, y: Math.max(0, height - destination.pdfY) },
    )
  }, [clearTimers, onRecordJumpOrigin, documentState?.document, scroll.provides])

  const handleLinkEnter = useCallback((
    event: MouseEvent<HTMLButtonElement>,
    link: PdfLinkAnnoObject,
  ) => {
    if (externalUrl(link) !== null) return
    const destination = getLinkDestination(link.target)
    if (!destination) return
    const doc = documentState?.document
    if (!doc || !engine) return

    keepCardOpen()
    if (openTimerRef.current) clearTimeout(openTimerRef.current)
    const btnRect = event.currentTarget.getBoundingClientRect()
    const anchor = {
      x: btnRect.left + btnRect.width / 2,
      y: btnRect.top,
    }
    const token = hoverSeqRef.current + 1
    hoverSeqRef.current = token

    openTimerRef.current = setTimeout(() => {
      openTimerRef.current = null
      void (async () => {
        const destPage = doc.pages[destination.pageIndex]
        if (!destPage) return
        const runs = await getCachedPageRuns(engine, docId, doc, pageIndex)
        if (hoverSeqRef.current !== token) return

        const linkText = textInsideLinkRect(runs, link.rect)
        let matched = linkText !== '' ? matchCitationText(linkText, references) : []
        if (matched.length === 0 && references.length > 0 && Number.isFinite(destination.pdfY) && destination.pdfY > 0) {
          const topY = Math.max(0, destPage.size.height - destination.pdfY)
          const byDest = matchDestinationToReference(
            { pageIndex: destination.pageIndex, topY, leftX: destination.pdfX },
            references,
          )
          if (byDest) matched = [byDest]
        }

        if (matched.length > 0) {
          setHoverState({
            kind: 'citation',
            anchor,
            matched,
            destination,
          })
          return
        }

        const preview = computeDestinationPreviewRegion({
          pageIndex: destination.pageIndex,
          pdfX: destination.pdfX,
          pdfY: destination.pdfY,
          pageWidthPt: destPage.size.width,
          pageHeightPt: destPage.size.height,
        })
        const cacheKey = `${docId}::${preview.pageIndex}::${preview.region.x.toFixed(3)},${preview.region.y.toFixed(3)},${preview.region.w.toFixed(3)},${preview.region.h.toFixed(3)}`
        const cachedImg = previewImageCache.get(cacheKey)
        if (cachedImg !== undefined) {
          setHoverState({
            kind: 'preview',
            anchor,
            targetPage: destination.pageIndex + 1,
            destination,
            imageDataUrl: cachedImg,
            loading: false,
          })
          return
        }

        setHoverState({
          kind: 'preview',
          anchor,
          targetPage: destination.pageIndex + 1,
          destination,
          loading: true,
        })

        try {
          const cropped = await renderPdfRegionCrop({
            engine,
            document: doc,
            pageIndex: preview.pageIndex,
            region: preview.region,
            maxEdgePx: 880,
            preferredScale: 2,
          })
          if (hoverSeqRef.current !== token) return
          if (previewImageCache.size > 80) {
            const oldest = previewImageCache.keys().next().value
            if (oldest !== undefined) previewImageCache.delete(oldest)
          }
          previewImageCache.set(cacheKey, cropped.dataUrl)
          setHoverState({
            kind: 'preview',
            anchor,
            targetPage: destination.pageIndex + 1,
            destination,
            imageDataUrl: cropped.dataUrl,
            loading: false,
          })
        } catch {
          if (hoverSeqRef.current === token) {
            setHoverState(null)
          }
        }
      })()
    }, 140)
  }, [documentState?.document, engine, keepCardOpen, docId, pageIndex, references])

  const links = useMemo(() => {
    return Object.values(state.byUid).flatMap(({ object }) => {
      if (!isLinkObject(object)) return []
      if (object.pageIndex !== pageIndex) return []
      if (object.target === undefined) return []
      return [object]
    })
  }, [state.byUid, pageIndex])

  if (links.length === 0 || pageWidth <= 0 || pageHeight <= 0) return null

  return (
    <>
      {links.map((link) => {
        const { rect } = link
        return (
          <button
            key={`${link.id}-${pageIndex}-${rect.origin.x}-${rect.origin.y}-${rect.size.width}-${rect.size.height}`}
            type="button"
            tabIndex={-1}
            aria-label={t('linkAria')}
            data-pdf-link
            className="absolute z-[3] cursor-pointer rounded-[2px] border-0 bg-transparent p-0 hover:bg-primary/10"
            style={{
              left: `${(rect.origin.x / pageWidth) * 100}%`,
              top: `${(rect.origin.y / pageHeight) * 100}%`,
              width: `${(rect.size.width / pageWidth) * 100}%`,
              height: `${(rect.size.height / pageHeight) * 100}%`,
            }}
            onMouseEnter={event => handleLinkEnter(event, link)}
            onMouseLeave={scheduleClose}
            onClick={(event) => {
              event.stopPropagation()
              const url = externalUrl(link)
              if (url !== null) {
                window.open(url, '_blank', 'noopener,noreferrer')
                return
              }
              const destination = getLinkDestination(link.target)
              if (destination === null) return
              navigateToDestination(destination)
            }}
          />
        )
      })}
      {hoverState?.kind === 'citation' ? (
        <CitationHoverCard
          anchor={hoverState.anchor}
          matched={hoverState.matched}
          verdicts={verdicts ?? new Map()}
          onJumpToDestination={(ref) => {
            if (ref?.page !== undefined && ref.rect !== undefined) {
              clearTimers()
              hoverSeqRef.current += 1
              setHoverState(null)
              onRecordJumpOrigin?.()
              const size = documentState?.document?.pages[ref.page - 1]?.size
              const pt = ref.rect.space === 'pt'
                ? { x: ref.rect.x, y: ref.rect.y }
                : size
                  ? { x: ref.rect.x * size.width, y: ref.rect.y * size.height }
                  : undefined
              scrollToPdfPoint(scroll.provides, ref.page - 1, pt)
              return
            }
            navigateToDestination(hoverState.destination)
          }}
          onImportReference={onImportReference ?? (async () => {})}
          onOpenPaper={onOpenPaper ?? (() => {})}
          onPointerEnter={keepCardOpen}
          onPointerLeave={scheduleClose}
          t={t}
        />
      ) : hoverState?.kind === 'preview' ? (
        <LinkPreviewCard
          anchor={hoverState.anchor}
          targetPage={hoverState.targetPage}
          imageDataUrl={hoverState.imageDataUrl}
          loading={hoverState.loading}
          pdfTone={pdfTone}
          onJump={() => navigateToDestination(hoverState.destination)}
          onPointerEnter={keepCardOpen}
          onPointerLeave={scheduleClose}
          t={t}
        />
      ) : null}
    </>
  )
}
