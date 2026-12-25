import { Loader2, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { useEffect, useState, type ReactNode } from 'react'
import { Button } from './button'
import { Input } from './input'
import {
  parseAuthorsInput,
  type CustomPropertyDef,
  type LibraryT,
  type PaperRow,
  type PaperUpdatePatch,
} from './papers'
import { cn, controlReset } from './utils'

type EditPaperMetaDialogProps = {
  t: LibraryT
  paper: PaperRow | null
  customProperties: readonly CustomPropertyDef[]
  onClose: () => void
  onSave: (patch: PaperUpdatePatch) => Promise<boolean>
}

interface MetaDraft {
  title: string
  authors: string
  venue: string
  date: string
  status: string
  doi: string
  arxivId: string
  abstract: string
  customProps: Record<string, unknown>
}

function draftFrom(paper: PaperRow): MetaDraft {
  return {
    title: paper.title,
    authors: paper.authors,
    venue: paper.venue,
    date: paper.date || paper.year,
    status: paper.status,
    doi: paper.doi,
    arxivId: paper.arxivId,
    abstract: paper.abstract,
    customProps: { ...paper.customProperties },
  }
}

const textareaClass = cn(
  'flex w-full min-w-0 rounded-md border border-input bg-transparent px-2.5 py-1.5 text-xs text-foreground shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground',
  'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
)

const selectClass = cn(
  'h-7 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground shadow-xs outline-none',
  'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
)

export function EditPaperMetaDialog({
  t,
  paper,
  customProperties,
  onClose,
  onSave,
}: EditPaperMetaDialogProps): ReactNode {
  const open = paper !== null
  const [draft, setDraft] = useState<MetaDraft | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (paper === null) {
      setDraft(null)
      setSaving(false)
      return
    }
    setDraft(draftFrom(paper))
    setSaving(false)
  }, [paper])

  const canSubmit = !saving && draft !== null && draft.title.trim() !== ''

  const submit = async (): Promise<void> => {
    if (paper === null || draft === null || !canSubmit) return
    setSaving(true)
    const patch: PaperUpdatePatch = {
      ref: paper.openId,
      paperRevision: paper.paperRevision,
      ...(paper.revision !== '' ? { revision: paper.revision } : {}),
      title: draft.title.trim(),
      authors: parseAuthorsInput(draft.authors),
      venue: draft.venue.trim(),
      date: draft.date.trim(),
      status: draft.status.trim(),
      doi: draft.doi.trim(),
      arxivId: draft.arxivId.trim(),
      ...(draft.abstract.trim() !== paper.abstract.trim() ? { abstract: draft.abstract.trim() } : {}),
      ...(customProperties.length > 0 && JSON.stringify(draft.customProps) !== JSON.stringify(paper.customProperties) ? { customProperties: draft.customProps } : {}),
    }
    try {
      const ok = await onSave(patch)
      if (ok) onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next && !saving) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className='agentero-library fixed inset-0 z-50 bg-black/30 backdrop-blur-[1px]' />
        <Dialog.Content
          data-library-edit-meta-dialog
          aria-describedby={undefined}
          className='agentero-library agentero-surface fixed top-1/2 left-1/2 z-50 flex max-h-[min(42rem,calc(100vh-2rem))] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl outline-none'
          style={{ height: 'auto' }}
          onClick={(event) => { event.stopPropagation() }}
          onKeyDown={(event) => { event.stopPropagation() }}
        >
          <div className='flex items-center justify-between gap-2'>
            <Dialog.Title className='m-0 text-sm font-medium'>{t('editMetaTitle')}</Dialog.Title>
            <Dialog.Close asChild>
              <button
                type='button'
                disabled={saving}
                className={cn(controlReset, 'flex size-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring')}
                aria-label={t('close')}
              >
                <X className='size-3.5' aria-hidden />
              </button>
            </Dialog.Close>
          </div>

          {draft === null ? null : (
            <form
              className='flex min-h-0 flex-1 flex-col gap-3'
              onSubmit={(event) => {
                event.preventDefault()
                void submit()
              }}
            >
              <div className='flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-1'>
                <label className='flex flex-col gap-1 text-xs'>
                  <span className='text-muted-foreground'>{t('fieldTitle')}</span>
                  <Input
                    value={draft.title}
                    disabled={saving}
                    onChange={(e) => { setDraft(prev => prev ? { ...prev, title: e.target.value } : prev) }}
                    className='h-7 text-xs'
                    required
                  />
                </label>

                <label className='flex flex-col gap-1 text-xs'>
                  <span className='text-muted-foreground'>{t('fieldAuthors')}</span>
                  <textarea
                    rows={2}
                    value={draft.authors}
                    disabled={saving}
                    placeholder={t('fieldAuthorsPlaceholder')}
                    onChange={(e) => { setDraft(prev => prev ? { ...prev, authors: e.target.value } : prev) }}
                    className={textareaClass}
                  />
                </label>

                <div className='grid grid-cols-2 gap-2'>
                  <label className='flex flex-col gap-1 text-xs'>
                    <span className='text-muted-foreground'>{t('fieldVenue')}</span>
                    <Input
                      value={draft.venue}
                      disabled={saving}
                      onChange={(e) => { setDraft(prev => prev ? { ...prev, venue: e.target.value } : prev) }}
                      className='h-7 text-xs'
                    />
                  </label>
                  <label className='flex flex-col gap-1 text-xs'>
                    <span className='text-muted-foreground'>{t('fieldDate')}</span>
                    <Input
                      value={draft.date}
                      disabled={saving}
                      placeholder={t('fieldDatePlaceholder')}
                      onChange={(e) => { setDraft(prev => prev ? { ...prev, date: e.target.value } : prev) }}
                      className='h-7 text-xs tabular-nums'
                    />
                  </label>
                </div>

                <div className='grid grid-cols-3 gap-2'>
                  <label className='flex flex-col gap-1 text-xs'>
                    <span className='text-muted-foreground'>{t('fieldDoi')}</span>
                    <Input
                      value={draft.doi}
                      disabled={saving}
                      placeholder='10.1000/xyz'
                      onChange={(e) => { setDraft(prev => prev ? { ...prev, doi: e.target.value } : prev) }}
                      className='h-7 font-mono text-xs'
                    />
                  </label>
                  <label className='flex flex-col gap-1 text-xs'>
                    <span className='text-muted-foreground'>{t('fieldArxiv')}</span>
                    <Input
                      value={draft.arxivId}
                      disabled={saving}
                      placeholder='2401.00001'
                      onChange={(e) => { setDraft(prev => prev ? { ...prev, arxivId: e.target.value } : prev) }}
                      className='h-7 font-mono text-xs'
                    />
                  </label>
                  <label className='flex flex-col gap-1 text-xs'>
                    <span className='text-muted-foreground'>{t('fieldStatus')}</span>
                    <select
                      value={draft.status}
                      disabled={saving}
                      onChange={(e) => { setDraft(prev => prev ? { ...prev, status: e.target.value } : prev) }}
                      className={selectClass}
                    >
                      <option value=''>{t('statusUnspecified')}</option>
                      <option value='published'>{t('statusPublished')}</option>
                      <option value='preprint'>{t('statusPreprint')}</option>
                      <option value='submitted'>{t('statusSubmitted')}</option>
                    </select>
                  </label>
                </div>

                <label className='flex flex-col gap-1 text-xs'>
                  <span className='text-muted-foreground'>{t('fieldAbstract')}</span>
                  <textarea
                    rows={3}
                    value={draft.abstract}
                    disabled={saving}
                    onChange={(e) => { setDraft(prev => prev ? { ...prev, abstract: e.target.value } : prev) }}
                    className={textareaClass}
                  />
                </label>

                {Object.entries(paper?.desktopProperties ?? {}).map(([label, value]) => (
                  <p key={label} className="text-xs text-muted-foreground">Desktop · {label} — {String(value)}</p>
                ))}
                {customProperties.length === 0 ? null : (
                  <div className='mt-1 flex flex-col gap-2 border-t border-border/60 pt-2.5'>
                    <span className='text-xs font-medium text-muted-foreground'>{t('customPropsSection')}</span>
                    <div className='grid grid-cols-2 gap-2'>
                      {customProperties.map((prop) => {
                        const val = draft.customProps[prop.id]
                        const setProp = (next: unknown): void => {
                          setDraft(prev => prev ? { ...prev, customProps: { ...prev.customProps, [prop.id]: next } } : prev)
                        }
                        if (prop.type === 'checkbox') {
                          return (
                            <label key={prop.id} className='flex h-7 cursor-pointer items-center gap-2 self-end rounded-md border border-border/60 px-2 text-xs'>
                              <input
                                type='checkbox'
                                className='size-3.5 accent-primary'
                                checked={Boolean(val)}
                                disabled={saving}
                                onChange={(e) => { setProp(e.target.checked) }}
                              />
                              <span className='truncate'>{prop.name}</span>
                            </label>
                          )
                        }
                        if (prop.type === 'select') {
                          return (
                            <label key={prop.id} className='flex flex-col gap-1 text-xs'>
                              <span className='truncate text-muted-foreground'>{prop.name}</span>
                              <select
                                value={typeof val === 'string' ? val : ''}
                                disabled={saving}
                                onChange={(e) => { setProp(e.target.value) }}
                                className={selectClass}
                              >
                                <option value=''>{t('propertyEmptyOption')}</option>
                                {(prop.options ?? []).map(opt => (
                                  <option key={opt} value={opt}>{opt}</option>
                                ))}
                              </select>
                            </label>
                          )
                        }
                        return (
                          <label key={prop.id} className='flex flex-col gap-1 text-xs'>
                            <span className='truncate text-muted-foreground'>{prop.name}</span>
                            <Input
                              type={prop.type === 'number' ? 'number' : prop.type === 'url' ? 'url' : 'text'}
                              value={val === undefined || val === null ? '' : String(val)}
                              disabled={saving}
                              onChange={(e) => {
                                const raw = e.target.value
                                setProp(prop.type === 'number' ? (raw.trim() === '' ? '' : Number(raw)) : raw)
                              }}
                              className='h-7 text-xs'
                            />
                          </label>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className='flex shrink-0 items-center justify-end gap-2 border-t border-border/50 pt-2.5'>
                <Button type='button' variant='outline' size='sm' disabled={saving} onClick={onClose}>
                  {t('cancel')}
                </Button>
                <Button type='submit' size='sm' disabled={!canSubmit}>
                  {saving ? <Loader2 className='size-3.5 animate-spin' aria-hidden /> : null}
                  {t('saveChanges')}
                </Button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
