import DOMPurify from 'dompurify'
import {
  Check,
  Code2,
  Columns2,
  Copy,
  Eye,
  FileCode,
  Loader2,
  Maximize2,
  RotateCcw,
  Scan,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Portal } from 'radix-ui'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { cn } from './cn'
import { useNoteDoc } from './note-doc-context'

interface MermaidApi {
  initialize(config: Record<string, unknown>): void
  render(id: string, text: string): Promise<{ svg: string }>
}

declare global {
  interface Window {
    mermaid?: MermaidApi
  }
}

let mermaidLoaderPromise: Promise<MermaidApi> | null = null

/** Dynamically load `/agentero/api/mermaid.js` once per page via a singleton `<script>`. */
export function loadWindowMermaid(): Promise<MermaidApi> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Mermaid requires browser window'))
  if (window.mermaid !== undefined) return Promise.resolve(window.mermaid)
  if (mermaidLoaderPromise !== null) return mermaidLoaderPromise

  mermaidLoaderPromise = new Promise<MermaidApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-agentero-mermaid="1"]')
    const onReady = (): void => {
      if (window.mermaid !== undefined) resolve(window.mermaid)
      else {
        mermaidLoaderPromise = null
        reject(new Error('window.mermaid missing after script load'))
      }
    }
    const onError = (): void => {
      mermaidLoaderPromise = null
      existing?.remove()
      reject(new Error('Failed to load /agentero/api/mermaid.js'))
    }
    if (existing !== null) {
      existing.addEventListener('load', onReady, { once: true })
      existing.addEventListener('error', onError, { once: true })
      return
    }
    const script = document.createElement('script')
    script.src = '/agentero/api/mermaid.js'
    script.async = true
    script.dataset.agenteroMermaid = '1'
    script.addEventListener('load', onReady, { once: true })
    script.addEventListener('error', onError, { once: true })
    document.head.appendChild(script)
  })

  return mermaidLoaderPromise
}

/** Detect whether the surrounding surface uses a dark background. */
function detectDarkSurface(element: HTMLElement | null): boolean {
  if (typeof document === 'undefined') return false
  const root = document.documentElement
  if (root.classList.contains('dark') || root.dataset.theme === 'dark') return true
  if (root.classList.contains('light') || root.dataset.theme === 'light') return false
  const probe = element?.closest('.agentero-surface') ?? element ?? document.body
  if (probe !== null) {
    const bg = getComputedStyle(probe).backgroundColor
    const rgb = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(bg)
    if (rgb !== null) {
      const r = Number(rgb[1])
      const g = Number(rgb[2])
      const b = Number(rgb[3])
      const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
      if (luminance > 0 || bg !== 'rgba(0, 0, 0, 0)') return luminance < 128
    }
  }
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches
}

const svgCache = new Map<string, string>()
let renderQueue: Promise<void> = Promise.resolve()

function sanitizeMermaidSvg(rawSvg: string): string {
  return DOMPurify.sanitize(rawSvg, {
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    ADD_TAGS: ['foreignObject'],
    ADD_ATTR: ['xmlns', 'dominant-baseline', 'text-anchor', 'marker-end', 'marker-start'],
  })
}

async function compileMermaidSvg(id: string, source: string, dark: boolean): Promise<string> {
  const cacheKey = `${dark ? 'dark' : 'light'}\u0000${source}`
  const cached = svgCache.get(cacheKey)
  if (cached !== undefined) return cached

  const api = await loadWindowMermaid()
  let compiled = ''
  const job = renderQueue.then(async () => {
    api.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: dark ? 'dark' : 'default',
      fontFamily: 'inherit',
    })
    // Clean up any leftover temp element with the same id before rendering.
    document.getElementById(id)?.remove()
    const result = await api.render(id, source)
    compiled = sanitizeMermaidSvg(result.svg)
  })
  renderQueue = job.catch(() => {})
  await job

  if (compiled !== '') {
    svgCache.set(cacheKey, compiled)
    if (svgCache.size > 32) {
      const oldest = svgCache.keys().next().value
      if (oldest !== undefined) svgCache.delete(oldest)
    }
  }
  return compiled
}

export type MermaidViewMode = 'preview' | 'code' | 'split'

export function MermaidCodeBlock({
  source,
  codeChildren,
  readOnly,
}: {
  source: string
  codeChildren: ReactNode
  readOnly: boolean
}): ReactNode {
  const { t, exportMode } = useNoteDoc()
  const rootRef = useRef<HTMLDivElement>(null)
  const rawId = useId().replace(/[^A-Za-z0-9_-]/g, '')
  const [dark, setDark] = useState<boolean>(() => detectDarkSurface(null))
  const [viewMode, setViewMode] = useState<MermaidViewMode>('preview')
  const [svg, setSvg] = useState<string>('')
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [errorDetail, setErrorDetail] = useState<string>('')
  const [copiedKind, setCopiedKind] = useState<'source' | 'svg' | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const seqRef = useRef(0)

  useEffect(() => {
    const refreshTheme = (): void => {
      setDark(detectDarkSurface(rootRef.current))
    }
    refreshTheme()
    const observer = new MutationObserver(refreshTheme)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'style'],
    })
    const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
    media?.addEventListener?.('change', refreshTheme)
    return () => {
      observer.disconnect()
      media?.removeEventListener?.('change', refreshTheme)
    }
  }, [])

  useEffect(() => {
    const trimmed = source.trim()
    if (trimmed === '') {
      setSvg('')
      setStatus('error')
      setErrorDetail('')
      return
    }
    const current = seqRef.current + 1
    seqRef.current = current
    setStatus(prev => (svg !== '' ? prev : 'loading'))
    const delay = exportMode ? 0 : 160
    const timer = window.setTimeout(() => {
      void compileMermaidSvg(`agentero-mmd-${rawId}-${current}`, trimmed, dark)
        .then((rendered) => {
          if (seqRef.current !== current) return
          setSvg(rendered)
          setStatus('ready')
          setErrorDetail('')
        })
        .catch((error: unknown) => {
          if (seqRef.current !== current) return
          setStatus('error')
          setErrorDetail(error instanceof Error ? error.message : String(error))
        })
    }, delay)
    return () => { window.clearTimeout(timer) }
  }, [dark, exportMode, rawId, source])

  const copyText = useCallback(async (text: string, kind: 'source' | 'svg') => {
    if (text === '') return
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKind(kind)
      window.setTimeout(() => {
        setCopiedKind(prev => (prev === kind ? null : prev))
      }, 1600)
    } catch {
      // Clipboard blocked in non-secure contexts; ignore silently.
    }
  }, [])

  const effectiveMode: MermaidViewMode = exportMode ? 'preview' : viewMode
  const showCode = effectiveMode === 'code' || effectiveMode === 'split' || (status === 'error' && !exportMode)
  const showPreview = effectiveMode === 'preview' || effectiveMode === 'split'

  const previewPane = (
    <div
      contentEditable={false}
      data-mermaid-preview
      data-mermaid-status={status}
      className={cn(
        'flex min-h-28 min-w-0 items-center justify-center overflow-x-auto bg-background p-4',
        effectiveMode === 'split' && 'border-t border-border md:border-t-0 md:border-s',
      )}
    >
      {status === 'loading' && svg === '' ? (
        <div className="flex items-center gap-2 text-muted-foreground text-xs">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          <span>{t('mermaidDiagram')}</span>
        </div>
      ) : status === 'error' ? (
        <div className="w-full rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive text-xs">
          <p className="m-0 font-medium">{t('mermaidError')}</p>
          {errorDetail !== '' ? <p className="mt-1 mb-0 truncate font-mono text-[11px] opacity-80">{errorDetail}</p> : null}
        </div>
      ) : (
        <div
          className="mx-auto max-w-full [&_svg]:mx-auto [&_svg]:block [&_svg]:h-auto [&_svg]:max-w-full"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      )}
    </div>
  )

  return (
    <div
      ref={rootRef}
      className="my-2 overflow-hidden rounded-md border border-border bg-muted/25"
    >
      {!exportMode ? (
        <div
          contentEditable={false}
          className="flex flex-wrap items-center justify-between gap-1.5 border-b border-border bg-muted/40 px-2.5 py-1 text-xs"
        >
          <div className="flex items-center gap-1.5">
            <Workflow className="size-3.5 text-muted-foreground" aria-hidden />
            <span className="font-mono text-[11px] text-muted-foreground">mermaid</span>
            <div className="ms-1 inline-flex items-center rounded-md border border-border/80 bg-background p-0.5">
              <ModeTab
                active={effectiveMode === 'preview'}
                label={t('mermaidPreview')}
                icon={<Eye className="size-3" aria-hidden />}
                onClick={() => { setViewMode('preview') }}
              />
              {!readOnly ? (
                <>
                  <ModeTab
                    active={effectiveMode === 'code'}
                    label={t('mermaidCode')}
                    icon={<Code2 className="size-3" aria-hidden />}
                    onClick={() => { setViewMode('code') }}
                  />
                  <ModeTab
                    active={effectiveMode === 'split'}
                    label={t('mermaidSplit')}
                    icon={<Columns2 className="size-3" aria-hidden />}
                    onClick={() => { setViewMode('split') }}
                  />
                </>
              ) : (
                <ModeTab
                  active={effectiveMode === 'code'}
                  label={t('mermaidCode')}
                  icon={<Code2 className="size-3" aria-hidden />}
                  onClick={() => { setViewMode(prev => (prev === 'code' ? 'preview' : 'code')) }}
                />
              )}
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              title={t('mermaidCopySource')}
              aria-label={t('mermaidCopySource')}
              className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
              onMouseDown={(event) => { event.preventDefault() }}
              onClick={() => { void copyText(source, 'source') }}
            >
              {copiedKind === 'source' ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
              <span className="hidden sm:inline">{t('mermaidCopySource')}</span>
            </button>
            {svg !== '' ? (
              <>
                <button
                  type="button"
                  title={t('mermaidCopySvg')}
                  aria-label={t('mermaidCopySvg')}
                  className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                  onMouseDown={(event) => { event.preventDefault() }}
                  onClick={() => { void copyText(svg, 'svg') }}
                >
                  {copiedKind === 'svg' ? <Check className="size-3 text-emerald-600" /> : <FileCode className="size-3" />}
                  <span className="hidden sm:inline">SVG</span>
                </button>
                <button
                  type="button"
                  title={t('mermaidFullscreen')}
                  aria-label={t('mermaidFullscreen')}
                  className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                  onMouseDown={(event) => { event.preventDefault() }}
                  onClick={() => { setFullscreen(true) }}
                >
                  <Maximize2 className="size-3.5" />
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className={cn(effectiveMode === 'split' && 'grid grid-cols-1 md:grid-cols-2')}>
        <pre
          className={cn(
            'agentero-scroll-both agentero-scroll-x-only m-0 max-w-full overflow-x-auto bg-muted/30 p-3.5 font-mono text-sm leading-[normal] whitespace-pre [tab-size:2]',
            !showCode && 'sr-only h-0 overflow-hidden p-0',
          )}
        >
          <code className="block w-max min-w-full">{codeChildren}</code>
        </pre>
        {showPreview ? previewPane : null}
      </div>

      {fullscreen && svg !== '' ? (
        <MermaidFullscreenModal
          svg={svg}
          onClose={() => { setFullscreen(false) }}
        />
      ) : null}
    </div>
  )
}

function ModeTab({
  active,
  label,
  icon,
  onClick,
}: {
  active: boolean
  label: string
  icon: ReactNode
  onClick: () => void
}): ReactNode {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        'inline-flex h-5 items-center gap-1 rounded px-1.5 text-[11px] transition-colors',
        active
          ? 'bg-accent font-medium text-accent-foreground'
          : 'text-muted-foreground hover:text-foreground',
      )}
      onMouseDown={(event) => { event.preventDefault() }}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
    </button>
  )
}

function parseIntrinsicSize(svg: string): { width: number, height: number } {
  const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1]
  if (viewBox !== undefined) {
    const nums = viewBox.trim().split(/[\s,]+/).map(Number)
    const w = nums[2] ?? 0
    const h = nums[3] ?? 0
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: w, height: h }
    }
  }
  return { width: 800, height: 480 }
}

function MermaidFullscreenModal({
  svg,
  onClose,
}: {
  svg: string
  onClose: () => void
}): ReactNode {
  const { t } = useNoteDoc()
  const stageRef = useRef<HTMLDivElement>(null)
  const intrinsic = useMemo(() => parseIntrinsicSize(svg), [svg])
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const dragRef = useRef<{ startX: number, startY: number, x: number, y: number } | null>(null)

  const fit = useCallback(() => {
    const el = stageRef.current
    if (el === null) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const ratio = Math.min(2, (rect.width - 80) / intrinsic.width, (rect.height - 80) / intrinsic.height)
    setZoom(ratio > 0 ? ratio : 1)
    setPan({ x: 0, y: 0 })
  }, [intrinsic.height, intrinsic.width])

  useEffect(() => {
    fit()
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [fit, onClose])

  if (typeof document === 'undefined') return null

  return (
    <Portal.Root asChild>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('mermaidDiagram')}
        className="agentero-notes agentero-surface fixed inset-0 z-[200] flex flex-col bg-background/95 text-foreground backdrop-blur-sm"
      >
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-4">
        <div className="flex items-center gap-2 font-medium text-sm">
          <Workflow className="size-4 text-muted-foreground" aria-hidden />
          <span>{t('mermaidDiagram')}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title={t('mermaidZoomOut')}
            aria-label={t('mermaidZoomOut')}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => { setZoom(z => Math.max(0.25, z / 1.25)) }}
          >
            <ZoomOut className="size-4" />
          </button>
          <button
            type="button"
            title={t('mermaidResetZoom')}
            aria-label={t('mermaidResetZoom')}
            className="inline-flex h-7 min-w-12 items-center justify-center rounded-md px-1.5 font-mono text-xs tabular-nums hover:bg-muted"
            onClick={() => {
              setZoom(1)
              setPan({ x: 0, y: 0 })
            }}
          >
            {`${Math.round(zoom * 100)}%`}
          </button>
          <button
            type="button"
            title={t('mermaidZoomIn')}
            aria-label={t('mermaidZoomIn')}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => { setZoom(z => Math.min(5, z * 1.25)) }}
          >
            <ZoomIn className="size-4" />
          </button>
          <button
            type="button"
            title={t('mermaidFit')}
            aria-label={t('mermaidFit')}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={fit}
          >
            <Scan className="size-4" />
          </button>
          <button
            type="button"
            title={t('mermaidResetZoom')}
            aria-label={t('mermaidResetZoom')}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => {
              setZoom(1)
              setPan({ x: 0, y: 0 })
            }}
          >
            <RotateCcw className="size-3.5" />
          </button>
          <span className="mx-1 h-4 w-px bg-border" />
          <button
            type="button"
            title={t('mermaidExitFullscreen')}
            aria-label={t('mermaidExitFullscreen')}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={onClose}
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      <div
        ref={stageRef}
        className="relative flex min-h-0 flex-1 cursor-grab select-none items-center justify-center overflow-hidden active:cursor-grabbing"
        onWheel={(event) => {
          event.preventDefault()
          const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
          setZoom(z => Math.max(0.25, Math.min(5, z * factor)))
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          dragRef.current = { startX: event.clientX, startY: event.clientY, x: pan.x, y: pan.y }
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current
          if (drag === null) return
          setPan({
            x: drag.x + event.clientX - drag.startX,
            y: drag.y + event.clientY - drag.startY,
          })
        }}
        onPointerUp={() => { dragRef.current = null }}
        onPointerCancel={() => { dragRef.current = null }}
      >
        <div
          style={{
            width: `${intrinsic.width}px`,
            height: `${intrinsic.height}px`,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
          }}
          className="[&_svg]:block [&_svg]:h-full [&_svg]:w-full [&_svg]:max-w-none"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
      </div>
    </Portal.Root>
  )
}
