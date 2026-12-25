import {
  BookOpen,
  ExternalLink,
  FileText,
  Highlighter,
  ImageIcon,
  Loader2,
  LocateFixed,
  MessageSquareText,
  ScanSearch,
} from 'lucide-react'
import { KEYS, RangeApi, type AnyPluginConfig, type TText } from 'platejs'
import {
  Plate,
  PlateContent,
  PlateElement,
  toPlatePlugin,
  usePlateEditor,
  useSelected,
  type PlateElementProps,
} from 'platejs/react'
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { cn } from './cn'
import { editorClassName } from './editor-surface'
import { splitNoteFrontmatter } from './frontmatter'
import { isImagePath, parseImageAltAndWidth, resolveNoteAssetCandidates } from './image'
import { deserializeNoteMarkdown } from './markdown-kit'
import { baseName, noteStem } from './messages'
import {
  MAX_WIKI_EMBED_DEPTH,
  NoteDocContext,
  useNoteDoc,
} from './note-doc-context'
import type { WikiResolveResult } from './types'
import {
  BaseWikiLinkPlugin,
  parseWikiLinkMarkdown,
  wikiLinkFullTarget,
  type WikiSlateNode,
} from './wikilink-model'

let registeredPreviewPlugins: AnyPluginConfig[] = []

/** Provided by `plate-kit.ts` after plugin array construction so embedded note previews render with all blocks. */
export function registerNotePreviewPlugins(plugins: AnyPluginConfig[]): void {
  registeredPreviewPlugins = plugins
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function prettyWikilinkLabel(node: WikiSlateNode): string {
  if (node.alias && node.alias.trim() !== '') return node.alias.trim()
  const base = node.value ? noteStem(node.value) || baseName(node.value) || node.value : ''
  if (!node.heading) return base || node.value
  if (node.heading.startsWith('@')) return base ? `${base}${node.heading}` : node.heading
  if (node.heading.startsWith('page=')) return base ? `${base} (${node.heading.replace('page=', 'p.')})` : node.heading
  if (node.heading.startsWith('mark=')) return base ? `${base} (@${node.heading.slice(5)})` : node.heading
  return base ? `${base} #${node.heading}` : `#${node.heading}`
}

function stripeColorStyle(color: string): string {
  const lower = color.toLowerCase()
  if (lower.includes('green') || lower.includes('10b981') || lower.includes('34d399')) return '#10b981'
  if (lower.includes('blue') || lower.includes('3b82f6') || lower.includes('60a5fa')) return '#3b82f6'
  if (lower.includes('purple') || lower.includes('violet') || lower.includes('8b5cf6') || lower.includes('a78bfa')) return '#8b5cf6'
  if (lower.includes('red') || lower.includes('pink') || lower.includes('ef4444') || lower.includes('f43f5e')) return '#ef4444'
  if (lower.startsWith('#') && (lower.length === 4 || lower.length === 7)) return color
  return '#f59e0b'
}

interface NormalizedMark {
  id: string
  isVisual: boolean
  paperPath: string
  page?: number
  quote: string
  comment: string
  color: string
  cropCandidates: string[]
}

function extractMarkIdFromTarget(fullTarget: string): string {
  const markMatch = /#mark=([A-Za-z0-9_-]+)/.exec(fullTarget)
  if (markMatch?.[1]) return markMatch[1]
  const atIndex = fullTarget.lastIndexOf('@')
  if (atIndex >= 0) return fullTarget.slice(atIndex + 1).trim()
  return ''
}

function normalizeResolvedMark(
  resolved: WikiResolveResult,
  fullTarget: string,
  fallbackPaper: string,
): NormalizedMark {
  const raw = isRecord(resolved.mark) ? resolved.mark : {}
  const ann = isRecord(raw.annotation) ? raw.annotation : undefined
  const anchor = isRecord(raw.anchor) ? raw.anchor : undefined
  const custom = ann !== undefined && isRecord(ann.custom) ? ann.custom : undefined

  const id = str(raw.id) || (ann ? str(ann.id) : '') || extractMarkIdFromTarget(fullTarget)
  const rawKind = str(raw.kind).toLowerCase()
  const trigger = anchor ? str(anchor.trigger).toLowerCase() : ''
  const assetRel = str(raw.asset)
  const isVisual = rawKind === 'visual' || rawKind === 'region' || rawKind === 'ask' || trigger === 'region' || assetRel !== ''

  const paperPath = (resolved.paperPath || str(raw.paperPath) || resolved.path || fallbackPaper)
    .replaceAll('\\', '/')
    .replace(/\/+$/, '')

  const page = resolved.page
    ?? num(raw.page)
    ?? (anchor ? num(anchor.page) : undefined)
    ?? (ann !== undefined && num(ann.pageIndex) !== undefined ? Number(ann.pageIndex) + 1 : undefined)

  const quote = str(raw.quote)
    || (anchor ? str(anchor.quote) : '')
    || (custom ? str(custom.quote) : '')

  const comment = str(raw.comment)
    || str(raw.note)
    || str(raw.question)
    || (ann ? str(ann.contents) : '')

  const color = str(raw.color)
    || (custom ? str(custom.paletteKey) : '')
    || (ann ? str(ann.strokeColor) : '')
    || (isVisual ? 'blue' : 'yellow')

  const cropCandidates: string[] = []
  const push = (url: string): void => {
    if (url !== '' && !cropCandidates.includes(url)) cropCandidates.push(url)
  }
  if (resolved.assetUrl) push(resolved.assetUrl)
  if (paperPath !== '' && assetRel !== '') {
    const cleanAsset = assetRel.replace(/^\/+/, '')
    push(`/agentero/api/marks/asset?${new URLSearchParams({ ref: paperPath, asset: cleanAsset }).toString()}`)
    if (cleanAsset.startsWith('marks/')) {
      push(`/agentero/api/marks/asset?${new URLSearchParams({ ref: paperPath, asset: cleanAsset.slice('marks/'.length) }).toString()}`)
    }
    push(`${paperPath}/${cleanAsset}`)
  }
  if (isVisual && paperPath !== '' && id !== '') {
    push(`/agentero/api/marks/asset?${new URLSearchParams({ ref: paperPath, asset: `assets/${id}.png` }).toString()}`)
    push(`/agentero/api/marks/asset?${new URLSearchParams({ ref: paperPath, asset: `${id}.png` }).toString()}`)
    push(`${paperPath}/marks/assets/${id}.png`)
    push(`${paperPath}/marks/${id}.png`)
  }

  return {
    id,
    isVisual,
    paperPath,
    page,
    quote,
    comment,
    color,
    cropCandidates,
  }
}

export function WikiLinkElement(props: PlateElementProps): ReactNode {
  const element = props.element as WikiSlateNode
  if (element.embed === true) {
    return <WikiEmbedCard {...props} element={element} />
  }
  return <WikiLinkPill {...props} element={element} />
}

function WikiLinkPill(props: PlateElementProps & { element: WikiSlateNode }): ReactNode {
  const { element } = props
  const doc = useNoteDoc()
  const selected = useSelected()
  const fullTarget = useMemo(() => wikiLinkFullTarget(element), [element])
  const label = useMemo(() => prettyWikilinkLabel(element), [element])

  const isAnnotation = Boolean(
    element.heading?.startsWith('@')
    || element.heading?.startsWith('mark='),
  )
  const isPaper = Boolean(
    element.value.startsWith('papers/')
    || element.value.toLowerCase().endsWith('.pdf')
    || element.heading?.startsWith('page='),
  )
  const Icon = isAnnotation ? Highlighter : isPaper ? BookOpen : FileText

  const handleClick = (event: MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    void doc.navigateWikiTarget(fullTarget)
  }

  return (
    <PlateElement
      {...props}
      as="span"
      className="mx-0.5 inline align-baseline"
    >
      <span
        role="link"
        tabIndex={0}
        contentEditable={false}
        title={fullTarget}
        data-wikilink-target={fullTarget}
        className={cn(
          'inline-flex max-w-full cursor-pointer select-none items-center gap-1 rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5 align-baseline font-medium text-[0.92em] text-primary leading-snug transition-colors hover:border-primary/45 hover:bg-primary/15',
          selected && 'ring-1 ring-ring',
        )}
        onMouseDown={(event) => { event.stopPropagation() }}
        onClick={handleClick}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            void doc.navigateWikiTarget(fullTarget)
          }
        }}
      >
        <Icon className="size-3 shrink-0 opacity-80" aria-hidden />
        <span className="truncate">{label}</span>
      </span>
      {props.children}
    </PlateElement>
  )
}

function WikiEmbedCard(props: PlateElementProps & { element: WikiSlateNode }): ReactNode {
  const { element } = props
  const doc = useNoteDoc()
  const { t, exportMode, expandEmbeds } = doc
  const selected = useSelected()
  const fullTarget = useMemo(() => wikiLinkFullTarget(element), [element])
  const looksLikeImage = useMemo(() => isImagePath(element.value), [element.value])
  const imageSizing = useMemo(() => parseImageAltAndWidth(element.alias ?? ''), [element.alias])

  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'ready', resolved: WikiResolveResult, imageSrc: string | null }
    | { status: 'missing' }
  >({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })

    void (async () => {
      const resolved = await doc.resolveWikiTarget(fullTarget)
      if (cancelled) return

      // 1. Embedded Vault Image (`![[photo.png]]` or `![[fig.png|400]]`)
      if (resolved.kind === 'image' || looksLikeImage) {
        const candidates = [
          ...(resolved.assetUrl ? [resolved.assetUrl] : []),
          ...(resolved.path ? [resolved.path] : []),
          ...resolveNoteAssetCandidates(doc.notePath, element.value),
        ]
        for (const candidate of candidates) {
          const dataUrl = await doc.loadAssetDataUrl(candidate)
          if (cancelled) return
          if (dataUrl !== null) {
            setState({
              status: 'ready',
              resolved: { ...resolved, kind: 'image', path: resolved.path ?? candidate },
              imageSrc: dataUrl,
            })
            return
          }
        }
        if (!cancelled) setState({ status: 'missing' })
        return
      }

      if (resolved.kind === 'missing') {
        if (!cancelled) setState({ status: 'missing' })
        return
      }

      // 2. Embedded PDF Highlight / Visual Crop Annotation
      if (resolved.kind === 'annotation') {
        const normalized = normalizeResolvedMark(resolved, fullTarget, element.value)
        let cropSrc: string | null = null
        for (const candidate of normalized.cropCandidates) {
          const loaded = await doc.loadAssetDataUrl(candidate)
          if (cancelled) return
          if (loaded !== null) {
            cropSrc = loaded
            break
          }
        }
        if (!cancelled) {
          setState({ status: 'ready', resolved, imageSrc: cropSrc })
        }
        return
      }

      // 3. Embedded Vault / Paper Note
      setState({ status: 'ready', resolved, imageSrc: null })
    })()

    return () => { cancelled = true }
  }, [doc, element.value, fullTarget, looksLikeImage])

  return (
    <PlateElement
      {...props}
      as="span"
      className="my-2 block w-full max-w-full align-top"
    >
      <span
        contentEditable={false}
        data-wiki-embed={fullTarget}
        className={cn(
          'block w-full overflow-hidden rounded-lg border border-border bg-muted/20 text-left shadow-xs',
          selected && !exportMode && 'ring-2 ring-ring',
        )}
      >
        {state.status === 'loading' ? (
          <span className="flex items-center gap-2 px-3 py-3 text-muted-foreground text-xs">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            <span>{t('embedLoading')}</span>
          </span>
        ) : state.status === 'missing' ? (
          <span className="flex items-center justify-between gap-2 border-dashed px-3 py-2.5 text-muted-foreground text-xs">
            <span className="truncate font-mono">{`![[${fullTarget}]]`}</span>
            <span>{t('embedMissing')}</span>
          </span>
        ) : state.resolved.kind === 'image' ? (
          <span className="block p-2.5">
            {state.imageSrc !== null ? (
              <img
                src={state.imageSrc}
                alt={imageSizing.caption || baseName(state.resolved.path ?? element.value)}
                style={imageSizing.widthPx !== undefined ? { width: `${imageSizing.widthPx}px`, maxWidth: '100%' } : undefined}
                className="block h-auto max-w-full rounded border border-border/60 object-contain"
              />
            ) : (
              <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
                <ImageIcon className="size-3.5" aria-hidden />
                <span>{element.value}</span>
              </span>
            )}
            {imageSizing.caption !== '' ? (
              <span className="mt-1.5 block text-muted-foreground text-xs">{imageSizing.caption}</span>
            ) : null}
          </span>
        ) : state.resolved.kind === 'annotation' ? (
          <AnnotationEmbedBody
            element={element}
            fullTarget={fullTarget}
            resolved={state.resolved}
            cropSrc={state.imageSrc}
            expandEmbeds={expandEmbeds || exportMode}
          />
        ) : (
          <NoteEmbedBody
            element={element}
            fullTarget={fullTarget}
            resolved={state.resolved}
            expandEmbeds={expandEmbeds || exportMode}
          />
        )}
      </span>
      {props.children}
    </PlateElement>
  )
}

function AnnotationEmbedBody({
  element,
  fullTarget,
  resolved,
  cropSrc,
  expandEmbeds,
}: {
  element: WikiSlateNode
  fullTarget: string
  resolved: WikiResolveResult
  cropSrc: string | null
  expandEmbeds: boolean
}): ReactNode {
  const doc = useNoteDoc()
  const { t, exportMode } = doc
  const mark = useMemo(
    () => normalizeResolvedMark(resolved, fullTarget, element.value),
    [element.value, fullTarget, resolved],
  )
  const stripe = stripeColorStyle(mark.color)
  const headerTitle = element.alias || resolved.title || noteStem(mark.paperPath) || baseName(mark.paperPath) || fullTarget
  const Icon = mark.isVisual ? ScanSearch : Highlighter

  return (
    <span
      className="block border-l-4"
      style={{ borderLeftColor: stripe }}
    >
      <span className="flex items-center gap-2 border-b border-border/70 bg-background/85 px-3 py-1.5">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-medium text-foreground text-xs">
          {headerTitle}
        </span>
        {mark.page !== undefined ? (
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
            {t('pageBadge').replace('{page}', String(mark.page))}
          </span>
        ) : null}
        {!exportMode ? (
          <button
            type="button"
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border/80 bg-background px-2 py-0.5 font-medium text-[11px] text-foreground hover:bg-muted"
            onMouseDown={(event) => { event.preventDefault() }}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              void doc.navigateWikiTarget(fullTarget, resolved)
            }}
          >
            <LocateFixed className="size-3 text-primary" aria-hidden />
            <span>{t('locateInPdf')}</span>
          </button>
        ) : null}
      </span>

      <span className="flex flex-col gap-2 px-3 py-2.5 text-sm">
        {mark.quote !== '' ? (
          <blockquote
            className="m-0 border-l-2 pl-2.5 text-foreground/90 text-xs italic leading-relaxed"
            style={{ borderLeftColor: stripe }}
          >
            {mark.quote}
          </blockquote>
        ) : null}

        {cropSrc !== null ? (
          <img
            src={cropSrc}
            alt={mark.comment || mark.quote || headerTitle}
            className={cn(
              'block w-auto max-w-full rounded border border-border/70 bg-background object-contain',
              expandEmbeds ? 'max-h-none' : 'max-h-56',
            )}
          />
        ) : null}

        {mark.comment !== '' ? (
          <span className="flex items-start gap-1.5 text-foreground text-xs leading-relaxed">
            <MessageSquareText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 whitespace-pre-wrap">{mark.comment}</span>
          </span>
        ) : null}
      </span>
    </span>
  )
}

function NoteEmbedBody({
  element,
  fullTarget,
  resolved,
  expandEmbeds,
}: {
  element: WikiSlateNode
  fullTarget: string
  resolved: WikiResolveResult
  expandEmbeds: boolean
}): ReactNode {
  const doc = useNoteDoc()
  const { t, exportMode } = doc
  const targetPath = resolved.path ?? resolved.paperPath ?? fullTarget
  const title = element.alias || resolved.title || noteStem(targetPath) || baseName(targetPath) || fullTarget
  const cycleOrMaxDepth = doc.embedDepth >= MAX_WIKI_EMBED_DEPTH || doc.embedAncestry.includes(targetPath)
  const bodyMarkdown = useMemo(() => splitNoteFrontmatter(resolved.content ?? '').body, [resolved.content])

  return (
    <span className="block">
      <span className="flex items-center gap-2 border-b border-border/70 bg-background/85 px-3 py-1.5">
        <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-medium text-foreground text-xs">{title}</span>
        {!exportMode ? (
          <button
            type="button"
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border/80 bg-background px-2 py-0.5 font-medium text-[11px] text-foreground hover:bg-muted"
            onMouseDown={(event) => { event.preventDefault() }}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              void doc.navigateWikiTarget(fullTarget, resolved)
            }}
          >
            <ExternalLink className="size-3 text-primary" aria-hidden />
            <span>{t('openNote')}</span>
          </button>
        ) : null}
      </span>

      {cycleOrMaxDepth ? (
        <span className="block px-3 py-2 text-muted-foreground text-xs italic">
          {t('embedMaxDepth')}
        </span>
      ) : (
        <span
          className={cn(
            'block bg-background/40 px-3.5 py-2 text-sm',
            expandEmbeds ? 'max-h-none overflow-visible' : 'max-h-72 overflow-y-auto',
          )}
        >
          <NoteDocContext.Provider
            value={{
              ...doc,
              notePath: targetPath,
              embedDepth: doc.embedDepth + 1,
              embedAncestry: [...doc.embedAncestry, targetPath],
            }}
          >
            <ReadOnlyNoteProjection markdown={bodyMarkdown} />
          </NoteDocContext.Provider>
        </span>
      )}
    </span>
  )
}

function ReadOnlyNoteProjection({ markdown }: { markdown: string }): ReactNode {
  const editor = usePlateEditor(
    {
      plugins: registeredPreviewPlugins,
      value: next => deserializeNoteMarkdown(next, markdown),
    },
    [markdown],
  )
  return (
    <Plate editor={editor} readOnly>
      <PlateContent
        readOnly
        className={cn(editorClassName, 'pointer-events-auto p-0 text-[0.94em]')}
      />
    </Plate>
  )
}

/**
 * Plate Wikilink & Embed plugin. Typing the closing `]]` of `[[target|alias]]`
 * or `![[target]]` in prose automatically converts the token into a `WikiSlateNode`.
 */
export const WikiLinkPlugin = toPlatePlugin(BaseWikiLinkPlugin, {
  node: { component: WikiLinkElement },
}).overrideEditor(({ editor, tf: { insertText } }) => ({
  transforms: {
    insertText(text, options) {
      insertText(text, options)
      if (text !== ']' || options?.at !== undefined || editor.api.isComposing()) return
      const selection = editor.selection
      if (selection === null || !RangeApi.isCollapsed(selection)) return
      if (editor.api.above({ match: { type: editor.getType(KEYS.codeBlock) } }) !== undefined) return
      const leafEntry = editor.api.node(selection.anchor.path)
      const leaf = leafEntry?.[0] as (TText & Record<string, unknown>) | undefined
      if (leaf === undefined || typeof leaf.text !== 'string' || Boolean(leaf[editor.getType(KEYS.code)])) return

      const before = leaf.text.slice(0, selection.anchor.offset)
      const match = /(!?)\[\[((?:\\.|[^\]\\\n])+)\]\]$/.exec(before)
      if (match === null) return
      const parsed = parseWikiLinkMarkdown(match[0])
      if (parsed === null) return
      const startOffset = selection.anchor.offset - match[0].length
      const startPoint = { path: selection.anchor.path, offset: startOffset }
      const endPoint = { path: selection.anchor.path, offset: selection.anchor.offset }
      editor.tf.withoutNormalizing(() => {
        editor.tf.delete({ at: { anchor: startPoint, focus: endPoint } })
        editor.tf.insertNodes([parsed, { text: '' }])
      })
    },
  },
}))
