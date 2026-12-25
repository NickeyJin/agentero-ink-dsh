import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Check, Eraser, Loader2, Pencil, Redo2, RefreshCw, TriangleAlert, Undo2 } from 'lucide-react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { Button } from './button'
import { cn } from './cn'
import {
  INK_COLORS,
  INK_WIDTHS,
  type InkColorKey,
  type InkSaveStatus,
  type InkTool,
  type InkWidthKey,
} from './ink-core'
import { PDF_FLOAT_CARD } from './pdf-chrome-surface'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip'

type PdfT = PropsLocale<'agentero.pdf'>['t']

const COLOR_LABEL: Record<InkColorKey, 'inkColorBlack' | 'inkColorRed' | 'inkColorBlue' | 'inkColorGreen' | 'inkColorOrange' | 'inkColorPurple'> = {
  black: 'inkColorBlack',
  red: 'inkColorRed',
  blue: 'inkColorBlue',
  green: 'inkColorGreen',
  orange: 'inkColorOrange',
  purple: 'inkColorPurple',
}

const WIDTH_LABEL: Record<InkWidthKey, 'inkWidthThin' | 'inkWidthMedium' | 'inkWidthThick'> = {
  thin: 'inkWidthThin',
  medium: 'inkWidthMedium',
  thick: 'inkWidthThick',
}

const WIDTH_DOT_PX: Record<InkWidthKey, number> = { thin: 4, medium: 7, thick: 11 }

export interface InkToolbarProps {
  tool: InkTool
  /** #rrggbb */
  color: string
  /** CSS px at 100% pressure. */
  widthPx: number
  onToolChange: (tool: InkTool) => void
  onColorChange: (color: string) => void
  onWidthChange: (widthPx: number) => void
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  /** Ink document loaded: drawing/saving are usable. */
  inkReady: boolean
  inkLoadError: string
  saveStatus: InkSaveStatus
  saveError: string
  onRetrySave: () => void
  onRetryLoad: () => void
  t: PdfT
}

function Divider(): ReactNode {
  return <span className="mx-0.5 h-4 w-px shrink-0 bg-border/70" aria-hidden />
}

/**
 * Floating handwriting toolbar, shown only while handwriting mode is on.
 * Lives in the reader chrome (a sibling of the PDF host), so its buttons never
 * compete with the ink canvas for pointer input; the wheel passes through
 * gaps because only the card itself captures events.
 */
export function InkToolbar({
  tool,
  color,
  widthPx,
  onToolChange,
  onColorChange,
  onWidthChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  inkReady,
  inkLoadError,
  saveStatus,
  saveError,
  onRetrySave,
  onRetryLoad,
  t,
}: InkToolbarProps): ReactNode {
  const stopPointer = (event: ReactPointerEvent): void => {
    event.stopPropagation()
  }
  const drawingDisabled = !inkReady

  let status: ReactNode
  if (inkLoadError !== '') {
    status = (
      <div className="flex items-center gap-1 text-destructive">
        <TriangleAlert className="size-3" aria-hidden />
        <span className="max-w-40 truncate" title={inkLoadError}>{t('inkLoadFailed')}</span>
        <Button type="button" size="xs" variant="ghost" className="text-destructive" onClick={onRetryLoad}>
          <RefreshCw aria-hidden />{t('inkRetry')}
        </Button>
      </div>
    )
  } else if (!inkReady) {
    status = (
      <span className="flex items-center gap-1 text-muted-foreground">
        <Loader2 className="size-3 animate-spin" aria-hidden />{t('inkLoading')}
      </span>
    )
  } else if (saveStatus === 'error') {
    status = (
      <div className="flex items-center gap-1 text-destructive">
        <TriangleAlert className="size-3" aria-hidden />
        <span className="max-w-40 truncate" title={saveError !== '' ? saveError : undefined}>{t('inkSaveFailed')}</span>
        <Button type="button" size="xs" variant="ghost" className="text-destructive" onClick={onRetrySave}>
          <RefreshCw aria-hidden />{t('inkRetry')}
        </Button>
      </div>
    )
  } else if (saveStatus === 'saving' || saveStatus === 'pending') {
    status = (
      <span className="flex items-center gap-1 text-muted-foreground">
        <Loader2 className="size-3 animate-spin" aria-hidden />{t('inkSaving')}
      </span>
    )
  } else {
    status = (
      <span className="flex items-center gap-1 text-muted-foreground">
        <Check className="size-3" aria-hidden />{t('inkSaved')}
      </span>
    )
  }

  return (
    <div
      data-pdf-chrome
      data-ink-toolbar
      role="toolbar"
      aria-label={t('inkToolbar')}
      onPointerDown={stopPointer}
      className={cn(
        'absolute top-12 left-3 z-30 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-x-0.5 gap-y-1 px-1.5 py-1 text-xs',
        PDF_FLOAT_CARD,
      )}
    >
      <TooltipProvider delayDuration={300}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-xs"
              variant={tool === 'pen' ? 'secondary' : 'ghost'}
              aria-pressed={tool === 'pen'}
              aria-label={t('inkPen')}
              onClick={() => { onToolChange('pen') }}
            >
              <Pencil aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('inkPen')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-xs"
              variant={tool === 'eraser' ? 'secondary' : 'ghost'}
              aria-pressed={tool === 'eraser'}
              aria-label={t('inkEraser')}
              onClick={() => { onToolChange('eraser') }}
            >
              <Eraser aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('inkEraser')}</TooltipContent>
        </Tooltip>

        <Divider />

        <div role="group" aria-label={t('inkColor')} className="flex items-center gap-1 px-0.5">
          {INK_COLORS.map((preset) => {
            const label = t(COLOR_LABEL[preset.key])
            const selected = tool === 'pen' && color === preset.hex
            return (
              <button
                key={preset.key}
                type="button"
                aria-label={label}
                aria-pressed={selected}
                title={label}
                onClick={() => { onColorChange(preset.hex) }}
                className={cn(
                  'size-4 shrink-0 cursor-pointer rounded-full border-0 p-0 outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/60',
                  selected
                    ? 'ring-2 ring-foreground/70 ring-offset-1 ring-offset-background'
                    : 'ring-1 ring-black/15 hover:ring-2 hover:ring-foreground/40 dark:ring-white/25',
                )}
                style={{ backgroundColor: preset.hex }}
              />
            )
          })}
        </div>

        <Divider />

        <div role="group" aria-label={t('inkWidth')} className="flex items-center gap-0.5">
          {INK_WIDTHS.map((preset) => {
            const label = t(WIDTH_LABEL[preset.key])
            // The same thin/medium/thick preset also sizes the object eraser,
            // so keep the active width highlighted in both pen and eraser mode.
            const selected = widthPx === preset.px
            const dot = WIDTH_DOT_PX[preset.key]
            return (
              <Tooltip key={preset.key}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant={selected ? 'secondary' : 'ghost'}
                    aria-pressed={selected}
                    aria-label={`${label} (${preset.px}px)`}
                    onClick={() => { onWidthChange(preset.px) }}
                  >
                    <span
                      className="block rounded-full bg-current"
                      style={{ width: `${dot}px`, height: `${dot}px` }}
                      aria-hidden
                    />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{`${label} · ${preset.px}px`}</TooltipContent>
              </Tooltip>
            )
          })}
        </div>

        <Divider />

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={drawingDisabled || !canUndo}
              aria-label={t('inkUndo')}
              onClick={onUndo}
            >
              <Undo2 aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('inkUndo')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={drawingDisabled || !canRedo}
              aria-label={t('inkRedo')}
              onClick={onRedo}
            >
              <Redo2 aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('inkRedo')}</TooltipContent>
        </Tooltip>

        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="ml-1 flex min-h-6 items-center pr-1 text-xs leading-none whitespace-nowrap"
        >
          {status}
        </div>
      </TooltipProvider>
    </div>
  )
}
