import { ListStyleType, toggleList } from '@platejs/list'
import { insertTable } from '@platejs/table'
import {
  Bold,
  Code,
  Columns2,
  Download,
  Eye,
  FileCode2,
  Heading2,
  Highlighter,
  ImagePlus,
  Info,
  Italic,
  Link,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  ListTree,
  MessageSquarePlus,
  Quote,
  Radical,
  Search,
  Sigma,
  SlidersHorizontal,
  Strikethrough,
  Table,
  Workflow,
} from 'lucide-react'
import { KEYS, type TCodeBlockElement } from 'platejs'
import {
  Plate,
  PlateContent,
  useEditorRef,
  useEditorSelector,
  usePlateEditor,
  type PlateEditor,
} from 'platejs/react'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
} from 'react'
import { CALLOUT_KEY, type TCalloutElement } from './callout'
import { insertColumnGroup } from './columns'
import { editorClassName, editorContainerClassName, editorContentClassName, editorTextStyle } from './editor-surface'
import { FindReplaceBar } from './find-replace-bar'
import { joinNoteFrontmatter, splitNoteFrontmatter } from './frontmatter'
import { FrontmatterPanel } from './frontmatter-panel'
import { deserializeNoteMarkdown, serializeNoteMarkdown } from './markdown-kit'
import { MarkdownExportDialog } from './markdown-export-dialog'
import { messageOf, noteStem, shown } from './messages'
import {
  blobToBase64,
  NoteDocContext,
  type NoteDocContextValue,
  type NotesT,
} from './note-doc-context'
import { notePlugins } from './plate-kit'
import {
  detectEditorSlashTrigger,
  SlashCommandMenu,
  type SlashTrigger,
} from './slash-command-menu'
import { plateDocumentText, textStats, type NoteStats } from './stats'
import { TocSidebar } from './toc-sidebar'
import { Toolbar, ToolbarButton } from './toolbar'
import { TooltipProvider } from './tooltip'
import type { AssetUploadResult, NotesWikiFace, WikiResolveResult } from './types'
import {
  detectEditorWikiTrigger,
  WikiLinkSuggestion,
  type OverlayKeyController,
  type WikiCompletionTrigger,
} from './wiki-link-suggestion'

function formatChatContext(notePath: string | undefined, content: string, selection: boolean): string {
  const trimmed = content.trim()
  if (trimmed === '') return ''
  const label = notePath !== undefined && notePath !== '' ? `\`${notePath}\`` : 'note'
  return selection
    ? `From ${label}:\n\n> ${trimmed.replace(/\n/g, '\n> ')}`
    : `Note ${label}:\n\n\`\`\`markdown\n${trimmed}\n\`\`\``
}

function extractTargetFragment(rawTarget: string): { markId?: string, page?: number } {
  const markMatch = /#mark=([A-Za-z0-9_-]+)/.exec(rawTarget)
  if (markMatch?.[1]) return { markId: markMatch[1] }
  const pageMatch = /#page=(\d+)/.exec(rawTarget)
  if (pageMatch?.[1]) return { page: Number(pageMatch[1]) }
  const atIndex = rawTarget.lastIndexOf('@')
  if (atIndex >= 0) {
    const candidate = rawTarget.slice(atIndex + 1).trim()
    if (/^[A-Za-z0-9_-]+$/.test(candidate)) return { markId: candidate }
  }
  return {}
}

function extractMarkIdFromResolved(resolved: WikiResolveResult, rawTarget: string): string | undefined {
  const mark = resolved.mark
  if (mark !== null && typeof mark === 'object') {
    const rec = mark as Record<string, unknown>
    if (typeof rec.id === 'string' && rec.id.trim() !== '') return rec.id.trim()
    if (rec.annotation !== null && typeof rec.annotation === 'object') {
      const annId = (rec.annotation as Record<string, unknown>).id
      if (typeof annId === 'string' && annId.trim() !== '') return annId.trim()
    }
  }
  return extractTargetFragment(rawTarget).markId
}

export function PlateNote({
  markdown,
  notePath,
  placeholder,
  trailing,
  aside,
  onMarkdown,
  onSendToChat,
  searchWikiTargets,
  resolveWikiTarget,
  uploadNoteAsset,
  fetchAssetDataUrl,
  fetchCjkFont,
  openTarget,
  t,
}: {
  markdown: string
  notePath?: string
  placeholder?: string
  trailing?: ReactNode
  aside?: ReactNode
  onMarkdown: (value: string) => void
  onSendToChat?: (text: string) => Promise<void>
  t: NotesT
} & NotesWikiFace): ReactNode {
  const initialSplit = useMemo(() => splitNoteFrontmatter(markdown), [markdown])
  const [frontmatterRaw, setFrontmatterRaw] = useState(initialSplit.raw)
  const [propertiesExpanded, setPropertiesExpanded] = useState(false)
  const frontmatterRef = useRef(initialSplit.raw)
  frontmatterRef.current = frontmatterRaw

  const editor = usePlateEditor({
    plugins: notePlugins,
    value: next => deserializeNoteMarkdown(next, initialSplit.body),
  }, [])

  const baseline = useRef<string | null>(null)
  const latestRaw = useRef(markdown)
  const richDirty = useRef(false)

  const [mode, setMode] = useState<'rich' | 'source'>('rich')
  const [sourceText, setSourceText] = useState(markdown)
  const sourceInputRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [findOpen, setFindOpen] = useState(false)
  const [findFocusTick, setFindFocusTick] = useState(0)
  const [tocOpen, setTocOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [statusNotice, setStatusNotice] = useState<{ kind: 'ok' | 'err', text: string } | undefined>(undefined)

  const [wikiTrigger, setWikiTrigger] = useState<WikiCompletionTrigger | null>(null)
  const [slashTrigger, setSlashTrigger] = useState<SlashTrigger | null>(null)
  const wikiControllerRef = useRef<OverlayKeyController | null>(null)
  const slashControllerRef = useRef<OverlayKeyController | null>(null)

  useEffect(() => {
    baseline.current = serializeNoteMarkdown(editor)
  }, [editor])

  useEffect(() => {
    if (statusNotice === undefined) return
    const timer = window.setTimeout(() => { setStatusNotice(undefined) }, 2600)
    return () => { window.clearTimeout(timer) }
  }, [statusNotice])

  const openFindBar = useCallback(() => {
    setFindOpen(true)
    setFindFocusTick(tick => tick + 1)
  }, [])

  const handleFrontmatterChange = useCallback((nextRaw: string) => {
    frontmatterRef.current = nextRaw
    setFrontmatterRaw(nextRaw)
    richDirty.current = true
    const currentBody = baseline.current ?? serializeNoteMarkdown(editor)
    const joined = joinNoteFrontmatter(nextRaw, currentBody)
    latestRaw.current = joined
    onMarkdown(joined)
  }, [editor, onMarkdown])

  const uploadImageBlob = useCallback(async (blob: Blob, preferredName?: string): Promise<AssetUploadResult> => {
    if (uploadNoteAsset === undefined) throw new Error('unsupported')
    const ext = blob.type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'png'
    const name = preferredName && preferredName.trim() !== '' ? preferredName.trim() : `image-${Date.now()}.${ext}`
    const dataBase64 = await blobToBase64(blob)
    return uploadNoteAsset({ baseNotePath: notePath, name, dataBase64 })
  }, [notePath, uploadNoteAsset])

  const insertImageFiles = useCallback(async (files: readonly File[]) => {
    const images = files.filter(file => file.type.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|svg)$/i.test(file.name))
    if (images.length === 0) return
    setStatusNotice({ kind: 'ok', text: t('imageUploading') })
    try {
      for (const file of images) {
        const uploaded = await uploadImageBlob(file, file.name)
        const targetUrl = uploaded.markdownPath || uploaded.path
        const stem = noteStem(file.name).replace(/\.[^.]+$/, '') || 'image'
        if (mode === 'source') {
          const snippet = `![${stem}](${targetUrl})`
          setSourceText((prev) => {
            const next = prev.endsWith('\n') || prev === '' ? `${prev}${snippet}\n` : `${prev}\n${snippet}\n`
            latestRaw.current = next
            onMarkdown(next)
            return next
          })
        } else {
          editor.tf.insertNodes({
            type: KEYS.img,
            url: targetUrl,
            alt: stem,
            caption: [{ text: stem }],
            children: [{ text: '' }],
          })
        }
      }
      setStatusNotice(undefined)
    } catch (error) {
      setStatusNotice({ kind: 'err', text: shown(messageOf(error), t('imageUploadFailed'), t) })
    }
  }, [editor, mode, onMarkdown, t, uploadImageBlob])

  const navigateWikiTarget = useCallback(async (rawTarget: string, preResolved?: WikiResolveResult) => {
    const trimmed = rawTarget.trim()
    if (trimmed === '') return
    const resolved = preResolved ?? (resolveWikiTarget ? await resolveWikiTarget(trimmed) : { kind: 'missing' as const })
    const fragment = extractTargetFragment(trimmed)

    if (resolved.kind === 'annotation') {
      const paperBase = (resolved.paperPath ?? resolved.path ?? trimmed.split(/[#@]/)[0] ?? '').replace(/\/+$/, '')
      if (paperBase !== '') {
        const markId = extractMarkIdFromResolved(resolved, trimmed)
        const jump = markId
          ? `${paperBase}#mark=${markId}`
          : resolved.page !== undefined
            ? `${paperBase}#page=${resolved.page}`
            : paperBase
        openTarget?.('paper', jump)
        return
      }
    }

    if (resolved.kind === 'paper') {
      const paperBase = (resolved.paperPath ?? resolved.path ?? trimmed.split(/[#@]/)[0] ?? '').replace(/\/+$/, '')
      if (paperBase !== '') {
        const page = fragment.page ?? resolved.page
        const jump = fragment.markId
          ? `${paperBase}#mark=${fragment.markId}`
          : page !== undefined
            ? `${paperBase}#page=${page}`
            : paperBase
        openTarget?.('paper', jump)
        return
      }
    }

    if (resolved.kind === 'note' && resolved.path) {
      openTarget?.('note', resolved.path)
      return
    }

    // Client-side fallback if host returned missing or is offline.
    const cleanPath = (trimmed.split(/[#@]/)[0] ?? trimmed).replace(/\/+$/, '')
    if (cleanPath.startsWith('papers/') && (!cleanPath.toLowerCase().endsWith('.md') || fragment.markId !== undefined || fragment.page !== undefined)) {
      const paperDir = cleanPath.toLowerCase().endsWith('.md')
        ? cleanPath.slice(0, cleanPath.lastIndexOf('/'))
        : cleanPath
      const jump = fragment.markId
        ? `${paperDir}#mark=${fragment.markId}`
        : fragment.page !== undefined
          ? `${paperDir}#page=${fragment.page}`
          : paperDir
      openTarget?.('paper', jump)
      return
    }

    const candidateNote = cleanPath.toLowerCase().endsWith('.md')
      ? cleanPath
      : (cleanPath.startsWith('notes/') ? `${cleanPath}.md` : `notes/${cleanPath}.md`)
    openTarget?.('note', candidateNote)
  }, [openTarget, resolveWikiTarget])

  const docContextValue = useMemo<NoteDocContextValue>(() => ({
    notePath,
    t,
    embedDepth: 0,
    embedAncestry: notePath ? [notePath] : [],
    exportMode: false,
    expandEmbeds: false,
    searchWikiTargets: async query => (searchWikiTargets ? searchWikiTargets(query) : []),
    resolveWikiTarget: async target => (resolveWikiTarget ? resolveWikiTarget(target) : { kind: 'missing' }),
    uploadImageBlob,
    loadAssetDataUrl: async pathOrUrl => (fetchAssetDataUrl ? fetchAssetDataUrl(pathOrUrl) : null),
    loadCjkFont: async () => (fetchCjkFont ? fetchCjkFont() : null),
    navigateWikiTarget,
    openImagePicker: () => { fileInputRef.current?.click() },
  }), [
    fetchAssetDataUrl,
    fetchCjkFont,
    navigateWikiTarget,
    notePath,
    resolveWikiTarget,
    searchWikiTargets,
    t,
    uploadImageBlob,
  ])

  const enterSource = useCallback(() => {
    const full = richDirty.current
      ? joinNoteFrontmatter(frontmatterRef.current, serializeNoteMarkdown(editor))
      : latestRaw.current
    latestRaw.current = full
    setSourceText(full)
    setFindOpen(false)
    setWikiTrigger(null)
    setSlashTrigger(null)
    setMode('source')
  }, [editor])

  const exitSource = useCallback(() => {
    const nextSplit = splitNoteFrontmatter(sourceText)
    frontmatterRef.current = nextSplit.raw
    setFrontmatterRaw(nextSplit.raw)
    const nextValue = deserializeNoteMarkdown(editor, nextSplit.body)
    editor.tf.setValue(nextValue)
    baseline.current = serializeNoteMarkdown(editor, nextValue)
    latestRaw.current = sourceText
    richDirty.current = false
    setMode('rich')
  }, [editor, sourceText])

  const handleToggleMode = useCallback(() => {
    if (mode === 'rich') enterSource()
    else exitSource()
  }, [enterSource, exitSource, mode])

  const handleSendToChat = useCallback(async () => {
    if (onSendToChat === undefined) return
    let selected = ''
    if (mode === 'source') {
      const input = sourceInputRef.current
      if (input !== null && input.selectionStart !== input.selectionEnd) {
        selected = sourceText.slice(input.selectionStart, input.selectionEnd).trim()
      }
    } else if (editor.selection !== null) {
      selected = editor.api.string(editor.selection).trim()
    }
    const full = mode === 'source'
      ? sourceText
      : (richDirty.current ? joinNoteFrontmatter(frontmatterRef.current, serializeNoteMarkdown(editor)) : latestRaw.current)
    const payload = selected !== ''
      ? formatChatContext(notePath, selected, true)
      : formatChatContext(notePath, full, false)
    if (payload === '') return
    try {
      await onSendToChat(payload)
      setStatusNotice({ kind: 'ok', text: t('sentToChat') })
    } catch (error) {
      setStatusNotice({ kind: 'err', text: shown(messageOf(error), t('sendFailed'), t) })
    }
  }, [editor, mode, notePath, onSendToChat, sourceText, t])

  const syncCompletionOverlays = useCallback(() => {
    if (mode !== 'rich') return
    const nextWiki = detectEditorWikiTrigger(editor)
    setWikiTrigger(nextWiki)
    setSlashTrigger(nextWiki === null ? detectEditorSlashTrigger(editor) : null)
  }, [editor, mode])

  const exportSplit = useMemo(() => {
    if (!exportOpen) return { raw: '', body: '' }
    if (mode === 'source') return splitNoteFrontmatter(sourceText)
    return {
      raw: frontmatterRaw,
      body: serializeNoteMarkdown(editor),
    }
  }, [editor, exportOpen, frontmatterRaw, mode, sourceText])

  return (
    <NoteDocContext.Provider value={docContextValue}>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(event) => {
          const picked = event.target.files ? [...event.target.files] : []
          event.target.value = ''
          if (picked.length > 0) void insertImageFiles(picked)
        }}
      />
      <Plate
        editor={editor}
        onChange={() => {
          syncCompletionOverlays()
          if (mode !== 'rich' || baseline.current === null) return
          const next = serializeNoteMarkdown(editor)
          if (next === baseline.current) return
          baseline.current = next
          richDirty.current = true
          const joined = joinNoteFrontmatter(frontmatterRef.current, next)
          latestRaw.current = joined
          onMarkdown(joined)
        }}
      >
        <div className="@container/editor relative flex min-h-0 flex-1 flex-col" style={editorTextStyle}>
          <NoteFormatBar
            mode={mode}
            findOpen={findOpen}
            tocOpen={tocOpen}
            propertiesActive={frontmatterRaw !== '' || propertiesExpanded}
            trailing={trailing}
            t={t}
            onFind={() => {
              if (findOpen) setFindOpen(false)
              else openFindBar()
            }}
            onToggleToc={() => { setTocOpen(open => !open) }}
            onToggleProperties={() => { setPropertiesExpanded(open => !open) }}
            onUploadImage={() => { fileInputRef.current?.click() }}
            onOpenWikiTrigger={syncCompletionOverlays}
            onOpenExport={() => { setExportOpen(true) }}
            onToggleMode={handleToggleMode}
            onSendToChat={onSendToChat === undefined ? undefined : () => { void handleSendToChat() }}
          />

          <div className="flex min-h-0 flex-1">
            <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
              {mode === 'rich' && findOpen ? (
                <FindReplaceBar
                  focusTick={findFocusTick}
                  t={t}
                  onClose={() => { setFindOpen(false) }}
                />
              ) : null}

              {mode === 'rich' ? (
                <>
                  <FrontmatterPanel
                    raw={frontmatterRaw}
                    expanded={propertiesExpanded}
                    t={t}
                    onExpandedChange={setPropertiesExpanded}
                    onFrontmatterChange={handleFrontmatterChange}
                  />
                  <PlateContent
                    className={`${editorContainerClassName} ${editorClassName} ${editorContentClassName} min-h-0 flex-1 h-auto!`}
                    placeholder={placeholder}
                    onKeyDownCapture={(event) => {
                      if (wikiControllerRef.current?.onKeyDown(event)) return
                      if (slashControllerRef.current?.onKeyDown(event)) return
                      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
                        event.preventDefault()
                        openFindBar()
                      }
                    }}
                    onBlur={() => {
                      window.setTimeout(() => {
                        setWikiTrigger(null)
                        setSlashTrigger(null)
                      }, 150)
                    }}
                    onPaste={(event: ClipboardEvent<HTMLDivElement>) => {
                      const items = [...(event.clipboardData?.items ?? [])]
                      const imageFiles: File[] = []
                      for (const item of items) {
                        if (item.kind === 'file' && item.type.startsWith('image/')) {
                          const file = item.getAsFile()
                          if (file !== null) imageFiles.push(file)
                        }
                      }
                      if (imageFiles.length > 0 && uploadNoteAsset !== undefined) {
                        event.preventDefault()
                        void insertImageFiles(imageFiles)
                      }
                    }}
                    onDragOver={(event: DragEvent<HTMLDivElement>) => {
                      if (event.dataTransfer.types.includes('Files')) {
                        event.preventDefault()
                        event.dataTransfer.dropEffect = 'copy'
                      }
                    }}
                    onDrop={(event: DragEvent<HTMLDivElement>) => {
                      const files = [...(event.dataTransfer?.files ?? [])]
                      const images = files.filter(f => f.type.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|svg)$/i.test(f.name))
                      if (images.length > 0 && uploadNoteAsset !== undefined) {
                        event.preventDefault()
                        event.stopPropagation()
                        void insertImageFiles(images)
                      }
                    }}
                  />
                </>
              ) : (
                <textarea
                  ref={sourceInputRef}
                  aria-label={t('sourceLabel')}
                  value={sourceText}
                  placeholder={placeholder}
                  spellCheck={false}
                  onChange={(event) => {
                    const value = event.target.value
                    setSourceText(value)
                    latestRaw.current = value
                    onMarkdown(value)
                  }}
                  className="min-h-0 w-full flex-1 resize-none overflow-y-auto bg-transparent px-4 pt-3 pb-12 font-mono text-foreground text-sm leading-relaxed outline-none"
                />
              )}

              <NoteStatusFooter mode={mode} sourceText={sourceText} notice={statusNotice} t={t} />
            </div>

            {mode === 'rich' && tocOpen ? (
              <TocSidebar t={t} onClose={() => { setTocOpen(false) }} />
            ) : null}
            {aside}
          </div>

          <WikiLinkSuggestion
            trigger={mode === 'rich' ? wikiTrigger : null}
            controllerRef={wikiControllerRef}
            onClose={() => { setWikiTrigger(null) }}
          />
          <SlashCommandMenu
            trigger={mode === 'rich' ? slashTrigger : null}
            controllerRef={slashControllerRef}
            onClose={() => { setSlashTrigger(null) }}
            onOpenWikiMenu={syncCompletionOverlays}
          />
          <MarkdownExportDialog
            open={exportOpen}
            notePath={notePath}
            frontmatterRaw={exportSplit.raw}
            bodyMarkdown={exportSplit.body}
            onClose={() => { setExportOpen(false) }}
          />
        </div>
      </Plate>
    </NoteDocContext.Provider>
  )
}

function NoteStatusFooter({
  mode,
  sourceText,
  notice,
  t,
}: {
  mode: 'rich' | 'source'
  sourceText: string
  notice?: { kind: 'ok' | 'err', text: string }
  t: NotesT
}): ReactNode {
  const children = useEditorSelector(editor => editor.children, [])
  const [stats, setStats] = useState<NoteStats>(() => textStats(
    mode === 'source' ? splitNoteFrontmatter(sourceText).body : plateDocumentText(children),
  ))

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextText = mode === 'source'
        ? splitNoteFrontmatter(sourceText).body
        : plateDocumentText(children)
      const next = textStats(nextText)
      setStats(prev => (prev.words === next.words && prev.chars === next.chars ? prev : next))
    }, 180)
    return () => { window.clearTimeout(timer) }
  }, [children, mode, sourceText])

  return (
    <div
      role="status"
      className="flex h-6 shrink-0 select-none items-center justify-between gap-2 border-t border-border bg-background/90 px-3 text-muted-foreground text-xs tabular-nums"
    >
      <div className="min-w-0 truncate">
        {notice !== undefined ? (
          <span className={notice.kind === 'err' ? 'text-destructive' : 'text-foreground'}>{notice.text}</span>
        ) : mode === 'source' ? (
          <span>{t('sourceLabel')}</span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span>{`${stats.words} ${t('words')}`}</span>
        <span aria-hidden className="h-3 w-px bg-border" />
        <span>{`${stats.chars} ${t('characters')}`}</span>
      </div>
    </div>
  )
}

function NoteFormatBar({
  mode,
  findOpen,
  tocOpen,
  propertiesActive,
  trailing,
  t,
  onFind,
  onToggleToc,
  onToggleProperties,
  onUploadImage,
  onOpenWikiTrigger,
  onOpenExport,
  onToggleMode,
  onSendToChat,
}: {
  mode: 'rich' | 'source'
  findOpen: boolean
  tocOpen: boolean
  propertiesActive: boolean
  trailing?: ReactNode
  t: NotesT
  onFind: () => void
  onToggleToc: () => void
  onToggleProperties: () => void
  onUploadImage: () => void
  onOpenWikiTrigger: () => void
  onOpenExport: () => void
  onToggleMode: () => void
  onSendToChat?: () => void
}): ReactNode {
  const editor = useEditorRef()
  const run = (apply: () => void): void => {
    editor.tf.focus()
    apply()
  }
  const rich = mode === 'rich'

  return (
    <div className="flex shrink-0 items-center border-b border-border bg-background">
      <TooltipProvider>
        <Toolbar className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 px-1 py-0.5">
          {rich ? (
            <>
              <FormatButton label={t('bold')} onClick={() => { run(() => { editor.tf.toggleMark(KEYS.bold) }) }}>
                <Bold />
              </FormatButton>
              <FormatButton label={t('italic')} onClick={() => { run(() => { editor.tf.toggleMark(KEYS.italic) }) }}>
                <Italic />
              </FormatButton>
              <FormatButton label={t('strike')} onClick={() => { run(() => { editor.tf.toggleMark(KEYS.strikethrough) }) }}>
                <Strikethrough />
              </FormatButton>
              <FormatButton label={t('highlight')} onClick={() => { run(() => { editor.tf.toggleMark(KEYS.highlight) }) }}>
                <Highlighter />
              </FormatButton>
              <FormatButton label={t('code')} onClick={() => { run(() => { editor.tf.toggleMark(KEYS.code) }) }}>
                <Code />
              </FormatButton>
              <BarGap />
              <FormatButton label={t('heading')} onClick={() => { run(() => { editor.tf.toggleBlock(KEYS.h2) }) }}>
                <Heading2 />
              </FormatButton>
              <FormatButton label={t('bulletList')} onClick={() => { run(() => { toggleList(editor, { listStyleType: ListStyleType.Disc }) }) }}>
                <List />
              </FormatButton>
              <FormatButton label={t('numberedList')} onClick={() => { run(() => { toggleList(editor, { listStyleType: ListStyleType.Decimal }) }) }}>
                <ListOrdered />
              </FormatButton>
              <FormatButton label={t('todoList')} onClick={() => { run(() => { toggleList(editor, { listStyleType: 'todo' }) }) }}>
                <ListTodo />
              </FormatButton>
              <FormatButton label={t('quote')} onClick={() => { run(() => { editor.tf.toggleBlock(KEYS.blockquote) }) }}>
                <Quote />
              </FormatButton>
              <FormatButton label={t('callout')} onClick={() => {
                run(() => {
                  editor.tf.insertNodes({
                    type: CALLOUT_KEY,
                    calloutType: 'note',
                    calloutTypeRaw: 'NOTE',
                    children: [{ type: editor.getType(KEYS.p), children: [{ text: '' }] }],
                  } as TCalloutElement)
                })
              }}>
                <Info />
              </FormatButton>
              <FormatButton label={t('columns2')} onClick={() => { run(() => { insertColumnGroup(editor, 2) }) }}>
                <Columns2 />
              </FormatButton>
              <BarGap />
              <FormatButton label={t('link')} onClick={() => { run(() => { insertExternalLink(editor) }) }}>
                <Link />
              </FormatButton>
              <FormatButton label={t('wikilink')} onClick={() => {
                run(() => {
                  editor.tf.insertText('[[')
                  window.requestAnimationFrame(onOpenWikiTrigger)
                })
              }}>
                <Link2 />
              </FormatButton>
              <FormatButton label={t('uploadImage')} onClick={onUploadImage}>
                <ImagePlus />
              </FormatButton>
              <FormatButton label={t('table')} onClick={() => { run(() => { insertTable(editor, { rowCount: 3, colCount: 3 }) }) }}>
                <Table />
              </FormatButton>
              <FormatButton label={t('inlineEquation')} onClick={() => {
                run(() => {
                  editor.tf.insertNodes({
                    type: KEYS.inlineEquation,
                    texExpression: 'x_i',
                    children: [{ text: '' }],
                  })
                })
              }}>
                <Sigma />
              </FormatButton>
              <FormatButton label={t('equation')} onClick={() => {
                run(() => {
                  editor.tf.insertNodes({
                    type: KEYS.equation,
                    texExpression: 'E = mc^2',
                    children: [{ text: '' }],
                  })
                })
              }}>
                <Radical />
              </FormatButton>
              <FormatButton label={t('mermaidDiagram')} onClick={() => {
                run(() => {
                  const codeLineType = editor.getType(KEYS.codeLine)
                  editor.tf.insertNodes({
                    type: editor.getType(KEYS.codeBlock),
                    lang: 'mermaid',
                    children: [
                      { type: codeLineType, children: [{ text: 'flowchart LR' }] },
                      { type: codeLineType, children: [{ text: '  A["Start"] --> B["Result"]' }] },
                    ],
                  } as TCodeBlockElement)
                })
              }}>
                <Workflow />
              </FormatButton>
              <BarGap />
              <FormatButton label={t('properties')} active={propertiesActive} onClick={onToggleProperties}>
                <SlidersHorizontal />
              </FormatButton>
              <FormatButton label={t('find')} active={findOpen} onClick={onFind}>
                <Search />
              </FormatButton>
              <FormatButton label={t('outline')} active={tocOpen} onClick={onToggleToc}>
                <ListTree />
              </FormatButton>
            </>
          ) : null}
          <FormatButton label={t('exportNote')} onClick={onOpenExport}>
            <Download />
          </FormatButton>
          <FormatButton label={rich ? t('sourceMode') : t('richMode')} active={!rich} onClick={onToggleMode}>
            {rich ? <FileCode2 /> : <Eye />}
          </FormatButton>
          {onSendToChat !== undefined ? (
            <FormatButton label={t('sendToChat')} onClick={onSendToChat}>
              <MessageSquarePlus />
            </FormatButton>
          ) : null}
        </Toolbar>
      </TooltipProvider>
      {trailing === undefined ? null : <div className="shrink-0 pe-1">{trailing}</div>}
    </div>
  )
}

function BarGap(): ReactNode {
  return <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" />
}

function FormatButton({
  label,
  active = false,
  onClick,
  children,
}: {
  label: string
  active?: boolean
  onClick: () => void
  children: ReactNode
}): ReactNode {
  return (
    <ToolbarButton
      tooltip={label}
      aria-label={label}
      aria-pressed={active || undefined}
      className={active ? 'bg-accent text-accent-foreground' : undefined}
      onMouseDown={(event) => { event.preventDefault() }}
      onClick={onClick}
    >
      {children}
    </ToolbarButton>
  )
}

function insertExternalLink(editor: PlateEditor): void {
  const selected = editor.api.string(editor.selection ?? undefined).trim()
  const url = window.prompt('https://', selected.startsWith('http') ? selected : 'https://')
  if (url === null || url.trim() === '') return
  editor.tf.insertNodes({
    type: KEYS.a,
    url: url.trim(),
    children: [{ text: selected === '' ? url.trim() : selected }],
  })
}
