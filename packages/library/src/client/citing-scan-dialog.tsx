import { BookOpen, Check, Download, Loader2, Quote, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button } from './button'
import { compactCount } from './library-columns'
import {
  relationImportId,
  relationItemsFrom,
  type LibraryT,
  type PaperRow,
  type RelationDirection,
  type RelationItem,
} from './papers'
import { cn, controlReset } from './utils'

type CitingScanDialogProps = {
  t: LibraryT
  paper: PaperRow | null
  vaultPapers: readonly PaperRow[]
  onClose: () => void
  loadRelations: (ref: string, direction: RelationDirection) => Promise<unknown>
  onImportOne: (identifier: string, title: string) => Promise<boolean>
  onOpenPaper: (vaultPath: string) => void
}

export function CitingScanDialog({
  t,
  paper,
  vaultPapers,
  onClose,
  loadRelations,
  onImportOne,
  onOpenPaper,
}: CitingScanDialogProps): ReactNode {
  const open = paper !== null
  const [direction, setDirection] = useState<RelationDirection>('references')
  const [cache, setCache] = useState<Partial<Record<RelationDirection, unknown>>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [importingId, setImportingId] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [batchImporting, setBatchImporting] = useState(false)

  useEffect(() => {
    if (paper === null) return
    setDirection('references')
    setCache({})
    setError('')
    setSelectedIds(new Set())
    setImportingId(null)
    setBatchImporting(false)
  }, [paper])

  useEffect(() => {
    if (paper === null || cache[direction] !== undefined) return
    let cancelled = false
    setLoading(true)
    setError('')
    loadRelations(paper.openId, direction)
      .then((body) => {
        if (cancelled) return
        setCache(prev => ({ ...prev, [direction]: body }))
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(err instanceof Error && err.message ? err.message : t('actionFailed'))
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [cache, direction, loadRelations, paper, t])

  const items = useMemo<RelationItem[]>(
    () => cache[direction] === undefined ? [] : relationItemsFrom(cache[direction], vaultPapers),
    [cache, direction, vaultPapers],
  )

  const importableIds = useMemo(
    () => items.filter(item => !item.inVault && relationImportId(item) !== '').map(item => relationImportId(item)),
    [items],
  )

  const toggleSelect = (id: string, checked: boolean): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const handleBatchImport = async (): Promise<void> => {
    const targets = items.filter(item => !item.inVault && selectedIds.has(relationImportId(item)))
    if (targets.length === 0 || batchImporting) return
    setBatchImporting(true)
    try {
      for (const item of targets) {
        const id = relationImportId(item)
        if (id === '') continue
        const ok = await onImportOne(id, item.title)
        if (ok) {
          setSelectedIds((prev) => {
            const next = new Set(prev)
            next.delete(id)
            return next
          })
        }
      }
    } finally {
      setBatchImporting(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next && !batchImporting && importingId === null) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className='agentero-library fixed inset-0 z-50 bg-black/30 backdrop-blur-[1px]' />
        <Dialog.Content
          data-library-relations-dialog
          aria-describedby={undefined}
          className='agentero-library agentero-surface fixed top-1/2 left-1/2 z-50 flex max-h-[min(40rem,calc(100vh-2rem))] w-[min(38rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl outline-none'
          style={{ height: 'auto' }}
          onClick={(event) => { event.stopPropagation() }}
          onKeyDown={(event) => { event.stopPropagation() }}
        >
          <div className='flex items-start justify-between gap-2'>
            <div className='min-w-0 flex-1'>
              <Dialog.Title className='m-0 text-sm font-medium'>{t('relationsTitle')}</Dialog.Title>
              {paper === null ? null : (
                <p className='m-0 mt-0.5 truncate text-xs text-muted-foreground'>{paper.title || paper.openId}</p>
              )}
            </div>
            <Dialog.Close asChild>
              <button
                type='button'
                disabled={batchImporting}
                className={cn(controlReset, 'flex size-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-muted/60 hover:text-foreground')}
                aria-label={t('close')}
              >
                <X className='size-3.5' aria-hidden />
              </button>
            </Dialog.Close>
          </div>

          <div className='flex items-center justify-between gap-2'>
            <div className='inline-flex items-center gap-0.5 rounded-md bg-muted/60 p-0.5' role='tablist'>
              {(['references', 'cited-by'] as const).map((tab) => {
                const active = direction === tab
                return (
                  <button
                    key={tab}
                    type='button'
                    role='tab'
                    aria-selected={active}
                    onClick={() => {
                      setDirection(tab)
                      setSelectedIds(new Set())
                    }}
                    className={cn(
                      controlReset,
                      'h-6 cursor-pointer rounded px-2.5 text-xs',
                      active ? 'bg-background font-medium text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t(tab === 'references' ? 'tabReferences' : 'tabCitedBy')}
                  </button>
                )
              })}
            </div>
            {importableIds.length > 0 && selectedIds.size > 0 ? (
              <Button
                type='button'
                size='sm'
                disabled={batchImporting || importingId !== null}
                onClick={() => { void handleBatchImport() }}
              >
                {batchImporting ? <Loader2 className='size-3.5 animate-spin' aria-hidden /> : <Download className='size-3.5' aria-hidden />}
                {t('importSelectedRelations', { count: selectedIds.size })}
              </Button>
            ) : null}
          </div>

          <div className='min-h-36 flex-1 overflow-y-auto rounded-lg border border-border/60'>
            {loading && cache[direction] === undefined ? (
              <div className='flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground'>
                <Loader2 className='size-3.5 animate-spin' aria-hidden />
                <span>{t('relationsLoading')}</span>
              </div>
            ) : error !== '' ? (
              <p className='m-0 py-10 text-center text-xs text-destructive'>{error}</p>
            ) : items.length === 0 ? (
              <p className='m-0 py-10 text-center text-xs text-muted-foreground'>
                {t(direction === 'references' ? 'relationsEmptyReferences' : 'relationsEmptyCitedBy')}
              </p>
            ) : (
              <div className='flex flex-col divide-y divide-border/50'>
                {items.map((item) => {
                  const importId = relationImportId(item)
                  const canImport = !item.inVault && importId !== ''
                  const isImporting = importingId === importId && importId !== ''
                  const checked = canImport && selectedIds.has(importId)
                  return (
                    <div key={item.key} className='flex items-start gap-2.5 px-3 py-2.5 text-xs hover:bg-muted/35'>
                      {canImport ? (
                        <input
                          type='checkbox'
                          className='mt-0.5 size-3.5 shrink-0 cursor-pointer accent-primary'
                          checked={checked}
                          disabled={batchImporting || importingId !== null}
                          onChange={(e) => { toggleSelect(importId, e.target.checked) }}
                        />
                      ) : null}
                      <div className='min-w-0 flex-1'>
                        <div className='line-clamp-2 font-medium text-foreground'>{item.title}</div>
                        <div className='mt-0.5 flex flex-wrap items-center gap-1.5 text-caption text-muted-foreground'>
                          {item.authors !== '' ? <span className='max-w-56 truncate'>{item.authors}</span> : null}
                          {item.year !== '' ? <span className='tabular-nums'>· {item.year}</span> : null}
                          {item.venue !== '' ? <span className='max-w-44 truncate'>· {item.venue}</span> : null}
                          {item.citationCount !== null ? (
                            <span className='inline-flex items-center gap-0.5 rounded bg-muted px-1 py-0.5 text-[10px] tabular-nums'>
                              <Quote className='size-2.5' aria-hidden />{compactCount(item.citationCount)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className='flex shrink-0 items-center gap-1'>
                        {item.inVault ? (
                          item.vaultPath !== '' ? (
                            <button
                              type='button'
                              onClick={() => {
                                onClose()
                                onOpenPaper(item.vaultPath)
                              }}
                              className={cn(controlReset, 'inline-flex cursor-pointer items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-400')}
                            >
                              <BookOpen className='size-3' aria-hidden />
                              <span>{t('inVaultBadge')}</span>
                            </button>
                          ) : (
                            <span className='inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400'>
                              <Check className='size-3' aria-hidden />
                              <span>{t('inVaultBadge')}</span>
                            </span>
                          )
                        ) : canImport ? (
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            className='h-6 px-2 text-xs'
                            disabled={batchImporting || importingId !== null}
                            onClick={() => {
                              setImportingId(importId)
                              void onImportOne(importId, item.title).finally(() => { setImportingId(null) })
                            }}
                          >
                            {isImporting ? <Loader2 className='size-3 animate-spin' aria-hidden /> : <Download className='size-3' aria-hidden />}
                            {t('importAction')}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
