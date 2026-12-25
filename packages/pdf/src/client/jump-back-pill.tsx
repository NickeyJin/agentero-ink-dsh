import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Undo2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from './cn'
import type { JumpOrigin } from './jump-back-stack'
import { PDF_CHROME_CHIP } from './pdf-chrome-surface'

type PdfT = PropsLocale<'agentero.pdf'>['t']

export function PdfJumpBackPill({
  origin,
  onJumpBack,
  t,
}: {
  origin: JumpOrigin | null
  onJumpBack: () => void
  t: PdfT
}): ReactNode {
  if (origin === null) return null
  const label = t('jumpBackToPage').replace('{page}', String(origin.page))

  return (
    <div
      data-pdf-chrome
      data-jump-back-pill
      className={cn(
        'pointer-events-auto absolute top-11 left-3 z-20 rounded-lg p-0.5',
        PDF_CHROME_CHIP,
      )}
    >
      <button
        type="button"
        aria-label={label}
        onClick={onJumpBack}
        className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
      >
        <Undo2 className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="whitespace-nowrap">{label}</span>
      </button>
    </div>
  )
}
