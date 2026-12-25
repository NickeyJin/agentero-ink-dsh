import { GripVertical, Plus } from 'lucide-react'
import { KEYS, type TElement } from 'platejs'
import {
  createPlatePlugin,
  useEditorRef,
  useReadOnly,
  type PlateElementProps,
  type RenderNodeWrapper,
} from 'platejs/react'
import { useState, type DragEvent, type ReactNode } from 'react'
import { cn } from './cn'
import { computeBlockMoveIndex } from './editor-helpers'
import { useNoteDoc } from './note-doc-context'

export { computeBlockMoveIndex }

let activeDrag: { editorId: string, index: number } | null = null

function TopLevelBlockShell({
  element,
  children,
}: {
  element: TElement
  children: ReactNode
}): ReactNode {
  const editor = useEditorRef()
  const readOnly = useReadOnly()
  const { t, exportMode, embedDepth } = useNoteDoc()
  const [dropEdge, setDropEdge] = useState<'top' | 'bottom' | null>(null)

  if (readOnly || exportMode || embedDepth > 0) {
    return <>{children}</>
  }

  const resolveTopIndex = (): number | undefined => {
    const found = editor.api.findPath(element)
    return found !== undefined && found.length === 1 ? found[0] : undefined
  }

  const handleInsertBelow = (): void => {
    const idx = resolveTopIndex()
    if (idx === undefined) return
    const nextPath = [idx + 1]
    editor.tf.insertNodes(
      { type: editor.getType(KEYS.p), children: [{ text: '' }] },
      { at: nextPath },
    )
    const point = editor.api.start(nextPath)
    if (point !== undefined) {
      editor.tf.select(point)
      editor.tf.focus()
    }
  }

  const handleDragStart = (event: DragEvent<HTMLButtonElement>): void => {
    const idx = resolveTopIndex()
    if (idx === undefined) return
    activeDrag = { editorId: editor.id, index: idx }
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(idx))
  }

  const handleDragEnd = (): void => {
    activeDrag = null
    setDropEdge(null)
  }

  const handleDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (activeDrag === null || activeDrag.editorId !== editor.id) return
    const idx = resolveTopIndex()
    if (idx === undefined) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const rect = event.currentTarget.getBoundingClientRect()
    const nextEdge: 'top' | 'bottom' = event.clientY < rect.top + rect.height / 2 ? 'top' : 'bottom'
    if (dropEdge !== nextEdge) setDropEdge(nextEdge)
  }

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDropEdge(null)
    }
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    if (activeDrag === null || activeDrag.editorId !== editor.id) return
    event.preventDefault()
    event.stopPropagation()
    const fromIndex = activeDrag.index
    const targetIndex = resolveTopIndex()
    const rect = event.currentTarget.getBoundingClientRect()
    const edge: 'top' | 'bottom' = event.clientY < rect.top + rect.height / 2 ? 'top' : 'bottom'
    activeDrag = null
    setDropEdge(null)
    if (targetIndex === undefined) return
    const toIndex = computeBlockMoveIndex(fromIndex, targetIndex, edge)
    if (toIndex === null) return
    editor.tf.moveNodes({ at: [fromIndex], to: [toIndex] })
  }

  return (
    <div
      data-top-block
      className="group/block relative"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {dropEdge !== null ? (
        <div
          aria-hidden
          contentEditable={false}
          className={cn(
            'pointer-events-none absolute right-0 left-0 z-20 h-0.5 rounded-full bg-primary',
            dropEdge === 'top' ? '-top-0.5' : '-bottom-0.5',
          )}
        />
      ) : null}
      <div
        contentEditable={false}
        className="absolute top-1 -left-8 z-10 flex h-5 select-none items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/block:opacity-100"
      >
        <button
          type="button"
          tabIndex={-1}
          title={t('insertBlockBelow')}
          aria-label={t('insertBlockBelow')}
          className="inline-flex size-3.5 cursor-pointer items-center justify-center rounded text-muted-foreground/70 hover:bg-muted hover:text-foreground"
          onMouseDown={(event) => { event.preventDefault() }}
          onClick={handleInsertBelow}
        >
          <Plus className="size-3" aria-hidden />
        </button>
        <button
          type="button"
          tabIndex={-1}
          draggable
          title={t('dragBlock')}
          aria-label={t('dragBlock')}
          className="inline-flex size-3.5 cursor-grab items-center justify-center rounded text-muted-foreground/70 hover:bg-muted hover:text-foreground active:cursor-grabbing"
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onMouseDown={(event) => { event.stopPropagation() }}
        >
          <GripVertical className="size-3" aria-hidden />
        </button>
      </div>
      {children}
    </div>
  )
}

const BlockDraggableWrapper: RenderNodeWrapper = (props) => {
  if (props.path.length !== 1) return
  return (childProps: PlateElementProps) => (
    <TopLevelBlockShell element={props.element}>
      {childProps.children}
    </TopLevelBlockShell>
  )
}

export const BlockDndPlugin = createPlatePlugin({
  key: 'block_dnd',
  render: {
    aboveNodes: BlockDraggableWrapper,
  },
})
