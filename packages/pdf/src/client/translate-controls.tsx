import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Check, Download, FileDown, Languages, Loader2, Play, RotateCw, Square, X } from 'lucide-react'
import { memo, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from './button'
import { cn } from './cn'
import { Popover, PopoverContent, PopoverTrigger } from './popover'
import { TARGET_LANGS, targetLangLabel, type PdfVariant, type TranslateConfig } from './translate-config'
import type { TranslationSnapshot } from './translation/use-page-translation'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'
import { PDF_VIEW_MODES, type CompareSource, type PdfViewMode } from './view-mode'

type PdfT = PropsLocale<'agentero.pdf'>['t']

const MODE_LABEL = { original: 'viewOriginal', translated: 'viewTranslated', compare: 'viewCompare' } as const
const MODE_HINT = { original: 'viewOriginalHint', translated: 'viewTranslatedHint', compare: 'viewCompareHint' } as const

/**
 * 原文 / 译文 / 对照 as one segmented group, so the current view is always
 * visible (motif `pdf-view-mode-switch.tsx`). Arrow keys move between modes.
 */
export const PdfViewModeSwitch = memo(function PdfViewModeSwitch({ mode, onSelect, disabled = false, t }: {
  mode: PdfViewMode
  onSelect: (mode: PdfViewMode) => void
  disabled?: boolean
  t: PdfT
}): ReactNode {
  const onKeyDown = (event: KeyboardEvent<HTMLFieldSetElement>): void => {
    if (disabled) return
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const next = PDF_VIEW_MODES[(PDF_VIEW_MODES.indexOf(mode) + step + PDF_VIEW_MODES.length) % PDF_VIEW_MODES.length]!
    onSelect(next)
    const group = event.currentTarget
    queueMicrotask(() => { group.querySelector<HTMLButtonElement>(`[data-view-mode="${next}"]`)?.focus() })
  }
  return (
    <fieldset
      onKeyDown={onKeyDown}
      className={cn('m-0 flex h-6 min-w-0 items-center rounded-md border-0 bg-muted p-0.5', disabled && 'opacity-50')}
    >
      <legend className="sr-only">{t('viewMode')}</legend>
      {PDF_VIEW_MODES.map((value) => {
        const selected = value === mode
        return (
          <button
            key={value}
            type="button"
            aria-pressed={selected}
            title={t(MODE_HINT[value])}
            data-view-mode={value}
            disabled={disabled}
            onClick={() => { onSelect(value) }}
            className={cn(
              'h-5 rounded-[5px] px-1.5 text-xs leading-none font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring',
              selected ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t(MODE_LABEL[value])}
          </button>
        )
      })}
    </fieldset>
  )
})

const METER_LINGER_MS = 1500

/**
 * Compact translation meter mirroring Motif `pdf-translate-meter.tsx`.
 * Shows `done/total · percent%` + inset 4px rail + stop square while running,
 * briefly lingers with a check mark upon completion, then collapses so the
 * top-right chip stays uncluttered.
 */
export function TranslateProgress({ snapshot, onPause, onRetry, t }: {
  snapshot: TranslationSnapshot
  onPause: () => void
  onRetry: () => void
  t: PdfT
}): ReactNode {
  const { running, preparing, paused, done, total, failed, error } = snapshot
  const complete = !running && total > 0 && done >= total && failed === 0 && error === ''
  const [lingerFull, setLingerFull] = useState(false)
  const wasRunningRef = useRef(false)

  useEffect(() => {
    if (running) {
      wasRunningRef.current = true
      setLingerFull(false)
      return undefined
    }
    if (complete && wasRunningRef.current) {
      wasRunningRef.current = false
      setLingerFull(true)
      const timer = window.setTimeout(() => { setLingerFull(false) }, METER_LINGER_MS)
      return () => { window.clearTimeout(timer) }
    }
    wasRunningRef.current = false
    setLingerFull(false)
    return undefined
  }, [running, complete])

  const retryable = !running && (paused || failed > 0 || error !== '')
  if (!running && !lingerFull && !retryable) return null

  const pagesText = total > 0 ? `${done}/${total}` : null
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
  const indeterminate = running && (preparing || total <= 0)
  const tooltipText = error !== ''
    ? error
    : failed > 0
      ? t('translatePartial').replace('{count}', String(failed))
      : preparing
        ? t('translatePreparing')
        : t('translatePages').replace('{done}', String(done)).replace('{total}', String(total))

  if (running || lingerFull) {
    return (
      <div className="relative flex h-6 items-center" role="status" aria-live="polite" title={tooltipText}>
        <span className="pointer-events-none flex min-w-0 items-center gap-1.5 pb-0.5 pl-2 pr-1">
          {pagesText === null ? (
            <span className="max-w-28 truncate text-[11px] font-medium leading-none text-foreground/80">
              {t('translatePreparing')}
            </span>
          ) : (
            <span className="shrink-0 text-[11px] leading-none text-muted-foreground tabular-nums">
              {pagesText}
            </span>
          )}
          {!indeterminate ? (
            <span className="shrink-0 text-[11px] leading-none text-muted-foreground tabular-nums">
              {lingerFull ? '100%' : `${percent}%`}
            </span>
          ) : null}
        </span>
        <span className="flex size-6 shrink-0 items-center justify-center">
          {lingerFull ? (
            <Check className="size-3.5 text-foreground/70" aria-hidden />
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  className="size-6 text-foreground"
                  aria-label={t('translateStop')}
                  onClick={onPause}
                >
                  <Square className="size-2.5 fill-current opacity-60" aria-hidden />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t('translateStop')}</TooltipContent>
            </Tooltip>
          )}
        </span>
        <span
          aria-hidden
          className="pointer-events-none absolute right-7 bottom-0.5 left-2 h-1 overflow-hidden rounded-full bg-foreground/10"
        >
          <span
            className={cn(
              'absolute inset-y-0 left-0 rounded-full bg-primary transition-[width] duration-300',
              indeterminate && 'animate-pulse',
            )}
            style={{ width: indeterminate ? '35%' : lingerFull ? '100%' : `${percent}%` }}
          />
        </span>
      </div>
    )
  }

  const isResume = paused && failed === 0 && error === ''
  const actionLabel = isResume ? t('translateResume') : t('translationRetry')
  return (
    <div className="flex h-6 items-center gap-0.5 pl-1.5" role="status" aria-live="polite" title={tooltipText}>
      <span
        className={cn(
          'max-w-28 truncate text-[11px] leading-none tabular-nums',
          error !== '' || failed > 0 ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        {error !== '' ? t('translationFailed') : failed > 0 ? t('translatePartial').replace('{count}', String(failed)) : pagesText}
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" size="icon-xs" variant="ghost" aria-label={actionLabel} onClick={onRetry}>
            {isResume ? <Play className="size-3.5" aria-hidden /> : <RotateCw className="size-3.5" aria-hidden />}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{actionLabel}</TooltipContent>
      </Tooltip>
    </div>
  )
}

function MenuItem({ selected, disabled, onSelect, children, hint }: {
  selected: boolean
  disabled?: boolean
  onSelect: () => void
  children: ReactNode
  hint?: string
}): ReactNode {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-50',
        selected && 'font-medium text-foreground',
      )}
    >
      <Check className={cn('size-3 shrink-0', selected ? 'opacity-100' : 'opacity-0')} aria-hidden />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint === undefined ? null : <span className="shrink-0 text-[10px] text-muted-foreground">{hint}</span>}
    </button>
  )
}

function Section({ title, children }: { title: string, children: ReactNode }): ReactNode {
  return (
    <div className="flex flex-col gap-0.5" role="group" aria-label={title}>
      <span className="px-2 pb-0.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">{title}</span>
      {children}
    </div>
  )
}

export interface PdfExportStatus {
  phase: 'idle' | 'translating' | 'writing' | 'saving' | 'done' | 'error'
  donePages: number
  totalPages: number
  savedPath: string
  error: string
  hasBytes: boolean
}

export const IDLE_EXPORT_STATUS: PdfExportStatus = {
  phase: 'idle',
  donePages: 0,
  totalPages: 0,
  savedPath: '',
  error: '',
  hasBytes: false,
}

/**
 * Translation settings that matter while reading: target language, the engine
 * the host translates with, what 对照 shows on its translated side, source peek,
 * and exporting/saving a standalone translated PDF into the paper folder.
 */
export function TranslateMenu({
  config,
  configError,
  onPatch,
  variants,
  compareSource,
  onCompareSource,
  sourcePeekEnabled,
  onToggleSourcePeek,
  exportStatus,
  onExportTranslatedPdf,
  onCancelExport,
  onDownloadExportedPdf,
  t,
}: {
  config: TranslateConfig
  configError: string
  onPatch: (patch: { targetLang?: string, provider?: string, presetId?: string }) => Promise<void>
  variants: readonly PdfVariant[]
  compareSource: CompareSource
  onCompareSource: (source: CompareSource) => void
  sourcePeekEnabled?: boolean
  onToggleSourcePeek?: (next: boolean) => void
  exportStatus?: PdfExportStatus
  onExportTranslatedPdf?: () => void
  onCancelExport?: () => void
  onDownloadExportedPdf?: () => void
  t: PdfT
}): ReactNode {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const patch = (body: { targetLang?: string, provider?: string, presetId?: string }): void => {
    setSaving(true)
    setError('')
    void onPatch(body).catch((cause: unknown) => {
      setError(cause instanceof Error && cause.message !== '' ? cause.message : t('translateConfigFailed'))
    }).finally(() => { setSaving(false) })
  }
  const engines = config.engines.length > 0
    ? config.engines
    : [{ id: config.provider, kind: 'active', label: config.label, configured: true }]
  const engineLabel = config.presetId !== null
    ? engines.find(engine => engine.id === config.presetId)?.label ?? config.label
    : config.label
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              size="icon-xs"
              variant={open ? 'secondary' : 'ghost'}
              aria-label={t('translateSettings')}
            >
              <Languages className="size-3.5" aria-hidden />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{`${t('translateSettings')} · ${targetLangLabel(config.targetLang)} · ${engineLabel}`}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-64 gap-2 p-1.5" data-pdf-chrome onOpenAutoFocus={(event) => { event.preventDefault() }}>
        <Section title={t('translateTarget')}>
          <div className="grid grid-cols-2 gap-x-0.5">
            {TARGET_LANGS.map(lang => (
              <MenuItem key={lang.code} selected={config.targetLang === lang.code} disabled={saving} onSelect={() => { patch({ targetLang: lang.code }) }}>
                {lang.label}
              </MenuItem>
            ))}
          </div>
        </Section>
        <Section title={t('translateEngine')}>
          <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
            {engines.map((engine) => {
              const preset = engine.kind === 'preset'
              const selected = preset
                ? config.presetId === engine.id
                : config.provider === engine.id && (config.presetId === null || engine.id !== 'openaiCompatible')
              return (
                <MenuItem
                  key={`${engine.kind}:${engine.id}`}
                  selected={selected}
                  disabled={saving || !engine.configured}
                  hint={engine.configured ? engine.model : t('translateEngineSetup')}
                  onSelect={() => { patch(preset ? { provider: 'openaiCompatible', presetId: engine.id } : { provider: engine.id }) }}
                >
                  {engine.label}
                </MenuItem>
              )
            })}
          </div>
        </Section>
        {variants.length === 0 ? null : (
          <Section title={t('compareSource')}>
            <MenuItem selected={compareSource.kind === 'live'} onSelect={() => { onCompareSource({ kind: 'live' }) }}>
              {t('compareLive')}
            </MenuItem>
            {variants.map(variant => (
              <MenuItem
                key={variant.id}
                selected={compareSource.kind === 'variant' && compareSource.id === variant.id}
                hint={variant.kind === 'bilingual' ? t('compareBilingual') : variant.lang}
                onSelect={() => { onCompareSource({ kind: 'variant', id: variant.id }) }}
              >
                {variant.filename}
              </MenuItem>
            ))}
          </Section>
        )}
        {onToggleSourcePeek !== undefined ? (
          <div className="border-t border-border/60 pt-1">
            <MenuItem
              selected={sourcePeekEnabled ?? true}
              onSelect={() => { onToggleSourcePeek(!(sourcePeekEnabled ?? true)) }}
            >
              {t('sourcePeekToggle')}
            </MenuItem>
          </div>
        ) : null}
        {onExportTranslatedPdf !== undefined ? (
          <div className="flex flex-col gap-1 border-t border-border/60 pt-1.5">
            {exportStatus !== undefined && (exportStatus.phase === 'translating' || exportStatus.phase === 'writing' || exportStatus.phase === 'saving') ? (
              <div className="flex items-center justify-between gap-1.5 rounded-md bg-muted/60 px-2 py-1.5 text-xs">
                <span className="flex min-w-0 items-center gap-1.5 text-foreground">
                  <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
                  <span className="truncate tabular-nums">
                    {exportStatus.phase === 'translating'
                      ? t('exportTranslatedPdfProgress')
                          .replace('{done}', String(exportStatus.donePages))
                          .replace('{total}', String(Math.max(1, exportStatus.totalPages)))
                      : exportStatus.phase === 'writing'
                        ? t('exportTranslatedPdfWriting')
                        : t('exportTranslatedPdfSaving')}
                  </span>
                </span>
                {onCancelExport ? (
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={t('exportTranslatedPdfCancel')}
                    title={t('exportTranslatedPdfCancel')}
                    onClick={onCancelExport}
                  >
                    <X className="size-3.5" aria-hidden />
                  </Button>
                ) : null}
              </div>
            ) : (
              <button
                type="button"
                data-export-translated-pdf
                onClick={onExportTranslatedPdf}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent"
              >
                <FileDown className="size-3.5 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{t('exportTranslatedPdf')}</span>
              </button>
            )}
            {exportStatus?.phase === 'done' ? (
              <div className="flex items-center justify-between gap-1 rounded-md bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                <span className="min-w-0 flex-1 truncate" title={exportStatus.savedPath}>
                  {t('exportTranslatedPdfSaved').replace('{path}', exportStatus.savedPath)}
                </span>
                {exportStatus.hasBytes && onDownloadExportedPdf ? (
                  <button
                    type="button"
                    onClick={onDownloadExportedPdf}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 font-medium text-primary hover:bg-primary/10"
                  >
                    <Download className="size-3" aria-hidden />
                    <span>{t('exportTranslatedPdfDownload')}</span>
                  </button>
                ) : null}
              </div>
            ) : null}
            {exportStatus?.phase === 'error' && exportStatus.error !== '' ? (
              <p className="m-0 px-2 text-[11px] text-destructive">{exportStatus.error}</p>
            ) : null}
          </div>
        ) : null}
        {error !== '' || configError !== '' ? (
          <p className="m-0 px-2 pb-1 text-xs text-destructive">{error !== '' ? error : configError}</p>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
