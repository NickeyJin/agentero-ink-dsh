import { Undo2, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Button } from './button'
import type { LibraryT } from './papers'
import { cn, controlReset } from './utils'

export interface UndoEntry {
  key: number
  label: string
  trashIds: string[]
  createdAt: number
  durationMs: number
}

const RING_RADIUS = 7
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

function CountdownRing({ createdAt, durationMs, onExpire }: { createdAt: number, durationMs: number, onExpire: () => void }) {
  const [remaining, setRemaining] = useState(() => Math.max(0, 1 - (Date.now() - createdAt) / durationMs))

  useEffect(() => {
    const tick = (): void => {
      const next = Math.max(0, 1 - (Date.now() - createdAt) / durationMs)
      setRemaining(next)
      if (next <= 0) onExpire()
    }
    tick()
    const timer = setInterval(tick, 100)
    return () => { clearInterval(timer) }
  }, [createdAt, durationMs, onExpire])

  return (
    <svg viewBox='0 0 18 18' className='size-4 shrink-0 -rotate-90' aria-hidden>
      <circle cx='9' cy='9' r={RING_RADIUS} fill='none' strokeWidth='2' className='stroke-border' />
      <circle
        cx='9'
        cy='9'
        r={RING_RADIUS}
        fill='none'
        strokeWidth='2'
        strokeLinecap='round'
        strokeDasharray={RING_CIRCUMFERENCE}
        strokeDashoffset={RING_CIRCUMFERENCE * (1 - remaining)}
        className='stroke-primary transition-[stroke-dashoffset] duration-100 ease-linear'
      />
    </svg>
  )
}

export function LibraryUndoBar({
  t,
  entry,
  busy,
  raised = false,
  onUndo,
  onDismiss,
}: {
  t: LibraryT
  entry: UndoEntry | null
  busy: boolean
  /** Shift upward when the batch selection bar is also visible. */
  raised?: boolean
  onUndo: (entry: UndoEntry) => void
  onDismiss: () => void
}): ReactNode {
  useEffect(() => {
    if (entry === null) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (busy) return
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
        const target = event.target
        if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select') !== null)) {
          return
        }
        event.preventDefault()
        onUndo(entry)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [busy, entry, onUndo])

  if (entry === null) return null

  return (
    <div
      data-library-undo-bar
      className={cn(
        'pointer-events-none absolute inset-x-0 z-20 flex justify-center px-3 transition-all duration-150',
        raised ? 'bottom-14' : 'bottom-3',
      )}
    >
      <div
        role='status'
        aria-live='polite'
        className='pointer-events-auto flex items-center gap-1.5 rounded-full border border-border bg-popover/95 py-1 pr-1 pl-3 text-popover-foreground shadow-lg backdrop-blur-xl'
      >
        <CountdownRing
          key={entry.key}
          createdAt={entry.createdAt}
          durationMs={entry.durationMs}
          onExpire={onDismiss}
        />
        <span className='max-w-56 truncate text-xs text-muted-foreground'>{entry.label}</span>
        <Button
          type='button'
          variant='ghost'
          size='sm'
          disabled={busy}
          className='h-6 gap-1 px-2 text-xs font-medium text-foreground'
          onClick={() => { onUndo(entry) }}
        >
          <Undo2 className='size-3.5' aria-hidden />
          {t('undoAction')}
        </Button>
        <button
          type='button'
          className={cn(controlReset, 'flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted/60 hover:text-foreground')}
          aria-label={t('undoDismiss')}
          title={t('undoDismiss')}
          onClick={onDismiss}
        >
          <X className='size-3.5' aria-hidden />
        </button>
      </div>
    </div>
  )
}
