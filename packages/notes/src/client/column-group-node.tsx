import { Columns2, Plus, X } from 'lucide-react'
import { KEYS, type TElement } from 'platejs'
import {
  PlateElement,
  toPlatePlugin,
  useEditorRef,
  useReadOnly,
  useSelected,
  type PlateElementProps,
} from 'platejs/react'
import type { CSSProperties, ReactNode } from 'react'
import { cn } from './cn'
import {
  BaseColumnGroupPlugin,
  BaseColumnPlugin,
  COLUMN_KEY,
  MAX_COLUMNS,
  normalizeColumns,
  type TColumnElement,
} from './columns'
import { useNoteDoc } from './note-doc-context'

export function ColumnGroupElement(props: PlateElementProps): ReactNode {
  const { t, exportMode } = useNoteDoc()
  const editor = useEditorRef()
  const readOnly = useReadOnly() || exportMode
  const selected = useSelected()
  const children = props.element.children as TElement[]
  const count = Math.max(1, children.length)

  const handleAddColumn = (): void => {
    if (count >= MAX_COLUMNS) return
    const path = editor.api.findPath(props.element)
    if (path === undefined) return
    const newCol: TColumnElement = {
      type: COLUMN_KEY,
      width: 'auto',
      children: [{ type: editor.getType(KEYS.p), children: [{ text: '' }] }],
    }
    editor.tf.insertNodes(newCol, { at: [...path, count] })
  }

  const handleUnwrap = (): void => {
    const path = editor.api.findPath(props.element)
    if (path === undefined) return
    editor.tf.withoutNormalizing(() => {
      for (let index = count - 1; index >= 0; index -= 1) {
        editor.tf.unwrapNodes({ at: [...path, index] })
      }
      editor.tf.unwrapNodes({ at: path })
    })
  }

  return (
    <PlateElement {...props} className="group/columns relative my-2.5">
      {!readOnly && selected ? (
        <div
          contentEditable={false}
          className="mb-1.5 flex items-center justify-end gap-1 text-xs"
        >
          <span className="mr-auto inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Columns2 className="size-3" aria-hidden />
            <span>{`${count}`}</span>
          </span>
          {count < 4 ? (
            <button
              type="button"
              className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
              onMouseDown={(event) => { event.preventDefault() }}
              onClick={handleAddColumn}
            >
              <Plus className="size-3" aria-hidden />
              <span>{t('addColumn')}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            onMouseDown={(event) => { event.preventDefault() }}
            onClick={handleUnwrap}
          >
            <X className="size-3" aria-hidden />
            <span>{t('unwrapColumns')}</span>
          </button>
        </div>
      ) : null}
      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` } as CSSProperties}
      >
        {props.children}
      </div>
    </PlateElement>
  )
}

export function ColumnElement(props: PlateElementProps): ReactNode {
  const { exportMode } = useNoteDoc()
  const readOnly = useReadOnly() || exportMode
  return (
    <PlateElement
      {...props}
      className={cn(
        'min-w-0 rounded-md',
        !readOnly && 'border border-dashed border-border/50 px-2.5 py-1.5 transition-colors focus-within:border-border',
      )}
    >
      {props.children}
    </PlateElement>
  )
}

export const ColumnGroupPlugin = toPlatePlugin(BaseColumnGroupPlugin, {
  node: { component: ColumnGroupElement },
}).overrideEditor(({ editor, tf: { normalizeNode } }) => ({
  transforms: {
    normalizeNode: normalizeColumns(editor, normalizeNode),
  },
}))

export const ColumnPlugin = toPlatePlugin(BaseColumnPlugin, {
  node: { component: ColumnElement },
})
