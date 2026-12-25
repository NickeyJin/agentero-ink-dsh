import { Check, Loader2, Plus, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { controlButtonClass } from './library-columns'
import type { DiscoverItem, LibraryT } from './papers'
import { cn, controlReset } from './utils'

type DiscoverResultsProps = {
  t: LibraryT
  keyword: string
  items: DiscoverItem[]
  /** Resolves true when the candidate was imported. */
  onImport: (item: DiscoverItem) => Promise<boolean>
  onClose: () => void
}

/** arXiv discovery candidates with per-row import state. */
export function DiscoverResults({ t, keyword, items, onImport, onClose }: DiscoverResultsProps): ReactNode {
  const [state, setState] = useState<Record<string, 'pending' | 'done'>>({})
  return (
    <section className='flex max-h-[45%] shrink-0 flex-col border-b border-border/40' aria-label={t('discoverAction')}>
      <div className='flex items-center gap-2 px-3 pt-2 pb-1 text-xs text-muted-foreground'>
        <span className='min-w-0 flex-1 truncate'>
          <span className='font-medium text-foreground'>{keyword}</span> · {items.length === 0 ? t('discoverEmpty') : t('discoverResults', { count: items.length })}
        </span>
        <button type='button' className={controlButtonClass()} aria-label={t('clearResults')} title={t('clearResults')} onClick={onClose}>
          <X className='size-3.5' aria-hidden />
        </button>
      </div>
      <ul className='m-0 flex min-h-0 list-none flex-col overflow-y-auto px-1.5 pb-2'>
        {items.map((item) => {
          const status = state[item.id]
          return (
            <li key={item.id} className='flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 hover:bg-accent/50'>
              <div className='min-w-0 flex-1'>
                <p className='m-0 truncate text-xs font-medium' title={item.title}>{item.title}</p>
                <p className='m-0 truncate text-caption text-muted-foreground'>
                  {[item.authors, item.year, item.id].filter(Boolean).join(' · ')}
                </p>
              </div>
              <button
                type='button'
                className={cn(controlReset, 'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default', status === 'done' && 'text-emerald-600 hover:bg-transparent hover:text-emerald-600')}
                disabled={status !== undefined}
                aria-label={`${t('importAction')}: ${item.title}`}
                onClick={() => {
                  setState(current => ({ ...current, [item.id]: 'pending' }))
                  void onImport(item).then((ok) => {
                    setState((current) => {
                      const next = { ...current }
                      if (ok) next[item.id] = 'done'
                      else delete next[item.id]
                      return next
                    })
                  })
                }}
              >
                {status === 'pending' ? <Loader2 className='size-3.5 animate-spin' aria-hidden /> : status === 'done' ? <Check className='size-3.5' aria-hidden /> : <Plus className='size-3.5' aria-hidden />}
                {status === 'done' ? t('imported') : t('importAction')}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
