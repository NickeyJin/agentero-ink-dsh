import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import {
  FilePlus2,
  FolderOpen,
  FolderPlus,
  PanelRight,
  PanelRightClose,
  Search,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAutosave } from './autosave'
import { discardAutosaves, flushAutosaves, waitForAutosave } from './autosave-queue'
import { buildNotesTree, FileTree, InlineNameInput, NotesTreeBranch, type TreeNode } from './file-tree'
import {
  baseName,
  cleanEntryName,
  markdownFileName,
  messageOf,
  noteStem,
  parentOf,
  shown,
} from './messages'
import { clearNoteRequest, onNoteRequest, paperDirOfNote, takeNoteRequest } from './note-requests'
import { PlateNote } from './plate-note'
import type { NoteListItem, NotesChat, NotesFace } from './types'

const ROOT = 'agentero-notes agentero-surface box-border flex h-full min-h-0 min-w-0 overflow-hidden font-sans [&_*]:box-border'
const STATUS = 'flex flex-1 items-center justify-center p-4 text-center text-muted-foreground text-sm'

export function NotesArtwork({ size = 36, className }: { size?: number, className?: string }): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden
    >
      <path d="M12 8h8l6 6v14a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z" stroke="#C4B5FD" strokeWidth={2} />
      <path d="M20 8v6h6M14 20h8M14 24h5" stroke="#C4B5FD" strokeWidth={2} strokeLinecap="round" />
    </svg>
  )
}

type ListStatus =
  | { kind: 'loading' }
  | { kind: 'error', message: string }
  | { kind: 'ready', notes: NoteListItem[], folders: string[] }

type DocStatus =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error', message: string }
  | { kind: 'ready', path: string, text: string }

function collectFolders(nodes: readonly TreeNode[], out: Set<string>): void {
  for (const node of nodes) {
    if (node.kind === 'folder') {
      out.add(node.path)
      collectFolders(node.children, out)
    }
  }
}

function ancestorFoldersOf(notePath: string): string[] {
  const parts = notePath.split('/').slice(0, -1)
  const out: string[] = []
  let current = ''
  for (const part of parts) {
    current = current === '' ? part : `${current}/${part}`
    if (current !== 'notes') out.push(current)
  }
  return out
}

export function NotesPanel({
  t,
  getWorkspaceCwd,
  subscribeWorkspace,
  loadNotes,
  readNote,
  writeNote,
  createNote,
  createFolder,
  renameNote,
  deleteNote,
  searchWikiTargets,
  resolveWikiTarget,
  uploadNoteAsset,
  fetchAssetDataUrl,
  fetchCjkFont,
  openTarget,
  sendToChat,
}: PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<'agentero.notes'> & NotesFace & NotesChat): ReactNode {
  const [workspaceCwd, setWorkspaceCwd] = useState<string | undefined>(() => getWorkspaceCwd?.())
  const [list, setList] = useState<ListStatus>({ kind: 'loading' })
  const [selected, setSelected] = useState<string | undefined>(() =>
    takeNoteRequest(path => paperDirOfNote(path) === undefined))
  const [listOpen, setListOpen] = useState(true)
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [creatingIn, setCreatingIn] = useState<{ folder: string, kind: 'note' | 'folder' } | undefined>(undefined)
  const [renamingPath, setRenamingPath] = useState<string | undefined>(undefined)
  const [doc, setDoc] = useState<DocStatus>({ kind: 'idle' })
  const [writeError, setWriteError] = useState<string | undefined>(undefined)
  const [actionError, setActionError] = useState<string | undefined>(undefined)
  const ticket = useRef(0)
  const prevWorkspaceRef = useRef(workspaceCwd)

  useEffect(() => {
    if (subscribeWorkspace === undefined) return
    setWorkspaceCwd(getWorkspaceCwd?.())
    return subscribeWorkspace((nextCwd) => {
      setWorkspaceCwd(nextCwd)
    })
  }, [getWorkspaceCwd, subscribeWorkspace])

  const saveMarkdown = useAutosave(doc.kind === 'ready' ? doc.path : '', writeNote, (message) => {
    setWriteError(message === '' ? undefined : message)
  })

  const refreshList = useCallback(async (preferPath?: string) => {
    const listing = await loadNotes()
    setList({ kind: 'ready', notes: listing.notes, folders: listing.folders })
    setSelected((current) => {
      if (preferPath !== undefined) return preferPath
      if (current !== undefined && listing.notes.some(item => item.path === current)) return current
      return listing.notes[0]?.path
    })
    return listing
  }, [loadNotes])

  useEffect(() => {
    let cancelled = false
    const workspaceChanged = prevWorkspaceRef.current !== workspaceCwd
    prevWorkspaceRef.current = workspaceCwd
    if (workspaceChanged) {
      setDoc({ kind: 'idle' })
      setActionError(undefined)
      setWriteError(undefined)
    }
    setList({ kind: 'loading' })
    loadNotes()
      .then((listing) => {
        if (cancelled) return
        setList({ kind: 'ready', notes: listing.notes, folders: listing.folders })
        setSelected((current) => {
          if (!workspaceChanged && current !== undefined && listing.notes.some(item => item.path === current)) {
            return current
          }
          return listing.notes[0]?.path
        })
      })
      .catch((error: unknown) => {
        if (!cancelled) setList({ kind: 'error', message: messageOf(error) })
      })
    return () => { cancelled = true }
  }, [loadNotes, workspaceCwd])

  const selectNote = useCallback((nextPath: string) => {
    setActionError(undefined)
    for (const folder of ancestorFoldersOf(nextPath)) {
      setExpanded(prev => prev.has(folder) ? prev : new Set([...prev, folder]))
    }
    setSelected((current) => {
      if (current === nextPath) return current
      if (current !== undefined) void flushAutosaves(current)
      return nextPath
    })
  }, [])

  useEffect(() => onNoteRequest((notePath) => {
    if (paperDirOfNote(notePath) !== undefined) return
    clearNoteRequest(notePath)
    selectNote(notePath)
  }), [selectNote])

  useEffect(() => {
    const current = ticket.current + 1
    ticket.current = current
    setWriteError(undefined)
    if (selected === undefined) {
      setDoc({ kind: 'idle' })
      return
    }
    let cancelled = false
    setDoc({ kind: 'loading' })
    void waitForAutosave(selected, writeNote)
      .then(() => readNote(selected))
      .then((note) => {
        if (cancelled || ticket.current !== current) return
        setDoc({ kind: 'ready', path: note.path, text: note.text })
      })
      .catch((error: unknown) => {
        if (cancelled || ticket.current !== current) return
        setDoc({ kind: 'error', message: messageOf(error) })
      })
    return () => {
      cancelled = true
      ticket.current += 1
    }
  }, [selected, readNote, writeNote, workspaceCwd])

  const tree = useMemo(() => {
    if (list.kind !== 'ready') return []
    return buildNotesTree(list.notes, list.folders, search)
  }, [list, search])

  const effectiveExpanded = useMemo(() => {
    if (search.trim() === '') return expanded
    const all = new Set<string>(expanded)
    collectFolders(tree, all)
    return all
  }, [expanded, search, tree])

  const handleToggleFolder = useCallback((folder: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(folder)) next.delete(folder)
      else next.add(folder)
      return next
    })
  }, [])

  const handleCreate = useCallback(async (folder: string, kind: 'note' | 'folder', rawName: string) => {
    setCreatingIn(undefined)
    setActionError(undefined)
    const cleaned = cleanEntryName(rawName)
    if (cleaned === undefined) {
      setActionError(t('invalidName'))
      return
    }
    const base = folder === '' ? 'notes' : folder
    try {
      if (kind === 'folder') {
        const target = `${base}/${cleaned}`
        await createFolder(target)
        setExpanded(prev => new Set([...prev, target]))
        setList(prev => prev.kind === 'ready' && !prev.folders.includes(target)
          ? { ...prev, folders: [...prev.folders, target].sort() }
          : prev)
        void refreshList()
      } else {
        const fileName = markdownFileName(cleaned)
        const target = `${base}/${fileName}`
        if (selected !== undefined) await flushAutosaves(selected)
        const heading = `# ${noteStem(fileName)}\n\n`
        const created = await createNote(target, heading)
        await refreshList(created.path)
        selectNote(created.path)
      }
    } catch (error) {
      setActionError(shown(messageOf(error), t('createFailed'), t))
    }
  }, [createFolder, createNote, refreshList, selectNote, selected, t])

  const handleRename = useCallback(async (fromPath: string, rawName: string) => {
    setRenamingPath(undefined)
    setActionError(undefined)
    const cleaned = cleanEntryName(rawName)
    if (cleaned === undefined) {
      setActionError(t('invalidName'))
      return
    }
    const nextFile = markdownFileName(cleaned)
    const dir = parentOf(fromPath) || 'notes'
    const toPath = `${dir}/${nextFile}`
    if (toPath === fromPath) return
    try {
      await flushAutosaves(fromPath)
      discardAutosaves(fromPath)
      const renamed = await renameNote(fromPath, toPath)
      await refreshList(selected === fromPath ? renamed.path : undefined)
      if (selected === fromPath) setSelected(renamed.path)
    } catch (error) {
      setActionError(shown(messageOf(error), t('renameFailed'), t))
    }
  }, [refreshList, renameNote, selected, t])

  const handleDelete = useCallback(async (targetPath: string) => {
    setActionError(undefined)
    const label = noteStem(targetPath) || targetPath
    if (typeof window !== 'undefined' && !window.confirm(t('deleteConfirm').replace('{name}', label))) return
    try {
      discardAutosaves(targetPath)
      await deleteNote(targetPath)
      await refreshList()
    } catch (error) {
      setActionError(shown(messageOf(error), t('deleteFailed'), t))
    }
  }, [deleteNote, refreshList, t])

  if (list.kind === 'loading') {
    return (
      <div className={ROOT}>
        <p className={STATUS}>{t('loading')}</p>
      </div>
    )
  }
  if (list.kind === 'error') {
    return (
      <div className={ROOT}>
        <p className={STATUS}>{shown(list.message, t('loadFailed'), t)}</p>
      </div>
    )
  }

  const notes = list.notes
  const workspaceName = workspaceCwd ? baseName(workspaceCwd.replace(/\/+$/, '')) : ''
  const listToggle = (
    <button
      type="button"
      title={listOpen ? t('collapseList') : t('expandList')}
      aria-label={listOpen ? t('collapseList') : t('expandList')}
      className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
      onClick={() => { setListOpen(open => !open) }}
    >
      {listOpen ? <PanelRightClose className="size-3.5" /> : <PanelRight className="size-3.5" />}
    </button>
  )

  const listPane = (
    <div className="flex h-full w-56 shrink-0 flex-col border-s border-border bg-sidebar/40">
      {workspaceName !== '' ? (
        <div
          title={`${t('workspaceFollowing')}: ${workspaceCwd}`}
          className="flex shrink-0 items-center gap-1.5 border-b border-border/70 bg-muted/20 px-2.5 py-1 text-[11px] text-muted-foreground"
        >
          <FolderOpen className="size-3 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">{workspaceName}</span>
        </div>
      ) : null}
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
        <div className="relative flex min-w-0 flex-1 items-center">
          <Search className="pointer-events-none absolute left-2 size-3 text-muted-foreground" aria-hidden />
          <input
            value={search}
            aria-label={t('search')}
            placeholder={t('search')}
            className="h-6 w-full rounded-md border border-border bg-background pr-6 pl-6 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
            onChange={(event) => { setSearch(event.target.value) }}
          />
          {search !== '' ? (
            <button
              type="button"
              aria-label={t('clearSearch')}
              className="absolute right-1 inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:text-foreground"
              onClick={() => { setSearch('') }}
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>
        <button
          type="button"
          title={t('newNote')}
          aria-label={t('newNote')}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => {
            setListOpen(true)
            setCreatingIn({ folder: 'notes', kind: 'note' })
          }}
        >
          <FilePlus2 className="size-3.5" />
        </button>
        <button
          type="button"
          title={t('newFolder')}
          aria-label={t('newFolder')}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => {
            setListOpen(true)
            setCreatingIn({ folder: 'notes', kind: 'folder' })
          }}
        >
          <FolderPlus className="size-3.5" />
        </button>
      </div>
      {actionError !== undefined ? (
        <p className="border-b border-border bg-destructive/10 px-2.5 py-1 text-destructive text-xs">{actionError}</p>
      ) : null}
      <FileTree
        selectedPath={selected}
        onSelect={selectNote}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto py-1"
      >
        {creatingIn?.folder === 'notes' ? (
          <InlineNameInput
            initialValue=""
            placeholder={creatingIn.kind === 'folder' ? t('folderPlaceholder') : t('namePlaceholder')}
            depth={0}
            onCommit={(name) => { void handleCreate('notes', creatingIn.kind, name) }}
            onCancel={() => { setCreatingIn(undefined) }}
          />
        ) : null}
        {tree.length === 0 && creatingIn === undefined ? (
          <p className="px-3 py-2 text-muted-foreground text-xs">{notes.length === 0 ? t('empty') : t('noMatches')}</p>
        ) : (
          <NotesTreeBranch
            nodes={tree}
            expanded={effectiveExpanded}
            renamingPath={renamingPath}
            creatingIn={creatingIn}
            labels={{
              newNoteIn: t('newNoteIn'),
              rename: t('rename'),
              delete: t('delete'),
              namePlaceholder: t('namePlaceholder'),
              folderPlaceholder: t('folderPlaceholder'),
            }}
            onToggleFolder={handleToggleFolder}
            onStartCreateIn={(folder) => {
              setExpanded(prev => new Set([...prev, folder]))
              setCreatingIn({ folder, kind: 'note' })
            }}
            onStartRename={setRenamingPath}
            onCommitRename={(path, nextName) => { void handleRename(path, nextName) }}
            onCancelRename={() => { setRenamingPath(undefined) }}
            onCommitCreate={(folder, kind, name) => { void handleCreate(folder, kind, name) }}
            onCancelCreate={() => { setCreatingIn(undefined) }}
            onDelete={(path) => { void handleDelete(path) }}
          />
        )}
      </FileTree>
    </div>
  )

  let reader: ReactNode
  if (selected === undefined || doc.kind === 'idle') {
    reader = (
      <div className={STATUS}>
        {notes.length === 0 ? (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-foreground text-xs hover:bg-muted"
            onClick={() => {
              setListOpen(true)
              setCreatingIn({ folder: 'notes', kind: 'note' })
            }}
          >
            <FilePlus2 className="size-3.5" />
            {t('newNote')}
          </button>
        ) : t('select')}
      </div>
    )
  } else if (doc.kind === 'loading') {
    reader = <p className={STATUS}>{t('loading')}</p>
  } else if (doc.kind === 'error') {
    reader = <p className={STATUS}>{shown(doc.message, t('readFailed'), t)}</p>
  } else {
    reader = (
      <>
        {writeError === undefined ? null : (
          <p className="px-3 pt-2 text-destructive text-sm">{shown(writeError, t('saveFailed'), t)}</p>
        )}
        <PlateNote
          key={`${workspaceCwd ?? ''}:${doc.path}`}
          markdown={doc.text}
          notePath={doc.path}
          trailing={listToggle}
          aside={listOpen ? listPane : null}
          onMarkdown={saveMarkdown}
          onSendToChat={sendToChat}
          searchWikiTargets={searchWikiTargets}
          resolveWikiTarget={resolveWikiTarget}
          uploadNoteAsset={uploadNoteAsset}
          fetchAssetDataUrl={fetchAssetDataUrl}
          fetchCjkFont={fetchCjkFont}
          openTarget={(kind, id) => {
            if (kind === 'note' && paperDirOfNote(id) === undefined) {
              selectNote(id)
              return true
            }
            return openTarget?.(kind, id) ?? false
          }}
          t={t}
        />
      </>
    )
  }

  const fallback = (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex h-8 shrink-0 items-center justify-end border-b border-border pe-1">{listToggle}</div>
        {reader}
      </div>
      {listOpen ? listPane : null}
    </div>
  )

  return (
    <div className={ROOT}>
      {doc.kind === 'ready' ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{reader}</div>
      ) : fallback}
    </div>
  )
}
