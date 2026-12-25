import type { PdfDocumentObject, PdfEngine } from '@embedpdf/models'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { BookmarkPlus, Check, Copy, Crop, Loader2, MessageSquarePlus, Send, X } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { Button } from './button'
import { cn } from './cn'
import { PDF_CHROME_CHIP, PDF_FLOAT_CARD } from './pdf-chrome-surface'
import {
  normalizeDragRegion,
  renderPdfRegionCrop,
  type CapturedRegionImage,
  type NormalizedRegion,
} from './region-crop'

type PdfT = PropsLocale<'agentero.pdf'>['t']

export interface RegionCropDraft {
  pageIndex: number
  region: NormalizedRegion
  anchorScreen: { left: number, top: number, right: number, bottom: number }
  loading: boolean
  captured?: CapturedRegionImage
  error?: string
}

/** Top-center floating hint pill shown while Region Select mode is active. */
export function RegionSelectHintPill({
  onExit,
  t,
}: {
  onExit: () => void
  t: PdfT
}): ReactNode {
  return (
    <div
      data-pdf-chrome
      data-region-select-hint
      className={cn(
        'pointer-events-auto absolute top-2 left-1/2 z-30 flex h-7 -translate-x-1/2 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-foreground shadow-md',
        PDF_CHROME_CHIP,
      )}
    >
      <Crop className="size-3.5 shrink-0 text-primary" aria-hidden />
      <span className="whitespace-nowrap">{t('regionSelectHint')}</span>
      <button
        type="button"
        aria-label={t('regionSelectExit')}
        onClick={onExit}
        className="ml-0.5 inline-flex size-4 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <X className="size-3" aria-hidden />
      </button>
    </div>
  )
}

/**
 * Per-page crosshair drag surface active when `regionSelectMode` is true.
 */
export function PageRegionSelectSurface({
  pageIndex,
  engine,
  document,
  activeDraft,
  onDraftChange,
  t,
}: {
  pageIndex: number
  engine: PdfEngine
  document: PdfDocumentObject | null | undefined
  activeDraft: RegionCropDraft | undefined
  onDraftChange: (draft: RegionCropDraft | undefined) => void
  t: PdfT
}): ReactNode {
  const surfaceRef = useRef<HTMLDivElement>(null)
  const [dragBox, setDragBox] = useState<NormalizedRegion | undefined>(undefined)
  const startRef = useRef<{ x: number, y: number } | null>(null)

  const pointOf = (event: ReactPointerEvent<HTMLDivElement>): { x: number, y: number } | null => {
    const el = surfaceRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    }
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    const pt = pointOf(event)
    if (!pt) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    startRef.current = pt
    setDragBox(undefined)
    onDraftChange(undefined)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!startRef.current) return
    const pt = pointOf(event)
    if (!pt) return
    event.preventDefault()
    event.stopPropagation()
    setDragBox(normalizeDragRegion(startRef.current, pt))
  }

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const start = startRef.current
    startRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (!start || !document) {
      setDragBox(undefined)
      return
    }
    const pt = pointOf(event) ?? start
    const region = normalizeDragRegion(start, pt)
    setDragBox(undefined)
    if (!region) return
    const el = surfaceRef.current
    if (!el) return
    const pageRect = el.getBoundingClientRect()
    const anchorScreen = {
      left: pageRect.left + region.x * pageRect.width,
      top: pageRect.top + region.y * pageRect.height,
      right: pageRect.left + (region.x + region.w) * pageRect.width,
      bottom: pageRect.top + (region.y + region.h) * pageRect.height,
    }
    const pending: RegionCropDraft = {
      pageIndex,
      region,
      anchorScreen,
      loading: true,
    }
    onDraftChange(pending)

    void renderPdfRegionCrop({
      engine,
      document,
      pageIndex,
      region,
    }).then((captured) => {
      onDraftChange({
        ...pending,
        loading: false,
        captured,
      })
    }).catch((cause: unknown) => {
      const msg = cause instanceof Error && cause.message !== '' ? cause.message : t('regionCropFailed')
      onDraftChange({
        ...pending,
        loading: false,
        error: msg,
      })
    })
  }

  const shownRegion = dragBox ?? (activeDraft?.pageIndex === pageIndex ? activeDraft.region : undefined)

  return (
    <div
      ref={surfaceRef}
      data-region-select-surface={pageIndex}
      className="pointer-events-auto absolute inset-0 z-[15] cursor-crosshair select-none bg-primary/[0.02]"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      {shownRegion ? (
        <div
          data-region-selection-box
          className="pointer-events-none absolute rounded-[3px] border-2 border-primary bg-primary/10 shadow-[0_0_0_9999px_rgba(15,23,42,0.12)]"
          style={{
            left: `${shownRegion.x * 100}%`,
            top: `${shownRegion.y * 100}%`,
            width: `${shownRegion.w * 100}%`,
            height: `${shownRegion.h * 100}%`,
          }}
        />
      ) : null}
    </div>
  )
}

/**
 * Floating inline action popover anchored to the selected region frame:
 * - 截图提问 (Ask in Chat)
 * - 保存视觉批注 (Save Visual Annotation)
 * - 复制截图 (Copy Image)
 */
export function RegionActionPopover({
  draft,
  busy,
  onAsk,
  onSaveAnnotation,
  onClose,
  t,
}: {
  draft: RegionCropDraft
  busy: boolean
  onAsk: (captured: CapturedRegionImage, page: number, question: string) => Promise<void>
  onSaveAnnotation: (captured: CapturedRegionImage, page: number, comment: string) => Promise<void>
  onClose: () => void
  t: PdfT
}): ReactNode {
  const [mode, setMode] = useState<'actions' | 'ask' | 'comment'>('actions')
  const [text, setText] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    setMode('actions')
    setText('')
    setCopied(false)
  }, [draft.pageIndex, draft.region.x, draft.region.y, draft.region.w, draft.region.h])

  const handleCopy = useCallback(async () => {
    if (!draft.captured) return
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({ [draft.captured.mimeType]: draft.captured.blob }),
        ])
      } else {
        await navigator.clipboard.writeText(draft.captured.dataUrl)
      }
      setCopied(true)
      setTimeout(() => { setCopied(false) }, 1600)
    } catch {
      // Clipboard write denied by browser environment
    }
  }, [draft.captured])

  const handleSubmit = async (): Promise<void> => {
    if (!draft.captured || busy) return
    const pageNumber = draft.pageIndex + 1
    if (mode === 'ask') {
      if (text.trim() === '') return
      await onAsk(draft.captured, pageNumber, text.trim())
    } else if (mode === 'comment') {
      await onSaveAnnotation(draft.captured, pageNumber, text.trim())
    }
  }

  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const cardWidth = 312
  const centerX = (draft.anchorScreen.left + draft.anchorScreen.right) / 2
  const left = Math.max(12, Math.min(centerX - cardWidth / 2, vw - cardWidth - 12))
  const spaceBelow = vh - draft.anchorScreen.bottom
  const top = spaceBelow >= 210
    ? draft.anchorScreen.bottom + 8
    : Math.max(12, draft.anchorScreen.top - 200)

  return (
    <div
      data-pdf-chrome
      data-region-action-popover
      role="dialog"
      aria-label={t('regionSelect')}
      className={cn('fixed z-50 flex flex-col gap-2 p-2.5', PDF_FLOAT_CARD)}
      style={{ left, top, width: cardWidth }}
      onPointerDown={e => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {`${t('regionSelect')} · ${t('commentPage').replace('{page}', String(draft.pageIndex + 1))}`}
        </span>
        <Button type="button" size="icon-xs" variant="ghost" aria-label={t('close')} onClick={onClose}>
          <X className="size-3.5" aria-hidden />
        </Button>
      </div>

      {draft.loading ? (
        <div className="flex h-20 items-center justify-center rounded-md bg-muted/40">
          <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
        </div>
      ) : draft.error ? (
        <p className="m-0 text-xs text-destructive">{draft.error}</p>
      ) : draft.captured ? (
        <>
          <div className="flex max-h-32 items-center justify-center overflow-hidden rounded-md border border-border/60 bg-muted/30 p-1">
            <img
              src={draft.captured.dataUrl}
              alt=""
              className="max-h-28 max-w-full object-contain"
              draggable={false}
            />
          </div>

          {mode === 'actions' ? (
            <div className="flex flex-wrap items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant="secondary"
                data-region-ask-btn
                disabled={busy}
                onClick={() => { setMode('ask') }}
                className="flex-1 gap-1"
              >
                <MessageSquarePlus className="size-3.5" aria-hidden />
                <span>{t('regionAsk')}</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                data-region-save-btn
                disabled={busy}
                onClick={() => { setMode('comment') }}
                className="flex-1 gap-1"
              >
                <BookmarkPlus className="size-3.5" aria-hidden />
                <span>{t('regionSaveAnnotation')}</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                data-region-copy-btn
                disabled={busy}
                onClick={() => { void handleCopy() }}
                aria-label={copied ? t('regionImageCopied') : t('regionCopyImage')}
                title={copied ? t('regionImageCopied') : t('regionCopyImage')}
                className="gap-1"
              >
                {copied ? <Check className="size-3.5 text-emerald-600" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                <span>{copied ? t('regionImageCopied') : t('regionCopyImage')}</span>
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              <input
                // eslint-disable-next-line jsx-a11y/no-autofocus
                autoFocus
                type="text"
                value={text}
                disabled={busy}
                placeholder={mode === 'ask' ? t('regionAskPlaceholder') : t('regionCommentPlaceholder')}
                onChange={e => setText(e.target.value)}
                onKeyDown={(e: ReactKeyboardEvent<HTMLInputElement>) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    void handleSubmit()
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setMode('actions')
                  }
                }}
                className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
              <Button
                type="button"
                size="xs"
                disabled={busy || (mode === 'ask' && text.trim() === '')}
                onClick={() => { void handleSubmit() }}
                className="gap-1"
              >
                {busy ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Send className="size-3" aria-hidden />}
                <span>{mode === 'ask' ? t('send') : t('save')}</span>
              </Button>
            </div>
          )}
        </>
      ) : null}
    </div>
  )
}
