import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import {
  Check,
  ChevronDown,
  FilePlus2,
  FileText,
  NotebookPen,
  Pencil,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAutosave } from './autosave'
import { discardAutosaves, flushAutosaves, waitForAutosave } from './autosave-queue'
import { cn } from './cn'
import {
  cleanEntryName,
  markdownFileName,
  messageOf,
  noteStem,
  shown,
} from './messages'
import {
  clearNoteRequest,
  onNoteRequest,
  paperDirOfNote,
  rememberedPaperNote,
  rememberPaperNote,
  takeNoteRequest,
} from './note-requests'
import { PlateNote } from './plate-note'
import type { NotesChat, NotesFace, PaperNoteItem } from './types'

const ROOT = 'agentero-notes agentero-surface box-border flex h-full min-h-0 min-w-0 flex-col overflow-hidden font-sans [&_*]:box-border'

function normalizePaperDir(paperPath: string): string {
  const normalized = paperPath.replaceAll('\\', '/').replace(/\/+$/, '')
  return /\.pdf$/i.test(normalized) && normalized.includes('/')
    ? normalized.slice(0, normalized.lastIndexOf('/'))
    : normalized
}

function defaultNoteEntry(paperDir: string, mainLabel: string): PaperNoteItem {
  return {
    path: `${paperDir}/NOTES.md`,
    name: 'NOTES.md',
    title: mainLabel,
    isDefault: true,
  }
}

function withDefaultNote(items: readonly PaperNoteItem[] | undefined, paperDir: string, mainLabel: string): PaperNoteItem[] {
  const canonical = defaultNoteEntry(paperDir, mainLabel)
  if (items === undefined || items.length === 0) return [canonical]
  const hasCanonical = items.some(item => item.path === canonical.path || item.isDefault)
  const merged = hasCanonical ? [...items] : [canonical, ...items]
  return merged.sort((left, right) => Number(right.isDefault) - Number(left.isDefault) || left.name.localeCompare(right.name))
}

function nextUntitledPath(paperDir: string, existing: readonly PaperNoteItem[], baseStem: string): string {
  const taken = new Set(existing.map(item => item.path.toLowerCase()))
  for (let index = 1; index < 200; index += 1) {
    const stem = index === 1 ? baseStem : `${baseStem} ${index}`
    const candidate = `${paperDir}/${stem}.md`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return `${paperDir}/${baseStem}-${Date.now()}.md`
}

export function PaperNotes({
  paperPath,
  t,
  getWorkspaceCwd,
  subscribeWorkspace,
  readNote,
  writeNote,
  createNote,
  renameNote,
  deleteNote,
  listPaperNotes,
  searchWikiTargets,
  resolveWikiTarget,
  uploadNoteAsset,
  fetchAssetDataUrl,
  fetchCjkFont,
  openTarget,
  sendToChat,
}: PropsRuntime<'agentero.pdf.notes'> & PropsLocale<'agentero.notes'> & NotesFace & NotesChat): ReactNode {
  const paperDir = useMemo(() => normalizePaperDir(paperPath), [paperPath])
  const canonicalPath = `${paperDir}/NOTES.md`

  const [workspaceCwd, setWorkspaceCwd] = useState<string | undefined>(() => getWorkspaceCwd?.())
  const memoryKey = JSON.stringify([workspaceCwd, paperDir])
  const [entries, setEntries] = useState<PaperNoteItem[]>(() => [defaultNoteEntry(paperDir, t('mainNote'))])
  const [activePath, setActivePath] = useState<string>(() =>
    takeNoteRequest(path => paperDirOfNote(path) === paperDir)
    ?? rememberedPaperNote(memoryKey)
    ?? canonicalPath)
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')
  const renameRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const [text, setText] = useState('')
  const [failure, setFailure] = useState('')
  const [recovery, setRecovery] = useState<string>()
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (subscribeWorkspace === undefined) return
    setWorkspaceCwd(getWorkspaceCwd?.())
    return subscribeWorkspace((nextCwd) => {
      setWorkspaceCwd(nextCwd)
    })
  }, [getWorkspaceCwd, subscribeWorkspace])

  const saveMarkdown = useAutosave(activePath, writeNote, (message) => {
    setFailure(message === '' ? '' : shown(message, t('saveFailed'), t))
  })

  const refreshNotes = useCallback(async (preferPath?: string) => {
    const listed = await listPaperNotes(paperDir)
    const nextEntries = withDefaultNote(listed, paperDir, t('mainNote'))
    setEntries(nextEntries)
    setActivePath((current) => {
      const target = preferPath ?? current
      if (nextEntries.some(item => item.path === target)) return target
      return nextEntries[0]?.path ?? canonicalPath
    })
    return nextEntries
  }, [canonicalPath, listPaperNotes, paperDir, t])

  // Reset state cleanly when the open paper or session workspace changes.
  useEffect(() => {
    let cancelled = false
    const initial = takeNoteRequest(path => paperDirOfNote(path) === paperDir)
      ?? rememberedPaperNote(memoryKey)
      ?? canonicalPath
    setEntries([defaultNoteEntry(paperDir, t('mainNote'))])
    setActivePath(initial)
    setMenuOpen(false)
    setRenaming(false)
    void listPaperNotes(paperDir).then((listed) => {
      if (cancelled) return
      const nextEntries = withDefaultNote(listed, paperDir, t('mainNote'))
      setEntries(nextEntries)
      setActivePath(current =>
        nextEntries.some(item => item.path === current) ? current : (nextEntries[0]?.path ?? canonicalPath))
    })
    return () => { cancelled = true }
  }, [canonicalPath, listPaperNotes, paperDir, t, workspaceCwd])

  useEffect(() => {
    rememberPaperNote(memoryKey, activePath)
  }, [activePath, memoryKey])

  const switchNote = useCallback((nextPath: string) => {
    setMenuOpen(false)
    setRenaming(false)
    setFailure('')
    setActivePath((current) => {
      if (current === nextPath) return current
      void flushAutosaves(current)
      return nextPath
    })
  }, [])

  useEffect(() => onNoteRequest((notePath) => {
    if (paperDirOfNote(notePath) !== paperDir) return
    clearNoteRequest(notePath)
    void refreshNotes(notePath)
    switchNote(notePath)
  }), [paperDir, refreshNotes, switchNote])

  useEffect(() => {
    let cancelled = false
    setRecovery(undefined)
    setLoaded(false)
    setText('')
    setFailure('')
    void waitForAutosave(activePath, writeNote)
      .then(() => readNote(activePath))
      .then((file) => {
        if (cancelled) return
        setRecovery(file.draft)
        setText(file.text)
        setLoaded(true)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        const message = messageOf(error)
        if (message === 'not found') {
          setText('')
          setLoaded(true)
          return
        }
        setFailure(shown(message, t('readFailed'), t))
      })
    return () => { cancelled = true }
  }, [activePath, readNote, writeNote, t, workspaceCwd])

  useEffect(() => {
    if (!menuOpen) return
    const close = (event: MouseEvent): void => {
      if (menuRef.current !== null && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', close)
    return () => { document.removeEventListener('mousedown', close) }
  }, [menuOpen])

  useEffect(() => {
    if (!renaming) return
    const input = renameRef.current
    if (input === null) return
    input.focus()
    input.select()
  }, [renaming])

  const currentEntry = entries.find(item => item.path === activePath) ?? defaultNoteEntry(paperDir, t('mainNote'))
  const isCanonical = currentEntry.isDefault || activePath === canonicalPath
  const currentLabel = isCanonical ? t('mainNote') : noteStem(activePath)

  const handleCreateNote = useCallback(async () => {
    setMenuOpen(false)
    setFailure('')
    const target = nextUntitledPath(paperDir, entries, t('untitled'))
    try {
      await flushAutosaves(activePath)
      const created = await createNote(target, '')
      await refreshNotes(created.path)
      setActivePath(created.path)
      setRenameDraft(noteStem(created.path))
      setRenaming(true)
    } catch (error) {
      setFailure(shown(messageOf(error), t('createFailed'), t))
    }
  }, [activePath, createNote, entries, paperDir, refreshNotes, t])

  const startRename = useCallback(() => {
    if (isCanonical) return
    setMenuOpen(false)
    setRenameDraft(noteStem(activePath))
    setRenaming(true)
  }, [activePath, isCanonical])

  const commitRename = useCallback(async () => {
    if (!renaming) return
    setRenaming(false)
    if (isCanonical) return
    const cleaned = cleanEntryName(renameDraft)
    if (cleaned === undefined) {
      setFailure(t('invalidName'))
      return
    }
    const nextFile = markdownFileName(cleaned)
    if (nextFile.toUpperCase() === 'NOTES.MD' && activePath !== canonicalPath) {
      setFailure(t('exists'))
      return
    }
    const toPath = `${paperDir}/${nextFile}`
    if (toPath === activePath) return
    try {
      await flushAutosaves(activePath)
      discardAutosaves(activePath)
      const renamed = await renameNote(activePath, toPath)
      await refreshNotes(renamed.path)
      setActivePath(renamed.path)
    } catch (error) {
      setFailure(shown(messageOf(error), t('renameFailed'), t))
    }
  }, [activePath, canonicalPath, isCanonical, paperDir, refreshNotes, renameDraft, renameNote, renaming, t])

  const handleDeleteNote = useCallback(async () => {
    if (isCanonical) return
    setMenuOpen(false)
    const label = noteStem(activePath)
    if (typeof window !== 'undefined' && !window.confirm(t('deleteConfirm').replace('{name}', label))) return
    try {
      discardAutosaves(activePath)
      await deleteNote(activePath)
      await refreshNotes(canonicalPath)
      setActivePath(canonicalPath)
    } catch (error) {
      setFailure(shown(messageOf(error), t('deleteFailed'), t))
    }
  }, [activePath, canonicalPath, deleteNote, isCanonical, refreshNotes, t])

  return (
    <div className={ROOT}>
      <div className="flex h-8 shrink-0 items-center justify-between gap-1 border-b border-border bg-sidebar/40 px-2">
        <div ref={menuRef} className="relative flex min-w-0 flex-1 items-center">
          {renaming ? (
            <input
              ref={renameRef}
              value={renameDraft}
              aria-label={t('rename')}
              className="h-6 w-full max-w-52 rounded border border-ring bg-background px-1.5 text-foreground text-xs outline-none"
              onChange={(event) => { setRenameDraft(event.target.value) }}
              onBlur={() => { void commitRename() }}
              onKeyDown={(event) => {
                event.stopPropagation()
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void commitRename()
                } else if (event.key === 'Escape') {
                  event.preventDefault()
                  setRenaming(false)
                }
              }}
            />
          ) : (
            <button
              type="button"
              title={t('switchNote')}
              aria-label={t('switchNote')}
              aria-expanded={menuOpen}
              className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-md px-1.5 font-medium text-foreground text-xs hover:bg-muted"
              onClick={() => { setMenuOpen(open => !open) }}
              onDoubleClick={(event) => {
                if (!isCanonical) {
                  event.preventDefault()
                  startRename()
                }
              }}
            >
              {isCanonical
                ? <NotebookPen className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                : <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
              <span className="min-w-0 truncate">{currentLabel}</span>
              {entries.length > 1 ? (
                <span className="rounded bg-muted px-1 text-[10px] text-muted-foreground tabular-nums">{entries.length}</span>
              ) : null}
              <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          )}
          {menuOpen ? (
            <div
              role="menu"
              className="absolute top-full left-0 z-50 mt-1 w-56 overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
            >
              <div className="px-2 py-1 font-medium text-[11px] text-muted-foreground">{t('paperNotes')}</div>
              <div className="max-h-52 overflow-y-auto">
                {entries.map((entry) => {
                  const main = entry.isDefault || entry.path === canonicalPath
                  const label = main ? t('mainNote') : noteStem(entry.path)
                  const selected = entry.path === activePath
                  return (
                    <button
                      key={entry.path}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      className={cn(
                        'flex h-7 w-full items-center gap-1.5 rounded px-2 text-left text-xs hover:bg-accent hover:text-accent-foreground',
                        selected && 'bg-accent/60 font-medium',
                      )}
                      onClick={() => { switchNote(entry.path) }}
                    >
                      {main
                        ? <NotebookPen className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                        : <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      {selected ? <Check className="size-3.5 shrink-0 text-foreground" aria-hidden /> : null}
                    </button>
                  )
                })}
              </div>
              <div className="my-1 h-px bg-border" />
              <button
                type="button"
                role="menuitem"
                className="flex h-7 w-full items-center gap-1.5 rounded px-2 text-left text-xs hover:bg-accent hover:text-accent-foreground"
                onClick={() => { void handleCreateNote() }}
              >
                <FilePlus2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span>{t('newNote')}</span>
              </button>
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {!isCanonical && !renaming ? (
            <>
              <button
                type="button"
                title={t('rename')}
                aria-label={t('rename')}
                className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={startRename}
              >
                <Pencil className="size-3" />
              </button>
              <button
                type="button"
                title={t('delete')}
                aria-label={t('delete')}
                className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"
                onClick={() => { void handleDeleteNote() }}
              >
                <Trash2 className="size-3" />
              </button>
            </>
          ) : null}
          <button
            type="button"
            title={t('newNote')}
            aria-label={t('newNote')}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => { void handleCreateNote() }}
          >
            <FilePlus2 className="size-3.5" />
          </button>
        </div>
      </div>
      {recovery !== undefined && <button className="text-xs underline" onClick={() => {
        const link = document.createElement('a')
        link.download = 'draft.md'
        link.href = URL.createObjectURL(new Blob([recovery], { type: 'text/markdown' }))
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      }}>{t('downloadDraft')}</button>}
      {failure === '' ? null : <p className="px-3 pt-1.5 text-destructive text-xs">{failure}</p>}
      {loaded ? (
        <PlateNote
          key={`${workspaceCwd ?? ''}:${activePath}`}
          markdown={text}
          notePath={activePath}
          placeholder={t('paperEmpty')}
          onMarkdown={saveMarkdown}
          onSendToChat={sendToChat}
          searchWikiTargets={searchWikiTargets}
          resolveWikiTarget={resolveWikiTarget}
          uploadNoteAsset={uploadNoteAsset}
          fetchAssetDataUrl={fetchAssetDataUrl}
          fetchCjkFont={fetchCjkFont}
          openTarget={(kind, id) => {
            if (kind === 'note' && paperDirOfNote(id) === paperDir) {
              void refreshNotes(id)
              switchNote(id)
              return true
            }
            return openTarget?.(kind, id) ?? false
          }}
          t={t}
        />
      ) : null}
    </div>
  )
}
