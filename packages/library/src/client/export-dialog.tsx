import { AlertTriangle, Check, ClipboardCopy, Crosshair, Download, FileText, Loader2, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button } from './button'
import {
  CITATION_STYLES,
  EXPORT_FORMATS,
  exportExtension,
  exportMime,
  formatLabel,
  inFolder,
  loadExportPrefs,
  saveExportPrefs,
  type CitationStyle,
  type ExportFormat,
  type ExportIssue,
  type ExportRequest,
  type ExportResult,
  type ExportScope,
  type LibraryT,
  type PaperRow,
} from './papers'
import { cn, controlReset } from './utils'

export type ExportScopeMode = 'selection' | 'view' | 'folder' | 'all'

export interface ExportDialogState {
  /** Paper paths the dialog opened with as «selected», e.g. one row or the selection. */
  selection: string[]
  initial: ExportScopeMode
}

type ExportDialogProps = {
  t: LibraryT
  state: ExportDialogState | null
  onClose: () => void
  papers: PaperRow[]
  /** Paths in the filtered view, or null when no filter is active. */
  viewPaths: string[] | null
  folder: string | null
  exportPapers: (request: ExportRequest) => Promise<ExportResult>
  copyText: (text: string) => Promise<void>
  notify: (message: string) => void
  onLocate: (path: string) => void
}

function saveFile(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => { URL.revokeObjectURL(url) }, 10_000)
}

function issueText(issue: ExportIssue, t: LibraryT): string {
  const fields = issue.fields.join(', ')
  switch (issue.code) {
    case 'missing_fields': return t('issueMissingFields', { fields })
    case 'key_conflict': return t('issueKeyConflict', { key: issue.fields[0] ?? issue.message })
    case 'duplicate': return t('issueDuplicate', { other: issue.message || fields })
    case 'unknown_type': return t('issueUnknownType', { type: issue.fields[0] ?? '' })
    case 'cleaned_field': return t('issueCleanedField', { fields })
    case 'skipped': return t('issueSkipped')
    default: return issue.message || issue.code
  }
}

const segment = (active: boolean): string => cn(
  controlReset,
  'h-6 cursor-pointer rounded px-2 text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50',
  active ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
)

/**
 * Paper export panel (`77c346bbf`): scope, format or citation style, preflight
 * findings, a live preview, copy, and save. The preview is the exact content
 * that copy and save produce.
 */
export function ExportDialog({ t, state, onClose, papers, viewPaths, folder, exportPapers, copyText, notify, onLocate }: ExportDialogProps): ReactNode {
  const open = state !== null
  const [mode, setMode] = useState<ExportScopeMode>('all')
  const [recursive, setRecursive] = useState(true)
  const [format, setFormat] = useState<ExportFormat>('bibtex')
  const [style, setStyle] = useState<CitationStyle>('apa')
  const [preview, setPreview] = useState<ExportResult | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [issuesOpen, setIssuesOpen] = useState(false)

  useEffect(() => {
    if (state === null) return
    const prefs = loadExportPrefs()
    setFormat(prefs.panelFormat)
    setStyle(prefs.panelStyle)
    setMode(state.initial)
    setRecursive(true)
    setPreview(null)
    setError('')
    setIssuesOpen(false)
  }, [state])

  const selection = state?.selection ?? []
  const folderCount = useMemo(
    () => folder === null ? 0 : papers.filter(paper => inFolder(paper, folder, recursive)).length,
    [folder, papers, recursive],
  )
  const options: { mode: ExportScopeMode, label: string, count: number }[] = []
  if (selection.length !== 0) options.push({ mode: 'selection', label: t('scopeSelection'), count: selection.length })
  if (viewPaths !== null) options.push({ mode: 'view', label: t('scopeView'), count: viewPaths.length })
  if (folder !== null) options.push({ mode: 'folder', label: t('scopeFolder'), count: folderCount })
  options.push({ mode: 'all', label: t('scopeAll'), count: papers.length })
  const effective = options.some(option => option.mode === mode) ? mode : 'all'
  const scopeCount = options.find(option => option.mode === effective)?.count ?? 0

  const scope = useMemo<ExportScope>(() => {
    if (effective === 'selection') return { kind: 'paths', paths: selection }
    if (effective === 'view') return { kind: 'paths', paths: viewPaths ?? [] }
    if (effective === 'folder' && folder !== null) return { kind: 'folder', path: folder, recursive }
    return { kind: 'all' }
  }, [effective, folder, recursive, selection, viewPaths])
  const request = useMemo<ExportRequest>(
    () => format === 'text' ? { format, style, scope } : { format, scope },
    [format, scope, style],
  )

  useEffect(() => {
    if (!open) return
    if (scopeCount === 0) {
      setPreview(null)
      setError('')
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    const timer = setTimeout(() => {
      exportPapers(request)
        .then((result) => {
          if (cancelled) return
          setPreview(result)
          setError('')
        })
        .catch((cause: unknown) => {
          if (cancelled) return
          setPreview(null)
          setError(cause instanceof Error && cause.message !== '' ? cause.message : t('actionFailed'))
        })
        .finally(() => { if (!cancelled) setLoading(false) })
    }, 150)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [exportPapers, open, request, scopeCount, t])

  const count = preview !== null && preview.count >= 0 ? preview.count : scopeCount
  const issues: ExportIssue[] = preview === null ? [] : [
    ...preview.warnings,
    ...preview.skipped.map(item => ({ ...item, code: 'skipped', message: '', fields: [] })),
  ]
  const content = preview?.content.trim() ?? ''
  const ready = !loading && content !== ''

  const remember = (): void => { saveExportPrefs({ panelFormat: format, panelStyle: style }) }
  const copy = (): void => {
    if (!ready) return
    remember()
    void copyText(content).then(() => { notify(t('copied', { count })) })
  }
  const save = (): void => {
    if (!ready || preview === null) return
    remember()
    saveFile(preview.content, preview.filename, exportMime(preview.ext))
    notify(t('saved', { name: preview.filename }))
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className='agentero-library fixed inset-0 z-50 bg-black/30 backdrop-blur-[1px]' />
        <Dialog.Content
          className='agentero-library agentero-surface fixed top-1/2 left-1/2 z-50 flex max-h-[min(40rem,calc(100vh-2rem))] w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl outline-none'
          style={{ height: 'auto' }}
          onClick={(event) => { event.stopPropagation() }}
          onKeyDown={(event) => { event.stopPropagation() }}
        >
          <div className='flex items-start gap-2'>
            <div className='min-w-0 flex-1'>
              <Dialog.Title className='m-0 text-sm font-medium'>{t('exportTitle', { count })}</Dialog.Title>
              <Dialog.Description className='m-0 mt-0.5 truncate text-xs text-muted-foreground'>
                {options.find(option => option.mode === effective)?.label}
                {effective === 'folder' && folder !== null ? ` · ${folder}${recursive ? '' : ` · ${t('flatScope')}`}` : ''}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type='button' className={cn(controlReset, 'flex size-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring')} aria-label={t('close')}>
                <X className='size-3.5' aria-hidden />
              </button>
            </Dialog.Close>
          </div>

          <div className='flex flex-wrap items-center gap-2'>
            <span className='w-12 shrink-0 text-xs text-muted-foreground'>{t('scopeLabel')}</span>
            <div className='inline-flex flex-wrap items-center gap-0.5 rounded-md bg-muted/60 p-0.5' role='radiogroup' aria-label={t('scopeLabel')}>
              {options.map(option => (
                <button key={option.mode} type='button' role='radio' aria-checked={effective === option.mode} className={segment(effective === option.mode)} onClick={() => { setMode(option.mode) }}>
                  {option.label} <span className='tabular-nums opacity-70'>{option.count}</span>
                </button>
              ))}
            </div>
            {effective === 'folder' ? (
              <label className='inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground'>
                <input type='checkbox' className='size-3.5 accent-primary' checked={recursive} onChange={(event) => { setRecursive(event.target.checked) }} />
                {t('includeSubfolders')}
              </label>
            ) : null}
          </div>

          <div className='flex flex-wrap items-center gap-2'>
            <span className='w-12 shrink-0 text-xs text-muted-foreground'>{t('formatLabel')}</span>
            <div className='inline-flex flex-wrap items-center gap-0.5 rounded-md bg-muted/60 p-0.5' role='radiogroup' aria-label={t('formatLabel')}>
              {EXPORT_FORMATS.map(value => (
                <button key={value} type='button' role='radio' aria-checked={format === value} className={segment(format === value)} onClick={() => { setFormat(value) }}>
                  {value === 'text' ? t('formatText') : formatLabel(value)}
                </button>
              ))}
            </div>
          </div>
          {format !== 'text' ? null : (
            <div className='flex flex-wrap items-center gap-2'>
              <span className='w-12 shrink-0 text-xs text-muted-foreground'>{t('styleLabel')}</span>
              <div className='inline-flex flex-wrap items-center gap-0.5 rounded-md bg-muted/60 p-0.5' role='radiogroup' aria-label={t('styleLabel')}>
                {CITATION_STYLES.map(value => (
                  <button key={value} type='button' role='radio' aria-checked={style === value} className={segment(style === value)} onClick={() => { setStyle(value) }}>
                    {formatLabel(value)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {preview === null || issues.length === 0 ? (
            preview === null ? null : (
              <p className='m-0 flex items-center gap-1.5 text-xs text-muted-foreground'>
                <Check className='size-3.5 shrink-0 text-emerald-600' aria-hidden />{t('checkClean')}
              </p>
            )
          ) : (
            <div className='rounded-lg border border-border/60'>
              <button type='button' className={cn(controlReset, 'flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-xs')} aria-expanded={issuesOpen} onClick={() => { setIssuesOpen(value => !value) }}>
                <AlertTriangle className='size-3.5 shrink-0 text-amber-500' aria-hidden />
                <span className='flex-1 truncate'>{preview.backend === 'cli' ? 'CLI · ' : preview.backend === 'local' ? t('exportLocal') + ' · ' : ''}
                  {preview.preflight === false ? t('noPreflight') : t('checkSummary', { warnings: preview.warnings.length, skipped: preview.skipped.length })}</span>
              </button>
              {issuesOpen ? (
                <div className='max-h-32 overflow-y-auto border-t border-border/60 px-3 py-1'>
                  {issues.map((issue, index) => (
                    <div key={`${issue.path}:${issue.code}:${index}`} className='flex items-start gap-2 py-1 text-xs'>
                      <span className='min-w-0 flex-1'>
                        <span className='block truncate font-medium'>{issue.title || issue.path}</span>
                        <span className='block text-muted-foreground'>{issueText(issue, t)}</span>
                      </span>
                      {issue.path === '' ? null : (
                        <button type='button' className={cn(controlReset, 'flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-muted/60 hover:text-foreground')} aria-label={t('openPaper')} title={t('openPaper')} onClick={() => { onLocate(issue.path) }}>
                          <Crosshair className='size-3' aria-hidden />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          )}

          <div className='flex min-h-0 flex-1 flex-col rounded-lg border border-border/60'>
            <div className='flex items-center gap-2 border-b border-border/60 px-3 py-1.5 text-xs'>
              <FileText className='size-3.5 shrink-0 text-muted-foreground' aria-hidden />
              <span className='flex-1'>{t('preview')}</span>
              {loading ? <Loader2 className='size-3.5 animate-spin text-muted-foreground' aria-label={t('previewLoading')} /> : null}
            </div>
            <div className='min-h-24 flex-1 overflow-auto px-3 py-2' aria-live='polite' aria-busy={loading}>
              {error !== '' ? <p className='m-0 text-xs text-destructive'>{error}</p>
                : content !== '' ? <pre className='m-0 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words select-text'>{preview?.content}</pre>
                  : <p className='m-0 text-xs text-muted-foreground'>{scopeCount === 0 ? t('emptyScope') : t('previewLoading')}</p>}
            </div>
          </div>

          <div className='flex items-center justify-end gap-2'>
            <Button type='button' variant='outline' size='sm' disabled={!ready} onClick={copy}>
              <ClipboardCopy className='size-3.5' aria-hidden />{t('copy')}
            </Button>
            <Button type='button' size='sm' disabled={!ready} onClick={save}>
              <Download className='size-3.5' aria-hidden />{t('save', { ext: preview?.ext ?? exportExtension(format) })}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
