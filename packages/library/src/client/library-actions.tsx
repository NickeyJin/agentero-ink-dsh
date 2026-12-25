import { FileDown, FileInput, FileUp, Loader2, MoreHorizontal, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { DropdownMenu, Popover } from 'radix-ui'
import { useRef, useState } from 'react'
import { Button } from './button'
import { controlButtonClass } from './library-columns'
import { LibraryMenuContent, LibraryMenuItem, LibraryPopoverContent } from './library-controls'
import { readImportableFiles } from './library-pdf-drop-surface'
import type { LibraryT, PdfImportFile } from './papers'
import { cn, controlReset } from './utils'

type LibraryActionsProps = {
  t: LibraryT
  busy: boolean
  onImport: (text: string) => Promise<boolean>
  onDiscover: (keyword: string) => Promise<boolean>
  onImportBib: (file: File) => Promise<boolean>
  onImportPdfs: (files: PdfImportFile[]) => Promise<boolean>
  onExport: () => void
  onOpenTrash: () => void
  onReload: () => void
}

/** Import drafts stay outside the catalog, so typing never re-renders paper rows. */
export function LibraryActions({
  t,
  busy,
  onImport,
  onDiscover,
  onImportBib,
  onImportPdfs,
  onExport,
  onOpenTrash,
  onReload,
}: LibraryActionsProps) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'import' | 'discover'>('import')
  const [text, setText] = useState('')
  const [keyword, setKeyword] = useState('')
  const [pending, setPending] = useState(false)
  const bibInput = useRef<HTMLInputElement>(null)
  const pdfInput = useRef<HTMLInputElement>(null)
  const importTrigger = useRef<HTMLButtonElement>(null)
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const openDiscovery = useRef(false)
  const discovering = mode === 'discover'
  const value = discovering ? keyword : text
  const [progress, setProgress] = useState('')
  const cancel = useRef(false)
  const disabled = busy || pending || progress !== ''

  return (
    <div className='flex items-center justify-end gap-0.5'>
      <input
        ref={bibInput}
        type='file'
        accept='.bib,.bibtex,text/plain'
        hidden
        disabled={busy}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file !== undefined) void onImportBib(file)
        }}
      />
      <input
        ref={pdfInput}
        data-library-pdf-input
        type='file'
        accept='.pdf,application/pdf'
        multiple
        hidden
        disabled={busy}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (files.length === 0) return
          cancel.current = false
          void (async () => {
            try {
              for (const [i, file] of files.entries()) {
                if (cancel.current) break
                setProgress(`${i + 1}/${files.length} · ${file.name}`)
                const { pdfs } = await readImportableFiles([file])
                if (cancel.current || !pdfs.length || !await onImportPdfs(pdfs)) break
              }
            } finally { setProgress('') }
          })()
        }}
      />
      {progress && <button type="button" onClick={() => { cancel.current = true }} title={t('cancel')}>
        {progress} ×
      </button>}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            ref={importTrigger}
            type='button'
            className={controlButtonClass()}
            aria-label={t('importAction')}
            title={t('importAction')}
            disabled={busy}
            onClick={() => { setMode('import') }}
          >
            <Plus className='size-3.5' aria-hidden />
          </button>
        </Popover.Trigger>
        <LibraryPopoverContent align='end' aria-label={t(discovering ? 'discoverAction' : 'importAction')} onCloseAutoFocus={(event) => {
          event.preventDefault()
          importTrigger.current?.focus({ preventScroll: true })
        }}>
          <div className='flex items-center justify-between gap-1 px-1 pb-2' role='tablist'>
            <div className='flex items-center gap-1'>
              {(['import', 'discover'] as const).map(tab => (
                <button
                  key={tab}
                  type='button'
                  role='tab'
                  aria-selected={mode === tab}
                  className={`m-0 cursor-pointer rounded border-0 bg-transparent px-1.5 py-0.5 text-xs ${mode === tab ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                  onClick={() => { setMode(tab) }}
                >
                  {t(tab === 'import' ? 'importAction' : 'discoverAction')}
                </button>
              ))}
            </div>
            <button
              type='button'
              disabled={disabled}
              onClick={() => {
                setOpen(false)
                pdfInput.current?.click()
              }}
              className={cn(controlReset, 'inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs text-primary hover:bg-primary/10 disabled:opacity-50')}
            >
              <FileUp className='size-3' aria-hidden />
              <span>{t('importPdf')}</span>
            </button>
          </div>
          <form
            className='flex gap-1.5'
            onSubmit={(event) => {
              event.preventDefault()
              if (disabled || value.trim() === '') return
              setPending(true)
              void (discovering ? onDiscover(value.trim()) : onImport(value.trim())).then((saved) => {
                if (!saved) return
                if (discovering) setKeyword('')
                else setText('')
                setOpen(false)
              }).finally(() => { setPending(false) })
            }}
          >
            <textarea rows={discovering ? 1 : 3}
              autoFocus
              value={value}
              placeholder={t(discovering ? 'discoverPlaceholder' : 'importPlaceholder')}
              aria-label={t(discovering ? 'discoverPlaceholder' : 'importPlaceholder')}
              onChange={(event) => {
                if (discovering) setKeyword(event.target.value)
                else setText(event.target.value)
              }}
              disabled={disabled}
              className='min-w-0 flex-1 rounded border border-border bg-background p-1 text-xs'
            />
            <Button type='submit' size='sm' disabled={disabled || value.trim() === ''} aria-busy={pending}>
              {pending ? <Loader2 className='size-3.5 animate-spin' aria-hidden /> : discovering ? <Search className='size-3.5' aria-hidden /> : null}
              {t(discovering ? 'discoverAction' : 'importAction')}
            </Button>
          </form>
          {pending ? (
            <p className='m-0 px-1 pt-2 text-caption text-muted-foreground' role='status'>{t(discovering ? 'discovering' : 'importing')}</p>
          ) : null}
        </LibraryPopoverContent>
      </Popover.Root>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button ref={menuTrigger} type='button' className={controlButtonClass()} aria-label={t('moreActions')} title={t('moreActions')}>
            <MoreHorizontal className='size-3.5' aria-hidden />
          </button>
        </DropdownMenu.Trigger>
        <LibraryMenuContent align='end' onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (openDiscovery.current) {
            openDiscovery.current = false
            setOpen(true)
          } else {
            menuTrigger.current?.focus({ preventScroll: true })
          }
        }}>
          <LibraryMenuItem disabled={busy} onSelect={onReload}>
            <RefreshCw aria-hidden />{t('refresh')}
          </LibraryMenuItem>
          <LibraryMenuItem disabled={busy} onSelect={() => {
            setMode('discover')
            openDiscovery.current = true
          }}>
            <Search aria-hidden />{t('discoverAction')}
          </LibraryMenuItem>
          <DropdownMenu.Separator className='my-1 h-px bg-border' />
          <LibraryMenuItem disabled={busy} onSelect={() => { pdfInput.current?.click() }}>
            <FileUp aria-hidden />{t('importPdf')}
          </LibraryMenuItem>
          <LibraryMenuItem disabled={busy} onSelect={() => { bibInput.current?.click() }}>
            <FileInput aria-hidden />{t('importBib')}
          </LibraryMenuItem>
          <LibraryMenuItem disabled={busy} onSelect={onExport}>
            <FileDown aria-hidden />{t('exportLibrary')}
          </LibraryMenuItem>
          <DropdownMenu.Separator className='my-1 h-px bg-border' />
          <LibraryMenuItem onSelect={onOpenTrash}>
            <Trash2 aria-hidden />{t('trashTitle')}
          </LibraryMenuItem>
        </LibraryMenuContent>
      </DropdownMenu.Root>
    </div>
  )
}
