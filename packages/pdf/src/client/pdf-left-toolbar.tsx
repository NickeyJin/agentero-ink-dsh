import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { BookMarked, Boxes, List, MessageSquareText } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from './button'
import { cn } from './cn'
import { PDF_CHROME_CHIP } from './pdf-chrome-surface'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip'

type PdfT = PropsLocale<'agentero.pdf'>['t']

export type PdfLeftPanel = 'outline' | 'references' | 'figures' | 'annotations'

/**
 * Top-left toggle group mirroring Motif `pdf-left-toolbar.tsx`:
 * outline, references, figures, and annotations share one left rail slot.
 */
export function PdfLeftToolbar({
  activePanel,
  onTogglePanel,
  showOutline = true,
  showPaperPanels = true,
  marksCount = 0,
  t,
}: {
  activePanel: PdfLeftPanel | null
  onTogglePanel: (panel: PdfLeftPanel) => void
  showOutline?: boolean
  showPaperPanels?: boolean
  marksCount?: number
  t: PdfT
}): ReactNode {
  if (!showOutline && !showPaperPanels) return null

  return (
    <div className="pointer-events-none absolute top-2 left-3 z-30 origin-top-left">
      <TooltipProvider delayDuration={200}>
        <div
          data-pdf-chrome
          className={cn(
            'pointer-events-auto flex h-7 select-none items-center gap-0.5 rounded-lg p-0.5',
            PDF_CHROME_CHIP,
          )}
        >
          {showOutline ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-xs"
                  data-left-panel-toggle="outline"
                  variant={activePanel === 'outline' ? 'secondary' : 'ghost'}
                  aria-label={t('outline')}
                  aria-pressed={activePanel === 'outline'}
                  onClick={() => onTogglePanel('outline')}
                >
                  <List className="size-3.5" aria-hidden />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t('outline')}</TooltipContent>
            </Tooltip>
          ) : null}
          {showPaperPanels ? (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    size="icon-xs"
                    data-drawer-toggle="references"
                    data-left-panel-toggle="references"
                    variant={activePanel === 'references' ? 'secondary' : 'ghost'}
                    aria-label={t('drawerReferences')}
                    aria-pressed={activePanel === 'references'}
                    onClick={() => onTogglePanel('references')}
                  >
                    <BookMarked className="size-3.5" aria-hidden />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{t('drawerReferences')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    size="icon-xs"
                    data-drawer-toggle="figures"
                    data-left-panel-toggle="figures"
                    variant={activePanel === 'figures' ? 'secondary' : 'ghost'}
                    aria-label={t('drawerFigures')}
                    aria-pressed={activePanel === 'figures'}
                    onClick={() => onTogglePanel('figures')}
                  >
                    <Boxes className="size-3.5" aria-hidden />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{t('drawerFigures')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    size="icon-xs"
                    data-drawer-toggle="annotations"
                    data-left-panel-toggle="annotations"
                    variant={activePanel === 'annotations' ? 'secondary' : 'ghost'}
                    aria-label={t('drawerAnnotations')}
                    aria-pressed={activePanel === 'annotations'}
                    onClick={() => onTogglePanel('annotations')}
                    className="relative"
                  >
                    <MessageSquareText className="size-3.5" aria-hidden />
                    {marksCount > 0 ? (
                      <span
                        aria-hidden
                        className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-primary"
                      />
                    ) : null}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{t('drawerAnnotations')}</TooltipContent>
              </Tooltip>
            </>
          ) : null}
        </div>
      </TooltipProvider>
    </div>
  )
}
