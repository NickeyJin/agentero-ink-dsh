import {
  Check,
  Ellipsis,
  FileText,
  FolderOpen,
  Pencil,
  Trash2,
} from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { LibraryMenuContent, LibraryMenuItem } from './library-controls'
import {
  LibraryPaperMenuItems,
  readDraggedPaperRefs,
  startPaperDrag,
  type RowActions,
} from './library-paper-row'
import {
  folderPreviewPapers,
  type LibraryFolder,
  type LibraryT,
  type PaperRow,
  type QuickCopyFormat,
} from './papers'
import { cn, controlReset } from './utils'

/**
 * Motif-faithful Folder & Card View (`motif/src/components/library/library-card-view.tsx`).
 *
 * Folders render as 3D pocket cards with up to 3 fanned PDF page-1 cover previews;
 * papers render as clean 4:3 PDF cover cards with hover checkbox & actions menu.
 */

const gridClass =
  'm-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-x-4 gap-y-5 p-0'
const cardClass =
  'block w-full min-w-0 cursor-pointer select-none rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background'
const cardSurfaceClass = 'group relative isolate min-w-0'
const cardIconClass =
  'inline-flex size-7 cursor-pointer items-center justify-center rounded-full border border-border/60 bg-popover text-popover-foreground shadow-sm transition-opacity hover:bg-accent focus-visible:border-ring focus-visible:outline-none motion-reduce:transition-none'
const cardControlClass = cn(
  controlReset,
  cardIconClass,
  'absolute top-2 z-10 [@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-has-[:focus-visible]:pointer-events-auto group-has-[:focus-visible]:opacity-100 data-[state=open]:pointer-events-auto data-[state=open]:opacity-100 aria-checked:pointer-events-auto aria-checked:opacity-100',
)
const selectedControlClass =
  'border-primary bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground'
const folderPocketClass =
  'absolute inset-x-0 bottom-0 h-[3.875rem] rounded-xl'
const folderControlVisibilityClass =
  '[@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 data-[state=open]:opacity-100'
const cardTitleClass = 'mt-2 text-sm font-medium leading-5 text-foreground'
const cardCaptionClass = 'mt-0.5 block text-xs text-muted-foreground'
const sectionHeadingClass = 'mb-2 text-xs font-medium text-muted-foreground'

const folderStackLayouts: readonly (readonly string[])[] = [
  [],
  ['top-[16%] left-[13%]'],
  [
    'top-[13%] left-[15%] rotate-5 [--folder-paper-x:0.3125rem]',
    'top-[17%] left-[12%] [--folder-paper-x:-0.1875rem]',
  ],
  [
    'top-[13%] left-[9%] -rotate-5 [--folder-paper-x:-0.375rem]',
    'top-[14%] left-[16%] rotate-5 [--folder-paper-x:0.375rem]',
    'top-[18%] left-[12%]',
  ],
]

// ---------------------------------------------------------------------------
// Client-side thumbnail LRU cache & concurrency-2 queue (mirrors Motif `library-thumbnail.ts`)

const MAX_THUMBNAIL_CACHE = 96
const THUMBNAIL_CONCURRENCY = 2
const thumbnailCache = new Map<string, Blob | null>()
const pendingQueue: (() => void)[] = []
let activeFetches = 0

function readThumbCache(key: string): Blob | null | undefined {
  if (!thumbnailCache.has(key)) return undefined
  const hit = thumbnailCache.get(key) ?? null
  thumbnailCache.delete(key)
  thumbnailCache.set(key, hit)
  return hit
}

function writeThumbCache(key: string, blob: Blob | null): void {
  if (thumbnailCache.has(key)) thumbnailCache.delete(key)
  thumbnailCache.set(key, blob)
  while (thumbnailCache.size > MAX_THUMBNAIL_CACHE) {
    const oldest = thumbnailCache.keys().next().value
    if (oldest === undefined) break
    thumbnailCache.delete(oldest)
  }
}

function drainQueue(): void {
  while (activeFetches < THUMBNAIL_CONCURRENCY && pendingQueue.length > 0) {
    const next = pendingQueue.shift()
    if (!next) break
    activeFetches += 1
    next()
  }
}

function fetchQueuedThumbnail(
  cacheKey: string,
  ref: string,
  loadThumbnail: (ref: string, signal?: AbortSignal) => Promise<Blob | null>,
  signal: AbortSignal,
): Promise<Blob | null> {
  const cached = readThumbCache(cacheKey)
  if (cached !== undefined) return Promise.resolve(cached)
  return new Promise<Blob | null>((resolve) => {
    const run = (): void => {
      if (signal.aborted) {
        activeFetches -= 1
        drainQueue()
        resolve(null)
        return
      }
      void loadThumbnail(ref, signal)
        .then((blob) => {
          if (!signal.aborted) writeThumbCache(cacheKey, blob)
          resolve(blob)
        })
        .catch(() => {
          resolve(null)
        })
        .finally(() => {
          activeFetches -= 1
          drainQueue()
        })
    }
    pendingQueue.push(run)
    drainQueue()
  })
}

function useInView(ref: React.RefObject<HTMLElement | null>): boolean {
  const [inView, setInView] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true)
      return undefined
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry) setInView(entry.isIntersecting)
      },
      { rootMargin: '160px 0px' },
    )
    observer.observe(el)
    return () => { observer.disconnect() }
  }, [ref])
  return inView
}

// ---------------------------------------------------------------------------
// Cover & Folder Artwork (mirroring Motif `CoverFrame`, `PdfThumbnail`, `FolderArtwork`)

function CoverFrame({ children }: { children: (inView: boolean) => ReactNode }): ReactNode {
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref)
  return (
    <span
      ref={ref}
      aria-hidden
      className='relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-xl bg-muted/40 transition-shadow duration-150 group-hover:shadow-md'
    >
      {children(inView)}
      <span className='pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-border/70 ring-inset' />
    </span>
  )
}

function PdfThumbnail({
  cacheKey,
  paperRef,
  loadThumbnail,
  className,
  fallback = null,
}: {
  cacheKey: string
  paperRef: string
  loadThumbnail?: (ref: string, signal?: AbortSignal) => Promise<Blob | null>
  className: string
  fallback?: ReactNode
}): ReactNode {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!loadThumbnail || paperRef === '') {
      setUrl(null)
      return undefined
    }
    setUrl(null)
    const controller = new AbortController()
    let objectUrl: string | null = null
    void fetchQueuedThumbnail(cacheKey, paperRef, loadThumbnail, controller.signal).then((cover) => {
      if (!cover || controller.signal.aborted) return
      objectUrl = URL.createObjectURL(cover)
      setUrl(objectUrl)
    })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [cacheKey, paperRef, loadThumbnail])

  return url ? (
    <img
      src={url}
      alt=''
      draggable={false}
      className={cn(
        'pointer-events-none absolute bg-white object-cover object-top',
        className,
      )}
    />
  ) : (
    fallback
  )
}

function FolderArtwork({
  previews,
  workspaceKey,
  loadThumbnail,
}: {
  previews: readonly PaperRow[]
  workspaceKey: string
  loadThumbnail?: (ref: string, signal?: AbortSignal) => Promise<Blob | null>
}): ReactNode {
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref)
  return (
    <div
      aria-hidden
      className='pointer-events-none absolute inset-0 text-[var(--folder-fill)] transition-colors duration-150 peer-hover/open:text-[color-mix(in_oklab,var(--folder-fill),var(--foreground)_6%)] peer-focus-visible/open:text-[color-mix(in_oklab,var(--folder-fill),var(--foreground)_12%)]'
    >
      {/* Back body + top-left skewed tab */}
      <span className='absolute inset-x-0 top-3 bottom-0 rounded-xl bg-current' />
      <span className='absolute top-0 left-0 h-6 w-[37%] rounded-tl-xl bg-current after:absolute after:inset-y-0 after:right-0 after:w-6 after:origin-top after:skew-x-[40deg] after:rounded-tr-md after:bg-current' />

      {/* Up to 3 stacked paper previews inside the folder */}
      <span ref={ref} className='absolute inset-x-0 inset-y-1 overflow-hidden rounded-xl'>
        {previews.map((paper, index) => (
          <span
            key={paper.openId}
            className={cn(
              'absolute aspect-[3/4] w-3/4 overflow-hidden rounded-lg bg-card shadow-sm ring-1 ring-border/60 last:[--folder-paper-y:-0.4375rem] motion-safe:translate-x-0 motion-safe:translate-y-0 motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out motion-safe:group-hover:translate-x-[var(--folder-paper-x,0px)] motion-safe:group-hover:translate-y-[var(--folder-paper-y,-0.25rem)] motion-safe:group-data-[drop-active]:translate-x-[var(--folder-paper-x,0px)] motion-safe:group-data-[drop-active]:translate-y-[var(--folder-paper-y,-0.25rem)]',
              folderStackLayouts[previews.length]?.[index],
            )}
          >
            {inView ? (
              <PdfThumbnail
                cacheKey={`${workspaceKey}::${paper.openId}::${paper.revision}`}
                paperRef={paper.openId}
                loadThumbnail={loadThumbnail}
                className='inset-0 size-full'
              />
            ) : null}
          </span>
        ))}
      </span>

      {/* Frosted front pocket */}
      <span
        className={cn(
          folderPocketClass,
          'bg-linear-to-b from-[color-mix(in_oklab,var(--folder-pocket-fill),transparent_45%)] to-[color-mix(in_oklab,var(--folder-pocket-fill),transparent_5%)] to-70% shadow-sm ring-1 ring-border/70 ring-inset [--folder-pocket-fill:color-mix(in_oklab,var(--folder-fill),white_40%)] dark:[--folder-pocket-fill:color-mix(in_oklab,var(--folder-fill),var(--foreground)_6%)]',
        )}
      />
    </div>
  )
}

function CardSelectionMark({ selected }: { selected: boolean }): ReactNode {
  return selected ? (
    <Check className='size-4' aria-hidden />
  ) : (
    <span className='size-3.5 rounded-full border border-muted-foreground/65' aria-hidden />
  )
}

function formatAddedCaption(paper: PaperRow, t: LibraryT): string {
  if (paper.addedAt !== '') {
    const parsed = Date.parse(paper.addedAt)
    const date = Number.isNaN(parsed)
      ? paper.addedAt.slice(0, 10)
      : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(parsed))
    return t('addedOn', { date })
  }
  if (paper.year !== '' && paper.venue !== '') return `${paper.year} · ${paper.venue}`
  if (paper.year !== '') return paper.year
  if (paper.venue !== '') return paper.venue
  return ''
}

// ---------------------------------------------------------------------------
// Paper Card

const PaperCard = memo(function PaperCard({
  paper,
  t,
  busy,
  selected,
  folders,
  copyFormats,
  workspaceKey,
  loadThumbnail,
  actions,
}: {
  paper: PaperRow
  t: LibraryT
  busy: boolean
  selected: boolean
  folders: readonly LibraryFolder[]
  copyFormats: readonly QuickCopyFormat[]
  workspaceKey: string
  loadThumbnail?: (ref: string, signal?: AbortSignal) => Promise<Blob | null>
  actions: RowActions
}) {
  const title = paper.title.trim() || paper.openId || '—'
  const caption = formatAddedCaption(paper, t)
  const fallback = <FileText className='size-8 text-muted-foreground/65' aria-hidden />

  return (
    <li
      data-library-card
      data-selected={selected || undefined}
      draggable={paper.openId !== ''}
      onDragStart={(event) => { startPaperDrag(event, paper, actions) }}
      className={cn(
        cardSurfaceClass,
        'before:pointer-events-none before:absolute before:-inset-1.5 before:-z-1 before:rounded-2xl data-selected:before:bg-primary/15 motion-safe:before:transition-colors motion-safe:before:duration-150',
        paper.openId !== '' && 'cursor-grab active:cursor-grabbing',
      )}
    >
      <button
        type='button'
        className={cn(controlReset, cardClass)}
        onClick={(event: MouseEvent<HTMLButtonElement>) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) {
            actions.onSelect(paper, !selected, event.shiftKey)
            return
          }
          actions.onOpen(paper.openId)
        }}
      >
        <CoverFrame>
          {(inView) => (
            inView && paper.openId !== '' && paper.hasPdf !== false && loadThumbnail ? (
              <PdfThumbnail
                cacheKey={`${workspaceKey}::${paper.openId}::${paper.revision}`}
                paperRef={paper.openId}
                loadThumbnail={loadThumbnail}
                className='inset-0 size-full'
                fallback={fallback}
              />
            ) : (
              fallback
            )
          )}
        </CoverFrame>
        <p className={cn(cardTitleClass, 'm-0 line-clamp-2')} title={title}>
          {title}
        </p>
        {caption !== '' ? (
          <span className={cn(cardCaptionClass, 'truncate tabular-nums')}>
            {caption}
          </span>
        ) : null}
      </button>

      {/* Top-left floating checkbox */}
      <button
        type='button'
        role='checkbox'
        aria-checked={selected}
        aria-label={`${t('selectRow')}: ${title}`}
        disabled={paper.openId === ''}
        onClick={(event) => {
          event.stopPropagation()
          actions.onSelect(paper, !selected, event.shiftKey)
        }}
        className={cn(
          cardControlClass,
          'left-2',
          selected && selectedControlClass,
        )}
      >
        <CardSelectionMark selected={selected} />
      </button>

      {/* Top-right floating actions menu */}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type='button'
            onClick={(e) => { e.stopPropagation() }}
            className={cn(cardControlClass, 'right-2')}
            aria-label={`${t('moreActions')}: ${title}`}
            title={t('moreActions')}
          >
            <Ellipsis className='size-4' aria-hidden />
          </button>
        </DropdownMenu.Trigger>
        <LibraryMenuContent align='end' onClick={(e) => { e.stopPropagation() }} onKeyDown={(e) => { e.stopPropagation() }}>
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
    </li>
  )
})

// ---------------------------------------------------------------------------
// Folder + Paper Grid View

export type LibraryCardViewProps = {
  t: LibraryT
  /** Papers visible in this view (direct folder papers when browsing, or all matches when filtering). */
  papers: readonly PaperRow[]
  /** Full library paper list, used to populate stacked PDF previews inside subfolder cards. */
  allPapers: readonly PaperRow[]
  /** All folders in the library (passed to paper context menu's "Move to folder"). */
  folders: readonly LibraryFolder[]
  /** Direct child folders to render as 3D folder cards in the Folders section. */
  childFolders: readonly LibraryFolder[]
  selected: ReadonlySet<string>
  busy: boolean
  copyFormats: readonly QuickCopyFormat[]
  workspaceKey: string
  loadThumbnail?: (ref: string, signal?: AbortSignal) => Promise<Blob | null>
  actions: RowActions
  onNavigateFolder: (folderPath: string) => void
  onRenameFolder: (folder: LibraryFolder) => void
  onDeleteFolder: (folder: LibraryFolder) => void
}

export function LibraryCardView({
  t,
  papers,
  allPapers,
  folders,
  childFolders,
  selected,
  busy,
  copyFormats,
  workspaceKey,
  loadThumbnail,
  actions,
  onNavigateFolder,
  onRenameFolder,
  onDeleteFolder,
}: LibraryCardViewProps): ReactNode {
  const [dropFolder, setDropFolder] = useState<string | null>(null)
  const folderLabelId = useId()

  const previewsByFolder = useMemo(() => {
    const map = new Map<string, PaperRow[]>()
    for (const folder of childFolders) {
      map.set(folder.path, folderPreviewPapers(allPapers, folder.path, 3))
    }
    return map
  }, [allPapers, childFolders])

  return (
    <div data-library-card-view className='space-y-6 px-5 py-4 sm:px-6'>
      {childFolders.length > 0 ? (
        <section aria-label={t('foldersSection')}>
          <h2 className={sectionHeadingClass}>{t('foldersSection')}</h2>
          <ul className={gridClass}>
            {childFolders.map((folder, index) => {
              const dropActive = dropFolder === folder.path
              const previews = previewsByFolder.get(folder.path) ?? []
              const nameId = `${folderLabelId}-name-${index}`
              const countId = `${folderLabelId}-count-${index}`
              return (
                <li
                  key={folder.path}
                  data-library-card
                  data-library-folder-card={folder.path}
                  data-drop-active={dropActive || undefined}
                  onDragOver={(event) => {
                    if (readDraggedPaperRefs(event) === null) return
                    event.preventDefault()
                    event.dataTransfer.dropEffect = 'move'
                    if (dropFolder !== folder.path) setDropFolder(folder.path)
                  }}
                  onDragLeave={() => {
                    if (dropFolder === folder.path) setDropFolder(null)
                  }}
                  onDrop={(event) => {
                    const refs = readDraggedPaperRefs(event)
                    setDropFolder(null)
                    if (refs === null || refs.length === 0) return
                    event.preventDefault()
                    event.stopPropagation()
                    actions.onMoveToFolder(refs, folder.path)
                  }}
                  className={cn(
                    cardSurfaceClass,
                    'aspect-square min-h-36 self-start rounded-xl md:aspect-[10/11] [--folder-fill:var(--muted)] [--folder-pocket-height:3.875rem] data-[drop-active]:[--folder-fill:color-mix(in_oklab,var(--muted),var(--primary)_28%)]',
                  )}
                >
                  <button
                    type='button'
                    title={folder.name}
                    aria-labelledby={nameId}
                    aria-describedby={countId}
                    className={cn(
                      controlReset,
                      'peer/open absolute inset-0 z-10 w-full cursor-pointer rounded-xl bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                    )}
                    onClick={() => { onNavigateFolder(folder.path) }}
                  />
                  <FolderArtwork
                    previews={previews}
                    workspaceKey={workspaceKey}
                    loadThumbnail={loadThumbnail}
                  />
                  <span
                    className={cn(
                      folderPocketClass,
                      'pointer-events-none flex select-none items-end justify-between gap-2 py-3 pr-11 pl-3 text-left',
                    )}
                  >
                    <span className='min-w-0'>
                      <span
                        id={nameId}
                        className='block truncate text-sm font-medium leading-5 text-foreground'
                      >
                        {folder.name}
                      </span>
                      <span id={countId} className={cn(cardCaptionClass, 'tabular-nums')}>
                        {t('folderPaperCount', { count: folder.count })}
                      </span>
                    </span>
                  </span>

                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild>
                      <button
                        type='button'
                        onClick={(e) => { e.stopPropagation() }}
                        className={cn(
                          controlReset,
                          cardIconClass,
                          folderControlVisibilityClass,
                          'absolute right-3 bottom-3 z-20 [@media(hover:hover)]:pointer-events-none group-hover:pointer-events-auto group-has-[:focus-visible]:pointer-events-auto data-[state=open]:pointer-events-auto',
                        )}
                        aria-label={`${t('moreActions')}: ${folder.name}`}
                        title={t('moreActions')}
                      >
                        <Ellipsis className='size-4' aria-hidden />
                      </button>
                    </DropdownMenu.Trigger>
                    <LibraryMenuContent align='end' onClick={(e) => { e.stopPropagation() }} onKeyDown={(e) => { e.stopPropagation() }}>
                      <LibraryMenuItem onSelect={() => { onNavigateFolder(folder.path) }}>
                        <FolderOpen aria-hidden />{t('openPaper')}
                      </LibraryMenuItem>
                      <LibraryMenuItem disabled={busy} onSelect={() => { onRenameFolder(folder) }}>
                        <Pencil aria-hidden />{t('renameFolder')}
                      </LibraryMenuItem>
                      <LibraryMenuItem
                        className='text-destructive'
                        disabled={busy}
                        onSelect={() => { onDeleteFolder(folder) }}
                      >
                        <Trash2 aria-hidden />{t('deleteFolder')}
                      </LibraryMenuItem>
                    </LibraryMenuContent>
                  </DropdownMenu.Root>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      {papers.length > 0 ? (
        <section aria-label={t('papersSection')}>
          <h2 className={sectionHeadingClass}>{t('papersSection')}</h2>
          <ul className={gridClass}>
            {papers.map(paper => (
              <PaperCard
                key={paper.key}
                paper={paper}
                t={t}
                busy={busy}
                selected={selected.has(paper.openId)}
                folders={folders}
                copyFormats={copyFormats}
                workspaceKey={workspaceKey}
                loadThumbnail={loadThumbnail}
                actions={actions}
              />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
