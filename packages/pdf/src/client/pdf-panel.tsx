import type { InjectFace, PropsLocale, PropsRuntime, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { EditableBookmark } from './bookmark'
import {
  extractBibliographyFromPages,
  mergeReferencesWithPdfLocations,
  type PdfCitationCheckRequestItem,
  type PdfCitationCheckResult,
  type PdfReferenceItem,
} from './citations'
import { cn } from './cn'
import { createCompareSync } from './compare-sync'
import { EmbedReader, type ExportNotice, type MarkJump, type SelectionHit } from './embed-reader'
import { loadPdfEngine } from './engine'
import {
  InkSaveQueue,
  inkHistoryRedo,
  inkHistoryUndo,
  inkHistoryWithErase,
  inkHistoryWithStrokes,
  type InkHistory,
  type InkSaveState,
  type InkStroke,
  type InkTool,
} from './ink-core'
import { isInkShortcutBlockedTarget, isInkShortcutInteractiveControl, planInkShortcut } from './ink-shortcuts'
import { overlappingHighlightId } from './mark-overlap'
import { type PdfPaperTone } from './page-theme'
import { DEFAULT_HIGHLIGHT_COLOR, type HighlightColor } from './palette'
import { AnnotationsPanel } from './panels/annotations-panel'
import { FiguresPanel, type PdfFigureRegionItem } from './panels/figures-panel'
import { ReaderSideDrawer } from './panels/reader-drawer'
import { ReferencesPanel } from './panels/references-panel'
import { PDF_FLOAT_CARD } from './pdf-chrome-surface'
import { PdfLeftToolbar, type PdfLeftPanel } from './pdf-left-toolbar'
import { PdfToolbar } from './pdf-toolbar'
import type { CapturedRegionImage, NormalizedRegion } from './region-crop'
import { RegionActionPopover, type RegionCropDraft } from './region-select-layer'
import { lastSegment, notesPaperPath, parsePaperAddress, parsePaperTarget, resourceName } from './resource-path'
import { SelectionMenu } from './selection-menu'
import { TranslateCard } from './translate-card'
import {
  FALLBACK_TRANSLATE_CONFIG,
  targetLangLabel,
  translationIdentity,
  type PdfVariant,
  type TranslateConfig,
  type TranslateConfigPatch,
} from './translate-config'
import { IDLE_EXPORT_STATUS, type PdfExportStatus } from './translate-controls'
import {
  buildStandaloneTranslatedPdf,
  translatedPdfFilename,
  triggerPdfDownload,
  uint8ToBase64,
} from './translation/pdf-export'
import {
  createSentenceHoverBus,
  readSourcePeekEnabled,
  writeSourcePeekEnabled,
} from './translation/sentence-pairing'
import { SourcePeekCard } from './translation/source-peek-card'
import {
  ensureAllPagesTranslated,
  useTranslationSnapshot,
} from './translation/use-page-translation'
import {
  compareOrientation,
  readCompareSource,
  readPdfViewMode,
  writeCompareSource,
  writePdfViewMode,
  type CompareSource,
  type PdfViewMode,
} from './view-mode'

export interface PaintRect {
  x: number
  y: number
  w: number
  h: number
}

export interface PaintMark {
  id: string
  kind: string
  page: number
  rects: PaintRect[]
  space: 'norm' | 'pt'
  note: string
  /**Quoted source text when stored with the highlight/ask mark. */
  quote?: string
  /** Highlight palette key, when the store carries one. */
  color?: HighlightColor
  /** Host image URL tied to the source knowledge base. */
  asset?: string
}

/** Page rectangle in PDF points, the shape the selection plugin reports. */
export interface PdfRect {
  origin: { x: number, y: number }
  size: { width: number, height: number }
}

export interface PdfPageSize {
  width: number
  height: number
}

export interface MarkAdd {
  ref: string
  kind: 'highlight' | 'ask' | 'translate' | 'region'
  quote: string
  page: number
  /** Page-point selection rectangles; lets the host write without the CLI. */
  rects?: PdfRect[]
  pageSize?: PdfPageSize
  color?: HighlightColor
  comment?: string
  question?: string
  imageBase64?: string
}

export interface AddMarkResult {
  translation?: string
  id?: string
  path?: string
}

export interface ExternalPaperJump {
  ref: string
  page?: number
  markId?: string
  nonce: number
}

export interface TranslateOptions {
  /** Target language; the host's configured target when omitted. */
  to?: string
}

export interface PdfInjected {
  workspace: { getSnapshot: () => string, subscribe: (listener: () => void) => () => void }
  externalJump: { getSnapshot: () => ExternalPaperJump | undefined, subscribe: (listener: () => void) => () => void }
  openPaper: (targetId: string) => void
  notesAvailable: { getSnapshot: () => boolean, subscribe: (listener: () => void) => () => void }
  /** PDF bytes; `variant` names a translated sidecar from {@link PdfInjected.loadVariants}. */
  loadPdf: (ref: string, variant?: string) => Promise<ArrayBuffer>
  loadMarks: (ref: string) => Promise<PaintMark[]>
  addMark: (body: MarkAdd) => Promise<AddMarkResult>
  updateMark: (body: { ref: string, id: string, comment?: string, color?: HighlightColor }) => Promise<void>
  removeMark: (ref: string, id: string) => Promise<void>
  /** Vault-relative ref for a file-resource address, or an empty string outside the vault. */
  resolveAddress: (address: string) => string
  /** Send a question and citation as a new conversation turn. */
  ask: (text: string) => Promise<void>
  /** Write the PDF outline back to the file; resolves after the host saved it. */
  saveBookmarks: (ref: string, nodes: EditableBookmark[]) => Promise<void>
  loadLayout: (ref: string, signal?: AbortSignal) => Promise<unknown>
  loadRegions: (ref: string, signal?: AbortSignal) => Promise<unknown>
  loadReferences: (ref: string, signal?: AbortSignal) => Promise<PdfReferenceItem[]>
  checkCitations: (items: PdfCitationCheckRequestItem[], signal?: AbortSignal, online?: boolean) => Promise<PdfCitationCheckResult[]>
  importReference: (item: PdfReferenceItem) => Promise<void>
  loadCjkFont: (signal?: AbortSignal) => Promise<Uint8Array | undefined>
  saveTranslatedPdf: (
    body: { ref: string, lang: string, kind?: 'translated' | 'bilingual', filename?: string, dataBase64: string },
    signal?: AbortSignal,
  ) => Promise<{ path: string }>
  /** Translate one passage; rejects with the host error message. */
  translate: (text: string, signal?: AbortSignal, options?: TranslateOptions) => Promise<string>
  /** Active engine, target language and the engines the reader may switch to. */
  loadTranslateConfig: () => Promise<TranslateConfig>
  saveTranslateConfig: (patch: TranslateConfigPatch) => Promise<TranslateConfig>
  /** Translated PDF sidecars stored beside the paper (e.g. `*.zh.pdf`). */
  loadVariants: (ref: string) => Promise<PdfVariant[]>
  /** Load the paper's handwriting strokes; an empty array when none exist. */
  loadInk: (ref: string) => Promise<InkStroke[]>
  /** Persist the paper's complete stroke list (whole-document PUT). */
  saveInk: (ref: string, strokes: InkStroke[]) => Promise<void>
  /** Rasterize the annotated PDF into Downloads and report where it went. */
  exportPdf: (ref: string) => Promise<PdfExportOutcome>
}

type PdfPanelProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & InjectFace<PdfInjected>
  & PropsLocale<'agentero.pdf'>
  & PropsRenderSlots<'agentero.pdf.notes'>

interface MenuState {
  quote: string
  page: number
  rects: PdfRect[]
  pageSize: PdfPageSize
  color: HighlightColor
  screenX: number
  screenY: number
  mode: 'actions' | 'comment' | 'ask'
}

/**
 * Handwriting document for one paper: the stroke list plus its per-paper undo
 * and redo stacks (each entry is a whole immutable snapshot). `paper` binds the
 * state to its path so a late response or a stale canvas can never draw or
 * save the previous paper's ink under the new paper's ref.
 */
interface InkDocState {
  paper: string
  strokes: InkStroke[]
  past: InkStroke[][]
  future: InkStroke[][]
}

const EMPTY_INK: InkDocState = { paper: '', strokes: [], past: [], future: [] }

/** Re-bind a pure history transition to its paper. */
function inkDocWith(paper: string, history: InkHistory): InkDocState {
  return { paper, strokes: history.strokes, past: history.past, future: history.future }
}

/** What the host reports after it saved the annotated PDF to Downloads. */
export interface PdfExportOutcome {
  /** Absolute path of the saved PDF. */
  path: string
  filename: string
  pages: number
}

/**
 * Which mounted PDF tab last received focus/pointer input. Only that panel may
 * own the handwriting shortcuts, so two open tabs never undo each other.
 */
let activeInkPanelOwner: symbol | undefined

interface TranslateCardState {
  anchor: { x: number, y: number }
  page: number
  rects: PdfRect[]
  pageSize: PdfPageSize
  pinned: boolean
  visible: boolean
  loading: boolean
  result: string
  error: string
}

export function PdfTitle({ useTabInfo, t }: PropsRuntime<'sidebar.right.pane.tab.title'> & PropsLocale<'agentero.pdf'>): ReactNode {
  const { address } = useTabInfo().tab.navigation
  const paper = parsePaperAddress(address)
  const name = paper === undefined ? resourceName(address) : lastSegment(paper)
  return <span>{name === undefined || name === '' ? t('title') : name}</span>
}

/** Track a container's width so 对照 can follow the pane, not the window. */
function useElementWidth(): [(element: HTMLDivElement | null) => void, number] {
  const [width, setWidth] = useState(0)
  const observer = useRef<ResizeObserver | undefined>(undefined)
  const ref = useCallback((element: HTMLDivElement | null) => {
    observer.current?.disconnect()
    observer.current = undefined
    if (element === null) return
    setWidth(element.getBoundingClientRect().width)
    observer.current = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width
      if (next !== undefined) setWidth(next)
    })
    observer.current.observe(element)
  }, [])
  useEffect(() => () => { observer.current?.disconnect() }, [])
  return [ref, width]
}

export function PdfPanel(props: PdfPanelProps): ReactNode {
  const {
    t,
    sessionId,
    useTabInfo,
    openPaper,
    loadPdf,
    loadMarks,
    addMark,
    updateMark,
    removeMark,
    ask,
    saveBookmarks,
    translate,
    loadLayout,
    loadRegions,
    loadReferences,
    checkCitations,
    importReference,
    loadCjkFont,
    saveTranslatedPdf,
    resolveAddress,
    loadTranslateConfig,
    saveTranslateConfig,
    loadVariants,
    loadInk,
    saveInk,
    exportPdf,
  } = props
  const navigation = useTabInfo().tab.navigation
  const workspaceCwd = useSyncExternalStore(props.workspace.subscribe, props.workspace.getSnapshot)
  const liveExternalJump = useSyncExternalStore(props.externalJump.subscribe, props.externalJump.getSnapshot)
  const paperPath = parsePaperAddress(navigation.address) ?? resolveAddress(navigation.address)
  const addressJumpTarget = useMemo(() => parsePaperTarget(navigation.address), [navigation.address])
  const notesPath = notesPaperPath(paperPath)
  const hasNotes = useSyncExternalStore(props.notesAvailable.subscribe, props.notesAvailable.getSnapshot)

  const [notesOpen, setNotesOpen] = useState(false)
  const [activeLeftPanel, setActiveLeftPanel] = useState<PdfLeftPanel | null>(null)
  const [status, setStatus] = useState<'empty' | 'loading' | 'missing' | 'error' | 'ready'>('empty')
  const [message, setMessage] = useState('')
  const [bytes, setBytes] = useState<ArrayBuffer | undefined>(undefined)
  const [marks, setMarks] = useState<PaintMark[]>([])
  const [marksLoaded, setMarksLoaded] = useState(false)
  const [menu, setMenu] = useState<MenuState | undefined>(undefined)
  const [draft, setDraft] = useState('')
  const [banner, setBanner] = useState('')
  const [busy, setBusy] = useState(false)
  const [selectionClearVersion, setSelectionClearVersion] = useState(0)
  const [pdfTone, setPdfTone] = useState<PdfPaperTone>('white')
  const [translateCard, setTranslateCard] = useState<TranslateCardState | undefined>(undefined)
  const [mode, setMode] = useState<PdfViewMode>(() => readPdfViewMode(paperPath))
  const [compareSource, setCompareSource] = useState<CompareSource>(() => readCompareSource(paperPath))
  const [config, setConfig] = useState<TranslateConfig>(FALLBACK_TRANSLATE_CONFIG)
  const [configError, setConfigError] = useState('')
  const [configReady, setConfigReady] = useState(false)
  const [variants, setVariants] = useState<PdfVariant[]>([])
  const [variantBytes, setVariantBytes] = useState<{ id: string, bytes?: ArrayBuffer, error?: string } | undefined>(undefined)
  const [jump, setJump] = useState<MarkJump | undefined>(undefined)
  const [areaRef, areaWidth] = useElementWidth()

  // --- Handwriting (ink) state --------------------------------------------
  const [inkMode, setInkMode] = useState(false)
  const [inkTool, setInkTool] = useState<InkTool>('pen')
  const [ink, setInk] = useState<InkDocState>(EMPTY_INK)
  const [inkReady, setInkReady] = useState(false)
  const [inkLoadError, setInkLoadError] = useState('')
  const [inkSave, setInkSave] = useState<InkSaveState>({ status: 'idle', error: '' })
  /** Retry counter for a failed ink load. */
  const [inkReloadKey, setInkReloadKey] = useState(0)
  /** Latest ink document, updated synchronously by every mutation. */
  const inkRef = useRef<InkDocState>(ink)
  inkRef.current = ink
  const paperPathRef = useRef(paperPath)
  paperPathRef.current = paperPath
  /** Autosave queue of the paper currently loaded (replaced per paper). */
  const inkQueueRef = useRef<InkSaveQueue | undefined>(undefined)
  /** Root of this panel; scopes shortcuts to an active, visible reader. */
  const panelRef = useRef<HTMLDivElement>(null)
  /** Identity of this panel as owner of handwriting shortcuts. */
  const inkPanelOwnerRef = useRef<symbol>(Symbol('agentero-pdf-ink-panel'))

  // --- Annotated-PDF export state (toolbar button + reader notice) --------
  // Named separately from the translated-PDF export state above.
  const [inkExporting, setInkExporting] = useState(false)
  const [inkExportNotice, setInkExportNotice] = useState<ExportNotice | undefined>(undefined)
  const inkExportBusyRef = useRef(false)
  /** Invalidates a late export response after unmount or a paper switch. */
  const inkExportRunRef = useRef(0)
  const inkExportTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // Wave 2: Source Peek + Sentence Pairing
  const [sourcePeekEnabled, setSourcePeekEnabled] = useState<boolean>(() => readSourcePeekEnabled())
  const sentenceHoverBus = useMemo(() => createSentenceHoverBus(), [paperPath, workspaceCwd])

  // Wave 2: Standalone Translated PDF Export
  const [exportStatus, setExportStatus] = useState<PdfExportStatus>(IDLE_EXPORT_STATUS)
  const exportAbortRef = useRef<AbortController | null>(null)
  const exportedPdfRef = useRef<{ bytes: Uint8Array, filename: string } | null>(null)

  // Wave 2: Region Crop Selection
  const [regionSelectActive, setRegionSelectActive] = useState(false)
  const [regionDraft, setRegionDraft] = useState<RegionCropDraft | undefined>(undefined)

  // Wave 2: References & Citation Check
  const [references, setReferences] = useState<PdfReferenceItem[]>([])
  const [refsLoading, setRefsLoading] = useState(false)
  const [verdicts, setVerdicts] = useState<Map<string, PdfCitationCheckResult>>(() => new Map())
  const [checkingCitations, setCheckingCitations] = useState(false)
  const [citationCheckError, setCitationCheckError] = useState('')

  const translateRun = useRef(0)
  const appliedAddressJumpRef = useRef('')
  const appliedLiveJumpNonceRef = useRef(0)

  useEffect(() => () => {
    translateRun.current += 1
    exportAbortRef.current?.abort()
    inkExportRunRef.current += 1
    if (inkExportTimerRef.current !== undefined) clearTimeout(inkExportTimerRef.current)
  }, [])

  // Load ink in parallel with the PDF/marks and own its autosave queue for
  // this paper only. Cleanup flushes the old paper's last dirty snapshot with
  // the old ref; every callback below is bound to `ref`, never to a ref read
  // from the live props at call time.
  useEffect(() => {
    const ref = paperPath
    let cancelled = false
    const reset: InkDocState = { paper: ref, strokes: [], past: [], future: [] }
    inkRef.current = reset
    setInk(reset)
    setInkMode(false)
    setInkTool('pen')
    setInkReady(false)
    setInkLoadError('')
    setInkSave({ status: 'idle', error: '' })
    if (ref === '') return undefined
    void loadInk(ref).then((loaded) => {
      if (cancelled) return
      const queue = new InkSaveQueue({
        save: snapshot => saveInk(ref, snapshot),
        onChange: (state) => { if (!cancelled) setInkSave(state) },
      })
      inkQueueRef.current = queue
      const loadedDoc: InkDocState = { paper: ref, strokes: loaded, past: [], future: [] }
      inkRef.current = loadedDoc
      setInk(loadedDoc)
      setInkReady(true)
    }).catch((error: unknown) => {
      if (cancelled) return
      const text = error instanceof Error ? error.message : ''
      setInkLoadError(text === '' ? t('inkLoadFailed') : text)
    })
    return () => {
      cancelled = true
      const queue = inkQueueRef.current
      inkQueueRef.current = undefined
      if (queue !== undefined) void queue.flush()
    }
  }, [paperPath, loadInk, saveInk, inkReloadKey, t])

  /** Commit a pure history transition for the loaded paper and schedule a save. */
  const commitInk = useCallback((history: InkHistory | undefined): void => {
    const prev = inkRef.current
    if (history === undefined) return
    if (prev.paper === '' || prev.paper !== paperPathRef.current) return
    const updated = inkDocWith(prev.paper, history)
    inkRef.current = updated
    setInk(updated)
    inkQueueRef.current?.schedule(updated.strokes)
  }, [])

  /** Record a new stroke list (new operation): clears redo, schedules a save. */
  const applyInkStrokes = useCallback((next: InkStroke[]): void => {
    const prev = inkRef.current
    if (prev.paper === '' || prev.paper !== paperPathRef.current) return
    commitInk(inkHistoryWithStrokes(prev, next))
  }, [commitInk])

  const onInkStroke = useCallback((stroke: InkStroke): void => {
    const current = inkRef.current
    applyInkStrokes([...current.strokes, stroke])
  }, [applyInkStrokes])

  const onInkErase = useCallback((ids: readonly string[]): void => {
    if (ids.length === 0) return
    commitInk(inkHistoryWithErase(inkRef.current, ids))
  }, [commitInk])

  const onInkUndo = useCallback((): void => {
    commitInk(inkHistoryUndo(inkRef.current))
  }, [commitInk])

  const onInkRedo = useCallback((): void => {
    commitInk(inkHistoryRedo(inkRef.current))
  }, [commitInk])

  const toggleInkMode = useCallback((): void => {
    const next = !inkMode
    setInkMode(next)
    if (next) {
      // Drop the selection menu/search menu chrome that could cover the canvas.
      setMenu(undefined)
      setDraft('')
      // Region-select's surface sits above the ink canvas; leave it first.
      setRegionSelectActive(false)
      setRegionDraft(undefined)
    } else {
      // Leaving the mode is a natural checkpoint: send pending strokes now.
      void inkQueueRef.current?.flush()
    }
  }, [inkMode])

  const onInkToolChange = useCallback((tool: InkTool): void => {
    setInkTool(tool)
  }, [])

  const toggleInkTool = useCallback((): void => {
    setInkTool(current => (current === 'pen' ? 'eraser' : 'pen'))
  }, [])

  // --- Annotated-PDF export -------------------------------------------------
  // Reset on paper switch. Kept separate from the ink-load retry so a retry or
  // locale refresh cannot cancel an export in progress.
  useEffect(() => {
    inkExportRunRef.current += 1
    inkExportBusyRef.current = false
    if (inkExportTimerRef.current !== undefined) {
      clearTimeout(inkExportTimerRef.current)
      inkExportTimerRef.current = undefined
    }
    setInkExporting(false)
    setInkExportNotice(undefined)
  }, [paperPath])

  const dismissInkExportNotice = useCallback((): void => {
    if (inkExportTimerRef.current !== undefined) {
      clearTimeout(inkExportTimerRef.current)
      inkExportTimerRef.current = undefined
    }
    setInkExportNotice(undefined)
  }, [])

  const runInkExport = useCallback((): void => {
    if (inkExportBusyRef.current) return
    if (paperPath === '') return
    inkExportBusyRef.current = true
    const token = inkExportRunRef.current + 1
    inkExportRunRef.current = token
    dismissInkExportNotice()
    setInkExporting(true)
    // Autosave is debounced: flush the newest handwriting before asking the
    // host to build the PDF, otherwise a just-finished stroke can be missing
    // from the exported file. A failed save aborts the export instead of
    // silently producing a stale copy.
    const flushBeforeExport = async (): Promise<void> => {
      const queue = inkQueueRef.current
      if (queue === undefined) return
      await queue.flush()
      if (queue.status.status === 'error') {
        throw new Error(queue.status.error !== '' ? queue.status.error : t('inkSaveFailed'))
      }
    }
    void flushBeforeExport().then(() => exportPdf(paperPath)).then((outcome) => {
      if (token !== inkExportRunRef.current || paperPathRef.current !== paperPath) return
      setInkExportNotice({
        kind: 'ok',
        text: t('exportSaved'),
        detail: outcome.path !== '' ? outcome.path : outcome.filename,
      })
      // Success is a light, self-dismissing notice; errors stay until closed.
      inkExportTimerRef.current = setTimeout(() => {
        if (token !== inkExportRunRef.current) return
        inkExportTimerRef.current = undefined
        setInkExportNotice(undefined)
      }, 8000)
    }).catch((error: unknown) => {
      if (token !== inkExportRunRef.current || paperPathRef.current !== paperPath) return
      const message = error instanceof Error ? error.message : ''
      const text = message === 'export-timeout'
        ? t('exportTimeout')
        : message !== '' ? message : t('exportFailed')
      setInkExportNotice({ kind: 'error', text })
    }).finally(() => {
      if (token !== inkExportRunRef.current || paperPathRef.current !== paperPath) return
      inkExportBusyRef.current = false
      setInkExporting(false)
    })
  }, [dismissInkExportNotice, exportPdf, paperPath, t])

  // --- Handwriting shortcuts -------------------------------------------------
  // Undo/redo: Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z.
  // Pen side buttons: Ctrl+Alt+Shift+E toggles pen/eraser while ink mode is on;
  // Ctrl+Alt+Shift+H toggles ink mode on/off from either reading or drawing.
  // Ownership: the PDF panel under the pointer, or the one that last received
  // pointer/focus input, may react. Hovering claims ownership without moving
  // focus so H can enter handwriting from reading mode.
  useEffect(() => {
    const root = panelRef.current
    const token = inkPanelOwnerRef.current
    if (root === null) return undefined
    const activate = (target: EventTarget | null, pointer: boolean): void => {
      if (target instanceof Node && root.contains(target)) {
        activeInkPanelOwner = token
        // The ink canvas, pan handler and some toolbar buttons call
        // preventDefault on pointerdown, so a previous field would otherwise
        // keep focus (and swallow Ctrl+Z) while the user is drawing here.
        // Clicking a non-focused area naturally blurs that field; mirror it.
        const active = document.activeElement
        if (
          active instanceof HTMLElement
          && active !== document.body
          && active !== document.documentElement
          && !active.contains(target)
        ) {
          active.blur()
        }
      } else if (activeInkPanelOwner === token && target instanceof Element) {
        // A pointer press anywhere outside releases this reader. A focusin
        // alone only releases it for an actual editing/interactive surface:
        // blurring the previous field and the browser re-focusing DSH's outer
        // `<section tabindex="-1">` pane shell happens *during* a valid ink
        // pointer press and must not erase the ownership that press just set.
        if (
          pointer
          || isInkShortcutBlockedTarget(target)
          || isInkShortcutInteractiveControl(target)
        ) {
          activeInkPanelOwner = undefined
        }
      }
    }
    const onPointerDown = (event: PointerEvent): void => { activate(event.target, true) }
    const onFocusIn = (event: FocusEvent): void => { activate(event.target, false) }
    const onPointerMove = (event: PointerEvent): void => {
      // Do not blur the focused element on hover: this only lets the pen's
      // chord reach the reader the pointer is resting over.
      if (event.target instanceof Node && root.contains(event.target)) activeInkPanelOwner = token
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('focusin', onFocusIn, true)
    window.addEventListener('pointermove', onPointerMove, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('focusin', onFocusIn, true)
      window.removeEventListener('pointermove', onPointerMove, true)
      if (activeInkPanelOwner === token) activeInkPanelOwner = undefined
    }
  }, [])

  useEffect(() => {
    const root = panelRef.current
    if (root === null) return undefined
    const token = inkPanelOwnerRef.current
    const onKeyDown = (event: KeyboardEvent): void => {
      if (activeInkPanelOwner !== token) return
      if (!root.isConnected || root.getClientRects().length === 0) return
      const target = event.target
      const active = document.activeElement
      // Body/documentElement means "nothing focused yet" — the reader is then
      // governed by the pointer ownership checked above.
      // DSH's dock leaves focus on its non-editable outer pane shell
      // (`<section tabindex="-1">`). Drawing on the ink canvas does not move
      // focus into the reader, so an outside-root target is neutral unless it
      // is an editable field/opted-out region or an interactive control that
      // owns its own keyboard shortcuts. Pointer ownership above already
      // decides which reader panel, if any, the user is working in.
      const outsideControl = (node: EventTarget | null): boolean =>
        node instanceof Element && !root.contains(node) && isInkShortcutInteractiveControl(node)
      if (outsideControl(target) || outsideControl(active)) return
      if (isInkShortcutBlockedTarget(target) || isInkShortcutBlockedTarget(active)) return
      const current = inkRef.current
      const paperCurrent = paperPathRef.current
      const action = planInkShortcut(event, {
        inkMode,
        canUndo: current.paper === paperCurrent && current.past.length > 0,
        canRedo: current.paper === paperCurrent && current.future.length > 0,
      })
      if (action === null) return
      event.preventDefault()
      // Keep an outer/global undo handler (and the browser's own undo) from
      // also acting on the same key when ink history consumes it.
      event.stopImmediatePropagation()
      if (action === 'undo') onInkUndo()
      else if (action === 'redo') onInkRedo()
      else if (action === 'toggle-tool') toggleInkTool()
      else toggleInkMode()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => { window.removeEventListener('keydown', onKeyDown, true) }
  }, [inkMode, onInkUndo, onInkRedo, toggleInkMode, toggleInkTool])

  // Escape exits Region Select mode cleanly.
  useEffect(() => {
    if (!regionSelectActive && regionDraft === undefined) return undefined
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setRegionSelectActive(false)
        setRegionDraft(undefined)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [regionSelectActive, regionDraft])

  useEffect(() => {
    setMode(readPdfViewMode(paperPath))
    setCompareSource(readCompareSource(paperPath))
    setExportStatus(IDLE_EXPORT_STATUS)
    exportedPdfRef.current = null
    exportAbortRef.current?.abort()
    exportAbortRef.current = null
    setRegionSelectActive(false)
    setRegionDraft(undefined)
  }, [paperPath, workspaceCwd])

  useEffect(() => {
    let cancelled = false
    void loadTranslateConfig().then((next) => {
      if (!cancelled) setConfig(next)
    }).catch(() => {}).finally(() => {
      if (!cancelled) setConfigReady(true)
    })
    return () => { cancelled = true }
  }, [loadTranslateConfig, workspaceCwd])

  const reloadVariants = useCallback(() => {
    if (paperPath === '') {
      setVariants([])
      return
    }
    void loadVariants(paperPath).then(setVariants).catch(() => { setVariants([]) })
  }, [paperPath, loadVariants])

  useEffect(() => {
    let cancelled = false
    setVariants([])
    if (paperPath === '') return () => { cancelled = true }
    void loadVariants(paperPath).then((next) => {
      if (!cancelled) setVariants(next)
    }).catch(() => {
      if (!cancelled) setVariants([])
    })
    return () => { cancelled = true }
  }, [paperPath, workspaceCwd, loadVariants])

  const activeVariant = compareSource.kind === 'variant'
    ? variants.find(variant => variant.id === compareSource.id)
    : undefined
  const liveCompare = activeVariant === undefined

  useEffect(() => {
    if (mode !== 'compare' || activeVariant === undefined) return undefined
    if (variantBytes?.id === activeVariant.id && variantBytes.error === undefined) return undefined
    let cancelled = false
    setVariantBytes({ id: activeVariant.id })
    void loadPdf(paperPath, activeVariant.id).then((next) => {
      if (!cancelled) setVariantBytes({ id: activeVariant.id, bytes: next })
    }).catch((error: unknown) => {
      if (cancelled) return
      const text = error instanceof Error ? error.message : ''
      setVariantBytes({ id: activeVariant.id, error: text === '' ? t('loadFailed') : text })
    })
    return () => { cancelled = true }
  }, [mode, activeVariant?.id, paperPath, workspaceCwd, loadPdf, t])

  const [fingerprint, setFingerprint] = useState('')
  const docScope = JSON.stringify([workspaceCwd, paperPath, fingerprint])
  const targetLang = config.targetLang
  const translateText = useCallback(
    (text: string, signal?: AbortSignal) => translate(text, signal, { to: targetLang }),
    [translate, targetLang],
  )
  const identity = paperPath === '' || !configReady || !fingerprint ? '' : translationIdentity(docScope, config)
  const snapshot = useTranslationSnapshot(identity)
  const sync = useMemo(() => createCompareSync(), [docScope, mode === 'compare'])
  const orientation = compareOrientation(areaWidth)

  const selectMode = useCallback((next: PdfViewMode) => {
    setMenu(undefined)
    setDraft('')
    sentenceHoverBus.setHover(null)
    setSelectionClearVersion(version => version + 1)
    setMode(next)
    writePdfViewMode(paperPath, next)
  }, [paperPath, sentenceHoverBus])

  const selectCompareSource = useCallback((next: CompareSource) => {
    setCompareSource(next)
    writeCompareSource(paperPath, next)
    if (mode !== 'compare') {
      setMode('compare')
      writePdfViewMode(paperPath, 'compare')
    }
  }, [paperPath, mode])

  const handleToggleSourcePeek = useCallback((next: boolean) => {
    setSourcePeekEnabled(next)
    writeSourcePeekEnabled(next)
    if (!next) sentenceHoverBus.setHover(null)
  }, [sentenceHoverBus])

  const patchConfig = useCallback(async (patch: TranslateConfigPatch) => {
    setConfigError('')
    try {
      setConfig(await saveTranslateConfig(patch))
    } catch (error) {
      const text = error instanceof Error ? error.message : ''
      setConfigError(text === '' ? t('translateConfigFailed') : text)
      throw error
    }
  }, [saveTranslateConfig, t])

  const onSelect = useCallback((hit: SelectionHit) => {
    if (regionSelectActive) return
    setDraft('')
    setMenu({
      quote: hit.quote,
      page: hit.page,
      rects: hit.rects,
      pageSize: { width: hit.pageWidth, height: hit.pageHeight },
      color: DEFAULT_HIGHLIGHT_COLOR,
      screenX: hit.screenX,
      screenY: hit.screenY,
      mode: 'actions',
    })
  }, [regionSelectActive])

  const onDeselect = useCallback(() => {
    setMenu(undefined)
    setDraft('')
  }, [])

  // Load main PDF + marks whenever `paperPath` or active `workspaceCwd` changes.
  useEffect(() => {
    let cancelled = false
    setFingerprint('')
    setBytes(undefined)
    setMarks([])
    setMarksLoaded(false)
    setMenu(undefined)
    setBanner('')
    setTranslateCard(undefined)
    setVariantBytes(undefined)
    setJump(undefined)
    translateRun.current += 1
    if (paperPath === '') {
      setStatus('empty')
      return () => { cancelled = true }
    }
    setStatus('loading')
    void loadPdf(paperPath).then(async (next) => {
      if (cancelled) return
      const hash = globalThis.crypto?.subtle
        ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', next)), n => n.toString(16).padStart(2, '0')).join('')
        : String(Date.now())
      if (cancelled) return
      setFingerprint(hash)
      setBytes(next)
      setStatus('ready')
      try {
        const painted = await loadMarks(paperPath)
        if (!cancelled) {
          setMarks(painted)
          setMarksLoaded(true)
        }
      } catch {
        if (!cancelled) {
          setMarks([])
          setMarksLoaded(true)
        }
      }
    }).catch((error: unknown) => {
      if (cancelled) return
      const text = error instanceof Error ? error.message : ''
      if (text === 'vault is not configured') {
        setStatus('error')
        setMessage(t('vaultMissing'))
        return
      }
      if (text === 'not found') {
        setStatus('missing')
        return
      }
      setStatus('error')
      setMessage(text === '' ? t('loadFailed') : text)
    })
    return () => { cancelled = true }
  }, [paperPath, workspaceCwd, loadPdf, loadMarks, t])

  // Load bibliography references (host API + PDFium page text-run location enrichment).
  useEffect(() => {
    if (paperPath === '' || bytes === undefined) {
      setReferences([])
      setRefsLoading(false)
      setVerdicts(new Map())
      setCitationCheckError('')
      return undefined
    }
    const controller = new AbortController()
    const { signal } = controller
    setRefsLoading(true)
    setVerdicts(new Map())
    setCitationCheckError('')

    void (async () => {
      let hostRefs: PdfReferenceItem[] = []
      try {
        hostRefs = await loadReferences(paperPath, signal)
      } catch {
        hostRefs = []
      }
      if (signal.aborted) return
      if (hostRefs.length > 0) {
        setReferences(hostRefs)
        setRefsLoading(false)
      }

      // Extract PDF bibliography coordinates so "Jump to references" & PDF-only papers work seamlessly.
      try {
        const engine = await loadPdfEngine()
        signal.throwIfAborted()
        const doc = await engine.openDocumentBuffer({
          id: `bib-${crypto.randomUUID()}`,
          content: bytes.slice(0),
        }).toPromise()
        try {
          const pageCount = doc.pages.length
          const startPage = Math.max(0, pageCount - 12)
          const pageInputs: { pageIndex: number, pageWidth: number, pageHeight: number, runs: { text: string, rect: { x: number, y: number, w: number, h: number } }[] }[] = []
          for (let pIdx = startPage; pIdx < pageCount; pIdx += 1) {
            signal.throwIfAborted()
            const pObj = doc.pages[pIdx]
            if (!pObj) continue
            const { runs } = await engine.getPageTextRuns(doc, pObj).toPromise()
            pageInputs.push({
              pageIndex: pIdx,
              pageWidth: pObj.size.width,
              pageHeight: pObj.size.height,
              runs: (runs ?? []).map(r => ({
                text: r.text,
                rect: {
                  x: r.rect.origin.x,
                  y: r.rect.origin.y,
                  w: r.rect.size.width,
                  h: r.rect.size.height,
                },
              })),
            })
          }
          const pdfRefs = extractBibliographyFromPages(pageInputs)
          if (!signal.aborted) {
            setReferences(mergeReferencesWithPdfLocations(hostRefs, pdfRefs))
          }
        } finally {
          await engine.closeDocument(doc).toPromise().catch(() => undefined)
        }
      } catch {
        // Host references still remain available if PDFium extraction is skipped.
      } finally {
        if (!signal.aborted) setRefsLoading(false)
      }
    })()

    return () => { controller.abort() }
  }, [paperPath, workspaceCwd, bytes, loadReferences])

  // Apply `#page=N` / `#mark=<markId>` jump targets from navigation address or cross-panel opener.
  const applyJumpTarget = useCallback((target: { page?: number, markId?: string }, recordBack: boolean): boolean => {
    if (target.markId !== undefined) {
      const mark = marks.find(item => item.id === target.markId)
      if (mark !== undefined) {
        setJump(prev => ({
          page: mark.page,
          rect: mark.rects[0],
          space: mark.space,
          nonce: (prev?.nonce ?? 0) + 1,
          recordBack,
        }))
        return true
      }
      if (!marksLoaded) return false
    }
    if (target.page !== undefined && target.page >= 1) {
      setJump(prev => ({
        page: target.page!,
        space: 'norm',
        nonce: (prev?.nonce ?? 0) + 1,
        recordBack,
      }))
      return true
    }
    return target.markId === undefined
  }, [marks, marksLoaded])

  useEffect(() => {
    if (status !== 'ready' || addressJumpTarget === undefined) return
    if (addressJumpTarget.page === undefined && addressJumpTarget.markId === undefined) return
    const key = `${workspaceCwd}::${navigation.address}`
    if (appliedAddressJumpRef.current === key) return
    if (applyJumpTarget(addressJumpTarget, false)) {
      appliedAddressJumpRef.current = key
    }
  }, [status, addressJumpTarget, navigation.address, workspaceCwd, applyJumpTarget])

  useEffect(() => {
    if (status !== 'ready' || liveExternalJump === undefined) return
    if (liveExternalJump.ref !== paperPath) return
    if (appliedLiveJumpNonceRef.current === liveExternalJump.nonce) return
    if (applyJumpTarget(liveExternalJump, false)) {
      appliedLiveJumpNonceRef.current = liveExternalJump.nonce
    }
  }, [status, liveExternalJump, paperPath, applyJumpTarget])

  const refreshMarks = useCallback((): void => {
    if (paperPath === '') return
    void loadMarks(paperPath).then(setMarks).catch(() => { setBanner(t('markFailed')) })
  }, [paperPath, loadMarks, t])

  const runMark = (body: MarkAdd): void => {
    setBusy(true)
    setMenu(undefined)
    void addMark(body).then((res) => {
      if (res.translation !== undefined) setBanner(res.translation)
      setSelectionClearVersion(version => version + 1)
      refreshMarks()
    }).catch((error: unknown) => {
      const text = error instanceof Error ? error.message : ''
      setBanner(text === '' ? t('markFailed') : text)
    }).finally(() => { setBusy(false) })
  }

  const submitDraft = (): void => {
    if (menu === undefined || busy) return
    const quote = menu.quote
    const pageNumber = menu.page
    const geometry = { rects: menu.rects, pageSize: menu.pageSize }
    if (menu.mode === 'ask') {
      const question = draft.trim()
      if (question === '') return
      if (sessionId === undefined) {
        setBanner(t('noSession'))
        return
      }
      setBusy(true)
      setBanner('')
      void ask([`${paperPath} p.${pageNumber}`, quote, question].join('\n')).then(async () => {
        setMenu(undefined)
        setDraft('')
        setBanner(t('asked'))
        try {
          await addMark({ ref: paperPath, kind: 'ask', quote, page: pageNumber, ...geometry, question })
          refreshMarks()
        } catch {
          setBanner(t('askedMarkFailed'))
        }
      }).catch((error: unknown) => {
        const text = error instanceof Error ? error.message : ''
        setBanner(text === '' ? t('askFailed') : text)
      }).finally(() => { setBusy(false) })
      return
    }
    if (draft.trim() === '') return
    runMark({
      ref: paperPath,
      kind: 'highlight',
      quote,
      page: pageNumber,
      ...geometry,
      color: menu.color,
      comment: draft,
    })
  }

  // Standalone Translated PDF Export & Sidecar Save
  const handleExportTranslatedPdf = useCallback(() => {
    if (bytes === undefined || paperPath === '') return
    exportAbortRef.current?.abort()
    const controller = new AbortController()
    exportAbortRef.current = controller
    const { signal } = controller
    const exportId = identity !== '' ? identity : translationIdentity(docScope, config)
    const filename = translatedPdfFilename(paperPath, targetLang)

    setExportStatus({
      phase: 'translating',
      donePages: 0,
      totalPages: Math.max(1, snapshot.total),
      savedPath: '',
      error: '',
      hasBytes: false,
    })

    void (async () => {
      const engine = await loadPdfEngine()
      signal.throwIfAborted()
      const [{ ir, translations }, cjkFontBytes] = await Promise.all([
        ensureAllPagesTranslated({
          identity: exportId,
          engine,
          bytes,
          loadLayout: s => loadLayout(paperPath, s),
          translate: translateText,
          signal,
          onProgress: (donePages, totalPages) => {
            if (!signal.aborted) {
              setExportStatus(prev => ({
                ...prev,
                phase: 'translating',
                donePages,
                totalPages,
              }))
            }
          },
        }),
        loadCjkFont(signal),
      ])
      signal.throwIfAborted()
      setExportStatus(prev => ({ ...prev, phase: 'writing' }))

      const built = await buildStandaloneTranslatedPdf({
        sourcePdfBytes: bytes,
        ir,
        translations,
        cjkFontBytes,
        signal,
      })
      signal.throwIfAborted()
      exportedPdfRef.current = { bytes: built.bytes, filename }

      setExportStatus(prev => ({ ...prev, phase: 'saving', hasBytes: true }))
      const saved = await saveTranslatedPdf(
        {
          ref: paperPath,
          lang: targetLang,
          kind: 'translated',
          filename,
          dataBase64: uint8ToBase64(built.bytes),
        },
        signal,
      )
      signal.throwIfAborted()
      reloadVariants()
      triggerPdfDownload(built.bytes, filename)
      setExportStatus({
        phase: 'done',
        donePages: built.pages.length,
        totalPages: built.pages.length,
        savedPath: saved.path !== '' ? saved.path : filename,
        error: '',
        hasBytes: true,
      })
    })().catch((cause: unknown) => {
      if (signal.aborted || (cause instanceof Error && cause.name === 'AbortError')) {
        setExportStatus(IDLE_EXPORT_STATUS)
        return
      }
      const errText = cause instanceof Error && cause.message !== '' ? cause.message : t('exportTranslatedPdfFailed')
      setExportStatus(prev => ({
        ...prev,
        phase: 'error',
        error: errText,
      }))
    })
  }, [
    bytes,
    paperPath,
    identity,
    docScope,
    config,
    targetLang,
    snapshot.total,
    loadLayout,
    translateText,
    loadCjkFont,
    saveTranslatedPdf,
    reloadVariants,
    t,
  ])

  const handleCancelExport = useCallback(() => {
    exportAbortRef.current?.abort()
    exportAbortRef.current = null
    setExportStatus(IDLE_EXPORT_STATUS)
  }, [])

  const handleDownloadExportedPdf = useCallback(() => {
    const held = exportedPdfRef.current
    if (!held) return
    triggerPdfDownload(held.bytes, held.filename)
  }, [])

  // Region Crop Actions
  const handleRegionAsk = useCallback(async (captured: CapturedRegionImage, pageNumber: number, question: string) => {
    if (sessionId === undefined) {
      setBanner(t('noSession'))
      return
    }
    setBusy(true)
    setBanner('')
    try {
      let markId: string | undefined
      try {
        const saved = await addMark({
          ref: paperPath,
          kind: 'ask',
          quote: question,
          page: pageNumber,
          rects: [captured.pdfRect],
          pageSize: { width: captured.widthPt, height: captured.heightPt },
          question,
          imageBase64: captured.base64,
        })
        markId = saved.id
        refreshMarks()
      } catch {
        // Proceed with chat send even if mark write fails
      }
      const embedLine = markId ? `![[${paperPath}#mark=${markId}]]` : `[Region p.${pageNumber}]`
      await ask([`${paperPath} p.${pageNumber}`, embedLine, question].join('\n'))
      setRegionDraft(undefined)
      setRegionSelectActive(false)
      setBanner(t('asked'))
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : ''
      setBanner(text === '' ? t('askFailed') : text)
    } finally {
      setBusy(false)
    }
  }, [sessionId, addMark, paperPath, refreshMarks, ask, t])

  const handleRegionSaveAnnotation = useCallback(async (captured: CapturedRegionImage, pageNumber: number, comment: string) => {
    setBusy(true)
    setBanner('')
    try {
      await addMark({
        ref: paperPath,
        kind: 'region',
        quote: comment !== '' ? comment : `[p.${pageNumber}]`,
        page: pageNumber,
        rects: [captured.pdfRect],
        pageSize: { width: captured.widthPt, height: captured.heightPt },
        ...(comment !== '' ? { comment } : {}),
        imageBase64: captured.base64,
      })
      refreshMarks()
      setRegionDraft(undefined)
      setRegionSelectActive(false)
      setBanner(t('regionSaved'))
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : ''
      setBanner(text === '' ? t('markFailed') : text)
    } finally {
      setBusy(false)
    }
  }, [addMark, paperPath, refreshMarks, t])

  // Citation Check & Reference Import
  const handleRunCitationCheck = useCallback((online: boolean) => {
    if (references.length === 0 || checkingCitations) return
    setCheckingCitations(true)
    setCitationCheckError('')
    const items: PdfCitationCheckRequestItem[] = references.map(ref => ({
      id: ref.id,
      raw: ref.raw,
      ...(ref.title === undefined ? {} : { title: ref.title }),
      ...(ref.doi === undefined ? {} : { doi: ref.doi }),
      ...(ref.arxivId === undefined ? {} : { arxivId: ref.arxivId }),
      ...(ref.year === undefined ? {} : { year: ref.year }),
    }))
    void checkCitations(items, undefined, online).then((results) => {
      const map = new Map<string, PdfCitationCheckResult>()
      for (const r of results) map.set(r.id, r)
      setVerdicts(map)
    }).catch((cause: unknown) => {
      const text = cause instanceof Error && cause.message !== '' ? cause.message : t('referencesCheckFailed')
      setCitationCheckError(text)
    }).finally(() => {
      setCheckingCitations(false)
    })
  }, [references, checkingCitations, checkCitations, t])

  const handleImportReference = useCallback(async (item: PdfReferenceItem) => {
    await importReference(item)
    setReferences(prev => prev.map(r => (r.id === item.id ? { ...r, inVault: true } : r)))
  }, [importReference])

  // Selection translation card
  const openTranslate = (target: MenuState): void => {
    const token = translateRun.current + 1
    translateRun.current = token
    setMenu(undefined)
    setDraft('')
    setTranslateCard({
      anchor: { x: target.screenX, y: target.screenY },
      page: target.page,
      rects: target.rects,
      pageSize: target.pageSize,
      pinned: false,
      visible: true,
      loading: true,
      result: '',
      error: '',
    })
    void translateText(target.quote).then((text) => {
      if (token !== translateRun.current) return
      setTranslateCard(prev => prev === undefined ? prev : { ...prev, loading: false, result: text })
    }).catch((error: unknown) => {
      if (token !== translateRun.current) return
      const text = error instanceof Error ? error.message : ''
      setTranslateCard(prev => prev === undefined
        ? prev
        : { ...prev, loading: false, error: text === '' ? t('translateFailed') : text })
    })
  }

  const toggleTranslatePin = (): void => {
    setTranslateCard(prev => prev === undefined
      ? prev
      : { ...prev, pinned: !prev.pinned, visible: true })
  }

  const closeTranslateCard = (): void => {
    setTranslateCard((prev) => {
      if (prev === undefined) return prev
      return prev.pinned ? { ...prev, visible: false } : undefined
    })
  }

  const clearHighlightId = menu === undefined
    ? undefined
    : overlappingHighlightId(
      marks,
      menu.page,
      menu.rects.map(rect => ({ x: rect.origin.x, y: rect.origin.y, w: rect.size.width, h: rect.size.height })),
    )

  const selectionMenu = menu === undefined ? null : (
    <SelectionMenu
      screen={{ x: menu.screenX, y: menu.screenY }}
      mode={menu.mode}
      draft={draft}
      busy={busy}
      t={t}
      onCopy={async () => {
        try {
          await navigator.clipboard.writeText(menu.quote)
          return true
        } catch {
          return false
        }
      }}
      onHighlight={(color) => {
        setMenu({ ...menu, color })
        runMark({
          ref: paperPath,
          kind: 'highlight',
          quote: menu.quote,
          page: menu.page,
          rects: menu.rects,
          pageSize: menu.pageSize,
          color,
        })
      }}
      onClearHighlight={clearHighlightId === undefined ? undefined : () => {
        const id = clearHighlightId
        setBusy(true)
        setMenu(undefined)
        void removeMark(paperPath, id).then(() => {
          setSelectionClearVersion(version => version + 1)
          refreshMarks()
        }).catch((error: unknown) => {
          const text = error instanceof Error ? error.message : ''
          setBanner(text === '' ? t('markFailed') : text)
        }).finally(() => { setBusy(false) })
      }}
      onComment={() => { setMenu({ ...menu, mode: 'comment' }) }}
      onTranslate={() => { openTranslate(menu) }}
      onAsk={() => { setMenu({ ...menu, mode: 'ask' }) }}
      onDraftChange={setDraft}
      onSubmitDraft={submitDraft}
    />
  )

  const jumpToMark = useCallback((id: string) => {
    const mark = marks.find(item => item.id === id)
    if (mark === undefined) return
    setJump(prev => ({
      page: mark.page,
      rect: mark.rects[0],
      space: mark.space,
      nonce: (prev?.nonce ?? 0) + 1,
      recordBack: true,
    }))
  }, [marks])

  const jumpToNormalizedRegion = useCallback((pageNumber: number, bbox: NormalizedRegion) => {
    setJump(prev => ({
      page: pageNumber,
      rect: bbox,
      space: 'norm',
      nonce: (prev?.nonce ?? 0) + 1,
      recordBack: true,
    }))
  }, [])

  const jumpToReference = useCallback((ref: PdfReferenceItem) => {
    if (ref.page === undefined) return
    setJump(prev => ({
      page: ref.page!,
      rect: ref.rect ? { x: ref.rect.x, y: ref.rect.y, w: ref.rect.w, h: ref.rect.h } : undefined,
      space: ref.rect?.space ?? 'pt',
      nonce: (prev?.nonce ?? 0) + 1,
      recordBack: true,
    }))
  }, [])

  const handleAskFigureRegion = useCallback((item: PdfFigureRegionItem, captured: CapturedRegionImage | undefined) => {
    if (sessionId === undefined) {
      setBanner(t('noSession'))
      return
    }
    const pageNumber = item.pageIndex + 1
    const caption = item.title ?? `${item.category} (p.${pageNumber})`
    void (async () => {
      let markId: string | undefined
      if (captured) {
        try {
          const saved = await addMark({
            ref: paperPath,
            kind: 'ask',
            quote: caption,
            page: pageNumber,
            rects: [captured.pdfRect],
            pageSize: { width: captured.widthPt, height: captured.heightPt },
            question: caption,
            imageBase64: captured.base64,
          })
          markId = saved.id
          refreshMarks()
        } catch {
          // Non-fatal
        }
      }
      await ask([
        `${paperPath} p.${pageNumber}`,
        markId ? `![[${paperPath}#mark=${markId}]]` : caption,
      ].join('\n'))
      setBanner(t('asked'))
    })().catch((cause: unknown) => {
      const text = cause instanceof Error ? cause.message : ''
      setBanner(text === '' ? t('askFailed') : text)
    })
  }, [sessionId, addMark, paperPath, refreshMarks, ask, t])

  const handleUpdateMark = useCallback(async (id: string, patch: { comment?: string, color?: HighlightColor }) => {
    await updateMark({ ref: paperPath, id, ...patch })
    refreshMarks()
  }, [updateMark, paperPath, refreshMarks])

  const handleDeleteMark = useCallback(async (id: string) => {
    await removeMark(paperPath, id)
    refreshMarks()
  }, [removeMark, paperPath, refreshMarks])

  const handleToggleLeftPanel = useCallback((panel: PdfLeftPanel) => {
    setActiveLeftPanel(cur => (cur === panel ? null : panel))
  }, [])

  const handleToggleNotes = useCallback(() => {
    setNotesOpen(cur => !cur)
  }, [])

  const handleToggleRegionSelect = useCallback(() => {
    if (inkMode) {
      // Region select and handwriting both capture page pointers.
      setInkMode(false)
      void inkQueueRef.current?.flush()
    }
    setMenu(undefined)
    setRegionDraft(undefined)
    setRegionSelectActive(v => !v)
  }, [inkMode])

  const inkCurrent = ink.paper === paperPath
  const inkCanUndo = inkCurrent && inkReady && ink.past.length > 0
  const inkCanRedo = inkCurrent && inkReady && ink.future.length > 0

  const comparePane = (): ReactNode => {
    if (bytes === undefined) return null
    if (!liveCompare && activeVariant !== undefined) {
      const loaded = variantBytes?.id === activeVariant.id ? variantBytes : undefined
      if (loaded?.bytes === undefined) {
        return (
          <p className="m-0 flex h-full items-center justify-center px-3 text-sm font-medium text-muted-foreground">
            {loaded?.error ?? t('loading')}
          </p>
        )
      }
      return (
        <EmbedReader
          key={`${docScope}#variant:${activeVariant.id}`}
          role="translation"
          bytes={loaded.bytes}
          docId={`${docScope}#variant:${activeVariant.id}`}
          paperRef={activeVariant.path}
          marks={[]}
          pdfTone={pdfTone}
          onSetPdfTone={setPdfTone}
          translate={translateText}
          loadLayout={loadLayout}
          translationIdentity=""
          runTranslation={false}
          showTranslation={false}
          sync={sync}
          paneLabel={activeVariant.filename}
          selectionClearVersion={0}
          t={t}
        />
      )
    }
    return (
      <EmbedReader
        key={`${docScope}#compare`}
        role="translation"
        bytes={bytes}
        docId={`${docScope}#compare`}
        paperRef={paperPath}
        marks={[]}
        pdfTone={pdfTone}
        onSetPdfTone={setPdfTone}
        translate={translateText}
        loadLayout={loadLayout}
        translationIdentity={identity}
        runTranslation={false}
        showTranslation
        sentenceHoverBus={sentenceHoverBus}
        sync={sync}
        paneLabel={`${t('viewTranslated')} · ${targetLangLabel(targetLang)}`}
        selectionClearVersion={0}
        t={t}
      />
    )
  }

  let body: ReactNode
  if (status === 'empty') body = <p className="m-0 flex flex-1 items-center px-3 text-sm font-medium text-muted-foreground">{t('empty')}</p>
  else if (status === 'loading') body = <p className="m-0 flex flex-1 items-center px-3 text-sm font-medium text-muted-foreground">{t('loading')}</p>
  else if (status === 'missing') body = <p className="m-0 flex flex-1 items-center px-3 text-sm font-medium text-muted-foreground">{t('missing')}</p>
  else if (status === 'error') body = <p className="m-0 flex flex-1 items-center px-3 text-sm font-medium text-muted-foreground">{message}</p>
  else {
    const compare = mode === 'compare'
    body = bytes === undefined ? null : (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col @min-[700px]/pdf:flex-row">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {banner === '' ? null : (
            <p className={cn('m-3 whitespace-pre-wrap px-3 py-2 text-sm', PDF_FLOAT_CARD)}>{banner}</p>
          )}
          <div ref={areaRef} className="relative min-h-0 flex-1">
            <div className={cn('flex h-full min-h-0 min-w-0', compare && orientation === 'vertical' ? 'flex-col' : 'flex-row')}>
              <div className="relative min-h-0 min-w-0 flex-1">
                <EmbedReader
                  key={docScope}
                  role="source"
                  bytes={bytes}
                  docId={docScope}
                  paperRef={paperPath}
                  marks={marks}
                  pdfTone={pdfTone}
                  onSetPdfTone={setPdfTone}
                  onSelect={onSelect}
                  onDeselect={onDeselect}
                  selectionClearVersion={selectionClearVersion}
                  saveBookmarks={(nodes) => saveBookmarks(paperPath, nodes)}
                  outlineOpen={activeLeftPanel === 'outline'}
                  translate={translateText}
                  loadLayout={loadLayout}
                  translationIdentity={identity}
                  runTranslation={mode === 'translated' || (compare && liveCompare)}
                  showTranslation={mode === 'translated'}
                  sentenceHoverBus={mode === 'translated' || (compare && liveCompare) ? sentenceHoverBus : undefined}
                  sync={compare ? sync : undefined}
                  paneLabel={compare ? t('viewOriginal') : undefined}
                  jump={jump}
                  regionSelectActive={regionSelectActive}
                  onToggleRegionSelect={handleToggleRegionSelect}
                  onExitRegionSelect={() => {
                    setRegionSelectActive(false)
                    setRegionDraft(undefined)
                  }}
                  regionDraft={regionDraft}
                  onRegionDraftChange={setRegionDraft}
                  references={references}
                  verdicts={verdicts}
                  onImportReference={handleImportReference}
                  onOpenPaper={openPaper}
                  translatePin={translateCard === undefined || !translateCard.pinned
                    ? undefined
                    : {
                        page: translateCard.page,
                        rects: translateCard.rects,
                        pageSize: translateCard.pageSize,
                        onOpen: (screen) => {
                          setTranslateCard(prev => prev === undefined ? prev : { ...prev, anchor: screen, visible: true })
                        },
                      }}
                  menu={selectionMenu}
                  strokes={inkCurrent ? ink.strokes : []}
                  inkMode={inkMode}
                  inkTool={inkTool}
                  onInkToolChange={onInkToolChange}
                  inkReady={inkReady && inkCurrent}
                  inkLoadError={inkLoadError}
                  inkSaveStatus={inkSave.status}
                  inkSaveError={inkSave.error}
                  canUndoInk={inkCanUndo}
                  canRedoInk={inkCanRedo}
                  onToggleInk={toggleInkMode}
                  onInkStroke={onInkStroke}
                  onInkErase={onInkErase}
                  onInkUndo={onInkUndo}
                  onInkRedo={onInkRedo}
                  onInkRetrySave={() => { void inkQueueRef.current?.retry() }}
                  onInkRetryLoad={() => { setInkReloadKey(key => key + 1) }}
                  exportNotice={inkExportNotice}
                  onDismissExportNotice={dismissInkExportNotice}
                  t={t}
                />
              </div>
              {compare ? (
                <div
                  data-pdf-compare-pane
                  className={cn('relative min-h-0 min-w-0 flex-1 border-border', orientation === 'vertical' ? 'border-t' : 'border-l')}
                >
                  {comparePane()}
                </div>
              ) : null}
            </div>
            <PdfLeftToolbar
              activePanel={activeLeftPanel}
              onTogglePanel={handleToggleLeftPanel}
              showOutline
              showPaperPanels={paperPath !== ''}
              marksCount={marks.length}
              t={t}
            />
            {activeLeftPanel === 'figures' || activeLeftPanel === 'references' || activeLeftPanel === 'annotations' ? (
              <ReaderSideDrawer
                activeTab={activeLeftPanel}
                onClose={() => setActiveLeftPanel(null)}
                marksCount={marks.length}
                referencesCount={references.length}
                t={t}
              >
                {activeLeftPanel === 'figures' ? (
                  <FiguresPanel
                    paperPath={paperPath}
                    bytes={bytes}
                    loadRegions={loadRegions}
                    loadLayout={loadLayout}
                    onJumpToRegion={jumpToNormalizedRegion}
                    onAskRegion={handleAskFigureRegion}
                    t={t}
                  />
                ) : activeLeftPanel === 'references' ? (
                  <ReferencesPanel
                    references={references}
                    loading={refsLoading}
                    verdicts={verdicts}
                    checking={checkingCitations}
                    checkError={citationCheckError}
                    onRunCheck={handleRunCitationCheck}
                    onImportReference={handleImportReference}
                    onOpenPaper={openPaper}
                    onJumpToReference={jumpToReference}
                    t={t}
                  />
                ) : (
                  <AnnotationsPanel
                    key={docScope}
                    paperPath={paperPath}
                    marks={marks}
                    onJumpToMark={jumpToMark}
                    onUpdateMark={handleUpdateMark}
                    onDeleteMark={handleDeleteMark}
                    t={t}
                  />
                )}
              </ReaderSideDrawer>
            ) : null}
            <PdfToolbar
              notesOpen={notesOpen}
              onToggleNotes={hasNotes && notesPath !== undefined ? handleToggleNotes : undefined}
              inkOpen={inkMode}
              onToggleInk={toggleInkMode}
              exporting={inkExporting}
              onExport={runInkExport}
              translation={{
                mode,
                onSelectMode: selectMode,
                snapshot,
                live: mode === 'translated' || liveCompare,
                onPause: () => { snapshot.run?.pause() },
                onRetry: () => { snapshot.run?.retry() },
                config,
                configError,
                onPatchConfig: patchConfig,
                variants,
                compareSource,
                onCompareSource: selectCompareSource,
                sourcePeekEnabled,
                onToggleSourcePeek: handleToggleSourcePeek,
                exportStatus,
                onExportTranslatedPdf: handleExportTranslatedPdf,
                onCancelExport: handleCancelExport,
                onDownloadExportedPdf: handleDownloadExportedPdf,
              }}
              t={t}
            />
          </div>
        </div>

        {hasNotes && notesPath !== undefined ? (
          <aside
            key={`${workspaceCwd}::${notesPath}`}
            hidden={!notesOpen}
            data-ink-shortcut-ignore
            aria-label={t('notes')}
            style={notesOpen ? undefined : { display: 'none' }}
            className="flex h-1/2 min-h-0 min-w-0 flex-col border-t border-border @min-[700px]/pdf:h-auto @min-[700px]/pdf:w-80 @min-[700px]/pdf:border-t-0 @min-[700px]/pdf:border-l"
          >
            {props.renderSlot('agentero.pdf.notes', { paperPath: notesPath })}
          </aside>
        ) : null}
      </div>
    )
  }

  return (
    <div ref={panelRef} className="@container/pdf agentero-pdf agentero-surface flex h-full min-h-0 flex-col">
      {body}
      <SourcePeekCard
        bus={sentenceHoverBus}
        enabled={status === 'ready' && mode === 'translated' && sourcePeekEnabled}
        t={t}
      />
      {regionDraft === undefined ? null : (
        <RegionActionPopover
          draft={regionDraft}
          busy={busy}
          onAsk={handleRegionAsk}
          onSaveAnnotation={handleRegionSaveAnnotation}
          onClose={() => setRegionDraft(undefined)}
          t={t}
        />
      )}
      {translateCard === undefined || !translateCard.visible ? null : (
        <TranslateCard
          anchor={translateCard.anchor}
          result={translateCard.result}
          error={translateCard.error}
          loading={translateCard.loading}
          pinned={translateCard.pinned}
          onTogglePin={toggleTranslatePin}
          onClose={closeTranslateCard}
          t={t}
        />
      )}
    </div>
  )
}
