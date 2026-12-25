import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import {
  AlertTriangle,
  ArrowUpRight,
  BookCheck,
  BookMarked,
  CheckCircle2,
  CircleSlash,
  Import,
  Loader2,
  MapPin,
  ShieldCheck,
} from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Button } from '../button'
import type {
  CitationVerdictStatus,
  PdfCitationCheckResult,
  PdfReferenceItem,
} from '../citations'
import { cn } from '../cn'

type PdfT = PropsLocale<'agentero.pdf'>['t']

type StatusFilter = 'all' | CitationVerdictStatus

export function ReferencesPanel({
  references,
  loading,
  verdicts,
  checking,
  checkError,
  onRunCheck,
  onImportReference,
  onOpenPaper,
  onJumpToReference,
  t,
}: {
  references: readonly PdfReferenceItem[]
  loading: boolean
  verdicts: ReadonlyMap<string, PdfCitationCheckResult>
  checking: boolean
  checkError: string
  onRunCheck: (online: boolean) => void
  onImportReference: (item: PdfReferenceItem) => Promise<void>
  onOpenPaper: (paperPath: string) => void
  onJumpToReference: (item: PdfReferenceItem) => void
  t: PdfT
}): ReactNode {
  const [online, setOnline] = useState(false)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [importingIds, setImportingIds] = useState<Set<string>>(() => new Set())
  const [importedIds, setImportedIds] = useState<Set<string>>(() => new Set())
  const [importError, setImportError] = useState('')

  const counts = useMemo(() => {
    let verified = 0
    let suspect = 0
    let notFound = 0
    for (const ref of references) {
      const v = verdicts.get(ref.id)
      if (!v) continue
      if (v.status === 'verified') verified += 1
      else if (v.status === 'suspect') suspect += 1
      else if (v.status === 'not_found') notFound += 1
    }
    return { total: references.length, verified, suspect, notFound, checked: verdicts.size > 0 }
  }, [references, verdicts])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return references.filter((ref) => {
      const verdict = verdicts.get(ref.id)
      if (statusFilter !== 'all') {
        if (!verdict || verdict.status !== statusFilter) return false
      }
      if (needle === '') return true
      const haystack = [
        ref.display,
        ref.title,
        ref.raw,
        ref.venue,
        ref.year,
        ref.doi,
        ref.arxivId,
        ...ref.authors,
        verdict?.matchedTitle,
        verdict?.venue,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return haystack.includes(needle)
    })
  }, [references, verdicts, statusFilter, query])

  const handleImport = async (ref: PdfReferenceItem): Promise<void> => {
    setImportError('')
    setImportingIds(prev => new Set(prev).add(ref.id))
    try {
      await onImportReference(ref)
      setImportedIds(prev => new Set(prev).add(ref.id))
    } catch (cause) {
      setImportError(cause instanceof Error && cause.message !== '' ? cause.message : t('referencesImportFailed'))
    } finally {
      setImportingIds((prev) => {
        const next = new Set(prev)
        next.delete(ref.id)
        return next
      })
    }
  }

  if (loading) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-3 py-8 text-xs text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        <span>{t('referencesLoading')}</span>
      </div>
    )
  }

  if (references.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-3 py-8 text-center text-xs text-muted-foreground">
        <BookMarked className="size-5 opacity-50" aria-hidden />
        <span>{t('referencesEmpty')}</span>
      </div>
    )
  }

  const filterPills: { id: StatusFilter, label: string, count: number, tone?: string }[] = [
    { id: 'all', label: t('referencesFilterAll'), count: counts.total },
    { id: 'verified', label: t('referencesFilterVerified'), count: counts.verified, tone: 'text-emerald-600 dark:text-emerald-400' },
    { id: 'suspect', label: t('referencesFilterSuspect'), count: counts.suspect, tone: 'text-amber-600 dark:text-amber-400' },
    { id: 'not_found', label: t('referencesFilterNotFound'), count: counts.notFound, tone: 'text-destructive' },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-1.5 border-b border-border/70 p-2">
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={online} onChange={event => setOnline(event.target.checked)} />
          {t('referencesOnline')}
        </label>
        <div className="flex items-center gap-1.5">
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t('referencesFilterPlaceholder')}
            className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <Button
            type="button"
            size="xs"
            variant="secondary"
            data-check-citations-btn
            disabled={checking}
            onClick={() => onRunCheck(online)}
            className="shrink-0 gap-1"
          >
            {checking ? (
              <Loader2 className="size-3 animate-spin" aria-hidden />
            ) : (
              <ShieldCheck className="size-3.5 text-primary" aria-hidden />
            )}
            <span>{checking ? t('referencesChecking') : t('referencesCheck')}</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1" role="group">
          {filterPills.map(pill => (
            <button
              key={pill.id}
              type="button"
              data-ref-filter={pill.id}
              aria-pressed={statusFilter === pill.id}
              disabled={pill.id !== 'all' && !counts.checked}
              onClick={() => setStatusFilter(pill.id)}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-4 transition-colors disabled:opacity-45',
                statusFilter === pill.id
                  ? 'border-primary/40 bg-primary/10 font-medium text-foreground'
                  : 'border-border/70 text-muted-foreground hover:text-foreground',
              )}
            >
              <span className={pill.tone}>{pill.label}</span>
              <span className="tabular-nums opacity-75">{pill.count}</span>
            </button>
          ))}
        </div>

        {checkError !== '' ? (
          <p className="m-0 text-[11px] text-destructive">{checkError}</p>
        ) : null}
        {importError !== '' ? (
          <p className="m-0 text-[11px] text-destructive">{importError}</p>
        ) : null}
      </div>

      <div className="agentero-scroll min-h-0 flex-1 overflow-y-auto p-2">
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {filtered.map((ref) => {
            const verdict = verdicts.get(ref.id)
            const inVault = ref.inVault || Boolean(verdict?.inVault) || importedIds.has(ref.id)
            const vaultPath = ref.vaultPath ?? verdict?.vaultPath
            const venue = verdict?.venue ?? ref.venue
            const year = verdict?.year ?? ref.year
            const citationCount = verdict?.citationCount ?? ref.citationCount
            const title = ref.title ?? verdict?.matchedTitle ?? ref.raw
            const authors = ref.authors.length > 0 ? ref.authors : (verdict?.authors ?? [])
            const authorSummary = authors.length > 2 ? `${authors[0]} et al.` : authors.join(', ')
            const externalUrl = (verdict?.doi ?? ref.doi)
              ? `https://doi.org/${verdict?.doi ?? ref.doi}`
              : (verdict?.arxivId ?? ref.arxivId)
                ? `https://arxiv.org/abs/${verdict?.arxivId ?? ref.arxivId}`
                : ref.url
            const isImporting = importingIds.has(ref.id)

            return (
              <li
                key={ref.id}
                data-reference-card={ref.id}
                className={cn(
                  'flex flex-col gap-1 rounded-md border border-border/75 bg-background p-2 text-xs transition-colors hover:bg-muted/20',
                  verdict?.status === 'suspect' && 'border-l-2 border-l-amber-500',
                  verdict?.status === 'not_found' && 'border-l-2 border-l-destructive',
                )}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="shrink-0 font-semibold tabular-nums text-muted-foreground">
                      {ref.display}
                    </span>
                    {verdict?.status === 'verified' ? (
                      <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-px text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="size-2.5" aria-hidden />
                        {t('referencesFilterVerified')}
                      </span>
                    ) : verdict?.status === 'suspect' ? (
                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-px text-[10px] font-medium text-amber-700 dark:text-amber-400">
                        <AlertTriangle className="size-2.5" aria-hidden />
                        {t('referencesFilterSuspect')}
                      </span>
                    ) : verdict?.status === 'offline' || verdict?.status === 'unavailable' ? (
                      <span>{t(verdict.status === 'offline' ? 'referencesOffline' : 'referencesUnavailable')}</span>
                    ) : verdict?.status === 'not_found' ? (
                      <span className="inline-flex items-center gap-0.5 rounded bg-destructive/10 px-1.5 py-px text-[10px] font-medium text-destructive">
                        <CircleSlash className="size-2.5" aria-hidden />
                        {t('referencesFilterNotFound')}
                      </span>
                    ) : null}
                    {venue ? (
                      <span className="max-w-36 truncate rounded bg-muted px-1.5 py-px text-[10px] font-medium text-muted-foreground" title={venue}>
                        {venue}
                      </span>
                    ) : null}
                    {citationCount !== undefined ? (
                      <span className="rounded bg-primary/10 px-1.5 py-px text-[10px] font-medium tabular-nums text-primary">
                        {t('referencesCitedCount').replace('{count}', String(citationCount))}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    {ref.page !== undefined ? (
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t('referencesJumpToEntry')}
                        title={t('referencesJumpToEntry')}
                        onClick={() => onJumpToReference(ref)}
                      >
                        <MapPin className="size-3" aria-hidden />
                      </Button>
                    ) : null}
                    {inVault ? (
                      <button
                        type="button"
                        disabled={!vaultPath}
                        onClick={() => { if (vaultPath) onOpenPaper(vaultPath) }}
                        className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 hover:bg-emerald-500/10 disabled:pointer-events-none dark:text-emerald-400"
                      >
                        <BookCheck className="size-3" aria-hidden />
                        <span>{t('referencesInVault')}</span>
                      </button>
                    ) : (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        data-import-reference={ref.id}
                        disabled={isImporting}
                        onClick={() => { void handleImport(ref) }}
                        className="h-5 gap-0.5 px-1.5 text-[11px]"
                      >
                        {isImporting ? (
                          <Loader2 className="size-3 animate-spin" aria-hidden />
                        ) : (
                          <Import className="size-3" aria-hidden />
                        )}
                        <span>{isImporting ? t('referencesImporting') : t('referencesImport')}</span>
                      </Button>
                    )}
                    {externalUrl ? (
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t('referencesOpenExternal')}
                        title={t('referencesOpenExternal')}
                        onClick={() => window.open(externalUrl, '_blank', 'noopener,noreferrer')}
                      >
                        <ArrowUpRight className="size-3" aria-hidden />
                      </Button>
                    ) : null}
                  </div>
                </div>

                <p className="m-0 line-clamp-2 text-xs font-medium leading-snug text-foreground">
                  {title}
                </p>
                {authorSummary || year ? (
                  <p className="m-0 truncate text-[11px] text-muted-foreground">
                    {[authorSummary, year].filter(Boolean).join(' · ')}
                  </p>
                ) : null}
                {verdict?.message ? (
                  <p className="m-0 text-[11px] text-amber-600 dark:text-amber-400">
                    {verdict.message}
                  </p>
                ) : null}
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
