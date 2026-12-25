import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '../button'
import { cn } from '../cn'
import { PDF_SIDE_PANEL } from '../pdf-chrome-surface'

type PdfT = PropsLocale<'agentero.pdf'>['t']

export type ReaderDrawerTab = 'figures' | 'references' | 'annotations'

/**
 * Shared left glass overlay panel matching Motif `PDF_SIDE_PANEL`.
 * The top-left `PdfLeftToolbar` chip sits above it in its `pt-11` header lane.
 */
export function ReaderSideDrawer({
  activeTab,
  onClose,
  marksCount,
  referencesCount,
  children,
  t,
}: {
  activeTab: ReaderDrawerTab
  onSelectTab?: (tab: ReaderDrawerTab) => void
  onClose: () => void
  marksCount: number
  referencesCount: number
  children: ReactNode
  t: PdfT
}): ReactNode {
  const title = t(
    activeTab === 'figures'
      ? 'drawerFigures'
      : activeTab === 'references'
        ? 'drawerReferences'
        : 'drawerAnnotations',
  )
  const badge = activeTab === 'references'
    ? (referencesCount > 0 ? referencesCount : undefined)
    : activeTab === 'annotations'
      ? (marksCount > 0 ? marksCount : undefined)
      : undefined

  return (
    <aside
      data-pdf-chrome
      data-reader-side-drawer={activeTab}
      aria-label={title}
      className={cn(
        PDF_SIDE_PANEL,
        'flex max-w-[calc(100%-1.5rem)] flex-col overflow-hidden',
      )}
    >
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border/50 px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-xs font-medium text-muted-foreground">{title}</span>
          {badge !== undefined ? (
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground">
              {badge}
            </span>
          ) : null}
        </div>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={t('close')}
          onClick={onClose}
        >
          <X className="size-3.5" aria-hidden />
        </Button>
      </div>
      {children}
    </aside>
  )
}
