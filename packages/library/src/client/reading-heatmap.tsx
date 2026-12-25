import { Activity } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useMemo, type ReactNode } from 'react'
import { LibraryPopoverContent } from './library-controls'
import { buildReadingHeatmap, type HeatmapDay, type LibraryT, type PaperRow } from './papers'
import { cn, controlReset } from './utils'

const LEVEL_CLASSES: Record<HeatmapDay['level'], string> = {
  0: 'bg-muted/70',
  1: 'bg-emerald-500/25',
  2: 'bg-emerald-500/45',
  3: 'bg-emerald-500/70',
  4: 'bg-emerald-500',
}

export function ReadingHeatmapPopover({
  t,
  papers,
}: {
  t: LibraryT
  papers: readonly PaperRow[]
}): ReactNode {
  const data = useMemo(() => buildReadingHeatmap(papers, 12), [papers])

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type='button'
          data-library-heatmap-trigger
          aria-label={t('heatmapButtonLabel')}
          title={t('heatmapButtonLabel')}
          className={cn(
            controlReset,
            'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground',
            'hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            'data-[state=open]:bg-muted/60 data-[state=open]:text-foreground',
          )}
        >
          <Activity className='size-3.5 text-emerald-600 dark:text-emerald-400' aria-hidden />
          <span className='hidden tabular-nums sm:inline'>
            {data.readPapers}/{data.totalPapers}
          </span>
        </button>
      </Popover.Trigger>
      <LibraryPopoverContent align='end' className='w-auto min-w-60 p-3' aria-label={t('heatmapTitle')}>
        <div className='flex flex-col gap-2.5 text-xs'>
          <div className='flex items-baseline justify-between gap-3'>
            <span className='font-medium text-foreground'>{t('heatmapTitle')}</span>
            <span className='text-caption tabular-nums text-muted-foreground'>
              {t('heatmapSummaryRead', { read: data.readPapers, total: data.totalPapers })}
            </span>
          </div>

          <div
            data-library-heatmap-grid
            className='flex items-center gap-1 overflow-x-auto py-0.5'
            role='img'
            aria-label={t('heatmapSummaryRecent', { active: data.activeDays })}
          >
            {data.weeks.map((week, wIdx) => (
              <div key={week[0]?.date ?? wIdx} className='flex flex-col gap-1'>
                {week.map(day => (
                  <span
                    key={day.date}
                    title={t('heatmapCellTooltip', { date: day.date, added: day.added, read: day.read })}
                    className={cn('size-2.5 rounded-[2px] ring-1 ring-border/25 ring-inset', LEVEL_CLASSES[day.level])}
                  />
                ))}
              </div>
            ))}
          </div>

          <div className='flex items-center justify-between gap-3 text-caption text-muted-foreground'>
            <span>{t('heatmapSummaryRecent', { active: data.activeDays })}</span>
            <span className='inline-flex items-center gap-1'>
              <span>{t('heatmapLess')}</span>
              {([0, 1, 2, 3, 4] as const).map(level => (
                <span key={level} className={cn('size-2 rounded-[2px]', LEVEL_CLASSES[level])} aria-hidden />
              ))}
              <span>{t('heatmapMore')}</span>
            </span>
          </div>
        </div>
      </LibraryPopoverContent>
    </Popover.Root>
  )
}
