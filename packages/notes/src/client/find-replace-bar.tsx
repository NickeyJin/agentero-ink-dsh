import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Replace,
  ReplaceAll,
  X,
} from 'lucide-react'
import { ElementApi, NodeApi, RangeApi, type TElement, type TRange } from 'platejs'
import { useEditorRef, useEditorSelector, type PlateEditor } from 'platejs/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { NotesT } from './note-doc-context'
import { noteFindPlugin } from './plate-kit'

export function findNoteMatches(editor: PlateEditor, search: string): TRange[] {
  const query = search.trim().toLowerCase()
  if (query === '') return []
  const matches: TRange[] = []
  for (const [node, path] of editor.api.nodes({
    at: [],
    match: candidate => ElementApi.isElement(candidate) && editor.api.isBlock(candidate),
  })) {
    const block = node as TElement
    if (block.children.some(child => ElementApi.isElement(child) && editor.api.isBlock(child))) continue
    const texts = [...NodeApi.texts(block)]
    if (texts.length === 0) continue
    const bounds: { path: number[], start: number, end: number }[] = []
    let pos = 0
    for (const [text, relative] of texts) {
      bounds.push({ path: [...path, ...relative], start: pos, end: pos + text.text.length })
      pos += text.text.length
    }
    const content = texts.map(([text]) => text.text).join('').toLowerCase()
    let index = content.indexOf(query)
    while (index !== -1) {
      const end = index + query.length
      const pointAt = (offset: number) => {
        const segment = bounds.find(item => offset <= item.end) ?? bounds[bounds.length - 1]
        return { offset: offset - (segment?.start ?? 0), path: segment?.path ?? path }
      }
      matches.push({ anchor: pointAt(index), focus: pointAt(end) })
      index = content.indexOf(query, end)
    }
  }
  return matches
}

function matchesKey(ranges: readonly TRange[]): string {
  return ranges
    .map(range => `${range.anchor.path.join('.')}:${range.anchor.offset}-${range.focus.offset}`)
    .join('|')
}

export function FindReplaceBar({
  focusTick,
  t,
  onClose,
}: {
  focusTick: number
  t: NotesT
  onClose: () => void
}): ReactNode {
  const editor = useEditorRef()
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [showReplace, setShowReplace] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const matches = useEditorSelector(
    ed => findNoteMatches(ed, query),
    [query],
    { equalityFn: (left, right) => matchesKey(left) === matchesKey(right) },
  )
  const current = matches.length === 0 ? -1 : Math.min(activeIndex, matches.length - 1)

  useEffect(() => {
    editor.setOption(noteFindPlugin, 'search', query.trim())
    editor.api.redecorate()
    return () => {
      editor.setOption(noteFindPlugin, 'search', '')
      editor.api.redecorate()
    }
  }, [editor, query])

  useEffect(() => {
    const selection = editor.selection
    if (selection !== null && RangeApi.isExpanded(selection)) {
      const selected = editor.api.string(selection).trim()
      if (selected !== '' && !selected.includes('\n')) setQuery(selected)
    }
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [editor, focusTick])

  const scrollToRange = (range: TRange): void => {
    try {
      const node = editor.api.node(range.anchor)?.[0]
      if (node !== undefined) {
        editor.api.toDOMNode(node)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
    } catch {
      // Ignore unmounted DOM target.
    }
  }

  const go = (target: number): void => {
    if (matches.length === 0) return
    const next = (target + matches.length) % matches.length
    const range = matches[next]
    if (range === undefined) return
    setActiveIndex(next)
    editor.tf.select(range)
    scrollToRange(range)
  }

  const replaceCurrent = (): void => {
    if (current < 0) return
    const range = matches[current]
    if (range === undefined) return
    if (replacement !== '') editor.tf.insertText(replacement, { at: range })
    else editor.tf.delete({ at: range })
    const nextMatches = findNoteMatches(editor, query)
    if (nextMatches.length === 0) return
    const nextIdx = current % nextMatches.length
    setActiveIndex(nextIdx)
    const nextRange = nextMatches[nextIdx]
    if (nextRange !== undefined) scrollToRange(nextRange)
  }

  const replaceAll = (): void => {
    if (matches.length === 0) return
    editor.tf.withoutNormalizing(() => {
      for (const range of [...matches].reverse()) {
        if (replacement !== '') editor.tf.insertText(replacement, { at: range })
        else editor.tf.delete({ at: range })
      }
    })
  }

  return (
    <div
      data-note-find-bar
      className="absolute top-2 right-3 z-30 flex max-w-[calc(100%-24px)] flex-col gap-1.5 rounded-lg border border-border bg-popover/95 p-1.5 text-popover-foreground shadow-lg backdrop-blur-sm"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          title={t('findToggleReplace')}
          aria-label={t('findToggleReplace')}
          aria-expanded={showReplace}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          onMouseDown={(event) => { event.preventDefault() }}
          onClick={() => { setShowReplace(v => !v) }}
        >
          {showReplace ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>

        <input
          ref={inputRef}
          data-note-find
          value={query}
          aria-label={t('find')}
          placeholder={t('find')}
          className="h-6 w-36 rounded border border-border bg-background px-2 text-foreground text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
          onChange={(event) => {
            setQuery(event.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              go(event.shiftKey ? current - 1 : current + 1)
            }
          }}
        />

        <span className="min-w-12 shrink-0 px-1 text-center text-[11px] text-muted-foreground tabular-nums">
          {query.trim() === ''
            ? '0/0'
            : matches.length === 0
              ? t('findNoResults')
              : `${current + 1}/${matches.length}`}
        </span>

        <button
          type="button"
          title={t('findPrevious')}
          aria-label={t('findPrevious')}
          disabled={matches.length === 0}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
          onMouseDown={(event) => { event.preventDefault() }}
          onClick={() => { go(current - 1) }}
        >
          <ChevronUp className="size-3.5" />
        </button>
        <button
          type="button"
          title={t('findNext')}
          aria-label={t('findNext')}
          disabled={matches.length === 0}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
          onMouseDown={(event) => { event.preventDefault() }}
          onClick={() => { go(current + 1) }}
        >
          <ChevronDown className="size-3.5" />
        </button>
        <button
          type="button"
          title={t('findClose')}
          aria-label={t('findClose')}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          onMouseDown={(event) => { event.preventDefault() }}
          onClick={onClose}
        >
          <X className="size-3.5" />
        </button>
      </div>

      {showReplace ? (
        <div className="flex items-center gap-1 ps-7">
          <input
            value={replacement}
            aria-label={t('replace')}
            placeholder={t('replace')}
            className="h-6 w-36 rounded border border-border bg-background px-2 text-foreground text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
            onChange={(event) => { setReplacement(event.target.value) }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                replaceCurrent()
              }
            }}
          />
          <button
            type="button"
            title={t('replaceOne')}
            aria-label={t('replaceOne')}
            disabled={current < 0}
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-muted-foreground text-xs hover:bg-muted hover:text-foreground disabled:opacity-40"
            onMouseDown={(event) => { event.preventDefault() }}
            onClick={replaceCurrent}
          >
            <Replace className="size-3.5" aria-hidden />
            <span>{t('replaceOne')}</span>
          </button>
          <button
            type="button"
            title={t('replaceAll')}
            aria-label={t('replaceAll')}
            disabled={matches.length === 0}
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-muted-foreground text-xs hover:bg-muted hover:text-foreground disabled:opacity-40"
            onMouseDown={(event) => { event.preventDefault() }}
            onClick={replaceAll}
          >
            <ReplaceAll className="size-3.5" aria-hidden />
            <span>{t('replaceAll')}</span>
          </button>
        </div>
      ) : null}
    </div>
  )
}
