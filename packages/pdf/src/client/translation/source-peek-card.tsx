import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Languages } from 'lucide-react'
import { useSyncExternalStore, type ReactNode } from 'react'
import { cn } from '../cn'
import { PDF_FLOAT_CARD } from '../pdf-chrome-surface'
import type { SentenceHoverBus } from './sentence-pairing'

type PdfT = PropsLocale<'agentero.pdf'>['t']

const CARD_MAX_WIDTH = 380
const EDGE_PAD = 12

/**
 * Floating Source Peek card for `译文` (`translated`) mode.
 * Renders the paired original English/source sentence in a non-intrusive card
 * anchored above (or below) the hovered translated sentence.
 */
export function SourcePeekCard({
  bus,
  enabled,
  t,
}: {
  bus: SentenceHoverBus
  enabled: boolean
  t: PdfT
}): ReactNode {
  const hover = useSyncExternalStore(bus.subscribe, bus.getSnapshot)
  if (!enabled || hover === null || hover.anchorRect === undefined) {
    return null
  }
  const { anchorRect, sourceFull, sourceRange, sourceQuote } = hover
  const textToShow = sourceQuote.trim() !== '' ? sourceQuote : sourceFull.trim()
  if (textToShow === '') return null

  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const width = Math.min(CARD_MAX_WIDTH, Math.max(220, vw - EDGE_PAD * 2))
  const centerX = (anchorRect.left + anchorRect.right) / 2
  const left = Math.max(EDGE_PAD, Math.min(centerX - width / 2, vw - width - EDGE_PAD))
  const placeAbove = anchorRect.top > 136
  const showContext = sourceRange !== null && sourceFull.length <= 460 && sourceFull.length > textToShow.length + 6

  return (
    <div
      data-pdf-chrome
      data-source-peek
      role="status"
      aria-label={t('sourcePeekTitle')}
      className={cn(
        'pointer-events-none fixed z-50 rounded-lg px-3 py-2 text-xs leading-relaxed shadow-xl',
        PDF_FLOAT_CARD,
      )}
      style={{
        left,
        width,
        ...(placeAbove
          ? { bottom: Math.max(EDGE_PAD, vh - anchorRect.top + 8) }
          : { top: Math.min(vh - 80, anchorRect.bottom + 10) }),
      }}
    >
      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        <Languages className="size-3 shrink-0 text-primary" aria-hidden />
        <span>{t('sourcePeekTitle')}</span>
      </div>
      <p className="m-0 max-h-40 overflow-hidden whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-foreground/90">
        {showContext && sourceRange !== null ? (
          <>
            <span className="text-muted-foreground">{sourceFull.slice(0, sourceRange.start)}</span>
            <mark className="rounded-[2px] bg-amber-200/80 px-0.5 font-medium text-foreground dark:bg-amber-400/25">
              {sourceFull.slice(sourceRange.start, sourceRange.end)}
            </mark>
            <span className="text-muted-foreground">{sourceFull.slice(sourceRange.end)}</span>
          </>
        ) : (
          <span className="text-foreground">{textToShow}</span>
        )}
      </p>
    </div>
  )
}
