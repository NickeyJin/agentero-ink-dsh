import { createPluginRegistration } from '@embedpdf/core'
import { EmbedPDF, useDocumentState } from '@embedpdf/core/react'
import type { PdfEngine } from '@embedpdf/models'
import { AnnotationPluginPackage } from '@embedpdf/plugin-annotation/react'
import { BookmarkPluginPackage } from '@embedpdf/plugin-bookmark/react'
import {
  DocumentContent,
  DocumentManagerPluginPackage,
} from '@embedpdf/plugin-document-manager/react'
import {
  GlobalPointerProvider,
  InteractionManagerPluginPackage,
  PagePointerProvider,
} from '@embedpdf/plugin-interaction-manager/react'
import { RenderLayer, RenderPluginPackage } from '@embedpdf/plugin-render/react'
import { SearchPluginPackage } from '@embedpdf/plugin-search/react'
import {
  type PageLayout,
  Scroller,
  ScrollPluginPackage,
  ScrollStrategy,
  useScroll,
  useScrollCapability,
} from '@embedpdf/plugin-scroll/react'
import {
  SelectionLayer,
  SelectionPluginPackage,
  useSelectionCapability,
} from '@embedpdf/plugin-selection/react'
import { SpreadMode, SpreadPluginPackage } from '@embedpdf/plugin-spread/react'
import { TilingLayer, TilingPluginPackage } from '@embedpdf/plugin-tiling/react'
import { useViewportCapability, Viewport, ViewportPluginPackage } from '@embedpdf/plugin-viewport/react'
import {
  useZoom,
  ZoomGestureWrapper,
  ZoomMode,
  ZoomPluginPackage,
} from '@embedpdf/plugin-zoom/react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Check, TriangleAlert, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { EditableBookmark } from './bookmark'
import { Button } from './button'
import type { PdfCitationCheckResult, PdfReferenceItem } from './citations'
import { CommentCards } from './comment-cards'
import { cn } from './cn'
import { scrollShare, scrollTarget, type ComparePaneId, type CompareSync } from './compare-sync'
import { loadPdfEngine } from './engine'
import { PdfFindLayer, PdfSearchLayer } from './find'
import {
  INK_DEFAULT_COLOR,
  INK_DEFAULT_WIDTH,
  type InkSaveStatus,
  type InkStroke,
  type InkTool,
} from './ink-core'
import { InkLayer } from './ink-layer'
import { InkToolbar } from './ink-toolbar'
import { PdfJumpBackPill } from './jump-back-pill'
import {
  createJumpBackStack,
  peekJumpOrigin,
  popJumpOrigin,
  pushJumpOrigin,
  type JumpBackStack,
} from './jump-back-stack'
import { PdfLinkLayer } from './link-layer'
import { PdfOutlineLayer } from './outline'
import { scrollToPdfPoint } from './scroll-point'
import { PanDragHandler } from './pan-handler'
import {
  PageRegionSelectSurface,
  RegionSelectHintPill,
  type RegionCropDraft,
} from './region-select-layer'
import {
  PageTranslationOverlay,
  SourceSentencePairingOverlay,
} from './translation/page-overlay'
import type { SentenceHoverBus } from './translation/sentence-pairing'
import { usePageTranslation, type TranslatedPage } from './translation/use-page-translation'
import {
  PDF_PAGE_RASTER_DARK_CLASS,
  PDF_PAPER_SHELL_CLASS,
  type PdfPaperTone,
} from './page-theme'
import { PdfBottomBar } from './pdf-bottom-bar'
import { DEFAULT_HIGHLIGHT_COLOR, highlightFill } from './palette'
import { PDF_CHROME_CHIP, PDF_FLOAT_CARD } from './pdf-chrome-surface'
import type { PaintMark, PdfPageSize, PdfRect } from './pdf-panel'
import { TranslateCardPin } from './translate-card'
import { nextPdfWheelZoom, PDF_ZOOM_MAX, PDF_ZOOM_MIN } from './zoom'

/** Marks a rendered page so the selection menu can map page points to the screen. */
const EMBED_PAGE_ATTR = 'data-embed-pdf-page'

/** Translation / compare panes render read-only ink and never draw. */
const ignoreInkStroke = (_stroke: InkStroke): void => {}
const ignoreInkErase = (_ids: readonly string[]): void => {}

type PdfT = PropsLocale<'agentero.pdf'>['t']

export interface SelectionHit {
  quote: string
  page: number
  /** Page-point rectangles from the live selection. */
  rects: PdfRect[]
  /** Page size at scale 1, for normalizing per-id mark anchors. */
  pageWidth: number
  pageHeight: number
  screenX: number
  screenY: number
}

export interface EmbedReaderProps {
  /** `source` owns selection, marks, find and outline; `translation` is the 对照 side. */
  role: ComparePaneId
  bytes: ArrayBuffer
  /** EmbedPDF document id; unique per pane because both panes share one PDFium engine. */
  docId: string
  /** Vault ref of the paper, for its semantic layout. */
  paperRef: string
  marks: readonly PaintMark[]
  pdfTone: PdfPaperTone
  onSetPdfTone: (tone: PdfPaperTone) => void
  onSelect?: (hit: SelectionHit) => void
  /** The live text selection went away; the floating menu must hide. */
  onDeselect?: () => void
  /** Persist the outline back into the PDF; resolves after the host wrote it. */
  saveBookmarks?: (nodes: EditableBookmark[]) => Promise<void>
  /** Controlled visibility of the left outline panel (driven by `PdfLeftToolbar`). */
  outlineOpen?: boolean
  /** Translate one paragraph through the host. */
  translate: (text: string, signal?: AbortSignal) => Promise<string>
  loadLayout: (ref: string, signal?: AbortSignal) => Promise<unknown>
  /** Translation run identity (paper × target × engine). */
  translationIdentity: string
  /** This pane drives the shared run (pages it translates are reused by the other pane). */
  runTranslation: boolean
  /** Paint translated paragraphs over this pane's pages. */
  showTranslation: boolean
  /** Shared sentence hover bus for `译文` Source Peek and `对照` dual-pane sentence pairing. */
  sentenceHoverBus?: SentenceHoverBus
  /** 对照 scroll / zoom bus; absent outside comparison. */
  sync?: CompareSync
  /** Small label naming what this pane shows (对照 only). */
  paneLabel?: string
  /** Pinned translation chip, drawn inside the page so it scrolls with it. */
  translatePin?: {
    page: number
    rects: PdfRect[]
    pageSize: PdfPageSize
    onOpen: (screen: { x: number, y: number }) => void
  }
  menu?: ReactNode
  /** Increment after a mark is saved so the blue selection does not cover it. */
  selectionClearVersion: number
  /** Scroll a mark's first rect into view; a new nonce repeats the jump. */
  jump?: MarkJump
  /** Region crop mode state (`source` pane). */
  regionSelectActive?: boolean
  onToggleRegionSelect?: () => void
  onExitRegionSelect?: () => void
  regionDraft?: RegionCropDraft
  onRegionDraftChange?: (draft: RegionCropDraft | undefined) => void
  /** Bibliography entries & citation-check verdicts for link hover cards. */
  references?: readonly PdfReferenceItem[]
  verdicts?: ReadonlyMap<string, PdfCitationCheckResult>
  onImportReference?: (ref: PdfReferenceItem) => Promise<void>
  onOpenPaper?: (paperPath: string) => void
  // --- Handwriting (ink) -------------------------------------------------
  /** Every stroke of the current paper; pages pick their own by `page`. */
  strokes?: readonly InkStroke[]
  /** Handwriting mode: page canvases capture pen/mouse input. */
  inkMode?: boolean
  /** The paper's ink document finished loading (drawing is disabled before). */
  inkReady?: boolean
  inkLoadError?: string
  inkSaveStatus?: InkSaveStatus
  inkSaveError?: string
  canUndoInk?: boolean
  canRedoInk?: boolean
  onToggleInk?: () => void
  /** Active tool; PdfPanel controls it so keyboard shortcuts can toggle it. */
  inkTool?: InkTool
  onInkToolChange?: (tool: InkTool) => void
  /** A finished pen stroke for the current paper. */
  onInkStroke?: (stroke: InkStroke) => void
  /** Ids of strokes touched by the eraser path. */
  onInkErase?: (ids: readonly string[]) => void
  onInkUndo?: () => void
  onInkRedo?: () => void
  onInkRetrySave?: () => void
  onInkRetryLoad?: () => void
  /**
   * Export feedback is owned by PdfPanel: the toolbar export button lives
   * beside the reader, so both entry points share one busy guard and notice.
   */
  exportNotice?: ExportNotice
  onDismissExportNotice?: () => void
  t: PdfT
}

/** Lightweight feedback shown under the top-right toolbar after an export. */
export interface ExportNotice {
  kind: 'ok' | 'error'
  text: string
  detail?: string
}

export interface MarkJump {
  page: number
  rect?: { x: number, y: number, w: number, h: number }
  space: 'norm' | 'pt'
  nonce: number
  /** Record pre-jump reading position onto the Jump-Back stack when true. */
  recordBack?: boolean
}

export function EmbedReader(props: EmbedReaderProps): ReactNode {
  const { bytes, docId, t } = props
  const [engine, setEngine] = useState<PdfEngine | undefined>(undefined)
  const [engineError, setEngineError] = useState('')

  useEffect(() => {
    let cancelled = false
    void loadPdfEngine().then((next) => {
      if (!cancelled) setEngine(next)
    }).catch((error: unknown) => {
      if (cancelled) return
      const text = error instanceof Error ? error.message : ''
      setEngineError(text === '' ? t('loadFailed') : text)
    })
    return () => { cancelled = true }
  }, [t])

  const buffer = useMemo(() => bytes.slice(0), [bytes])
  const plugins = useMemo(() => {
    const initialDocument = { buffer, documentId: docId, name: docId }
    return [
      createPluginRegistration(DocumentManagerPluginPackage, {
        initialDocuments: [initialDocument],
      }),
      createPluginRegistration(ViewportPluginPackage),
      createPluginRegistration(SpreadPluginPackage, {
        defaultSpreadMode: SpreadMode.None,
      }),
      createPluginRegistration(ScrollPluginPackage, {
        defaultBufferSize: 2,
        defaultStrategy: ScrollStrategy.Vertical,
      }),
      createPluginRegistration(RenderPluginPackage, {
        defaultImageType: 'image/bmp',
      }),
      createPluginRegistration(TilingPluginPackage),
      createPluginRegistration(ZoomPluginPackage, {
        defaultZoomLevel: ZoomMode.FitWidth,
        minZoom: PDF_ZOOM_MIN,
        maxZoom: PDF_ZOOM_MAX,
      }),
      createPluginRegistration(InteractionManagerPluginPackage),
      createPluginRegistration(SelectionPluginPackage, {
        marquee: { enabled: false },
      }),
      createPluginRegistration(SearchPluginPackage),
      createPluginRegistration(BookmarkPluginPackage),
      createPluginRegistration(AnnotationPluginPackage, {
        autoOpenLinks: false,
      }),
    ]
  }, [buffer, docId])

  if (engineError !== '') {
    return <p className="m-0 flex flex-1 items-center px-3 text-sm font-medium text-muted-foreground">{engineError}</p>
  }
  if (engine === undefined) {
    return <p className="m-0 flex flex-1 items-center px-3 text-sm font-medium text-muted-foreground">{t('loading')}</p>
  }

  return (
    <EmbedPDF key={docId} engine={engine} plugins={plugins}>
      <DocumentContent documentId={docId}>
        {({ isLoaded, isError, documentState }) => {
          if (isError) {
            const detail = documentState.error ?? ''
            return (
              <p className="m-0 flex flex-1 items-center px-3 text-sm font-medium text-muted-foreground">
                {detail === '' ? t('loadFailed') : detail}
              </p>
            )
          }
          if (!isLoaded) {
            return <p className="m-0 flex flex-1 items-center px-3 text-sm font-medium text-muted-foreground">{t('loading')}</p>
          }
          return <ReaderChrome {...props} engine={engine} />
        }}
      </DocumentContent>
    </EmbedPDF>
  )
}

type ReaderChromeProps = EmbedReaderProps & { engine: PdfEngine }

/**
 * Follow the other 对照 pane: publish this pane's scroll share and zoom while
 * the reader drives it, and apply the other pane's while it follows.
 */
function useCompareSync(sync: CompareSync | undefined, role: ComparePaneId, docId: string, hostRef: React.RefObject<HTMLDivElement | null>, zoomLevel: number, requestZoom: ((level: number) => void) | undefined): void {
  const { provides: viewport } = useViewportCapability()
  const zoomRef = useRef(zoomLevel)
  zoomRef.current = zoomLevel
  const requestZoomRef = useRef(requestZoom)
  requestZoomRef.current = requestZoom

  useEffect(() => {
    const host = hostRef.current
    if (sync === undefined || host === null) return undefined
    const drive = (): void => { sync.drive(role) }
    const events = ['pointerdown', 'wheel', 'keydown', 'touchstart', 'focusin'] as const
    for (const name of events) host.addEventListener(name, drive, { passive: true, capture: true })
    return () => { for (const name of events) host.removeEventListener(name, drive, { capture: true }) }
  }, [sync, role, hostRef])

  useEffect(() => {
    if (sync === undefined || viewport === null) return undefined
    const scope = viewport.forDocument(docId)
    const apply = (share: { x: number, y: number }): void => {
      const metrics = scope.getMetrics()
      scope.scrollTo({ ...scrollTarget(share, metrics), behavior: 'instant' })
    }
    const offScroll = scope.onScrollChange(() => {
      sync.publish({ from: role, scroll: scrollShare(scope.getMetrics()) })
    })
    if (sync.driver() === role) sync.publish({ from: role, scroll: scrollShare(scope.getMetrics()), zoom: zoomRef.current })
    const offSync = sync.subscribe(role, (event) => {
      if (event.zoom !== undefined && Math.abs(event.zoom - zoomRef.current) > 0.001) {
        requestZoomRef.current?.(event.zoom)
        const share = sync.last().scroll
        if (share !== undefined) requestAnimationFrame(() => { requestAnimationFrame(() => { apply(share) }) })
      }
      if (event.scroll !== undefined) apply(event.scroll)
    })
    const initial = sync.last()
    let frame = 0
    if (sync.driver() !== role && (initial.scroll !== undefined || initial.zoom !== undefined)) {
      frame = requestAnimationFrame(() => {
        if (initial.zoom !== undefined && Math.abs(initial.zoom - zoomRef.current) > 0.001) requestZoomRef.current?.(initial.zoom)
        frame = requestAnimationFrame(() => { if (initial.scroll !== undefined) apply(initial.scroll) })
      })
    }
    return () => {
      cancelAnimationFrame(frame)
      offScroll()
      offSync()
    }
  }, [sync, viewport, docId, role])

  useEffect(() => {
    sync?.publish({ from: role, zoom: zoomLevel })
  }, [sync, role, zoomLevel])
}

function ReaderChrome(props: ReaderChromeProps): ReactNode {
  const {
    role,
    docId,
    paperRef,
    marks,
    pdfTone,
    onSetPdfTone,
    onSelect,
    onDeselect,
    saveBookmarks,
    outlineOpen,
    translate,
    loadLayout,
    translatePin,
    menu,
    selectionClearVersion,
    engine,
    sync,
    sentenceHoverBus,
    regionSelectActive,
    onToggleRegionSelect,
    onExitRegionSelect,
    regionDraft,
    onRegionDraftChange,
    references,
    verdicts,
    onImportReference,
    onOpenPaper,
    t,
  } = props
  const source = role === 'source'
  const hostRef = useRef<HTMLDivElement>(null)
  const pageFocusedRef = useRef(false)
  const [pageField, setPageField] = useState('1')
  const scroll = useScroll(docId)
  const zoom = useZoom(docId)
  const { provides: viewportCap } = useViewportCapability()
  const { provides: selection } = useSelectionCapability()
  const page = scroll.state.currentPage
  const pageRef = useRef(page)
  pageRef.current = page
  const total = scroll.state.totalPages
  const zoomLevel = zoom.state.currentZoomLevel
  const zoomRef = useRef(zoomLevel)
  zoomRef.current = zoomLevel
  const documentState = useDocumentState(docId)
  const documentStateRef = useRef(documentState)
  documentStateRef.current = documentState
  // PdfPanel owns the active tool so Ctrl+Alt+Shift+E can toggle it. The local
  // fallback keeps EmbedReader usable on its own when no parent controls it.
  const [fallbackInkTool, setFallbackInkTool] = useState<InkTool>('pen')
  const inkTool = props.inkTool ?? fallbackInkTool
  const setInkTool = (tool: InkTool): void => {
    if (props.onInkToolChange !== undefined) props.onInkToolChange(tool)
    else setFallbackInkTool(tool)
  }
  const [inkColor, setInkColor] = useState<string>(INK_DEFAULT_COLOR)
  const [inkWidth, setInkWidth] = useState<number>(INK_DEFAULT_WIDTH)
  const exportNotice = props.exportNotice
  const dismissExportNotice = props.onDismissExportNotice
  const zoomProvides = zoom.provides
  const requestZoom = useCallback((level: number) => { zoomProvides?.requestZoom(level) }, [zoomProvides])

  /**
   * Ctrl/Cmd + wheel zoom. The upstream ZoomGestureWrapper computes
   * `1 - deltaY * 0.01`, so a normal mouse notch (deltaY ±100) becomes a 0×
   * or 2× multiplier and jumps straight between presets. Handle wheel here in
   * small exponential steps around the pointer; the wrapper below keeps only
   * its pinch gesture.
   */
  useEffect(() => {
    const host = hostRef.current
    if (!host || !zoomProvides) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      if (event.deltaY === 0) return
      const current = zoomProvides.getState().currentZoomLevel
      const next = nextPdfWheelZoom(current, event.deltaY, event.deltaMode)
      if (next === current) return
      const rect = host.getBoundingClientRect()
      zoomProvides.requestZoom(next, {
        vx: event.clientX - rect.left,
        vy: event.clientY - rect.top,
      })
    }
    host.addEventListener('wheel', onWheel, { passive: false })
    return () => host.removeEventListener('wheel', onWheel)
  }, [docId, zoomProvides])

  const [jumpBackStack, setJumpBackStack] = useState<JumpBackStack>(() => createJumpBackStack())
  const jumpBackStackRef = useRef(jumpBackStack)
  jumpBackStackRef.current = jumpBackStack

  useEffect(() => {
    const empty = createJumpBackStack()
    jumpBackStackRef.current = empty
    setJumpBackStack(empty)
  }, [docId])

  const recordJumpOrigin = useCallback(() => {
    if (!source) return
    const currentPage = Math.max(1, pageRef.current)
    let scrollTop = 0
    let scrollLeft = 0
    try {
      const metrics = viewportCap?.forDocument(docId).getMetrics()
      if (metrics) {
        scrollTop = metrics.scrollTop
        scrollLeft = metrics.scrollLeft
      }
    } catch {
      return
    }
    setJumpBackStack((prev) => {
      const next = pushJumpOrigin(prev, { page: currentPage, scrollTop, scrollLeft })
      jumpBackStackRef.current = next
      return next
    })
  }, [source, viewportCap, docId])

  const handleJumpBack = useCallback(() => {
    const popped = popJumpOrigin(jumpBackStackRef.current)
    if (!popped) return
    jumpBackStackRef.current = popped.stack
    setJumpBackStack(popped.stack)
    sync?.drive(role)
    try {
      if (viewportCap) {
        viewportCap.forDocument(docId).scrollTo({
          x: popped.origin.scrollLeft ?? 0,
          y: popped.origin.scrollTop,
          behavior: 'instant',
        })
        return
      }
    } catch {
      // Fallback to page jump below
    }
    scroll.provides?.scrollToPage({ pageNumber: popped.origin.page })
  }, [sync, role, viewportCap, docId, scroll.provides])

  useCompareSync(sync, role, docId, hostRef, zoomLevel, requestZoom)

  // Anchor annotation/figure/wikilink jumps to the target rect, recording Jump-Back origin when requested.
  const jump = props.jump
  const scrollProvides = scroll.provides
  const positionKey = 'agentero:reading:' + docId
  const { provides: scrollCapability } = useScrollCapability()
  const [readyDoc, setReadyDoc] = useState('')
  const [restored, setRestored] = useState('')
  useEffect(() => scrollCapability?.onLayoutReady(event => {
    if (event.documentId === docId) setReadyDoc(event.documentId)
  }), [scrollCapability, docId])
  useEffect(() => {
    if (readyDoc !== docId || !total || !scrollProvides || !zoomProvides || restored === positionKey || !source) return
    let saved: { page: number, zoom: number } | null = null
    try { saved = JSON.parse(localStorage.getItem(positionKey) ?? 'null') } catch { /* optional */ }
    if (jump || !saved || !Number.isInteger(saved.page) || saved.page < 1 || saved.page > total) {
      setRestored(positionKey)
      return
    }
    // EmbedPDF resets the viewport on layout ready. Apply the stored page
    // after the zoom layout commits, before enabling persistence.
    if (saved.zoom >= 0.25 && saved.zoom <= 5 && saved.zoom !== zoomLevel) zoomProvides.requestZoom(saved.zoom)
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        scrollProvides.scrollToPage({ pageNumber: saved.page, behavior: 'instant' })
        setRestored(positionKey)
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [positionKey, readyDoc, docId, total, scrollProvides, zoomProvides, zoomLevel, source, jump, restored])
  useEffect(() => {
    if (!source || !page || !total || restored !== positionKey) return
    const timer = setTimeout(() => {
      try { localStorage.setItem(positionKey, JSON.stringify({ page, zoom: zoomLevel })) } catch { /* optional */ }
    }, 400)
    return () => clearTimeout(timer)
  }, [positionKey, page, total, zoomLevel, source, restored])
  useEffect(() => {
    if (jump === undefined) return
    if (jump.recordBack) {
      recordJumpOrigin()
    }
    const size = documentStateRef.current?.document?.pages[jump.page - 1]?.size
    const rect = jump.rect
    const point = rect === undefined || size === undefined
      ? undefined
      : jump.space === 'pt'
        ? { x: rect.x, y: rect.y }
        : { x: rect.x * size.width, y: rect.y * size.height }
    sync?.drive(role)
    scrollToPdfPoint(scrollProvides, jump.page - 1, point)
  }, [jump?.nonce, scrollProvides])

  useEffect(() => {
    if (selectionClearVersion === 0 || selection === null) return
    selection.forDocument(docId).clear()
  }, [selection, docId, selectionClearVersion])

  // Entering handwriting mode drops any live text selection so highlight
  // handles and the selection menu never sit on top of the pen canvas.
  useEffect(() => {
    if (!props.inkMode || selection === null) return
    selection.forDocument(docId).clear()
  }, [props.inkMode, selection, docId])

  useEffect(() => {
    if (pageFocusedRef.current) return
    if (page > 0) setPageField(String(page))
  }, [page])

  useEffect(() => {
    if (selection === null || onSelect === undefined || props.inkMode) return undefined
    const scope = selection.forDocument(docId)
    return scope.onEndSelection(() => {
      const pages = selection.getFormattedSelection(docId)
      const anchor = pages[pages.length - 1]
      if (anchor === undefined) return
      const host = hostRef.current
      const pageEl = host?.querySelector(`[${EMBED_PAGE_ATTR}="${anchor.pageIndex}"]`)
      let screenX = 0
      let screenY = 0
      if (pageEl instanceof HTMLElement) {
        const box = pageEl.getBoundingClientRect()
        const scale = zoomRef.current
        screenX = box.left + (anchor.rect.origin.x + anchor.rect.size.width / 2) * scale
        screenY = box.top + anchor.rect.origin.y * scale
      }
      const pageNumber = anchor.pageIndex + 1
      const rects: PdfRect[] = anchor.segmentRects.length > 0 ? anchor.segmentRects : [anchor.rect]
      const size = documentStateRef.current?.document?.pages[anchor.pageIndex]?.size
      void selection.getSelectedText(docId).toPromise().then((lines) => {
        const quote = (lines ?? []).join(' ').replace(/\s+/g, ' ').trim()
        if (quote === '') return
        onSelect({
          quote,
          page: pageNumber,
          rects,
          pageWidth: size !== undefined && size.width > 0 ? size.width : 0,
          pageHeight: size !== undefined && size.height > 0 ? size.height : 0,
          screenX,
          screenY,
        })
      }).catch(() => undefined)
    })
  }, [selection, docId, onSelect, props.inkMode])

  useEffect(() => {
    if (selection === null || onDeselect === undefined) return undefined
    const scope = selection.forDocument(docId)
    return scope.onSelectionChange((range) => {
      if (range === null) onDeselect()
    })
  }, [selection, docId, onDeselect])

  const commitPageField = (): void => {
    const parsed = Number.parseInt(pageField, 10)
    if (!Number.isFinite(parsed)) {
      setPageField(String(Math.max(page, 1)))
      return
    }
    const next = Math.min(Math.max(total, 1), Math.max(1, parsed))
    setPageField(String(next))
    scroll.provides?.scrollToPage({ pageNumber: next })
  }

  const translation = usePageTranslation({
    identity: props.translationIdentity,
    active: props.runTranslation,
    currentPage: Math.max(1, page),
    document: documentState?.document,
    engine,
    loadLayout: signal => loadLayout(paperRef, signal),
    translate,
  })
  const showTranslation = props.showTranslation
  const pages = translation.pages

  // Region crop and handwriting both own page pointers, so they are mutually
  // exclusive even if a caller flips one on while the other is still on.
  const regionActive = Boolean(source && regionSelectActive && !props.inkMode)
  const renderPage = useCallback((layout: PageLayout) => (
    <PdfPage
      documentId={docId}
      engine={engine}
      layout={layout}
      marks={source ? marks : []}
      pdfTone={pdfTone}
      selectable={source && !regionActive && !props.inkMode}
      translation={showTranslation ? pages.get(layout.pageIndex) : undefined}
      sourcePairingState={!showTranslation && source && sync !== undefined ? pages.get(layout.pageIndex) : undefined}
      sentenceHoverBus={sentenceHoverBus}
      translatePin={source ? translatePin : undefined}
      regionSelectActive={regionActive}
      regionDraft={source ? regionDraft : undefined}
      onRegionDraftChange={source ? onRegionDraftChange : undefined}
      references={references}
      verdicts={verdicts}
      onRecordJumpOrigin={source ? recordJumpOrigin : undefined}
      onImportReference={onImportReference}
      onOpenPaper={onOpenPaper}
      strokes={props.strokes ?? []}
      inkMode={props.inkMode === true}
      inkReady={props.inkReady === true}
      inkTool={inkTool}
      inkColor={inkColor}
      inkWidth={inkWidth}
      onInkStroke={props.onInkStroke ?? ignoreInkStroke}
      onInkErase={props.onInkErase ?? ignoreInkErase}
      t={t}
    />
  ), [
    docId,
    engine,
    marks,
    pdfTone,
    t,
    showTranslation,
    pages,
    translatePin,
    source,
    sync,
    sentenceHoverBus,
    regionActive,
    regionDraft,
    onRegionDraftChange,
    references,
    verdicts,
    recordJumpOrigin,
    onImportReference,
    onOpenPaper,
    props.strokes,
    props.inkMode,
    props.inkReady,
    props.onInkStroke,
    props.onInkErase,
    inkTool,
    inkColor,
    inkWidth,
  ])

  const currentTranslated = pages.get(Math.max(0, page - 1))
  const emptyPage = showTranslation && currentTranslated?.done === true && currentTranslated.source.paragraphs.length === 0

  return (
    <div className="relative h-full min-h-0">
      <div ref={hostRef} className="absolute inset-0">
        <Viewport documentId={docId} className="h-full bg-muted/40">
          <PanDragHandler hostRef={hostRef} disabled={props.inkMode} />
          <ZoomGestureWrapper documentId={docId} enableWheel={false}>
            <GlobalPointerProvider documentId={docId}>
              <Scroller documentId={docId} renderPage={renderPage} />
            </GlobalPointerProvider>
          </ZoomGestureWrapper>
        </Viewport>
      </div>
      {menu}
      {regionActive && onExitRegionSelect ? (
        <RegionSelectHintPill onExit={onExitRegionSelect} t={t} />
      ) : null}
      {source ? (
        <PdfJumpBackPill
          origin={peekJumpOrigin(jumpBackStack)}
          onJumpBack={handleJumpBack}
          t={t}
        />
      ) : null}
      {props.paneLabel === undefined ? null : (
        <div
          data-pdf-chrome
          className={cn('pointer-events-none absolute bottom-12 left-1/2 z-20 flex h-6 max-w-[60%] -translate-x-1/2 items-center rounded-md px-2 text-xs font-medium text-muted-foreground', PDF_CHROME_CHIP)}
        >
          <span className="truncate">{props.paneLabel}</span>
        </div>
      )}
      {source ? <PdfFindLayer docId={docId} hostRef={hostRef} t={t} /> : null}
      {emptyPage ? (
        <div data-pdf-chrome role="status" className={cn('absolute top-12 right-3 z-30 max-w-80 p-2 text-xs', PDF_FLOAT_CARD)}>
          {t('translationEmpty')}
        </div>
      ) : null}
      {props.inkMode ? (
        <InkToolbar
          tool={inkTool}
          color={inkColor}
          widthPx={inkWidth}
          onToolChange={setInkTool}
          onColorChange={(hex) => {
            setInkColor(hex)
            setInkTool('pen')
          }}
          onWidthChange={(px) => {
            setInkWidth(px)
          }}
          canUndo={props.canUndoInk === true}
          canRedo={props.canRedoInk === true}
          onUndo={() => { props.onInkUndo?.() }}
          onRedo={() => { props.onInkRedo?.() }}
          inkReady={props.inkReady === true}
          inkLoadError={props.inkLoadError ?? ''}
          saveStatus={props.inkSaveStatus ?? 'idle'}
          saveError={props.inkSaveError ?? ''}
          onRetrySave={() => { props.onInkRetrySave?.() }}
          onRetryLoad={() => { props.onInkRetryLoad?.() }}
          t={t}
        />
      ) : null}
      {exportNotice === undefined ? null : (
        <div
          data-pdf-chrome
          role={exportNotice.kind === 'error' ? 'alert' : 'status'}
          className={cn('absolute right-3 z-30 flex max-w-[min(24rem,calc(100%-1.5rem))] items-start gap-2 px-2.5 py-2 text-xs', emptyPage ? 'top-24' : 'top-12', PDF_FLOAT_CARD)}
        >
          {exportNotice.kind === 'ok'
            ? <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600" aria-hidden />
            : <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />}
          <div className="min-w-0 flex-1">
            <p className={cn('m-0 font-medium', exportNotice.kind === 'error' && 'text-destructive')}>{exportNotice.text}</p>
            {exportNotice.detail === undefined || exportNotice.detail === '' ? null : (
              <p className="m-0 mt-1 break-all text-muted-foreground">{exportNotice.detail}</p>
            )}
          </div>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            className="-mt-1 -mr-1 size-5"
            aria-label={t('close')}
            title={t('close')}
            onClick={() => { dismissExportNotice?.() }}
          >
            <X className="size-3" aria-hidden />
          </Button>
        </div>
      )}
      {source && saveBookmarks !== undefined ? (
        <PdfOutlineLayer
          docId={docId}
          currentPage={Math.max(page, 1)}
          onGoToPage={(pageNumber) => {
            recordJumpOrigin()
            scroll.provides?.scrollToPage({ pageNumber })
          }}
          onSave={saveBookmarks}
          open={outlineOpen}
          t={t}
        />
      ) : null}
      {source ? (
        <PdfBottomBar
          totalPages={total}
          pageField={pageField}
          onPageFieldChange={setPageField}
          pageFocusedRef={pageFocusedRef}
          onCommitPageField={commitPageField}
          pdfTone={pdfTone}
          onSetPdfTone={onSetPdfTone}
          zoomLevel={zoomLevel}
          onZoomChange={(level) => {
            sync?.drive(role)
            requestZoom(level)
          }}
          onFitWidth={() => {
            sync?.drive(role)
            zoomProvides?.requestZoom(ZoomMode.FitWidth)
          }}
          regionSelectActive={regionActive}
          onToggleRegionSelect={onToggleRegionSelect === undefined ? undefined : () => {
            // The panel's handler leaves handwriting first: both region select
            // and ink claim page pointers and cannot be active at the same time.
            onToggleRegionSelect()
          }}
          t={t}
        />
      ) : null}
    </div>
  )
}

function PdfPage(props: {
  documentId: string
  engine: PdfEngine
  layout: PageLayout
  marks: readonly PaintMark[]
  pdfTone: PdfPaperTone
  selectable: boolean
  translation: TranslatedPage | undefined
  sourcePairingState: TranslatedPage | undefined
  sentenceHoverBus: SentenceHoverBus | undefined
  translatePin: EmbedReaderProps['translatePin']
  strokes: readonly InkStroke[]
  inkMode: boolean
  inkReady: boolean
  inkTool: InkTool
  inkColor: string
  inkWidth: number
  onInkStroke: (stroke: InkStroke) => void
  onInkErase: (ids: readonly string[]) => void
  regionSelectActive: boolean
  regionDraft: RegionCropDraft | undefined
  onRegionDraftChange: ((draft: RegionCropDraft | undefined) => void) | undefined
  references: readonly PdfReferenceItem[] | undefined
  verdicts: ReadonlyMap<string, PdfCitationCheckResult> | undefined
  onRecordJumpOrigin: (() => void) | undefined
  onImportReference: ((ref: PdfReferenceItem) => Promise<void>) | undefined
  onOpenPaper: ((paperPath: string) => void) | undefined
  t: PdfT
}): ReactNode {
  const {
    documentId,
    engine,
    layout,
    marks,
    pdfTone,
    selectable,
    translation,
    sourcePairingState,
    sentenceHoverBus,
    translatePin,
    strokes,
    inkMode,
    inkReady,
    inkTool,
    inkColor,
    inkWidth,
    onInkStroke,
    onInkErase,
    regionSelectActive,
    regionDraft,
    onRegionDraftChange,
    references,
    verdicts,
    onRecordJumpOrigin,
    onImportReference,
    onOpenPaper,
    t,
  } = props
  const documentState = useDocumentState(documentId)
  const size = documentState?.document?.pages[layout.pageIndex]?.size
  const cssW = layout.rotatedWidth || layout.width
  const cssH = layout.rotatedHeight || layout.height
  const pageNumber = layout.pageIndex + 1
  const pageMarks = marks.filter(mark => mark.page === pageNumber)
  const pageStrokes = useMemo(
    () => strokes.filter(stroke => stroke.page === pageNumber),
    [strokes, pageNumber],
  )
  const pageSize = {
    width: size?.width && size.width > 0 ? size.width : cssW,
    height: size?.height && size.height > 0 ? size.height : cssH,
  }
  const dark = pdfTone === 'dark'
  const pinRect = translatePin !== undefined && translatePin.page === pageNumber
    ? translatePin.rects[0]
    : undefined
  const pinX = pinRect !== undefined && translatePin !== undefined && translatePin.pageSize.width > 0
    ? (pinRect.origin.x + pinRect.size.width) / translatePin.pageSize.width
    : 0
  const pinY = pinRect !== undefined && translatePin !== undefined && translatePin.pageSize.height > 0
    ? pinRect.origin.y / translatePin.pageSize.height
    : 0

  const overlays = pageMarks.flatMap(mark => mark.rects.map((rect, index) => {
    const x = mark.space === 'pt' ? rect.x / pageSize.width : rect.x
    const y = mark.space === 'pt' ? rect.y / pageSize.height : rect.y
    const w = mark.space === 'pt' ? rect.w / pageSize.width : rect.w
    const h = mark.space === 'pt' ? rect.h / pageSize.height : rect.h
    const isVisualRegion = mark.kind === 'visual' || mark.kind === 'region'
    const color = mark.kind === 'translate'
      ? 'rgba(80, 140, 255, 0.28)'
      : mark.kind === 'ask'
        ? 'rgba(80, 180, 120, 0.22)'
        : isVisualRegion
          ? 'rgba(139, 92, 246, 0.12)'
          : highlightFill(mark.color ?? DEFAULT_HIGHLIGHT_COLOR)
    return (
      <div
        key={`${mark.id}:${index}`}
        data-mark-id={mark.id}
        className={cn(
          'pointer-events-none absolute z-[1]',
          isVisualRegion && 'rounded-[2px] border border-dashed border-violet-500/70',
        )}
        style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%`, background: color }}
      />
    )
  }))

  return (
    <PagePointerProvider
      documentId={documentId}
      pageIndex={layout.pageIndex}
      {...{ [EMBED_PAGE_ATTR]: layout.pageIndex }}
      className={cn('relative', PDF_PAPER_SHELL_CLASS[pdfTone])}
      style={{ width: cssW, height: cssH }}
    >
      <RenderLayer
        documentId={documentId}
        pageIndex={layout.pageIndex}
        className={cn('pointer-events-none absolute inset-0', dark && PDF_PAGE_RASTER_DARK_CLASS)}
      />
      <TilingLayer
        documentId={documentId}
        pageIndex={layout.pageIndex}
        className={cn('pointer-events-none absolute inset-0', dark && PDF_PAGE_RASTER_DARK_CLASS)}
      />
      {overlays}
      <PdfLinkLayer
        docId={documentId}
        pageIndex={layout.pageIndex}
        pageWidth={pageSize.width}
        pageHeight={pageSize.height}
        engine={engine}
        pdfTone={pdfTone}
        references={references}
        verdicts={verdicts}
        onRecordJumpOrigin={onRecordJumpOrigin}
        onImportReference={onImportReference}
        onOpenPaper={onOpenPaper}
        t={t}
      />
      {selectable ? <PdfSearchLayer docId={documentId} pageIndex={layout.pageIndex} /> : null}
      {selectable ? <SelectionLayer documentId={documentId} pageIndex={layout.pageIndex} /> : null}
      {sourcePairingState ? (
        <SourceSentencePairingOverlay
          state={sourcePairingState}
          width={cssW}
          height={cssH}
          hoverBus={sentenceHoverBus}
        />
      ) : null}
      <PageTranslationOverlay
        state={translation}
        width={cssW}
        height={cssH}
        tone={pdfTone}
        hoverBus={sentenceHoverBus}
      />
      {regionSelectActive && onRegionDraftChange ? (
        <PageRegionSelectSurface
          pageIndex={layout.pageIndex}
          engine={engine}
          document={documentState?.document}
          activeDraft={regionDraft}
          onDraftChange={onRegionDraftChange}
          t={t}
        />
      ) : null}
      {selectable || regionSelectActive ? <CommentCards marks={pageMarks} pageHeight={cssH} pageSize={pageSize} t={t} /> : null}
      {/* Ink sits above highlights/translation/search: pointer-transparent when
          read-only, the top-most interactive layer while handwriting mode is on. */}
      <InkLayer
        page={pageNumber}
        cssW={cssW}
        cssH={cssH}
        strokes={pageStrokes}
        active={inkMode}
        enabled={inkReady}
        tool={inkTool}
        color={inkColor}
        width={inkWidth}
        onStroke={onInkStroke}
        onErase={onInkErase}
        t={t}
      />
      {pinRect === undefined || translatePin === undefined ? null : (
        <TranslateCardPin x={pinX} y={pinY} onOpen={translatePin.onOpen} t={t} />
      )}
    </PagePointerProvider>
  )
}
