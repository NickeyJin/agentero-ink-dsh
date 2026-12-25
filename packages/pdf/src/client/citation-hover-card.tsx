import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import {
  AlertTriangle,
  ArrowUpRight,
  BookCheck,
  CheckCircle2,
  CircleSlash,
  Import,
  Loader2,
  MapPin,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from './button'
import type { PdfCitationCheckResult, PdfReferenceItem } from './citations'
import { cn } from './cn'
import { PDF_FLOAT_CARD } from './pdf-chrome-surface'

type PdfT = PropsLocale<'agentero.pdf'>['t']

const CARD_WIDTH = 320
const EDGE_PAD = 12

export function CitationHoverCard({
  anchor,
  matched,
  verdicts,
  onJumpToDestination,
  onImportReference,
  onOpenPaper,
  onPointerEnter,
  onPointerLeave,
  t,
}: {
  anchor: { x: number, y: number }
  matched: readonly PdfReferenceItem[]
  verdicts: ReadonlyMap<string, PdfCitationCheckResult>
  onJumpToDestination: (ref?: PdfReferenceItem) => void
  onImportReference: (ref: PdfReferenceItem) => Promise<void>
  onOpenPaper: (paperPath: string) => void
  onPointerEnter: () => void
  onPointerLeave: () => void
  t: PdfT
}): ReactNode {
  const [importingId, setImportingId] = useState<string | null>(null)
  const [importedIds, setImportedIds] = useState<Set<string>>(() => new Set())

  if (matched.length === 0) return null
  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const width = Math.min(CARD_WIDTH, vw - EDGE_PAD * 2)
  const left = Math.max(EDGE_PAD, Math.min(anchor.x - width / 2, vw - width - EDGE_PAD))
  const placeAbove = anchor.y > 210

  const handleImport = async (ref: PdfReferenceItem): Promise<void> => {
    setImportingId(ref.id)
    try {
      await onImportReference(ref)
      setImportedIds(prev => new Set(prev).add(ref.id))
    } finally {
      setImportingId(null)
    }
  }

  return (
    <div
      data-pdf-chrome
      data-citation-hover-card
      role="dialog"
      aria-label={t('drawerReferences')}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      className={cn(
        'fixed z-50 flex max-h-72 flex-col gap-2 overflow-y-auto p-3 text-xs shadow-2xl',
        PDF_FLOAT_CARD,
      )}
      style={{
        left,
        width,
        ...(placeAbove
          ? { bottom: Math.max(EDGE_PAD, vh - anchor.y + 8) }
          : { top: Math.min(vh - 100, anchor.y + 14) }),
      }}
    >
      {matched.map((ref, idx) => {
        const verdict = verdicts.get(ref.id)
        const inVault = ref.inVault || Boolean(verdict?.inVault) || importedIds.has(ref.id)
        const vaultPath = ref.vaultPath ?? verdict?.vaultPath
        const title = ref.title ?? verdict?.matchedTitle ?? ref.raw
        const authors = ref.authors.length > 0 ? ref.authors : (verdict?.authors ?? [])
        const authorText = authors.length > 2 ? `${authors[0]} et al.` : authors.join(', ')
        const venue = verdict?.venue ?? ref.venue
        const year = verdict?.year ?? ref.year
        const citationCount = verdict?.citationCount ?? ref.citationCount
        const externalUrl = (verdict?.doi ?? ref.doi)
          ? `https://doi.org/${verdict?.doi ?? ref.doi}`
          : (verdict?.arxivId ?? ref.arxivId)
            ? `https://arxiv.org/abs/${verdict?.arxivId ?? ref.arxivId}`
            : ref.url
        const importing = importingId === ref.id

        return (
          <div
            key={ref.id}
            className={cn('flex flex-col gap-1.5', idx > 0 && 'border-t border-border/60 pt-2')}
          >
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold tabular-nums text-muted-foreground">{ref.display}</span>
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
                ) : verdict?.status === 'not_found' ? (
                  <span className="inline-flex items-center gap-0.5 rounded bg-destructive/10 px-1.5 py-px text-[10px] font-medium text-destructive">
                    <CircleSlash className="size-2.5" aria-hidden />
                    {t('referencesFilterNotFound')}
                  </span>
                ) : null}
                {citationCount !== undefined ? (
                  <span className="rounded bg-primary/10 px-1.5 py-px text-[10px] font-medium tabular-nums text-primary">
                    {t('referencesCitedCount').replace('{count}', String(citationCount))}
                  </span>
                ) : null}
              </div>
              {externalUrl ? (
                <button
                  type="button"
                  aria-label={t('referencesOpenExternal')}
                  onClick={() => window.open(externalUrl, '_blank', 'noopener,noreferrer')}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <ArrowUpRight className="size-3.5" aria-hidden />
                </button>
              ) : null}
            </div>

            <p className="m-0 line-clamp-2 text-xs font-medium leading-snug text-foreground">
              {title}
            </p>
            {authorText || year || venue ? (
              <p className="m-0 line-clamp-1 text-[11px] text-muted-foreground">
                {[authorText, year, venue].filter(Boolean).join(' · ')}
              </p>
            ) : null}

            <div className="mt-0.5 flex items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => onJumpToDestination(ref)}
                className="h-6 gap-1 px-2 text-[11px]"
              >
                <MapPin className="size-3" aria-hidden />
                <span>{t('referencesJumpToEntry')}</span>
              </Button>
              {inVault ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={!vaultPath}
                  onClick={() => { if (vaultPath) onOpenPaper(vaultPath) }}
                  className="h-6 gap-1 px-2 text-[11px] text-emerald-600 dark:text-emerald-400"
                >
                  <BookCheck className="size-3" aria-hidden />
                  <span>{t('referencesInVault')}</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={importing}
                  onClick={() => { void handleImport(ref) }}
                  className="h-6 gap-1 px-2 text-[11px]"
                >
                  {importing ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Import className="size-3" aria-hidden />}
                  <span>{importing ? t('referencesImporting') : t('referencesImport')}</span>
                </Button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
