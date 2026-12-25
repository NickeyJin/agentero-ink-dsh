import type { PdfDocumentObject, PdfEngine } from '@embedpdf/models'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { ChevronRight, ImageIcon, Loader2, MessageSquarePlus } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button } from '../button'
import { cn } from '../cn'
import { loadPdfEngine } from '../engine'
import { renderPdfRegionCrop, type CapturedRegionImage, type NormalizedRegion } from '../region-crop'

type PdfT = PropsLocale<'agentero.pdf'>['t']

export type FigureSidebarCategory = 'figure' | 'table' | 'formula'

export interface PdfFigureRegionItem {
  id: string
  category: FigureSidebarCategory
  pageIndex: number
  bbox: NormalizedRegion
  title?: string
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

function numOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function categorizeKind(rawKind: string): FigureSidebarCategory | undefined {
  const k = rawKind.trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (k === 'image' || k === 'figure' || k === 'fig' || k === 'chart' || k === 'picture') return 'figure'
  if (k === 'table' || k === 'table_body' || k === 'tabular') return 'table'
  if (k === 'formula' || k === 'equation' || k === 'interline_equation' || k === 'algorithm' || k === 'code') return 'formula'
  return undefined
}

function parseNormalizedBox(rawBox: unknown, pageW = 612, pageH = 792): NormalizedRegion | undefined {
  if (Array.isArray(rawBox) && rawBox.length >= 4) {
    const [x0, y0, x1, y1] = rawBox.map(numOf)
    if (x0 === undefined || y0 === undefined || x1 === undefined || y1 === undefined) return undefined
    const maxCoord = Math.max(x1, y1)
    const scaleX = maxCoord <= 1.5 ? 1 : maxCoord <= 1000 && pageW === 612 ? 1000 : pageW
    const scaleY = maxCoord <= 1.5 ? 1 : maxCoord <= 1000 && pageH === 792 ? 1000 : pageH
    const x = Math.max(0, Math.min(1, x0 / scaleX))
    const y = Math.max(0, Math.min(1, y0 / scaleY))
    const w = Math.max(0, Math.min(1 - x, (x1 - x0) / scaleX))
    const h = Math.max(0, Math.min(1 - y, (y1 - y0) / scaleY))
    return w > 0.01 && h > 0.01 ? { x, y, w, h } : undefined
  }
  const rec = recordOf(rawBox)
  if (!rec) return undefined
  const rx = numOf(rec.x ?? rec.left)
  const ry = numOf(rec.y ?? rec.top)
  const rw = numOf(rec.w ?? rec.width) ?? (numOf(rec.right) !== undefined && rx !== undefined ? numOf(rec.right)! - rx : undefined)
  const rh = numOf(rec.h ?? rec.height) ?? (numOf(rec.bottom) !== undefined && ry !== undefined ? numOf(rec.bottom)! - ry : undefined)
  if (rx === undefined || ry === undefined || rw === undefined || rh === undefined) return undefined
  if (rw <= 0 || rh <= 0) return undefined
  const isPt = rx > 1.5 || ry > 1.5 || rw > 1.5 || rh > 1.5
  const x = Math.max(0, Math.min(1, isPt ? rx / pageW : rx))
  const y = Math.max(0, Math.min(1, isPt ? ry / pageH : ry))
  const w = Math.max(0, Math.min(1 - x, isPt ? rw / pageW : rw))
  const h = Math.max(0, Math.min(1 - y, isPt ? rh / pageH : rh))
  return w > 0.01 && h > 0.01 ? { x, y, w, h } : undefined
}

/**
 * Parse figure/table/formula items from `GET /agentero/api/pdf/regions` or `layout.json`.
 */
export function parseFigureRegions(raw: unknown): PdfFigureRegionItem[] {
  const root = recordOf(raw)
  const data = recordOf(root?.data) ?? root
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.regions)
        ? data.regions
        : []

  const out: PdfFigureRegionItem[] = []
  list.forEach((entry, idx) => {
    const rec = recordOf(entry)
    if (!rec) return
    const kindStr = typeof rec.kind === 'string'
      ? rec.kind
      : typeof rec.type === 'string'
        ? rec.type
        : typeof rec.category === 'string'
          ? rec.category
          : ''
    const category = categorizeKind(kindStr)
    if (!category) return
    const pageIndex = numOf(rec.pageIndex) ?? (numOf(rec.page) !== undefined ? Math.max(0, numOf(rec.page)! - 1) : 0)
    const pageW = numOf(rec.pageWidth) ?? 612
    const pageH = numOf(rec.pageHeight) ?? 792
    const bbox = parseNormalizedBox(rec.bbox ?? rec.rect ?? rec.box, pageW, pageH)
    if (!bbox) return
    const title = typeof rec.title === 'string' && rec.title.trim() !== ''
      ? rec.title.trim()
      : typeof rec.caption === 'string' && rec.caption.trim() !== ''
        ? rec.caption.trim()
        : typeof rec.text === 'string' && /^(?:fig(?:ure)?|table|alg(?:orithm)?)\b/i.test(rec.text.trim())
          ? rec.text.trim()
          : undefined
    out.push({
      id: typeof rec.id === 'string' && rec.id !== '' ? rec.id : `fig-${pageIndex}-${idx}`,
      category,
      pageIndex,
      bbox,
      ...(title === undefined ? {} : { title }),
    })
  })

  return out.sort((a, b) => a.pageIndex - b.pageIndex || a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x)
}

const CAPTION_RE = /^\s*(?:(fig(?:ure)?|图)\s*[S]?\d+(?:[.:—–\s-]|$)|(table|tbl\.?|表)\s*[S]?\d+(?:[.:—–\s-]|$))/iu

/**
 * Fallback caption-driven figure/table detector directly from PDFium text runs
 * when no `layout.json` / `agentero paper regions` sidecar exists yet.
 */
async function detectFiguresFromPdfBytes(
  engine: PdfEngine,
  doc: PdfDocumentObject,
  signal: AbortSignal,
): Promise<PdfFigureRegionItem[]> {
  const detected: PdfFigureRegionItem[] = []
  for (let pageIndex = 0; pageIndex < doc.pages.length; pageIndex += 1) {
    signal.throwIfAborted()
    const page = doc.pages[pageIndex]
    if (!page || !(page.size.width > 0) || !(page.size.height > 0)) continue
    const { runs } = await engine.getPageTextRuns(doc, page).toPromise()
    signal.throwIfAborted()
    if (!runs || runs.length === 0) continue

    // Group runs into lines
    const sorted = [...runs]
      .filter(r => r.text.trim() !== '' && r.rect.size.width > 0 && r.rect.size.height > 0)
      .sort((a, b) => a.rect.origin.y - b.rect.origin.y || a.rect.origin.x - b.rect.origin.x)
    const lines: { x: number, y: number, w: number, h: number, text: string }[] = []
    for (const run of sorted) {
      const rx = run.rect.origin.x
      const ry = run.rect.origin.y
      const rw = run.rect.size.width
      const rh = run.rect.size.height
      const prev = lines[lines.length - 1]
      if (prev && Math.abs((ry + rh / 2) - (prev.y + prev.h / 2)) <= Math.max(4, prev.h * 0.5)) {
        const right = Math.max(prev.x + prev.w, rx + rw)
        prev.text += (rx - (prev.x + prev.w) > prev.h * 0.15 ? ' ' : '') + run.text
        prev.x = Math.min(prev.x, rx)
        prev.y = Math.min(prev.y, ry)
        prev.w = right - prev.x
        prev.h = Math.max(prev.h, rh)
      } else {
        lines.push({ x: rx, y: ry, w: rw, h: rh, text: run.text })
      }
    }

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!
      const text = line.text.replace(/\s+/g, ' ').trim()
      const match = CAPTION_RE.exec(text)
      if (!match) continue
      const isFigure = match[1] !== undefined
      const pw = page.size.width
      const ph = page.size.height
      // Figures usually sit above their caption; tables often sit below or above their caption.
      const x = Math.max(0.04, Math.min(0.1, line.x / pw - 0.02))
      const w = Math.min(0.92, Math.max(0.8, (line.w / pw) + 0.08))
      let y: number
      let h: number
      if (isFigure) {
        const bottomNorm = Math.min(0.96, (line.y + line.h * 2.2) / ph)
        y = Math.max(0.04, bottomNorm - 0.28)
        h = Math.max(0.12, bottomNorm - y)
      } else {
        y = Math.max(0.04, (line.y - 6) / ph)
        h = Math.min(0.32, 0.96 - y)
      }
      detected.push({
        id: `auto-${isFigure ? 'fig' : 'tbl'}-${pageIndex}-${i}`,
        category: isFigure ? 'figure' : 'table',
        pageIndex,
        bbox: { x, y, w, h },
        title: text.slice(0, 140),
      })
    }
  }
  return detected
}

function CollapsibleSection({
  title,
  count,
  children,
}: {
  title: string
  count: number
  children: ReactNode
}): ReactNode {
  const [open, setOpen] = useState(true)
  if (count === 0) return null
  return (
    <section className="flex flex-col gap-1.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
        className="flex w-full items-center justify-between rounded px-1 py-0.5 text-left text-xs font-medium text-muted-foreground hover:bg-muted/50 hover:text-foreground"
      >
        <span className="flex items-center gap-1">
          <ChevronRight className={cn('size-3 transition-transform', open && 'rotate-90')} aria-hidden />
          <span>{title}</span>
        </span>
        <span className="tabular-nums opacity-80">{count}</span>
      </button>
      {open ? <div className="flex flex-col gap-2">{children}</div> : null}
    </section>
  )
}

export function FiguresPanel({
  paperPath,
  bytes,
  loadRegions,
  loadLayout,
  onJumpToRegion,
  onAskRegion,
  t,
}: {
  paperPath: string
  bytes: ArrayBuffer | undefined
  loadRegions: (ref: string, signal?: AbortSignal) => Promise<unknown>
  loadLayout: (ref: string, signal?: AbortSignal) => Promise<unknown>
  onJumpToRegion: (page: number, bbox: NormalizedRegion) => void
  onAskRegion: (item: PdfFigureRegionItem, captured: CapturedRegionImage | undefined) => void
  t: PdfT
}): ReactNode {
  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState<PdfFigureRegionItem[]>([])
  const [thumbs, setThumbs] = useState<Record<string, CapturedRegionImage | null>>({})

  useEffect(() => {
    if (paperPath === '' || bytes === undefined) {
      setItems([])
      setLoading(false)
      return undefined
    }
    const controller = new AbortController()
    const { signal } = controller
    setLoading(true)
    setThumbs({})

    void (async () => {
      let parsed: PdfFigureRegionItem[] = []
      try {
        parsed = parseFigureRegions(await loadRegions(paperPath, signal))
      } catch {
        parsed = []
      }
      if (parsed.length === 0) {
        try {
          parsed = parseFigureRegions(await loadLayout(paperPath, signal))
        } catch {
          parsed = []
        }
      }

      const engine = await loadPdfEngine()
      signal.throwIfAborted()
      const doc = await engine.openDocumentBuffer({
        id: `figures-${crypto.randomUUID()}`,
        content: bytes.slice(0),
      }).toPromise()

      try {
        if (parsed.length === 0) {
          parsed = await detectFiguresFromPdfBytes(engine, doc, signal)
        }
        if (signal.aborted) return
        setItems(parsed)
        setLoading(false)

        // Render thumbnails with bounded concurrency = 2
        let cursor = 0
        const workers = Array.from({ length: Math.min(2, parsed.length) }, async () => {
          while (!signal.aborted) {
            const idx = cursor
            cursor += 1
            if (idx >= parsed.length) return
            const item = parsed[idx]
            if (!item) return
            try {
              const crop = await renderPdfRegionCrop({
                engine,
                document: doc,
                pageIndex: item.pageIndex,
                region: item.bbox,
                maxEdgePx: 720,
                preferredScale: 1.8,
              })
              if (!signal.aborted) {
                setThumbs(prev => ({ ...prev, [item.id]: crop }))
              }
            } catch {
              if (!signal.aborted) {
                setThumbs(prev => ({ ...prev, [item.id]: null }))
              }
            }
          }
        })
        await Promise.all(workers)
      } finally {
        await engine.closeDocument(doc).toPromise().catch(() => undefined)
      }
    })().catch(() => {
      if (!signal.aborted) setLoading(false)
    })

    return () => { controller.abort() }
  }, [paperPath, bytes, loadRegions, loadLayout])

  const figures = useMemo(() => items.filter(i => i.category === 'figure'), [items])
  const tables = useMemo(() => items.filter(i => i.category === 'table'), [items])
  const formulas = useMemo(() => items.filter(i => i.category === 'formula'), [items])

  if (loading) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-3 py-8 text-xs text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        <span>{t('figuresLoading')}</span>
      </div>
    )
  }

  if (items.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-3 py-8 text-center text-xs text-muted-foreground">
        <ImageIcon className="size-5 opacity-50" aria-hidden />
        <span>{t('figuresEmpty')}</span>
      </div>
    )
  }

  const renderCard = (item: PdfFigureRegionItem, index: number): ReactNode => {
    const page = item.pageIndex + 1
    const thumb = thumbs[item.id]
    const fallbackTitle = item.category === 'table'
      ? t('figuresTableItem').replace('{n}', String(index + 1))
      : item.category === 'formula'
        ? t('figuresFormulaItem').replace('{n}', String(index + 1))
        : t('figuresFigureItem').replace('{n}', String(index + 1))
    const label = item.title ?? fallbackTitle

    return (
      <div
        key={item.id}
        data-figure-card={item.id}
        className="group relative flex flex-col overflow-hidden rounded-md border border-border/80 bg-background transition-colors hover:border-primary/40 hover:bg-muted/20"
      >
        <button
          type="button"
          onClick={() => { onJumpToRegion(page, item.bbox) }}
          className="flex w-full flex-col text-left outline-none"
        >
          <div className={cn(
            'relative flex w-full items-center justify-center overflow-hidden bg-muted/30 p-1',
            item.category === 'formula' ? 'h-16' : 'aspect-[16/10]',
          )}>
            <span className="absolute top-1.5 right-1.5 z-10 rounded bg-background/85 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground backdrop-blur-sm">
              {t('commentPage').replace('{page}', String(page))}
            </span>
            {thumb ? (
              <img
                src={thumb.dataUrl}
                alt={label}
                className="max-h-full max-w-full object-contain"
                draggable={false}
              />
            ) : thumb === undefined ? (
              <Loader2 className="size-4 animate-spin text-muted-foreground/60" aria-hidden />
            ) : (
              <ImageIcon className="size-5 text-muted-foreground/50" aria-hidden />
            )}
          </div>
          <div className="px-2 py-1.5">
            <p className="m-0 line-clamp-2 text-xs font-medium text-foreground" title={label}>
              {label}
            </p>
          </div>
        </button>
        <div className="absolute bottom-1.5 right-1.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          <Button
            type="button"
            size="icon-xs"
            variant="secondary"
            aria-label={t('figuresAskRegion')}
            title={t('figuresAskRegion')}
            onClick={(e) => {
              e.stopPropagation()
              onAskRegion(item, thumb ?? undefined)
            }}
          >
            <MessageSquarePlus className="size-3" aria-hidden />
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="agentero-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-2">
      <CollapsibleSection title={t('figuresSectionFigures')} count={figures.length}>
        {figures.map(renderCard)}
      </CollapsibleSection>
      <CollapsibleSection title={t('figuresSectionTables')} count={tables.length}>
        {tables.map(renderCard)}
      </CollapsibleSection>
      <CollapsibleSection title={t('figuresSectionFormulas')} count={formulas.length}>
        {formulas.map(renderCard)}
      </CollapsibleSection>
    </div>
  )
}
