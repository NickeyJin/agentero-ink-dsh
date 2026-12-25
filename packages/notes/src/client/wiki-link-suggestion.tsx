import { BookOpen, FileText, Highlighter, ImageIcon, Loader2 } from 'lucide-react'
import { KEYS, RangeApi, type SlateEditor, type TText } from 'platejs'
import { useEditorRef } from 'platejs/react'
import { Portal } from 'radix-ui'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react'
import { cn } from './cn'
import { findWikiTriggerInText } from './editor-helpers'
import { useNoteDoc } from './note-doc-context'
import type { WikiTargetItem } from './types'
import { splitWikiLinkTarget, WIKILINK_KEY, type WikiSlateNode } from './wikilink-model'

export { findWikiTriggerInText }

export interface WikiCompletionTrigger {
  embed: boolean
  rawQuery: string
  targetQuery: string
  aliasQuery: string | null
  path: number[]
  startOffset: number
  endOffset: number
  left: number
  top: number
}

export interface OverlayKeyController {
  onKeyDown(event: ReactKeyboardEvent): boolean
}

export function readCaretViewportPoint(): { left: number, top: number } {
  if (typeof window === 'undefined') return { left: 24, top: 64 }
  const sel = window.getSelection()
  if (sel !== null && sel.rangeCount > 0) {
    const rect = sel.getRangeAt(0).getBoundingClientRect()
    if (rect.width > 0 || rect.height > 0 || rect.top > 0) {
      return {
        left: Math.max(12, Math.min(window.innerWidth - 360, rect.left)),
        top: Math.min(window.innerHeight - 260, rect.bottom + 6),
      }
    }
  }
  return { left: 48, top: 96 }
}

export function detectEditorWikiTrigger(editor: SlateEditor): WikiCompletionTrigger | null {
  const selection = editor.selection
  if (selection === null || !RangeApi.isCollapsed(selection)) return null
  if (editor.api.above({ match: { type: editor.getType(KEYS.codeBlock) } }) !== undefined) return null
  const entry = editor.api.node(selection.anchor.path)
  const leaf = entry?.[0] as (TText & Record<string, unknown>) | undefined
  if (leaf === undefined || typeof leaf.text !== 'string') return null
  if (Boolean(leaf[editor.getType(KEYS.code)])) return null

  const found = findWikiTriggerInText(leaf.text, selection.anchor.offset)
  if (found === null) return null
  const point = readCaretViewportPoint()
  return {
    ...found,
    path: selection.anchor.path,
    left: point.left,
    top: point.top,
  }
}

export function WikiLinkSuggestion({
  trigger,
  controllerRef,
  onClose,
}: {
  trigger: WikiCompletionTrigger | null
  controllerRef: MutableRefObject<OverlayKeyController | null>
  onClose: () => void
}): ReactNode {
  const editor = useEditorRef()
  const { searchWikiTargets, t } = useNoteDoc()
  const [items, setItems] = useState<WikiTargetItem[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const seqRef = useRef(0)

  const targetQuery = trigger?.targetQuery ?? ''
  const isOpen = trigger !== null

  useEffect(() => {
    if (!isOpen) {
      setItems([])
      setLoading(false)
      return
    }
    const current = seqRef.current + 1
    seqRef.current = current
    setLoading(true)
    const delay = targetQuery.trim() === '' ? 0 : 120
    const timer = window.setTimeout(() => {
      void searchWikiTargets(targetQuery)
        .then((fetched) => {
          if (seqRef.current !== current) return
          setItems(fetched)
          setSelectedIndex(0)
          setLoading(false)
        })
        .catch(() => {
          if (seqRef.current !== current) return
          setItems([])
          setLoading(false)
        })
    }, delay)
    return () => { window.clearTimeout(timer) }
  }, [isOpen, searchWikiTargets, targetQuery])

  const displayItems = useMemo(() => {
    if (trigger === null) return []
    if (items.length > 0) return items
    // Allow confirming a manually typed `[[target|alias` even if vault has no match yet.
    if (trigger.targetQuery.trim() !== '') {
      return [{
        kind: 'note' as const,
        target: trigger.targetQuery.trim(),
        title: trigger.aliasQuery?.trim() || trigger.targetQuery.trim(),
        subtitle: trigger.targetQuery.trim(),
      }]
    }
    return []
  }, [items, trigger])

  const insertItem = useCallback((item: WikiTargetItem) => {
    if (trigger === null) return false
    const { target, heading } = splitWikiLinkTarget(item.target)
    const explicitAlias = trigger.aliasQuery?.trim()
    const defaultAlias = !trigger.embed
      && explicitAlias === undefined
      && item.title.trim() !== ''
      && item.title.trim() !== item.target.trim()
      ? item.title.trim()
      : undefined
    const finalAlias = explicitAlias !== undefined && explicitAlias !== ''
      ? explicitAlias
      : defaultAlias

    const node: WikiSlateNode = {
      type: WIKILINK_KEY,
      value: target,
      ...(heading !== '' ? { heading } : {}),
      ...(finalAlias !== undefined ? { alias: finalAlias } : {}),
      ...(trigger.embed ? { embed: true } : {}),
      children: [{ text: '' }],
    }

    const startPoint = { path: trigger.path, offset: trigger.startOffset }
    const currentOffset = editor.selection?.anchor.path.join(',') === trigger.path.join(',')
      ? editor.selection.anchor.offset
      : trigger.endOffset
    const endPoint = { path: trigger.path, offset: currentOffset }

    editor.tf.withoutNormalizing(() => {
      editor.tf.delete({ at: { anchor: startPoint, focus: endPoint } })
      editor.tf.insertNodes([node, { text: '' }])
    })
    onClose()
    window.requestAnimationFrame(() => { editor.tf.focus() })
    return true
  }, [editor, onClose, trigger])

  useEffect(() => {
    if (!isOpen) {
      controllerRef.current = null
      return
    }
    controllerRef.current = {
      onKeyDown(event) {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
          return true
        }
        if (displayItems.length === 0) return false
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          event.stopPropagation()
          setSelectedIndex(prev => (prev + 1) % displayItems.length)
          return true
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          event.stopPropagation()
          setSelectedIndex(prev => (prev - 1 + displayItems.length) % displayItems.length)
          return true
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          const picked = displayItems[selectedIndex] ?? displayItems[0]
          if (picked === undefined) return false
          event.preventDefault()
          event.stopPropagation()
          return insertItem(picked)
        }
        return false
      },
    }
    return () => {
      controllerRef.current = null
    }
  }, [controllerRef, displayItems, insertItem, isOpen, onClose, selectedIndex])

  useEffect(() => {
    const container = listRef.current
    if (container === null) return
    const activeEl = container.querySelector<HTMLElement>(`[data-wiki-idx="${selectedIndex}"]`)
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex])

  if (trigger === null || typeof document === 'undefined') return null

  return (
    <Portal.Root asChild>
      <div
        data-editor-completion="wiki"
      style={{ left: `${trigger.left}px`, top: `${trigger.top}px` }}
      className="agentero-notes agentero-surface fixed z-[180] flex w-84 max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
    >
      <div className="flex items-center justify-between border-b border-border/70 px-2.5 py-1 text-[11px] text-muted-foreground">
        <span className="truncate font-medium">{t('wikiSuggestTitle')}</span>
        {loading ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
      </div>
      <div
        ref={listRef}
        role="listbox"
        aria-label={t('wikiSuggestTitle')}
        className="max-h-56 overflow-y-auto p-1"
      >
        {displayItems.length === 0 && !loading ? (
          <p className="px-2 py-2 text-center text-muted-foreground text-xs">{t('wikiSuggestEmpty')}</p>
        ) : (
          displayItems.map((item, idx) => {
            const active = idx === selectedIndex
            const Icon = item.kind === 'annotation'
              ? Highlighter
              : item.kind === 'paper'
                ? BookOpen
                : item.kind === 'image'
                  ? ImageIcon
                  : FileText
            const kindLabel = item.kind === 'annotation'
              ? t('wikiKindAnnotation')
              : item.kind === 'paper'
                ? t('wikiKindPaper')
                : item.kind === 'image'
                  ? t('wikiKindImage')
                  : t('wikiKindNote')
            return (
              <button
                key={`${item.kind}:${item.target}:${idx}`}
                type="button"
                role="option"
                data-wiki-idx={idx}
                aria-selected={active}
                className={cn(
                  'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-xs outline-none',
                  active ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
                )}
                onMouseEnter={() => { setSelectedIndex(idx) }}
                onMouseDown={(event) => { event.preventDefault() }}
                onClick={() => { insertItem(item) }}
              >
                <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-1.5">
                    <span className="truncate font-medium">{item.title}</span>
                    <span className="shrink-0 rounded bg-muted px-1 py-0.2 text-[10px] text-muted-foreground">
                      {item.page !== undefined ? `${kindLabel} · p.${item.page}` : kindLabel}
                    </span>
                  </span>
                  {item.excerpt || item.subtitle || item.target ? (
                    <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                      {item.excerpt || item.subtitle || item.target}
                    </span>
                  ) : null}
                </span>
              </button>
            )
          })
        )}
      </div>
      <div className="border-t border-border/70 bg-muted/30 px-2.5 py-1 text-center text-[10px] text-muted-foreground">
        {t('wikiSuggestHint')}
      </div>
      </div>
    </Portal.Root>
  )
}
