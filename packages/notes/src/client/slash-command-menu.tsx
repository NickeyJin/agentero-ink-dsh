import { toggleCodeBlock } from '@platejs/code-block'
import { ListStyleType, toggleList } from '@platejs/list'
import { insertTable } from '@platejs/table'
import {
  Code2,
  Columns2,
  Columns3,
  Heading1,
  Heading2,
  Heading3,
  ImageIcon,
  Info,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Quote,
  Radical,
  Sigma,
  Table2,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { KEYS, RangeApi, type SlateEditor, type TCodeBlockElement, type TElement, type TText } from 'platejs'
import { useEditorRef } from 'platejs/react'
import { Portal } from 'radix-ui'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from 'react'
import { CALLOUT_KEY, type TCalloutElement } from './callout'
import { cn } from './cn'
import { insertColumnGroup } from './columns'
import { filterSlashItems, findSlashTriggerInText } from './editor-helpers'
import { useNoteDoc, type NotesT } from './note-doc-context'
import {
  readCaretViewportPoint,
  type OverlayKeyController,
} from './wiki-link-suggestion'

export { findSlashTriggerInText }

export type SlashCommandId =
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'bulletList'
  | 'numberedList'
  | 'todoList'
  | 'callout'
  | 'quote'
  | 'equation'
  | 'inlineEquation'
  | 'mermaid'
  | 'codeBlock'
  | 'table'
  | 'columns2'
  | 'columns3'
  | 'image'
  | 'wikilink'
  | 'hr'

export interface SlashCommandDef {
  id: SlashCommandId
  labelKey: Parameters<NotesT>[0]
  icon: LucideIcon
  keywords: readonly string[]
}

export const SLASH_COMMANDS: readonly SlashCommandDef[] = [
  { id: 'heading1', labelKey: 'heading1', icon: Heading1, keywords: ['h1', 'heading1', 'title', '一级标题', '标题'] },
  { id: 'heading2', labelKey: 'heading2', icon: Heading2, keywords: ['h2', 'heading2', 'subtitle', '二级标题', '标题'] },
  { id: 'heading3', labelKey: 'heading3', icon: Heading3, keywords: ['h3', 'heading3', '三级标题', '标题'] },
  { id: 'bulletList', labelKey: 'bulletList', icon: List, keywords: ['bullet', 'ul', 'list', '无序列表', '列表'] },
  { id: 'numberedList', labelKey: 'numberedList', icon: ListOrdered, keywords: ['number', 'ol', 'ordered', '有序列表', '编号'] },
  { id: 'todoList', labelKey: 'todoList', icon: ListTodo, keywords: ['todo', 'task', 'check', '待办', '任务'] },
  { id: 'callout', labelKey: 'callout', icon: Info, keywords: ['callout', 'note', 'tip', 'warning', 'caution', '提示', '标注'] },
  { id: 'quote', labelKey: 'quote', icon: Quote, keywords: ['quote', 'blockquote', '引用'] },
  { id: 'equation', labelKey: 'equation', icon: Radical, keywords: ['equation', 'math', 'latex', 'tex', '公式', '块公式'] },
  { id: 'inlineEquation', labelKey: 'inlineEquation', icon: Sigma, keywords: ['inline', 'math', 'sigma', '行内公式', '公式'] },
  { id: 'mermaid', labelKey: 'mermaidDiagram', icon: Workflow, keywords: ['mermaid', 'diagram', 'flowchart', '流程图', '图表'] },
  { id: 'codeBlock', labelKey: 'codeBlock', icon: Code2, keywords: ['code', 'fence', '代码', '代码块'] },
  { id: 'table', labelKey: 'table', icon: Table2, keywords: ['table', 'grid', '表格'] },
  { id: 'columns2', labelKey: 'columns2', icon: Columns2, keywords: ['columns', '2col', 'col', '双栏', '分栏'] },
  { id: 'columns3', labelKey: 'columns3', icon: Columns3, keywords: ['columns3', '3col', '三栏', '分栏'] },
  { id: 'image', labelKey: 'image', icon: ImageIcon, keywords: ['image', 'img', 'photo', 'upload', '图片', '上传'] },
  { id: 'wikilink', labelKey: 'wikilink', icon: Link2, keywords: ['wiki', 'wikilink', 'link', '双链', '内链'] },
  { id: 'hr', labelKey: 'horizontalRule', icon: Minus, keywords: ['hr', 'divider', 'rule', 'line', '分割线'] },
]

export interface SlashTrigger {
  query: string
  path: number[]
  startOffset: number
  endOffset: number
  left: number
  top: number
}

export function filterSlashCommands(
  query: string,
  labelOf: (cmd: SlashCommandDef) => string,
): SlashCommandDef[] {
  return filterSlashItems(SLASH_COMMANDS, query, labelOf)
}

export function detectEditorSlashTrigger(editor: SlateEditor): SlashTrigger | null {
  const selection = editor.selection
  if (selection === null || !RangeApi.isCollapsed(selection)) return null
  if (editor.api.above({ match: { type: editor.getType(KEYS.codeBlock) } }) !== undefined) return null
  const entry = editor.api.node(selection.anchor.path)
  const leaf = entry?.[0] as (TText & Record<string, unknown>) | undefined
  if (leaf === undefined || typeof leaf.text !== 'string') return null
  if (Boolean(leaf[editor.getType(KEYS.code)])) return null

  const found = findSlashTriggerInText(leaf.text, selection.anchor.offset)
  if (found === null) return null
  const point = readCaretViewportPoint()
  return {
    ...found,
    path: selection.anchor.path,
    left: point.left,
    top: point.top,
  }
}

export function SlashCommandMenu({
  trigger,
  controllerRef,
  onClose,
  onOpenWikiMenu,
}: {
  trigger: SlashTrigger | null
  controllerRef: MutableRefObject<OverlayKeyController | null>
  onClose: () => void
  onOpenWikiMenu?: () => void
}): ReactNode {
  const editor = useEditorRef()
  const { t, openImagePicker } = useNoteDoc()
  const [selectedIndex, setSelectedIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const commands = useMemo(
    () => (trigger === null ? [] : filterSlashCommands(trigger.query, cmd => t(cmd.labelKey))),
    [t, trigger],
  )

  useEffect(() => {
    setSelectedIndex(0)
  }, [trigger?.query])

  const execute = useCallback((cmd: SlashCommandDef): boolean => {
    if (trigger === null) return false
    const startPoint = { path: trigger.path, offset: trigger.startOffset }
    const currentOffset = editor.selection?.anchor.path.join(',') === trigger.path.join(',')
      ? editor.selection.anchor.offset
      : trigger.endOffset
    const endPoint = { path: trigger.path, offset: currentOffset }

    editor.tf.delete({ at: { anchor: startPoint, focus: endPoint } })
    const blockEntry = editor.api.block()
    const blockPath = blockEntry?.[1]

    const setBlockType = (type: string): void => {
      if (blockPath === undefined) return
      editor.tf.setNodes({ type }, { at: blockPath })
    }

    switch (cmd.id) {
      case 'heading1':
        setBlockType(editor.getType(KEYS.h1))
        break
      case 'heading2':
        setBlockType(editor.getType(KEYS.h2))
        break
      case 'heading3':
        setBlockType(editor.getType(KEYS.h3))
        break
      case 'bulletList':
        toggleList(editor, { listStyleType: ListStyleType.Disc })
        break
      case 'numberedList':
        toggleList(editor, { listStyleType: ListStyleType.Decimal })
        break
      case 'todoList':
        toggleList(editor, { listStyleType: 'todo' })
        break
      case 'quote':
        setBlockType(editor.getType(KEYS.blockquote))
        break
      case 'callout':
        if (blockPath !== undefined) {
          const existing = (blockEntry?.[0] as TElement | undefined)?.children ?? [{ text: '' }]
          editor.tf.replaceNodes(
            {
              type: CALLOUT_KEY,
              calloutType: 'note',
              calloutTypeRaw: 'NOTE',
              children: [{ type: editor.getType(KEYS.p), children: existing }],
            } as TCalloutElement,
            { at: blockPath },
          )
          const start = editor.api.end([...blockPath, 0])
          if (start !== undefined) editor.tf.select(start)
        }
        break
      case 'equation':
        editor.tf.insertNodes({
          type: KEYS.equation,
          texExpression: 'E = mc^2',
          children: [{ text: '' }],
        })
        break
      case 'inlineEquation':
        editor.tf.insertNodes({
          type: KEYS.inlineEquation,
          texExpression: '\\ce{H2O}',
          children: [{ text: '' }],
        })
        break
      case 'mermaid':
        if (blockPath !== undefined) {
          const codeLineType = editor.getType(KEYS.codeLine)
          editor.tf.replaceNodes(
            {
              type: editor.getType(KEYS.codeBlock),
              lang: 'mermaid',
              children: [
                { type: codeLineType, children: [{ text: 'flowchart LR' }] },
                { type: codeLineType, children: [{ text: '  A["Start"] --> B["Process"]' }] },
                { type: codeLineType, children: [{ text: '  B --> C["Result"]' }] },
              ],
            } as TCodeBlockElement,
            { at: blockPath },
          )
        }
        break
      case 'codeBlock':
        toggleCodeBlock(editor)
        break
      case 'table':
        insertTable(editor, { rowCount: 3, colCount: 3 })
        break
      case 'columns2':
        insertColumnGroup(editor, 2, blockPath)
        break
      case 'columns3':
        insertColumnGroup(editor, 3, blockPath)
        break
      case 'image':
        onClose()
        openImagePicker?.()
        return true
      case 'wikilink':
        editor.tf.insertText('[[')
        onClose()
        window.requestAnimationFrame(() => {
          editor.tf.focus()
          onOpenWikiMenu?.()
        })
        return true
      case 'hr':
        editor.tf.insertNodes([
          { type: editor.getType(KEYS.hr), children: [{ text: '' }] },
          { type: editor.getType(KEYS.p), children: [{ text: '' }] },
        ])
        break
    }

    onClose()
    window.requestAnimationFrame(() => { editor.tf.focus() })
    return true
  }, [editor, onClose, onOpenWikiMenu, openImagePicker, trigger])

  useEffect(() => {
    if (trigger === null) {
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
        if (commands.length === 0) return false
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          event.stopPropagation()
          setSelectedIndex(prev => (prev + 1) % commands.length)
          return true
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          event.stopPropagation()
          setSelectedIndex(prev => (prev - 1 + commands.length) % commands.length)
          return true
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          const picked = commands[selectedIndex] ?? commands[0]
          if (picked === undefined) return false
          event.preventDefault()
          event.stopPropagation()
          return execute(picked)
        }
        return false
      },
    }
    return () => {
      controllerRef.current = null
    }
  }, [commands, controllerRef, execute, onClose, selectedIndex, trigger])

  useEffect(() => {
    const container = listRef.current
    if (container === null) return
    container.querySelector<HTMLElement>(`[data-slash-idx="${selectedIndex}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex])

  if (trigger === null || typeof document === 'undefined') return null

  return (
    <Portal.Root asChild>
      <div
        data-editor-completion="slash"
      style={{ left: `${trigger.left}px`, top: `${trigger.top}px` }}
      className="agentero-notes agentero-surface fixed z-[180] w-60 max-w-[calc(100vw-24px)] overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
    >
      <div
        ref={listRef}
        role="listbox"
        aria-label={t('slashMenuLabel')}
        className="max-h-64 overflow-y-auto p-1"
      >
        {commands.length === 0 ? (
          <p className="px-2.5 py-2 text-muted-foreground text-xs">{t('slashEmpty')}</p>
        ) : (
          commands.map((cmd, idx) => {
            const Icon = cmd.icon
            const active = idx === selectedIndex
            return (
              <button
                key={cmd.id}
                type="button"
                role="option"
                data-slash-idx={idx}
                aria-selected={active}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-xs outline-none',
                  active ? 'bg-accent font-medium text-accent-foreground' : 'hover:bg-accent/60',
                )}
                onMouseEnter={() => { setSelectedIndex(idx) }}
                onMouseDown={(event) => { event.preventDefault() }}
                onClick={() => { execute(cmd) }}
              >
                <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate">{t(cmd.labelKey)}</span>
              </button>
            )
          })
        )}
      </div>
      </div>
    </Portal.Root>
  )
}
