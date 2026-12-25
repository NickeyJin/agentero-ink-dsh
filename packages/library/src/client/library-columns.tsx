import { ArrowDown, ArrowUp, ArrowUpDown, ExternalLink, FileX2, Quote } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import {
  formatCustomPropertyValue,
  formatVenueBadges,
  type CustomPropertyDef,
  type LibraryT,
  type PaperRow,
  type PaperTag,
  type VenueBadge,
  type VenueMetricPrefs,
  type VenueMetrics,
} from './papers'
import { PaperTags } from './tag-composer'
import { cn, controlReset } from './utils'

export type SortDir = 'asc' | 'desc'

export const COLUMN_ORDER = ['title', 'authors', 'venue', 'year', 'tags'] as const

export type BuiltinColumnKey = (typeof COLUMN_ORDER)[number]

export type ColumnKey = BuiltinColumnKey | `prop:${string}`

export function customColumnKey(propId: string): `prop:${string}` {
  return `prop:${propId}`
}

export function defaultColumnWidthRem(key: ColumnKey): number | undefined {
  switch (key) {
    case 'title': return undefined
    case 'authors': return 9.5
    case 'venue': return 10.5
    case 'year': return 4.5
    case 'tags': return 9
    default: return 8
  }
}

export interface CellCtx {
  t: LibraryT
  busy: boolean
  vaultTags: PaperTag[]
  venueMetricPrefs: VenueMetricPrefs
  /** Resolves true when the tag was written, so the picker keeps its draft on failure. */
  onAddTag: (ref: string, tag: string) => Promise<boolean>
  onRemoveTag: (ref: string, name: string) => Promise<boolean>
  onUpdateCustomProperty: (paper: PaperRow, propId: string, value: unknown) => Promise<boolean>
}

interface ColumnDef {
  labelKey: 'colTitle' | 'colAuthors' | 'colVenue' | 'colYear' | 'colTags'
  headerClassName: string
  render: (paper: PaperRow, ctx: CellCtx) => ReactNode
}

export function SortIcon({ active, dir }: { active: boolean, dir: SortDir }) {
  if (!active) {
    return <ArrowUpDown className='size-3 shrink-0 opacity-40' aria-hidden />
  }
  return dir === 'asc' ? (
    <ArrowUp className='size-3 shrink-0 text-foreground' aria-hidden />
  ) : (
    <ArrowDown className='size-3 shrink-0 text-foreground' aria-hidden />
  )
}

export function readDotLabel(paper: PaperRow): 'readUnknown' | 'read' | 'unread' {
  return paper.isRead === null ? 'readUnknown' : paper.isRead ? 'read' : 'unread'
}

/** Compact count, e.g. 1234 → 1.2k, so the badge never widens the title cell much. */
export function compactCount(value: number): string {
  if (value < 1000) return String(value)
  if (value < 10_000) return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return `${Math.round(value / 1000)}k`
}

function badgeColorClass(badge: VenueBadge): string {
  if (badge.key === 'ccf') {
    if (badge.tier === 'top') return 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300'
    if (badge.tier === 'mid') return 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300'
    return 'border-border bg-muted text-muted-foreground'
  }
  if (badge.key === 'jcr') {
    if (badge.tier === 'top') return 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
    if (badge.tier === 'mid') return 'border-teal-500/35 bg-teal-500/12 text-teal-700 dark:text-teal-300'
    return 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
  }
  if (badge.key === 'cas') {
    if (badge.tier === 'top') return 'border-violet-500/35 bg-violet-500/12 text-violet-700 dark:text-violet-300'
    if (badge.tier === 'mid') return 'border-indigo-500/35 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
    return 'border-border bg-muted text-muted-foreground'
  }
  return 'border-amber-500/35 bg-amber-500/12 tabular-nums text-amber-700 dark:text-amber-300'
}

export function VenueMetricBadges({
  metrics,
  prefs,
  t,
  className,
}: {
  metrics: VenueMetrics | undefined
  prefs: VenueMetricPrefs
  t: LibraryT
  className?: string
}): ReactNode {
  const badges = formatVenueBadges(metrics, prefs, tier => t('casTierLabel', { tier }))
  if (badges.length === 0) return null
  return (
    <span data-library-venue-badges className={cn('inline-flex flex-wrap items-center gap-1', className)}>
      {badges.map(badge => (
        <span
          key={badge.key}
          className={cn(
            'inline-flex shrink-0 items-center rounded border px-1 py-0.5 text-[10px] leading-none font-medium whitespace-nowrap',
            badgeColorClass(badge),
          )}
        >
          {badge.label}
        </span>
      ))}
    </span>
  )
}

export const COLUMN_META: Record<BuiltinColumnKey, ColumnDef> = {
  title: {
    labelKey: 'colTitle',
    headerClassName: 'min-w-[14rem]',
    render: (paper, ctx) => (
      <td className='min-w-0 max-w-0 overflow-hidden px-3 py-2.5'>
        <div className='flex min-w-0 items-center gap-2'>
          <span
            className={cn('size-2 shrink-0 rounded-full', paper.isRead === false ? 'bg-primary' : paper.isRead === true ? 'border border-muted-foreground/60' : 'border border-dashed border-muted-foreground/60')}
            role='img'
            aria-label={ctx.t(readDotLabel(paper))}
            title={ctx.t(readDotLabel(paper))}
          />
          <span className='block min-w-0 flex-1 truncate text-left font-medium' title={paper.title || undefined}>
            {paper.title || '—'}
          </span>
          {paper.citationCount === null ? null : (
            <span
              className='inline-flex shrink-0 items-center gap-0.5 rounded bg-muted px-1 py-0.5 text-caption leading-none tabular-nums text-muted-foreground'
              title={ctx.t('citationCount', { count: paper.citationCount })}
              aria-label={ctx.t('citationCount', { count: paper.citationCount })}
            >
              <Quote className='size-2.5' aria-hidden />{compactCount(paper.citationCount)}
            </span>
          )}
          {paper.hasPdf !== false ? null : (
            <span className='shrink-0 text-muted-foreground/70' title={ctx.t('noPdf')} aria-label={ctx.t('noPdf')} role='img'>
              <FileX2 className='size-3' aria-hidden />
            </span>
          )}
        </div>
      </td>
    ),
  },
  authors: {
    labelKey: 'colAuthors',
    headerClassName: 'min-w-[7rem]',
    render: (paper) => (
      <td className='min-w-0 max-w-0 overflow-hidden px-3 py-2.5 text-xs text-muted-foreground'>
        <span className='block truncate' title={paper.authors || undefined}>
          {paper.authors || '—'}
        </span>
      </td>
    ),
  },
  venue: {
    labelKey: 'colVenue',
    headerClassName: 'min-w-[7rem]',
    render: (paper, ctx) => (
      <td className='min-w-0 max-w-0 overflow-hidden px-3 py-2 text-xs text-muted-foreground'>
        {paper.venue === '' && paper.venueMetrics === undefined ? (
          <span>—</span>
        ) : (
          <div className='flex min-w-0 flex-col gap-1'>
            {paper.venue !== '' ? (
              <span className='block truncate text-foreground/90' title={paper.venue}>
                {paper.venue}
              </span>
            ) : null}
            <VenueMetricBadges metrics={paper.venueMetrics} prefs={ctx.venueMetricPrefs} t={ctx.t} />
          </div>
        )}
      </td>
    ),
  },
  year: {
    labelKey: 'colYear',
    headerClassName: 'min-w-[4.5rem]',
    render: (paper) => (
      <td className='whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-muted-foreground'>
        {paper.year || '—'}
      </td>
    ),
  },
  tags: {
    labelKey: 'colTags',
    headerClassName: 'min-w-[7rem]',
    render: (paper, ctx) => (
      <td className='min-w-0 max-w-0 overflow-hidden px-3 py-2.5'>
        <PaperTags paper={paper} t={ctx.t} busy={ctx.busy} vaultTags={ctx.vaultTags} onAdd={ctx.onAddTag} onRemove={ctx.onRemoveTag} />
      </td>
    ),
  },
}

export function CustomPropertyCell({
  paper,
  property,
  ctx,
}: {
  paper: PaperRow
  property: CustomPropertyDef
  ctx: CellCtx
}): ReactNode {
  const raw = paper.customProperties[property.id]
  const display = formatCustomPropertyValue(property, raw)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(display)

  useEffect(() => {
    if (!editing) setDraft(display)
  }, [display, editing])

  if (property.type === 'checkbox') {
    const checked = raw === true || raw === 'true' || raw === 1
    return (
      <td className='min-w-0 max-w-0 overflow-hidden px-3 py-2.5' onClick={(e) => { e.stopPropagation() }}>
        <input
          type='checkbox'
          className='size-3.5 cursor-pointer accent-primary align-middle disabled:cursor-default'
          checked={checked}
          disabled={ctx.busy || paper.openId === ''}
          aria-label={`${property.name}: ${paper.title}`}
          onChange={(e) => { void ctx.onUpdateCustomProperty(paper, property.id, e.target.checked) }}
        />
      </td>
    )
  }

  if (property.type === 'select') {
    const current = typeof raw === 'string' ? raw : ''
    const options = property.options ?? []
    const allOptions = current !== '' && !options.includes(current) ? [current, ...options] : options
    return (
      <td className='min-w-0 max-w-0 overflow-hidden px-2.5 py-2' onClick={(e) => { e.stopPropagation() }}>
        <select
          value={current}
          disabled={ctx.busy || paper.openId === ''}
          aria-label={`${property.name}: ${paper.title}`}
          onChange={(e) => { void ctx.onUpdateCustomProperty(paper, property.id, e.target.value) }}
          className='h-6 w-full max-w-full cursor-pointer truncate rounded border border-transparent bg-muted/55 px-1.5 text-xs text-foreground outline-none hover:border-border focus-visible:border-ring'
        >
          <option value=''>—</option>
          {allOptions.map(opt => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
        </select>
      </td>
    )
  }

  const commit = (): void => {
    setEditing(false)
    const trimmed = draft.trim()
    if (trimmed === display) return
    const nextValue = property.type === 'number'
      ? (trimmed === '' ? '' : Number(trimmed))
      : trimmed
    if (property.type === 'number' && trimmed !== '' && Number.isNaN(nextValue)) {
      setDraft(display)
      return
    }
    void ctx.onUpdateCustomProperty(paper, property.id, nextValue)
  }

  const isUrl = property.type === 'url' && /^https?:\/\//i.test(display)

  return (
    <td
      className='min-w-0 max-w-0 overflow-hidden px-2.5 py-2 text-xs'
      onClick={(e) => { e.stopPropagation() }}
    >
      {editing ? (
        <input
          autoFocus
          type={property.type === 'number' ? 'number' : 'text'}
          value={draft}
          onChange={(e) => { setDraft(e.target.value) }}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') {
              e.preventDefault()
              commit()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              setDraft(display)
              setEditing(false)
            }
          }}
          className='h-6 w-full rounded border border-ring bg-background px-1.5 text-xs text-foreground outline-none'
        />
      ) : (
        <div className='flex min-w-0 items-center gap-1'>
          <button
            type='button'
            disabled={ctx.busy || paper.openId === ''}
            onClick={() => {
              setDraft(display)
              setEditing(true)
            }}
            className={cn(
              controlReset,
              'min-w-0 flex-1 cursor-text truncate rounded px-1 py-0.5 text-left hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
              display === '' ? 'text-muted-foreground/60' : 'text-foreground',
              property.type === 'number' && 'tabular-nums',
            )}
            title={display || property.name}
          >
            {display || '—'}
          </button>
          {isUrl ? (
            <a
              href={display}
              target='_blank'
              rel='noreferrer'
              title={ctx.t('openUrl')}
              aria-label={ctx.t('openUrl')}
              className='shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground'
            >
              <ExternalLink className='size-3' aria-hidden />
            </a>
          ) : null}
        </div>
      )}
    </td>
  )
}

export function sortValue(paper: PaperRow, key: ColumnKey, customProperties: readonly CustomPropertyDef[] = []): string {
  if (key === 'tags') return paper.tags.map(tag => tag.name).join(', ')
  if (key.startsWith('prop:')) {
    const propId = key.slice(5)
    const prop = customProperties.find(p => p.id === propId)
    if (prop === undefined) return ''
    return formatCustomPropertyValue(prop, paper.customProperties[propId])
  }
  return paper[key as Exclude<BuiltinColumnKey, 'tags'>]
}

export function controlButtonClass(extra?: string): string {
  return cn(
    controlReset,
    'flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground',
    'hover:bg-muted/60 hover:text-foreground',
    'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
    'disabled:pointer-events-none disabled:opacity-50',
    extra,
  )
}

/** Native checkbox that can show the indeterminate state of a select-all. */
export function SelectBox({ checked, indeterminate = false, label, onChange, disabled }: {
  checked: boolean
  indeterminate?: boolean
  label: string
  onChange: (checked: boolean, shift: boolean) => void
  disabled?: boolean
}) {
  return (
    <input
      type='checkbox'
      className='size-3.5 cursor-pointer accent-primary align-middle disabled:cursor-default'
      checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      ref={(node) => { if (node !== null) node.indeterminate = indeterminate && !checked }}
      onClick={(event) => { event.stopPropagation() }}
      onChange={(event) => { onChange(event.target.checked, (event.nativeEvent as MouseEvent).shiftKey === true) }}
    />
  )
}
