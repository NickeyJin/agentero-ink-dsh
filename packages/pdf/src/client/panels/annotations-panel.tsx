import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Check, Copy, Highlighter, MessageCircle, MessageSquareText, Pencil, ScanSearch, Trash2 } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Button } from '../button'
import { cn } from '../cn'
import { HIGHLIGHT_COLORS, swatchColorClass, type HighlightColor } from '../palette'
import type { PaintMark } from '../pdf-panel'

type PdfT = PropsLocale<'agentero.pdf'>['t']

type AnnotationKindFilter = 'all' | 'highlight' | 'region' | 'ask'

function isRegionMark(mark: PaintMark): boolean {
  return mark.kind === 'region' || mark.kind === 'visual' || (mark.asset !== undefined && mark.kind !== 'ask')
}

export function AnnotationsPanel({
  paperPath,
  marks,
  onJumpToMark,
  onUpdateMark,
  onDeleteMark,
  t,
}: {
  paperPath: string
  marks: readonly PaintMark[]
  onJumpToMark: (id: string) => void
  onUpdateMark: (id: string, patch: { comment?: string, color?: HighlightColor }) => Promise<void>
  onDeleteMark: (id: string) => Promise<void>
  t: PdfT
}): ReactNode {
  const [kindFilter, setKindFilter] = useState<AnnotationKindFilter>('all')
  const [colorFilter, setColorFilter] = useState<HighlightColor | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftComment, setDraftComment] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [undo, setUndo] = useState<{ id: string, before: string, after: string }>()
  const [editError, setEditError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const filtered = useMemo(() => {
    return marks
      .filter((mark) => {
        if (kindFilter === 'highlight' && mark.kind !== 'highlight') return false
        if (kindFilter === 'region' && !isRegionMark(mark)) return false
        if (kindFilter === 'ask' && mark.kind !== 'ask') return false
        if (colorFilter !== null) {
          if ((mark.color ?? 'yellow') !== colorFilter) return false
        }
        return true
      })
      .sort((a, b) => a.page - b.page || (a.rects[0]?.y ?? 0) - (b.rects[0]?.y ?? 0))
  }, [marks, kindFilter, colorFilter])

  const startEdit = (mark: PaintMark): void => {
    setEditingId(mark.id)
    setDraftComment(mark.note)
  }

  const commitEdit = async (id: string): Promise<void> => {
    setBusyId(id)
    try {
      const before = marks.find(m => m.id === id)?.note
      const after = draftComment.trim()
      await onUpdateMark(id, { comment: after })
      if (before !== undefined) setUndo({ id, before, after })
      setEditError('')
      setEditingId(null)
    } catch (err) {
      setEditError(String(err))
    } finally {
      setBusyId(null)
    }
  }

  const copyEmbed = async (id: string): Promise<void> => {
    const embed = `![[${paperPath}#mark=${id}]]`
    try {
      await navigator.clipboard.writeText(embed)
      setCopiedId(id)
      setTimeout(() => {
        setCopiedId(cur => (cur === id ? null : cur))
      }, 1500)
    } catch {
      // Ignore clipboard failure
    }
  }

  const kindTabs: { id: AnnotationKindFilter, label: string }[] = [
    { id: 'all', label: t('annotationsFilterAll') },
    { id: 'highlight', label: t('annotationsFilterHighlight') },
    { id: 'region', label: t('annotationsFilterRegion') },
    { id: 'ask', label: t('annotationsFilterAsk') },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {editError && <p role="alert">{editError}</p>}
      {undo && marks.some(mark => mark.id === undo.id && mark.note === undo.after) &&
        <button type="button" disabled={busyId !== null} onClick={() => {
          setBusyId(undo.id)
          void onUpdateMark(undo.id, { comment: undo.before })
            .then(() => { setUndo(undefined); setEditError('') })
            .catch(err => setEditError(String(err))).finally(() => setBusyId(null))
        }}>{t('undoAnnotation')}</button>}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-border/70 p-2">
        <div className="flex items-center gap-0.5">
          {kindTabs.map(tab => (
            <button
              key={tab.id}
              type="button"
              data-ann-filter={tab.id}
              aria-pressed={kindFilter === tab.id}
              onClick={() => setKindFilter(tab.id)}
              className={cn(
                'rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors',
                kindFilter === tab.id
                  ? 'bg-primary/10 text-foreground'
                  : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          {HIGHLIGHT_COLORS.map(color => (
            <button
              key={color}
              type="button"
              aria-pressed={colorFilter === color}
              aria-label={color}
              onClick={() => setColorFilter(cur => (cur === color ? null : color))}
              className={cn(
                'size-3.5 rounded-full transition-transform',
                swatchColorClass(color),
                colorFilter === color ? 'scale-115 ring-2 ring-foreground/70 ring-offset-1 ring-offset-background' : 'opacity-75 hover:opacity-100',
              )}
            />
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-3 py-8 text-center text-xs text-muted-foreground">
          <MessageSquareText className="size-5 opacity-50" aria-hidden />
          <span>{t('annotationsEmpty')}</span>
        </div>
      ) : (
        <div className="agentero-scroll min-h-0 flex-1 overflow-y-auto p-2">
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {filtered.map((mark) => {
              const region = isRegionMark(mark)
              const editing = editingId === mark.id
              const busy = busyId === mark.id
              return (
                <li
                  key={mark.id}
                  data-annotation-card={mark.id}
                  className="group flex flex-col gap-1.5 rounded-md border border-border/75 bg-background p-2 text-xs transition-colors hover:bg-muted/20"
                >
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => onJumpToMark(mark.id)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none"
                    >
                      {region ? (
                        <ScanSearch className="size-3.5 shrink-0 text-violet-500" aria-hidden />
                      ) : mark.kind === 'ask' ? (
                        <MessageCircle className="size-3.5 shrink-0 text-emerald-600" aria-hidden />
                      ) : (
                        <span
                          className={cn('size-2.5 shrink-0 rounded-full', swatchColorClass(mark.color ?? 'yellow'))}
                          aria-hidden
                        />
                      )}
                      <span className="font-medium tabular-nums text-muted-foreground">
                        {t('commentPage').replace('{page}', String(mark.page))}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5 opacity-80 group-hover:opacity-100">
                      {mark.kind === 'highlight' ? (
                        <div className="mr-1 hidden items-center gap-0.5 group-hover:flex">
                          {HIGHLIGHT_COLORS.map(c => (
                            <button
                              key={c}
                              type="button"
                              aria-label={c}
                              disabled={busy}
                              onClick={() => { void onUpdateMark(mark.id, { color: c }) }}
                              className={cn(
                                'size-2.5 rounded-full',
                                swatchColorClass(c),
                                mark.color === c && 'ring-1 ring-foreground',
                              )}
                            />
                          ))}
                        </div>
                      ) : null}
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t('annotationsEdit')}
                        title={t('annotationsEdit')}
                        disabled={busy}
                        onClick={() => startEdit(mark)}
                      >
                        <Pencil className="size-3" aria-hidden />
                      </Button>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={copiedId === mark.id ? t('annotationsEmbedCopied') : t('annotationsCopyEmbed')}
                        title={copiedId === mark.id ? t('annotationsEmbedCopied') : t('annotationsCopyEmbed')}
                        onClick={() => { void copyEmbed(mark.id) }}
                      >
                        {copiedId === mark.id ? (
                          <Check className="size-3 text-emerald-600" aria-hidden />
                        ) : (
                          <Copy className="size-3" aria-hidden />
                        )}
                      </Button>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t('annotationsDelete')}
                        title={t('annotationsDelete')}
                        disabled={busy}
                        onClick={() => {
                          setBusyId(mark.id)
                          void onDeleteMark(mark.id).finally(() => { setBusyId(null) })
                        }}
                      >
                        <Trash2 className="size-3 text-muted-foreground hover:text-destructive" aria-hidden />
                      </Button>
                    </div>
                  </div>

                  {mark.asset ? (
                    <button
                      type="button"
                      onClick={() => onJumpToMark(mark.id)}
                      className="overflow-hidden rounded border border-border/60 bg-muted/30 p-0.5"
                    >
                      <img
                        src={mark.asset}
                        alt=""
                        loading="lazy"
                        className="max-h-28 w-full object-contain"
                      />
                    </button>
                  ) : null}

                  {mark.quote && mark.quote !== mark.note ? (
                    <blockquote
                      onClick={() => onJumpToMark(mark.id)}
                      className="m-0 cursor-pointer line-clamp-2 border-l-2 border-primary/40 pl-2 text-[11px] italic text-muted-foreground"
                    >
                      {mark.quote}
                    </blockquote>
                  ) : null}

                  {editing ? (
                    <div className="flex flex-col gap-1">
                      <textarea
                        // eslint-disable-next-line jsx-a11y/no-autofocus
                        autoFocus
                        rows={2}
                        value={draftComment}
                        disabled={busy}
                        onChange={e => setDraftComment(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
                            e.preventDefault()
                            void commitEdit(mark.id)
                          } else if (e.key === 'Escape') {
                            e.preventDefault()
                            setEditingId(null)
                          }
                        }}
                        className="w-full resize-none rounded border border-border bg-background p-1.5 text-xs text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      />
                      <div className="flex justify-end gap-1">
                        <Button type="button" size="xs" variant="ghost" onClick={() => setEditingId(null)}>
                          {t('bookmarkCancel')}
                        </Button>
                        <Button type="button" size="xs" disabled={busy} onClick={() => { void commitEdit(mark.id) }}>
                          {t('save')}
                        </Button>
                      </div>
                    </div>
                  ) : mark.note.trim() !== '' ? (
                    <p
                      onClick={() => onJumpToMark(mark.id)}
                      className="m-0 cursor-pointer whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground/90"
                    >
                      {mark.note}
                    </p>
                  ) : (
                    <p
                      onClick={() => onJumpToMark(mark.id)}
                      className="m-0 flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground/70"
                    >
                      <Highlighter className="size-3" aria-hidden />
                      <span>{t('annotationsNoComment')}</span>
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}
