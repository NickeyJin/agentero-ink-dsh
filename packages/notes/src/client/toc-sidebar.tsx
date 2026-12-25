import { ListTree, X } from 'lucide-react'
import { useEditorRef, useEditorSelector } from 'platejs/react'
import type { ReactNode } from 'react'
import { cn } from './cn'
import { extractTocHeadings, type TocHeadingItem } from './editor-helpers'
import type { NotesT } from './note-doc-context'

export { extractTocHeadings, type TocHeadingItem }

function tocKey(items: readonly TocHeadingItem[]): string {
  return items.map(item => `${item.depth}:${item.path.join('.')}:${item.title}`).join('\n')
}

export function TocSidebar({
  t,
  onClose,
}: {
  t: NotesT
  onClose: () => void
}): ReactNode {
  const editor = useEditorRef()
  const headings = useEditorSelector(
    ed => extractTocHeadings(ed.children),
    [],
    { equalityFn: (a, b) => tocKey(a) === tocKey(b) },
  )
  const activeBlockIndex = useEditorSelector(
    ed => ed.selection?.anchor.path[0] ?? -1,
    [],
  )

  const minDepth = headings.reduce((acc, item) => Math.min(acc, item.depth), 6)

  const handleJump = (item: TocHeadingItem): void => {
    const entry = editor.api.node(item.path)
    if (entry !== undefined) {
      editor.api.toDOMNode(entry[0])?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      const start = editor.api.start(item.path)
      if (start !== undefined) {
        editor.tf.select(start)
        editor.tf.focus()
      }
    }
  }

  return (
    <aside
      aria-label={t('outline')}
      className="flex h-full w-48 shrink-0 flex-col border-s border-border bg-sidebar/30 text-xs"
    >
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border px-2.5">
        <span className="inline-flex items-center gap-1.5 font-medium text-muted-foreground">
          <ListTree className="size-3.5" aria-hidden />
          <span>{t('outline')}</span>
        </span>
        <button
          type="button"
          title={t('outline')}
          aria-label={t('outline')}
          className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={onClose}
        >
          <X className="size-3" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-1.5">
        {headings.length === 0 ? (
          <p className="px-2 py-2 text-muted-foreground text-xs">{t('outlineEmpty')}</p>
        ) : (
          headings.map((item, idx) => {
            const indent = Math.max(0, item.depth - minDepth) * 10
            const isActive = item.path[0] === activeBlockIndex
            return (
              <button
                key={`${item.path.join('.')}:${idx}`}
                type="button"
                title={item.title}
                style={{ paddingLeft: `${8 + indent}px` }}
                className={cn(
                  'flex min-h-6 w-full items-center rounded px-2 py-1 text-left transition-colors',
                  isActive
                    ? 'bg-accent font-medium text-accent-foreground'
                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                )}
                onMouseDown={(event) => { event.preventDefault() }}
                onClick={() => { handleJump(item) }}
              >
                <span className="truncate">{item.title}</span>
              </button>
            )
          })
        )}
      </div>
    </aside>
  )
}
