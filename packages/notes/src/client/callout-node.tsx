import {
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  ClipboardList,
  Flame,
  Info,
  Lightbulb,
  ListChecks,
  MessageSquareQuote,
  Pencil,
  ShieldAlert,
  TriangleAlert,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { KEYS, RangeApi, type TElement } from 'platejs'
import {
  PlateElement,
  toPlatePlugin,
  useEditorRef,
  useReadOnly,
  type PlateElementProps,
} from 'platejs/react'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { BaseCalloutPlugin, CALLOUT_KEY, parseCalloutMarker, updateCalloutMetadata, type TCalloutElement } from './callout'
import { cn } from './cn'
import { useNoteDoc, type NotesT } from './note-doc-context'

interface CalloutTheme {
  Icon: LucideIcon
  className: string
  iconClassName: string
  labelKey: Parameters<NotesT>[0]
}

const CALLOUT_THEMES: Record<string, CalloutTheme> = {
  note: {
    Icon: Info,
    className: 'border-blue-500/60 bg-blue-500/10',
    iconClassName: 'text-blue-600 dark:text-blue-400',
    labelKey: 'calloutNote',
  },
  tip: {
    Icon: Lightbulb,
    className: 'border-emerald-500/60 bg-emerald-500/10',
    iconClassName: 'text-emerald-600 dark:text-emerald-400',
    labelKey: 'calloutTip',
  },
  important: {
    Icon: Flame,
    className: 'border-purple-500/60 bg-purple-500/10',
    iconClassName: 'text-purple-600 dark:text-purple-400',
    labelKey: 'calloutImportant',
  },
  warning: {
    Icon: TriangleAlert,
    className: 'border-amber-500/60 bg-amber-500/10',
    iconClassName: 'text-amber-600 dark:text-amber-400',
    labelKey: 'calloutWarning',
  },
  caution: {
    Icon: ShieldAlert,
    className: 'border-red-500/60 bg-red-500/10',
    iconClassName: 'text-red-600 dark:text-red-400',
    labelKey: 'calloutCaution',
  },
  abstract: {
    Icon: ClipboardList,
    className: 'border-cyan-500/60 bg-cyan-500/10',
    iconClassName: 'text-cyan-600 dark:text-cyan-400',
    labelKey: 'calloutAbstract',
  },
  info: {
    Icon: Pencil,
    className: 'border-sky-500/60 bg-sky-500/10',
    iconClassName: 'text-sky-600 dark:text-sky-400',
    labelKey: 'calloutInfo',
  },
  todo: {
    Icon: ListChecks,
    className: 'border-blue-500/60 bg-blue-500/10',
    iconClassName: 'text-blue-600 dark:text-blue-400',
    labelKey: 'calloutTodo',
  },
  success: {
    Icon: CheckCircle2,
    className: 'border-emerald-500/60 bg-emerald-500/10',
    iconClassName: 'text-emerald-600 dark:text-emerald-400',
    labelKey: 'calloutSuccess',
  },
  question: {
    Icon: CircleHelp,
    className: 'border-amber-500/60 bg-amber-500/10',
    iconClassName: 'text-amber-600 dark:text-amber-400',
    labelKey: 'calloutQuestion',
  },
  danger: {
    Icon: Zap,
    className: 'border-red-500/60 bg-red-500/10',
    iconClassName: 'text-red-600 dark:text-red-400',
    labelKey: 'calloutDanger',
  },
  failure: {
    Icon: ShieldAlert,
    className: 'border-red-500/60 bg-red-500/10',
    iconClassName: 'text-red-600 dark:text-red-400',
    labelKey: 'calloutDanger',
  },
  bug: {
    Icon: ShieldAlert,
    className: 'border-red-500/60 bg-red-500/10',
    iconClassName: 'text-red-600 dark:text-red-400',
    labelKey: 'calloutDanger',
  },
  example: {
    Icon: ListChecks,
    className: 'border-violet-500/60 bg-violet-500/10',
    iconClassName: 'text-violet-600 dark:text-violet-400',
    labelKey: 'calloutExample',
  },
  quote: {
    Icon: MessageSquareQuote,
    className: 'border-slate-500/60 bg-slate-500/10',
    iconClassName: 'text-slate-600 dark:text-slate-400',
    labelKey: 'calloutQuote',
  },
}

const PICKER_TYPES = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION', 'ABSTRACT', 'EXAMPLE', 'QUOTE'] as const

const DEFAULT_THEME: CalloutTheme = {
  Icon: Info,
  className: 'border-border bg-muted/40',
  iconClassName: 'text-muted-foreground',
  labelKey: 'calloutNote',
}

export function CalloutElement(props: PlateElementProps): ReactNode {
  const { t, exportMode } = useNoteDoc()
  const editor = useEditorRef()
  const readOnly = useReadOnly() || exportMode
  const element = props.element as TCalloutElement
  const type = (element.calloutType || 'note').toLowerCase()
  const typeRaw = element.calloutTypeRaw || type.toUpperCase()
  const theme = CALLOUT_THEMES[type] ?? DEFAULT_THEME
  const defaultTitle = CALLOUT_THEMES[type] !== undefined ? t(theme.labelKey) : typeRaw
  const displayTitle = element.title || defaultTitle

  const [menuOpen, setMenuOpen] = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState(element.title ?? '')
  const cancelRef = useRef(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: MouseEvent): void => {
      if (menuRef.current !== null && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => { document.removeEventListener('mousedown', onPointerDown) }
  }, [menuOpen])

  const selectType = (nextRaw: string): void => {
    setMenuOpen(false)
    if (nextRaw.toLowerCase() === type && nextRaw === typeRaw) return
    updateCalloutMetadata(editor, props.element, {
      title: element.title ?? '',
      typeRaw: nextRaw,
    })
  }

  const commitTitle = (value: string): void => {
    const cancelled = cancelRef.current
    cancelRef.current = false
    setEditingTitle(false)
    if (cancelled) return
    const trimmed = value.trim() || undefined
    if (trimmed === element.title) return
    updateCalloutMetadata(editor, props.element, {
      title: value,
      typeRaw,
    })
  }

  const onTitleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    event.stopPropagation()
    if (event.key === 'Enter') {
      event.preventDefault()
      event.currentTarget.blur()
      const path = editor.api.findPath(props.element)
      if (path !== undefined) {
        const start = editor.api.start([...path, 0])
        if (start !== undefined) {
          editor.tf.select(start)
          editor.tf.focus()
        }
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      cancelRef.current = true
      event.currentTarget.blur()
    }
  }

  const Icon = theme.Icon

  return (
    <PlateElement
      {...props}
      className={cn(
        'relative my-3 rounded-md border border-l-4 px-3.5 py-2.5 not-italic',
        theme.className,
      )}
    >
      {readOnly ? (
        <div
          contentEditable={false}
          className="flex select-none items-center gap-2 pb-1 font-semibold text-sm"
        >
          <Icon className={cn('size-4 shrink-0', theme.iconClassName)} aria-hidden />
          <span>{displayTitle}</span>
        </div>
      ) : (
        <div
          contentEditable={false}
          className="-mx-1 flex min-w-0 items-center gap-1 pb-1"
        >
          <div ref={menuRef} className="relative shrink-0">
            <button
              type="button"
              title={t('calloutType')}
              aria-label={t('calloutType')}
              aria-expanded={menuOpen}
              className="inline-flex h-6 items-center gap-0.5 rounded-md px-1 outline-none hover:bg-foreground/10 focus-visible:ring-1 focus-visible:ring-ring"
              onMouseDown={(event) => { event.preventDefault() }}
              onClick={() => { setMenuOpen(open => !open) }}
            >
              <Icon className={cn('size-4', theme.iconClassName)} aria-hidden />
              <ChevronDown className="size-3 text-muted-foreground" aria-hidden />
            </button>
            {menuOpen ? (
              <div
                role="menu"
                className="absolute top-full left-0 z-50 mt-1 w-44 overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
              >
                {PICKER_TYPES.map((rawKey) => {
                  const lower = rawKey.toLowerCase()
                  const optTheme = CALLOUT_THEMES[lower] ?? DEFAULT_THEME
                  const OptIcon = optTheme.Icon
                  const active = lower === type
                  return (
                    <button
                      key={rawKey}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      className={cn(
                        'flex h-7 w-full items-center gap-2 rounded px-2 text-left text-xs hover:bg-accent hover:text-accent-foreground',
                        active && 'bg-accent/60 font-medium',
                      )}
                      onMouseDown={(event) => { event.preventDefault() }}
                      onClick={() => { selectType(rawKey) }}
                    >
                      <OptIcon className={cn('size-3.5 shrink-0', optTheme.iconClassName)} aria-hidden />
                      <span className="flex-1 truncate">{t(optTheme.labelKey)}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">{rawKey}</span>
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
          <input
            type="text"
            value={editingTitle ? titleDraft : (element.title ?? '')}
            placeholder={displayTitle}
            aria-label={t('calloutTitlePlaceholder')}
            className="h-6 min-w-0 flex-1 border-0 bg-transparent px-1 font-semibold text-sm outline-none placeholder:text-foreground/90 focus:placeholder:text-muted-foreground"
            onMouseDown={(event) => { event.stopPropagation() }}
            onFocus={() => {
              cancelRef.current = false
              setTitleDraft(element.title ?? '')
              setEditingTitle(true)
            }}
            onChange={(event) => { setTitleDraft(event.target.value) }}
            onBlur={(event) => { commitTitle(event.target.value) }}
            onKeyDown={onTitleKeyDown}
          />
        </div>
      )}
      <div className="[&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
        {props.children}
      </div>
    </PlateElement>
  )
}

/**
 * Plate Callout plugin. Also upgrades a single-line blockquote `> [!NOTE] Title`
 * into a rich Callout block when pressing Enter at the end of the header line.
 */
export const CalloutPlugin = toPlatePlugin(BaseCalloutPlugin, {
  node: { component: CalloutElement },
}).overrideEditor(({ editor, tf: { insertBreak } }) => ({
  transforms: {
    insertBreak() {
      const selection = editor.selection
      if (selection !== null && RangeApi.isCollapsed(selection)) {
        const quoteEntry = editor.api.above({
          match: { type: editor.getType(KEYS.blockquote) },
        })
        if (quoteEntry !== undefined) {
          const [quoteNode, quotePath] = quoteEntry as [TElement, number[]]
          const text = editor.api.string(quotePath).trim()
          const marker = parseCalloutMarker(text)
          if (marker !== null && quoteNode.children.length === 1) {
            editor.tf.replaceNodes(
              {
                type: CALLOUT_KEY,
                calloutType: marker.type,
                calloutTypeRaw: marker.typeRaw,
                ...(marker.title !== undefined ? { title: marker.title } : {}),
                children: [{ type: editor.getType(KEYS.p), children: [{ text: '' }] }],
              } as TCalloutElement,
              { at: quotePath },
            )
            const bodyStart = editor.api.start([...quotePath, 0])
            if (bodyStart !== undefined) editor.tf.select(bodyStart)
            return
          }
        }
      }
      insertBreak()
    },
  },
}))
