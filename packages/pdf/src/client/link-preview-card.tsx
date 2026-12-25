import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { CornerDownRight, Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from './button'
import { cn } from './cn'
import {
  PDF_PAGE_RASTER_DARK_CLASS,
  PDF_PAPER_SHELL_CLASS,
  type PdfPaperTone,
} from './page-theme'
import { PDF_FLOAT_CARD } from './pdf-chrome-surface'

type PdfT = PropsLocale<'agentero.pdf'>['t']

const CARD_WIDTH = 340
const EDGE_PAD = 12

export function LinkPreviewCard({
  anchor,
  targetPage,
  imageDataUrl,
  loading,
  pdfTone,
  onJump,
  onPointerEnter,
  onPointerLeave,
  t,
}: {
  anchor: { x: number, y: number }
  /** 1-based destination page number. */
  targetPage: number
  imageDataUrl: string | undefined
  loading: boolean
  pdfTone: PdfPaperTone
  onJump: () => void
  onPointerEnter: () => void
  onPointerLeave: () => void
  t: PdfT
}): ReactNode {
  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const width = Math.min(CARD_WIDTH, vw - EDGE_PAD * 2)
  const left = Math.max(EDGE_PAD, Math.min(anchor.x - width / 2, vw - width - EDGE_PAD))
  const placeAbove = anchor.y > 220

  return (
    <div
      data-pdf-chrome
      data-link-preview-card
      role="dialog"
      aria-label={t('linkPreviewTitle').replace('{page}', String(targetPage))}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      className={cn(
        'fixed z-50 flex flex-col gap-1.5 p-2 shadow-2xl',
        PDF_FLOAT_CARD,
      )}
      style={{
        left,
        width,
        ...(placeAbove
          ? { bottom: Math.max(EDGE_PAD, vh - anchor.y + 8) }
          : { top: Math.min(vh - 120, anchor.y + 14) }),
      }}
    >
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
          {t('linkPreviewTitle').replace('{page}', String(targetPage))}
        </span>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={onJump}
          className="h-5 gap-1 px-1.5 text-[11px]"
        >
          <CornerDownRight className="size-3" aria-hidden />
          <span>{t('linkPreviewJump')}</span>
        </Button>
      </div>

      <button
        type="button"
        onClick={onJump}
        className={cn(
          'flex max-h-44 min-h-20 w-full cursor-pointer items-center justify-center overflow-hidden rounded-md border border-border/50 p-1 outline-none',
          PDF_PAPER_SHELL_CLASS[pdfTone],
        )}
      >
        {loading && !imageDataUrl ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
        ) : imageDataUrl ? (
          <img
            src={imageDataUrl}
            alt=""
            draggable={false}
            className={cn(
              'max-h-40 max-w-full object-contain',
              pdfTone === 'dark' && PDF_PAGE_RASTER_DARK_CLASS,
            )}
          />
        ) : null}
      </button>
    </div>
  )
}
