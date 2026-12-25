import { isOrderedList } from '@platejs/list'
import { useTodoListElement, useTodoListElementState } from '@platejs/list/react'
import { Check, Copy, Radical } from 'lucide-react'
import { NodeApi, type TCodeBlockElement, type TEquationElement, type TLinkElement, type TListElement } from 'platejs'
import {
  PlateElement,
  PlateLeaf,
  useEditorRef,
  useReadOnly,
  useSelected,
  type PlateElementProps,
  type PlateLeafProps,
  type RenderNodeWrapper,
} from 'platejs/react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from './cn'
import { mathHtml } from './math'
import { MermaidCodeBlock } from './mermaid-diagram'
import {
  blockquoteClassName,
  codeBlockClassName,
  codeBlockCodeClassName,
  codeBlockPreClassName,
  codeBlockWrapClassName,
  codeLeafClassName,
  headingVariants,
  hrClassName,
  linkClassName,
  paragraphClassName,
} from './node-classes'
import { useNoteDoc } from './note-doc-context'

function heading(level: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6') {
  return function HeadingElement(props: PlateElementProps): ReactNode {
    return (
      <PlateElement {...props} as={level} className={headingVariants({ variant: level })}>
        {props.children}
      </PlateElement>
    )
  }
}

export const H1Element = heading('h1')
export const H2Element = heading('h2')
export const H3Element = heading('h3')
export const H4Element = heading('h4')
export const H5Element = heading('h5')
export const H6Element = heading('h6')

export function ParagraphElement(props: PlateElementProps): ReactNode {
  return (
    <PlateElement {...props} className={paragraphClassName}>
      {props.children}
    </PlateElement>
  )
}

export function BlockquoteElement(props: PlateElementProps): ReactNode {
  return (
    <PlateElement {...props} as="blockquote" className={blockquoteClassName}>
      {props.children}
    </PlateElement>
  )
}

export function HrElement(props: PlateElementProps): ReactNode {
  return (
    <PlateElement {...props}>
      <div contentEditable={false} className={hrClassName} />
      {props.children}
    </PlateElement>
  )
}

export function LinkElement(props: PlateElementProps<TLinkElement>): ReactNode {
  return (
    <PlateElement
      {...props}
      as="a"
      className={linkClassName}
      attributes={{
        ...props.attributes,
        href: props.element.url,
        target: '_blank',
        rel: 'noopener noreferrer',
      }}
    >
      {props.children}
    </PlateElement>
  )
}

export function CodeLeaf(props: PlateLeafProps): ReactNode {
  return <PlateLeaf {...props} className={codeLeafClassName} />
}

export function HighlightLeaf(props: PlateLeafProps): ReactNode {
  return (
    <PlateLeaf
      {...props}
      as="mark"
      className="rounded-xs bg-amber-300/45 px-0.5 text-inherit dark:bg-amber-400/30"
    />
  )
}

export function SearchLeaf(props: PlateLeafProps): ReactNode {
  return <PlateLeaf {...props} className="rounded-sm bg-amber-300/75 text-slate-950" />
}

export function CodeBlockElement(props: PlateElementProps<TCodeBlockElement>): ReactNode {
  const { t, exportMode } = useNoteDoc()
  const readOnly = useReadOnly() || exportMode
  const lang = (props.element.lang ?? '').trim()
  const isMermaid = lang.toLowerCase() === 'mermaid'
  const [copied, setCopied] = useState(false)

  if (isMermaid) {
    const source = props.element.children.map(line => NodeApi.string(line)).join('\n')
    return (
      <PlateElement {...props} className={codeBlockWrapClassName}>
        <MermaidCodeBlock
          source={source}
          codeChildren={props.children}
          readOnly={readOnly}
        />
      </PlateElement>
    )
  }

  const handleCopy = async (): Promise<void> => {
    const codeText = props.element.children.map(line => NodeApi.string(line)).join('\n')
    try {
      await navigator.clipboard.writeText(codeText)
      setCopied(true)
      window.setTimeout(() => { setCopied(false) }, 1500)
    } catch {
      // Ignore clipboard failures.
    }
  }

  return (
    <PlateElement {...props} className={codeBlockWrapClassName}>
      <div className={codeBlockClassName}>
        {!exportMode ? (
          <div
            contentEditable={false}
            className="absolute top-1.5 right-1.5 z-10 flex items-center gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
          >
            {lang !== '' ? (
              <span className="rounded bg-background/85 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                {lang}
              </span>
            ) : null}
            <button
              type="button"
              title={t('copyCode')}
              aria-label={t('copyCode')}
              className="inline-flex size-6 items-center justify-center rounded bg-background/85 text-muted-foreground hover:text-foreground"
              onMouseDown={(event) => { event.preventDefault() }}
              onClick={() => { void handleCopy() }}
            >
              {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
            </button>
          </div>
        ) : null}
        <pre className={codeBlockPreClassName}>
          <code className={codeBlockCodeClassName}>{props.children}</code>
        </pre>
      </div>
    </PlateElement>
  )
}

export function CodeLineElement(props: PlateElementProps): ReactNode {
  return <PlateElement {...props} as="div" className="block whitespace-pre">{props.children}</PlateElement>
}

export function CodeSyntaxLeaf(props: PlateLeafProps): ReactNode {
  const tokenClassName = typeof props.leaf.className === 'string' ? props.leaf.className : undefined
  return <PlateLeaf {...props} className={tokenClassName} />
}

export function TableElement(props: PlateElementProps): ReactNode {
  return (
    <PlateElement {...props} as="table" className="my-2 w-full table-fixed border-collapse border border-border text-sm">
      <tbody>{props.children}</tbody>
    </PlateElement>
  )
}

export function TableRowElement(props: PlateElementProps): ReactNode {
  return <PlateElement {...props} as="tr" className="border-b border-border" />
}

export function TableCellElement(props: PlateElementProps): ReactNode {
  return (
    <PlateElement {...props} as="td" className="border border-border px-2 py-1 align-top">
      {props.children}
    </PlateElement>
  )
}

export function TableCellHeaderElement(props: PlateElementProps): ReactNode {
  return (
    <PlateElement {...props} as="th" className="border border-border bg-muted/50 px-2 py-1 text-left align-top font-semibold">
      {props.children}
    </PlateElement>
  )
}

/**
 * Click-to-edit TeX with a live preview (Motif `equation-node.tsx`).
 */
function EquationEditor({
  element,
  tex,
  inline,
  onClose,
}: {
  element: TEquationElement
  tex: string
  inline: boolean
  onClose: () => void
}): ReactNode {
  const editor = useEditorRef()
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const input = ref.current
    if (input === null) return
    input.focus({ preventScroll: true })
    input.setSelectionRange(input.value.length, input.value.length)
  }, [])
  const close = (): void => {
    onClose()
    const path = editor.api.findPath(element)
    if (path === undefined) return
    editor.tf.focus()
    if (inline) {
      const after = editor.api.after(path)
      if (after !== undefined) editor.tf.select(after)
    } else {
      editor.tf.select(path)
    }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    event.stopPropagation()
    if (event.key === 'Escape' || (event.key === 'Enter' && (inline ? !event.shiftKey : event.metaKey || event.ctrlKey))) {
      event.preventDefault()
      close()
    }
  }
  return (
    <textarea
      ref={ref}
      aria-label="TeX"
      rows={inline ? 1 : Math.min(8, Math.max(2, tex.split('\n').length))}
      spellCheck={false}
      className={cn(
        'block w-full resize-y rounded-md border border-border bg-background px-2 py-1 font-mono text-foreground text-sm shadow-sm outline-none focus-visible:ring-1 focus-visible:ring-ring',
        inline ? 'absolute top-full left-0 z-50 mt-1 w-72 max-w-[80vw]' : 'mt-1',
      )}
      value={tex}
      onBlur={onClose}
      onKeyDown={onKeyDown}
      onMouseDown={(event) => { event.stopPropagation() }}
      onChange={(event) => {
        const path = editor.api.findPath(element)
        if (path === undefined) return
        editor.tf.setNodes({ texExpression: event.target.value }, { at: path })
      }}
    />
  )
}

function useEquationEditing(): [boolean, (open: boolean) => void, boolean] {
  const { exportMode } = useNoteDoc()
  const readOnly = useReadOnly() || exportMode
  const selected = useSelected()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!selected) setOpen(false)
  }, [selected])
  return [open && !readOnly, setOpen, selected]
}

export function EquationElement(props: PlateElementProps<TEquationElement>): ReactNode {
  const tex = props.element.texExpression ?? ''
  const [open, setOpen, selected] = useEquationEditing()
  const { exportMode } = useNoteDoc()
  const readOnly = useReadOnly() || exportMode
  const html = useMemo(() => mathHtml(tex, true), [tex])
  return (
    <PlateElement
      {...props}
      className={cn('my-2 block w-full min-w-0 rounded-sm', !readOnly && 'hover:bg-primary/5', selected && !readOnly && 'bg-primary/10')}
    >
      <div contentEditable={false} className="select-none">
        <div
          role={readOnly ? undefined : 'button'}
          tabIndex={-1}
          className={cn(
            'agentero-scroll-x-only w-full min-w-0 cursor-pointer overflow-x-auto overflow-y-hidden px-2 py-2 text-center',
            '[&_math]:mx-auto [&_.katex-error]:font-mono [&_.katex-error]:text-xs',
            tex.trim() === '' && 'rounded-sm bg-muted text-muted-foreground',
          )}
          onMouseDown={(event) => {
            if (readOnly) return
            event.preventDefault()
            setOpen(true)
          }}
        >
          {tex.trim() === '' ? (
            <span className="inline-flex items-center gap-1.5 text-sm"><Radical className="size-4" aria-hidden />TeX</span>
          ) : (
            <span dangerouslySetInnerHTML={{ __html: html }} />
          )}
        </div>
        {open ? <EquationEditor element={props.element} tex={tex} inline={false} onClose={() => { setOpen(false) }} /> : null}
      </div>
      {props.children}
    </PlateElement>
  )
}

export function InlineEquationElement(props: PlateElementProps<TEquationElement>): ReactNode {
  const tex = props.element.texExpression ?? ''
  const [open, setOpen, selected] = useEquationEditing()
  const { exportMode } = useNoteDoc()
  const readOnly = useReadOnly() || exportMode
  const html = useMemo(() => mathHtml(tex, false), [tex])
  return (
    <PlateElement
      {...props}
      as="span"
      className="relative mx-0.5 inline-flex max-w-full items-baseline align-baseline"
    >
      <span
        contentEditable={false}
        className={cn(
          'inline-flex max-w-full cursor-pointer select-none items-baseline rounded-sm px-0.5 align-baseline',
          '[&_math]:align-baseline [&_.katex-error]:font-mono [&_.katex-error]:text-xs',
          !readOnly && 'hover:bg-primary/10',
          selected && !readOnly && 'bg-primary/10',
          tex.trim() === '' && 'text-muted-foreground',
        )}
        onMouseDown={(event) => {
          if (readOnly) return
          event.preventDefault()
          setOpen(true)
        }}
      >
        {tex.trim() === '' ? (
          <span className="inline-flex items-center gap-1 text-xs"><Radical className="size-3.5" aria-hidden />TeX</span>
        ) : (
          <span dangerouslySetInnerHTML={{ __html: html }} />
        )}
      </span>
      {open ? (
        <span contentEditable={false}>
          <EquationEditor element={props.element} tex={tex} inline onClose={() => { setOpen(false) }} />
        </span>
      ) : null}
      {props.children}
    </PlateElement>
  )
}

type ListProps = PlateElementProps & { lineBreakBadge?: ReactNode }

/** Ordered and todo lists need a real list wrapper. Bullets use Plate's list-item inject. */
export const BlockList: RenderNodeWrapper = (props) => {
  const styleType = props.element.listStyleType as string | undefined
  if (styleType === undefined || styleType === '') return
  if (!isOrderedList(props.element) && styleType !== 'todo') return
  return (childProps: ListProps) => <List {...childProps} />
}

function List(props: ListProps): ReactNode {
  const { listStart, listStyleType } = props.element as TListElement
  const isTodo = listStyleType === 'todo'
  const Tag = isOrderedList(props.element) ? 'ol' : 'ul'
  return (
    <Tag
      className={isTodo ? 'relative m-0 list-none p-0 ps-6' : 'relative m-0 list-outside py-0 ps-[1.5em]'}
      style={{ listStyleType: isTodo ? 'none' : listStyleType }}
      start={listStart}
    >
      {isTodo ? <TodoLi {...props} /> : <li className="ps-0">{props.children}</li>}
    </Tag>
  )
}

function TodoLi(props: ListProps): ReactNode {
  const state = useTodoListElementState({ element: props.element })
  const { checkboxProps } = useTodoListElement(state)
  const readOnly = useReadOnly()
  return (
    <li className={props.element.checked === true ? 'relative list-none text-muted-foreground line-through' : 'relative list-none'}>
      <div contentEditable={false} className="absolute top-1 -left-5 flex h-[1.5em] w-4 items-center justify-center">
        <input
          type="checkbox"
          className="size-3.5 accent-primary"
          checked={checkboxProps.checked}
          disabled={readOnly}
          onMouseDown={checkboxProps.onMouseDown}
          onChange={(event) => { checkboxProps.onCheckedChange(event.target.checked) }}
        />
      </div>
      {props.children}
    </li>
  )
}
