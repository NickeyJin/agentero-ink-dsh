import { Check, Minus, Plus, Search } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { LibraryPopoverContent } from './library-controls'
import { PaperTagChip } from './paper-tag-chip'
import type { LibraryT, PaperRow, PaperTag } from './papers'
import { tagSwatchStyle } from './tag-colors'
import { cn, controlReset } from './utils'

export type TagState = 'all' | 'some' | 'none'

type TagPickerProps = {
  t: LibraryT
  /** Every tag known to the vault, with colors when the catalog has them. */
  tags: PaperTag[]
  stateOf: (name: string) => TagState
  busy: boolean
  /** Resolves true when written. `next` is the state the user asked for. */
  onToggle: (name: string, next: boolean) => Promise<boolean>
  hint?: string
}

/**
 * Searchable tag list with instant toggles and inline creation (`bb2da2969`).
 * The draft lives here so typing re-renders one popover, not the table.
 */
export function TagPicker({ t, tags, stateOf, busy, onToggle, hint }: TagPickerProps): ReactNode {
  const [query, setQuery] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const needle = query.trim()
  const lower = needle.toLowerCase()
  const shown = useMemo(() => {
    const list = lower === '' ? tags : tags.filter(tag => tag.name.toLowerCase().includes(lower))
    // Applied tags first, then by name, so the current state is visible at a glance.
    return [...list].sort((a, b) => {
      const rank = (tag: PaperTag): number => stateOf(tag.name) === 'none' ? 1 : 0
      return rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    })
  }, [lower, stateOf, tags])
  const exact = tags.some(tag => tag.name.toLowerCase() === lower)

  const toggle = (name: string, next: boolean): void => {
    if (busy || pending !== null) return
    setPending(name)
    void onToggle(name, next)
      .then((saved) => { if (saved && !exact && name === needle) setQuery('') })
      .finally(() => { setPending(null) })
  }

  return (
    <div className='flex flex-col gap-1.5' onKeyDown={(event) => { event.stopPropagation() }}>
      <form className='relative' onSubmit={(event) => {
        event.preventDefault()
        if (needle === '') return
        const match = tags.find(tag => tag.name.toLowerCase() === lower)
        if (match !== undefined) toggle(match.name, stateOf(match.name) !== 'all')
        else toggle(needle, true)
      }}>
        <Search className='pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground' aria-hidden />
        <input
          autoFocus
          value={query}
          placeholder={t('tagSearch')}
          aria-label={t('tagSearch')}
          disabled={busy}
          className='h-7 w-full rounded-md border border-input bg-transparent pr-2 pl-6 text-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50 disabled:opacity-50'
          onChange={(event) => { setQuery(event.target.value) }}
        />
      </form>
      {hint === undefined ? null : <p className='m-0 px-1 text-caption text-muted-foreground'>{hint}</p>}
      <div className='flex max-h-56 flex-col gap-px overflow-y-auto' role='listbox' aria-multiselectable aria-label={t('editTags')}>
        {shown.map((tag) => {
          const state = stateOf(tag.name)
          return (
            <button
              key={tag.name}
              type='button'
              role='option'
              aria-selected={state === 'all'}
              disabled={busy || pending !== null}
              className={cn(controlReset, 'flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:cursor-default disabled:opacity-60')}
              onClick={() => { toggle(tag.name, state !== 'all') }}
            >
              <span className={cn('flex size-3.5 shrink-0 items-center justify-center rounded-sm border', state === 'none' ? 'border-border' : 'border-primary bg-primary text-primary-foreground')} aria-hidden>
                {state === 'all' ? <Check className='size-2.5' /> : state === 'some' ? <Minus className='size-2.5' /> : null}
              </span>
              <PaperTagChip tag={tag} className='min-w-0 max-w-full truncate' />
              {tag.count === undefined || tag.count === 0 ? null : <span className='ml-auto shrink-0 text-caption tabular-nums text-muted-foreground'>{tag.count}</span>}
            </button>
          )
        })}
        {needle === '' || exact ? null : (
          <button
            type='button'
            disabled={busy || pending !== null}
            className={cn(controlReset, 'flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs text-primary hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:opacity-60')}
            onClick={() => { toggle(needle, true) }}
          >
            <Plus className='size-3.5 shrink-0' aria-hidden />
            <span className='min-w-0 truncate'>{t('createTag', { name: needle })}</span>
          </button>
        )}
        {shown.length === 0 && needle === '' ? <p className='m-0 px-1.5 py-2 text-xs text-muted-foreground'>{t('noTags')}</p> : null}
      </div>
    </div>
  )
}

/** Read first, edit on demand: long tag names never increase the catalog row height. */
export function PaperTags({ paper, t, busy, vaultTags, onAdd, onRemove }: {
  paper: PaperRow
  t: LibraryT
  busy: boolean
  vaultTags: PaperTag[]
  onAdd: (ref: string, tag: string) => Promise<boolean>
  onRemove: (ref: string, name: string) => Promise<boolean>
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const own = useMemo(() => new Set(paper.tags.map(tag => tag.name.toLowerCase())), [paper.tags])
  const stateOf = (name: string): TagState => own.has(name.toLowerCase()) ? 'all' : 'none'
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          ref={trigger}
          type='button'
          className={cn(controlReset, 'flex h-5 w-full min-w-0 cursor-pointer items-center gap-1 rounded-sm text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring')}
          aria-label={`${t('editTags')}: ${paper.title}`}
          title={paper.tags.map(tag => tag.name).join(', ') || t('addTag')}
        >
          {paper.tags.length === 0 ? <span className='text-muted-foreground/60'>—</span> : (
            <>
              <PaperTagChip tag={paper.tags[0]} className='min-w-0 max-w-full truncate' />
              {paper.tags.length > 1 ? <span className='shrink-0 text-caption tabular-nums text-muted-foreground'>+{paper.tags.length - 1}</span> : null}
            </>
          )}
        </button>
      </Popover.Trigger>
      <LibraryPopoverContent align='start' aria-label={t('editTags')} className='w-64' onClick={(event) => { event.stopPropagation() }} onKeyDown={(event) => { event.stopPropagation() }} onCloseAutoFocus={(event) => {
        event.preventDefault()
        trigger.current?.focus({ preventScroll: true })
      }}>
        <TagPicker
          t={t}
          tags={vaultTags}
          stateOf={stateOf}
          busy={busy}
          onToggle={(name, next) => next ? onAdd(paper.openId, name) : onRemove(paper.openId, name)}
        />
      </LibraryPopoverContent>
    </Popover.Root>
  )
}

/** Colored dot for menus and filters. */
export function TagSwatch({ color }: { color?: string | null | undefined }) {
  const style = tagSwatchStyle(color)
  return <span className={cn('size-2 shrink-0 rounded-full', style === undefined && 'bg-muted-foreground/40')} style={style} aria-hidden />
}
