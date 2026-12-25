import { Loader2, RotateCcw, Trash2, X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { useEffect, useState, type ReactNode } from 'react'
import { Button } from './button'
import { Input } from './input'
import {
  buildChildFolderPath,
  buildRenamedFolderPath,
  isValidFolderName,
  type LibraryT,
  type TrashItem,
} from './papers'
import { cn, controlReset } from './utils'

export type FolderDialogDraft =
  | { kind: 'create', parentFolder: string | null }
  | { kind: 'rename', path: string, name: string }

export function LibraryFolderNameDialog({
  t,
  draft,
  onClose,
  onCreate,
  onRename,
  notifyError,
}: {
  t: LibraryT
  draft: FolderDialogDraft | null
  onClose: () => void
  onCreate: (path: string, name: string) => Promise<boolean>
  onRename: (oldPath: string, newPath: string, newName: string) => Promise<boolean>
  notifyError: (msg: string) => void
}): ReactNode {
  const open = draft !== null
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (draft === null) return
    setName(draft.kind === 'rename' ? draft.name : '')
    setSaving(false)
  }, [draft])

  const submit = async (): Promise<void> => {
    if (draft === null || saving) return
    const trimmed = name.trim()
    if (!isValidFolderName(trimmed)) {
      notifyError(t('invalidFolderName'))
      return
    }
    if (draft.kind === 'rename' && trimmed === draft.name) {
      onClose()
      return
    }
    setSaving(true)
    try {
      const ok = draft.kind === 'create'
        ? await onCreate(buildChildFolderPath(draft.parentFolder, trimmed), trimmed)
        : await onRename(draft.path, buildRenamedFolderPath(draft.path, trimmed), trimmed)
      if (ok) onClose()
    } finally {
      setSaving(false)
    }
  }

  const title = t(draft?.kind === 'rename' ? 'renameFolder' : 'newFolder').replace(/…$/, '')

  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next && !saving) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className='agentero-library fixed inset-0 z-50 bg-black/30 backdrop-blur-[1px]' />
        <Dialog.Content
          data-library-folder-dialog
          aria-describedby={undefined}
          className='agentero-library agentero-surface fixed top-1/2 left-1/2 z-50 flex w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl outline-none'
          style={{ height: 'auto' }}
          onClick={(event) => { event.stopPropagation() }}
          onKeyDown={(event) => { event.stopPropagation() }}
        >
          <div className='flex items-center justify-between gap-2'>
            <Dialog.Title className='m-0 text-sm font-medium'>{title}</Dialog.Title>
            <Dialog.Close asChild>
              <button
                type='button'
                disabled={saving}
                className={cn(controlReset, 'flex size-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-muted/60 hover:text-foreground')}
                aria-label={t('close')}
              >
                <X className='size-3.5' aria-hidden />
              </button>
            </Dialog.Close>
          </div>
          <form
            className='flex flex-col gap-3'
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            <Input
              autoFocus
              value={name}
              disabled={saving}
              placeholder={t('folderNamePlaceholder')}
              aria-label={t('folderNamePlaceholder')}
              onChange={(e) => { setName(e.target.value) }}
              className='h-7 text-xs'
            />
            <div className='flex items-center justify-end gap-2'>
              <Button type='button' variant='outline' size='sm' disabled={saving} onClick={onClose}>
                {t('cancel')}
              </Button>
              <Button type='submit' size='sm' disabled={saving || name.trim() === ''}>
                {saving ? <Loader2 className='size-3.5 animate-spin' aria-hidden /> : null}
                {t(draft?.kind === 'rename' ? 'saveChanges' : 'create')}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function LibraryTrashDialog({
  t,
  open,
  onClose,
  loadTrash,
  onRestore,
  onPurge,
}: {
  t: LibraryT
  open: boolean
  onClose: () => void
  loadTrash: () => Promise<TrashItem[]>
  onRestore: (id: string) => Promise<boolean>
  onPurge: (id: string) => Promise<boolean>
}): ReactNode {
  const [items, setItems] = useState<TrashItem[]>([])
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    setError('')
    loadTrash()
      .then((list) => { if (!cancelled) setItems(list) })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error && err.message ? err.message : t('actionFailed'))
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [loadTrash, open, t])

  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next && busyId === null) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className='agentero-library fixed inset-0 z-50 bg-black/30 backdrop-blur-[1px]' />
        <Dialog.Content
          data-library-trash-dialog
          aria-describedby={undefined}
          className='agentero-library agentero-surface fixed top-1/2 left-1/2 z-50 flex max-h-[min(36rem,calc(100vh-2rem))] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl outline-none'
          style={{ height: 'auto' }}
          onClick={(event) => { event.stopPropagation() }}
          onKeyDown={(event) => { event.stopPropagation() }}
        >
          <div className='flex items-center justify-between gap-2'>
            <Dialog.Title className='m-0 text-sm font-medium'>{t('trashTitle')}</Dialog.Title>
            <Dialog.Close asChild>
              <button
                type='button'
                disabled={busyId !== null}
                className={cn(controlReset, 'flex size-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-muted/60 hover:text-foreground')}
                aria-label={t('close')}
              >
                <X className='size-3.5' aria-hidden />
              </button>
            </Dialog.Close>
          </div>

          <div className='min-h-24 flex-1 overflow-y-auto'>
            {loading ? (
              <div className='flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground'>
                <Loader2 className='size-3.5 animate-spin' aria-hidden />
                <span>{t('loading')}</span>
              </div>
            ) : error !== '' ? (
              <p className='m-0 py-6 text-center text-xs text-destructive'>{error}</p>
            ) : items.length === 0 ? (
              <p className='m-0 py-8 text-center text-xs text-muted-foreground'>{t('trashEmpty')}</p>
            ) : (
              <div className='flex flex-col divide-y divide-border/50'>
                {items.map((item) => {
                  const rowBusy = busyId === item.id
                  return (
                    <div key={item.id} className='flex items-center gap-2 py-2 text-xs'>
                      <div className='min-w-0 flex-1'>
                        <div className='truncate font-medium'>{item.title}</div>
                        <div className='truncate text-caption text-muted-foreground'>
                          {[item.originalPath, item.deletedAt ? item.deletedAt.slice(0, 10) : ''].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        disabled={busyId !== null}
                        onClick={() => {
                          setBusyId(item.id)
                          void onRestore(item.id).then((ok) => {
                            if (ok) setItems(prev => prev.filter(entry => entry.id !== item.id))
                          }).finally(() => { setBusyId(null) })
                        }}
                      >
                        {rowBusy ? <Loader2 className='size-3 animate-spin' aria-hidden /> : <RotateCcw className='size-3' aria-hidden />}
                        {t('trashRestore')}
                      </Button>
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        className='text-destructive hover:text-destructive'
                        disabled={busyId !== null}
                        onClick={() => {
                          if (!window.confirm(t('confirmPurge', { name: item.title }))) return
                          setBusyId(item.id)
                          void onPurge(item.id).then((ok) => {
                            if (ok) setItems(prev => prev.filter(entry => entry.id !== item.id))
                          }).finally(() => { setBusyId(null) })
                        }}
                      >
                        <Trash2 className='size-3' aria-hidden />
                        {t('trashPurge')}
                      </Button>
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
