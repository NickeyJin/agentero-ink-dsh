import { useRef, type ReactNode } from 'react'
import { clampColumnWidth } from './papers'
import { cn, controlReset } from './utils'

export function LibraryColumnResizeHandle({
  label,
  onResize,
  onReset,
}: {
  label: string
  onResize: (widthRem: number, commit: boolean) => void
  onReset?: () => void
}): ReactNode {
  const drag = useRef<{
    pointer: number
    x: number
    width: number
    rem: number
    current: number
  } | null>(null)

  const measure = (el: HTMLElement): { rem: number, width: number } => {
    const rawRem = Number.parseFloat(getComputedStyle(el.ownerDocument.documentElement).fontSize)
    const rem = Number.isFinite(rawRem) && rawRem > 0 ? rawRem : 16
    const px = el.closest('th')?.getBoundingClientRect().width ?? 120
    return { rem, width: px / rem }
  }

  return (
    <button
      type='button'
      data-library-resize
      aria-label={label}
      title={label}
      className={cn(
        controlReset,
        'absolute inset-y-0 right-0 z-10 w-2 cursor-col-resize touch-none border-r border-border/45',
        'hover:border-primary hover:bg-primary/15 focus-visible:bg-primary/15 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
      )}
      onClick={(e) => { e.stopPropagation() }}
      onDoubleClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onReset?.()
      }}
      onDragStart={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        e.currentTarget.focus()
        const { width, rem } = measure(e.currentTarget)
        drag.current = {
          pointer: e.pointerId,
          x: e.clientX,
          width,
          rem,
          current: clampColumnWidth(width),
        }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const state = drag.current
        if (state === null || state.pointer !== e.pointerId) return
        state.current = clampColumnWidth(state.width + (e.clientX - state.x) / state.rem)
        onResize(state.current, false)
      }}
      onPointerUp={(e) => {
        const state = drag.current
        if (state === null || state.pointer !== e.pointerId) return
        state.current = clampColumnWidth(state.width + (e.clientX - state.x) / state.rem)
        drag.current = null
        e.currentTarget.releasePointerCapture(e.pointerId)
        onResize(state.current, true)
      }}
      onLostPointerCapture={() => {
        if (drag.current !== null) {
          const last = drag.current.current
          drag.current = null
          onResize(last, true)
        }
      }}
      onPointerCancel={() => {
        drag.current = null
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          e.stopPropagation()
          const { width } = measure(e.currentTarget)
          onResize(clampColumnWidth(width + (e.key === 'ArrowRight' ? 1 : -1)), true)
        }
      }}
    />
  )
}
