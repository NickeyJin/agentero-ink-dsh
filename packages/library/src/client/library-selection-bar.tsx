import { Check, Circle, ClipboardCopy, FileDown, Folder, FolderInput, MessageSquarePlus, Plus, Tag, Trash2, X } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useState, type ReactNode } from 'react'
import { LibraryPopoverContent } from './library-controls'
import type { LibraryFolder, LibraryT, PaperTag } from './papers'
import { TagPicker, type TagState } from './tag-composer'
import { cn, controlReset } from './utils'

type LibrarySelectionBarProps = {
  t: LibraryT
  count: number
  busy: boolean
  copyLabel: string
  vaultTags: PaperTag[]
  folders: readonly LibraryFolder[]
  tagStateOf: (name: string) => TagState
  onToggleTag: (name: string, next: boolean) => Promise<boolean>
  onMoveToFolder: (targetFolder: string) => void
  onNewFolderForMove: () => void
  onAddToChat: () => void
  onCopyCitations: () => void
  onExport: () => void
  onSetRead: (read: boolean) => void
  onDelete: () => void
  onClear: () => void
}

const action = cn(
  controlReset,
  'inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground',
  'hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
  'disabled:pointer-events-none disabled:opacity-50 data-[state=open]:bg-accent data-[state=open]:text-foreground',
)

/**
 * Floating batch-action pill (`be68d8953`). Stays mounted so it can fade out;
 * overlays the table bottom so selecting never shifts rows.
 */
export function LibrarySelectionBar(props: LibrarySelectionBarProps): ReactNode {
  const { t, count, busy } = props
  const [moveOpen, setMoveOpen] = useState(false)
  const show = count > 0
  const button = (label: string, icon: ReactNode, onClick: () => void, extra?: string): ReactNode => (
    <button type='button' className={cn(action, extra)} aria-label={label} title={label} disabled={busy || !show} onClick={onClick}>
      {icon}
    </button>
  )

  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-x-0 bottom-3 z-[2] flex justify-center px-3 transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none',
        show ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0',
      )}
      aria-hidden={!show}
    >
      <div
        className='pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full border border-border bg-popover/95 py-0.5 pr-0.5 pl-3 text-popover-foreground shadow-lg backdrop-blur-xl'
        role='toolbar'
        aria-label={t('selectedCount', { count })}
      >
        <span className='mr-1 shrink-0 text-xs font-medium tabular-nums' aria-live='polite'>{t('selectedCount', { count })}</span>
        <span className='mx-0.5 h-4 w-px shrink-0 bg-border' aria-hidden />
        {button(t('addToChat'), <MessageSquarePlus className='size-3.5' aria-hidden />, props.onAddToChat)}
        {button(props.copyLabel, <ClipboardCopy className='size-3.5' aria-hidden />, props.onCopyCitations)}
        {button(t('exportEllipsis'), <FileDown className='size-3.5' aria-hidden />, props.onExport)}
        {button(t('markRead'), <Check className='size-3.5' aria-hidden />, () => { props.onSetRead(true) })}
        {button(t('markUnread'), <Circle className='size-3.5' aria-hidden />, () => { props.onSetRead(false) })}

        <Popover.Root open={moveOpen} onOpenChange={setMoveOpen}>
          <Popover.Trigger asChild>
            <button type='button' className={action} aria-label={t('moveToFolderEllipsis')} title={t('moveToFolderEllipsis')} disabled={busy || !show}>
              <FolderInput className='size-3.5' aria-hidden />
            </button>
          </Popover.Trigger>
          <LibraryPopoverContent side='top' align='center' aria-label={t('moveToFolder')} className='max-h-72 w-56 overflow-y-auto p-1'>
            <div className='flex flex-col text-xs'>
              <button
                type='button'
                onClick={() => {
                  setMoveOpen(false)
                  props.onMoveToFolder('papers')
                }}
                className={cn(controlReset, 'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent')}
              >
                <Folder className='size-3.5 shrink-0 text-muted-foreground' aria-hidden />
                <span className='truncate'>{t('libraryRoot')}</span>
              </button>
              {props.folders.map(folder => (
                <button
                  key={folder.path}
                  type='button'
                  onClick={() => {
                    setMoveOpen(false)
                    props.onMoveToFolder(folder.path)
                  }}
                  className={cn(controlReset, 'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent')}
                >
                  <Folder className='size-3.5 shrink-0 text-muted-foreground' aria-hidden style={{ marginLeft: `${folder.depth * 0.5}rem` }} />
                  <span className='truncate'>{folder.name}</span>
                </button>
              ))}
              <div className='my-1 h-px bg-border' aria-hidden />
              <button
                type='button'
                onClick={() => {
                  setMoveOpen(false)
                  props.onNewFolderForMove()
                }}
                className={cn(controlReset, 'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-primary hover:bg-accent')}
              >
                <Plus className='size-3.5 shrink-0' aria-hidden />
                <span className='truncate'>{t('newFolder')}</span>
              </button>
            </div>
          </LibraryPopoverContent>
        </Popover.Root>

        <Popover.Root>
          <Popover.Trigger asChild>
            <button type='button' className={action} aria-label={t('addTag')} title={t('addTag')} disabled={busy || !show}>
              <Tag className='size-3.5' aria-hidden />
            </button>
          </Popover.Trigger>
          <LibraryPopoverContent side='top' align='center' aria-label={t('addTag')} className='w-64'>
            <TagPicker t={t} tags={props.vaultTags} stateOf={props.tagStateOf} busy={busy} onToggle={props.onToggleTag} hint={t('tagApplyHint')} />
          </LibraryPopoverContent>
        </Popover.Root>

        {button(t('deletePaper'), <Trash2 className='size-3.5' aria-hidden />, props.onDelete, 'hover:text-destructive')}
        <span className='mx-0.5 h-4 w-px shrink-0 bg-border' aria-hidden />
        {button(t('clearSelection'), <X className='size-3.5' aria-hidden />, props.onClear)}
      </div>
    </div>
  )
}
