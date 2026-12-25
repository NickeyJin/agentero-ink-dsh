import {
  BookOpen,
  Check,
  ChevronRight,
  Circle,
  ClipboardCopy,
  Download,
  FileDown,
  Folder,
  FolderInput,
  GitFork,
  MessageSquarePlus,
  MoreHorizontal,
  NotebookPen,
  Pencil,
  Plus,
  ScanSearch,
  Trash2,
} from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { Fragment, memo, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import {
  COLUMN_META,
  COLUMN_ORDER,
  controlButtonClass,
  CustomPropertyCell,
  SelectBox,
  type CellCtx,
} from './library-columns'
import { LibraryMenuContent, LibraryMenuItem } from './library-controls'
import { INTERNAL_PAPER_DRAG_MIME } from './library-pdf-drop-surface'
import { formatLabel, type CustomPropertyDef, type LibraryFolder, type LibraryT, type PaperRow, type QuickCopyFormat } from './papers'
import { cn } from './utils'

export interface RowActions {
  thumbnail: (ref: string, signal: AbortSignal) => Promise<Blob | undefined>
  onOpen: (ref: string) => void
  onOpenNotes: (paper: PaperRow) => void
  onDownload: (ref: string) => void
  onDelete: (ref: string) => void
  /** Changing the reading state also needs the revision the row was listed at. */
  onSetRead: (paper: PaperRow, read: boolean) => void
  onCopyCitation: (paper: PaperRow, format: QuickCopyFormat) => void
  onExport: (paper: PaperRow) => void
  onAddToChat: (paper: PaperRow) => void
  onSelect: (paper: PaperRow, selected: boolean, shift: boolean) => void
  onEditMeta: (paper: PaperRow) => void
  onMoveToFolder: (refs: string[], targetFolder: string) => void
  onNewFolderForMove: (refs: string[]) => void
  onOpenRelations: (paper: PaperRow) => void
  onReanalyze: (paper: PaperRow) => void
  /** Returns all refs that should move when `paper` is dragged (selected rows if `paper` is selected). */
  dragRefsFor?: (paper: PaperRow) => string[]
}

const subContent = 'agentero-library agentero-surface z-50 max-h-72 min-w-40 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg outline-none'
const subTrigger = 'flex cursor-default select-none items-center gap-2 rounded-md px-2 py-1.5 text-xs outline-none data-highlighted:bg-accent data-[state=open]:bg-accent data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0'

export function startPaperDrag(event: DragEvent<HTMLElement>, paper: PaperRow, actions: RowActions): void {
  const refs = actions.dragRefsFor ? actions.dragRefsFor(paper) : (paper.openId !== '' ? [paper.openId] : [])
  if (refs.length === 0) {
    event.preventDefault()
    return
  }
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData(INTERNAL_PAPER_DRAG_MIME, JSON.stringify(refs))
  event.dataTransfer.setData('text/plain', refs.join('\n'))
}

export function readDraggedPaperRefs(event: DragEvent<HTMLElement>): string[] | null {
  if (!Array.from(event.dataTransfer?.types ?? []).includes(INTERNAL_PAPER_DRAG_MIME)) return null
  try {
    const parsed = JSON.parse(event.dataTransfer.getData(INTERNAL_PAPER_DRAG_MIME)) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string' && item !== '')
  } catch {
    return []
  }
}

export function LibraryPaperMenuItems({
  t,
  paper,
  busy,
  folders,
  copyFormats,
  actions,
}: {
  t: LibraryT
  paper: PaperRow
  busy: boolean
  folders: readonly LibraryFolder[]
  copyFormats: readonly QuickCopyFormat[]
  actions: RowActions
}): ReactNode {
  const open = (): void => { actions.onOpen(paper.openId) }
  const noId = paper.openId === ''

  return (
    <>
      <LibraryMenuItem onSelect={open}><BookOpen aria-hidden />{t('openPaper')}</LibraryMenuItem>
      <LibraryMenuItem disabled={noId} onSelect={() => { actions.onOpenNotes(paper) }}><NotebookPen aria-hidden />{t('openNotes')}</LibraryMenuItem>
      <LibraryMenuItem disabled={noId} onSelect={() => { actions.onAddToChat(paper) }}><MessageSquarePlus aria-hidden />{t('addToChat')}</LibraryMenuItem>
      <DropdownMenu.Separator className='my-1 h-px bg-border' />

      <LibraryMenuItem disabled={busy || noId} onSelect={() => { actions.onEditMeta(paper) }}>
        <Pencil aria-hidden />{t('editMeta')}
      </LibraryMenuItem>

      <DropdownMenu.Sub>
        <DropdownMenu.SubTrigger className={subTrigger} disabled={busy || noId}>
          <FolderInput aria-hidden />{t('moveToFolder')}<ChevronRight className='ml-auto' aria-hidden />
        </DropdownMenu.SubTrigger>
        <DropdownMenu.Portal>
          <DropdownMenu.SubContent className={subContent} sideOffset={4} collisionPadding={12} style={{ height: 'auto' }} onClick={(event) => { event.stopPropagation() }}>
            <LibraryMenuItem
              disabled={paper.folder.toLowerCase() === 'papers'}
              onSelect={() => { actions.onMoveToFolder([paper.openId], 'papers') }}
            >
              {paper.folder.toLowerCase() === 'papers' ? <Check aria-hidden /> : <Folder aria-hidden />}
              <span>{t('libraryRoot')}</span>
            </LibraryMenuItem>
            {folders.map((folder) => {
              const current = paper.folder.toLowerCase() === folder.path.toLowerCase()
              return (
                <LibraryMenuItem
                  key={folder.path}
                  disabled={current}
                  onSelect={() => { actions.onMoveToFolder([paper.openId], folder.path) }}
                >
                  {current ? <Check aria-hidden /> : <Folder aria-hidden />}
                  <span className='truncate' style={{ paddingLeft: `${folder.depth * 0.5}rem` }}>{folder.name}</span>
                </LibraryMenuItem>
              )
            })}
            <DropdownMenu.Separator className='my-1 h-px bg-border' />
            <LibraryMenuItem onSelect={() => { actions.onNewFolderForMove([paper.openId]) }}>
              <Plus aria-hidden />{t('newFolder')}
            </LibraryMenuItem>
          </DropdownMenu.SubContent>
        </DropdownMenu.Portal>
      </DropdownMenu.Sub>

      <LibraryMenuItem disabled={noId} onSelect={() => { actions.onOpenRelations(paper) }}>
        <GitFork aria-hidden />{t('citationRelations')}
      </LibraryMenuItem>
      <LibraryMenuItem disabled={busy || noId} onSelect={() => { actions.onReanalyze(paper) }}>
        <ScanSearch aria-hidden />{t('reanalyzeLayout')}
      </LibraryMenuItem>

      <DropdownMenu.Separator className='my-1 h-px bg-border' />
      <DropdownMenu.Sub>
        <DropdownMenu.SubTrigger className={subTrigger} disabled={noId}>
          <ClipboardCopy aria-hidden />{t('copyAs')}<ChevronRight className='ml-auto' aria-hidden />
        </DropdownMenu.SubTrigger>
        <DropdownMenu.Portal>
          <DropdownMenu.SubContent className={subContent} sideOffset={4} collisionPadding={12} style={{ height: 'auto' }} onClick={(event) => { event.stopPropagation() }}>
            {copyFormats.map((format, index) => (
              <LibraryMenuItem key={format} onSelect={() => { actions.onCopyCitation(paper, format) }}>
                {index === 0 ? <Check aria-hidden /> : <span className='size-3.5' aria-hidden />}{formatLabel(format)}
              </LibraryMenuItem>
            ))}
          </DropdownMenu.SubContent>
        </DropdownMenu.Portal>
      </DropdownMenu.Sub>
      <LibraryMenuItem disabled={noId} onSelect={() => { actions.onExport(paper) }}><FileDown aria-hidden />{t('exportEllipsis')}</LibraryMenuItem>

      <DropdownMenu.Separator className='my-1 h-px bg-border' />
      <LibraryMenuItem disabled={busy || noId} onSelect={() => { actions.onSetRead(paper, paper.isRead !== true) }}>
        {paper.isRead === true ? <Circle aria-hidden /> : <Check aria-hidden />}{t(paper.isRead === true ? 'markUnread' : 'markRead')}
      </LibraryMenuItem>
      {paper.hasPdf === true ? null : (
        <LibraryMenuItem disabled={busy || noId} onSelect={() => { actions.onDownload(paper.openId) }}><Download aria-hidden />{t('download')}</LibraryMenuItem>
      )}
      <DropdownMenu.Separator className='my-1 h-px bg-border' />
      <LibraryMenuItem className='text-destructive' disabled={busy || noId} onSelect={() => {
        if (window.confirm(t('confirmDelete'))) actions.onDelete(paper.openId)
      }}><Trash2 aria-hidden />{t('deletePaper')}</LibraryMenuItem>
    </>
  )
}

type LibraryPaperRowProps = {
  paper: PaperRow
  ctx: CellCtx
  busy: boolean
  selected: boolean
  folders: readonly LibraryFolder[]
  customProperties: readonly CustomPropertyDef[]
  /** Remembered quick-copy format first. */
  copyFormats: QuickCopyFormat[]
  actions: RowActions
}

function ignoresRowOpen(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('button, input, select, textarea, a') !== null
}

/**
 * One catalog row. Memoized: the panel re-renders on every filter keystroke, and
 * without this each one rebuilt all rows and their tag inputs.
 */
export const LibraryPaperRow = memo(function LibraryPaperRow({
  paper,
  ctx,
  busy,
  selected,
  folders,
  customProperties,
  copyFormats,
  actions,
}: LibraryPaperRowProps) {
  const open = (): void => { actions.onOpen(paper.openId) }
  const t = ctx.t
  const quick = copyFormats[0] ?? 'bibtex'

  return (
    <tr
      data-library-row
      data-selected={selected || undefined}
      draggable={paper.openId !== ''}
      onDragStart={(event) => {
        if (ignoresRowOpen(event.target)) {
          event.preventDefault()
          return
        }
        startPaperDrag(event, paper, actions)
      }}
      className={cn(
        'group/row cursor-pointer border-b border-border/40 transition-colors duration-100 hover:bg-accent/70 focus-visible:bg-accent/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring active:bg-accent motion-reduce:transition-none',
        selected && 'bg-primary/8 hover:bg-primary/12',
      )}
      tabIndex={0}
      aria-selected={selected}
      onClick={(event: MouseEvent<HTMLTableRowElement>) => {
        if (ignoresRowOpen(event.target)) return
        // Modifier clicks select instead of opening, like a file list.
        if (event.metaKey || event.ctrlKey || event.shiftKey) {
          actions.onSelect(paper, !selected, event.shiftKey)
          return
        }
        open()
      }}
      onKeyDown={(event: KeyboardEvent<HTMLTableRowElement>) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter') {
          event.preventDefault()
          open()
        } else if (event.key === ' ') {
          event.preventDefault()
          actions.onSelect(paper, !selected, event.shiftKey)
        }
      }}
    >
      <td className='w-8 px-0 py-2 text-center'>
        <SelectBox
          checked={selected}
          label={`${t('selectRow')}: ${paper.title}`}
          disabled={paper.openId === ''}
          onChange={(checked, shift) => { actions.onSelect(paper, checked, shift) }}
        />
      </td>
      {COLUMN_ORDER.map(key => (
        <Fragment key={key}>
          {COLUMN_META[key].render(paper, ctx)}
        </Fragment>
      ))}
      {customProperties.map(prop => (
        <CustomPropertyCell key={prop.id} paper={paper} property={prop} ctx={ctx} />
      ))}
      <td className='w-20 min-w-20 px-2 py-2'>
        <div className='flex items-center justify-end gap-0.5'>
          <button
            type='button'
            className={cn(controlButtonClass(), 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100')}
            aria-label={`${t('copyCitation')} (${formatLabel(quick)}): ${paper.title}`}
            title={`${t('copyCitation')} · ${formatLabel(quick)}`}
            disabled={paper.openId === ''}
            onClick={() => { actions.onCopyCitation(paper, quick) }}
          >
            <ClipboardCopy className='size-3.5' aria-hidden />
          </button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button type='button' className={cn(controlButtonClass(), 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100')} aria-label={`${t('moreActions')}: ${paper.title}`} title={t('moreActions')}>
                <MoreHorizontal className='size-3.5' aria-hidden />
              </button>
            </DropdownMenu.Trigger>
            <LibraryMenuContent align='end' onClick={(event) => { event.stopPropagation() }} onKeyDown={(event) => { event.stopPropagation() }}>
              <LibraryPaperMenuItems
                t={t}
                paper={paper}
                busy={busy}
                folders={folders}
                copyFormats={copyFormats}
                actions={actions}
              />
            </LibraryMenuContent>
          </DropdownMenu.Root>
        </div>
      </td>
    </tr>
  )
})
