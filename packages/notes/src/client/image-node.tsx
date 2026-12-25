import { ImageIcon, RotateCcw } from 'lucide-react'
import {
  PlateElement,
  toPlatePlugin,
  useEditorRef,
  useReadOnly,
  useSelected,
  type PlateElementProps,
} from 'platejs/react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { cn } from './cn'
import {
  BaseImagePlugin,
  formatImageAltAndWidth,
  isRemoteOrInlineImageUrl,
  parseImageAltAndWidth,
  readRawImageAlt,
  resolveNoteAssetCandidates,
  type TNoteImageElement,
} from './image'
import { useNoteDoc } from './note-doc-context'

export function ImageElement(props: PlateElementProps): ReactNode {
  const element = props.element as TNoteImageElement
  const url = element.url ?? ''
  const rawAlt = readRawImageAlt(element as unknown as Record<string, unknown>)
  const parsed = useMemo(() => parseImageAltAndWidth(rawAlt), [rawAlt])
  const widthPx = typeof element.width === 'number' && Number.isFinite(element.width) && element.width > 0
    ? element.width
    : parsed.widthPx

  const { notePath, loadAssetDataUrl, t, exportMode } = useNoteDoc()
  const editor = useEditorRef()
  const readOnly = useReadOnly() || exportMode
  const selected = useSelected()

  const [src, setSrc] = useState<string>(() => (isRemoteOrInlineImageUrl(url) ? url : ''))
  const [failed, setFailed] = useState(false)
  const [captionDraft, setCaptionDraft] = useState(parsed.caption)

  useEffect(() => {
    setCaptionDraft(parsed.caption)
  }, [parsed.caption])

  useEffect(() => {
    let cancelled = false
    if (url.trim() === '') {
      setSrc('')
      setFailed(false)
      return
    }
    if (isRemoteOrInlineImageUrl(url)) {
      setSrc(url)
      setFailed(false)
      return
    }
    const candidates = resolveNoteAssetCandidates(notePath, url)
    if (candidates.length === 0) {
      setSrc('')
      setFailed(true)
      return
    }
    setFailed(false)
    void (async () => {
      for (const candidate of candidates) {
        const dataUrl = await loadAssetDataUrl(candidate)
        if (cancelled) return
        if (dataUrl !== null) {
          setSrc(dataUrl)
          setFailed(false)
          return
        }
      }
      if (!cancelled) {
        setSrc('')
        setFailed(true)
      }
    })()
    return () => { cancelled = true }
  }, [loadAssetDataUrl, notePath, url])

  const updateImageMeta = (nextCaption: string, nextWidth: number | undefined): void => {
    const path = editor.api.findPath(props.element)
    if (path === undefined) return
    const formattedAlt = formatImageAltAndWidth(nextCaption, nextWidth)
    editor.tf.setNodes(
      {
        alt: formattedAlt,
        caption: [{ text: formattedAlt }],
        width: nextWidth,
      },
      { at: path },
    )
  }

  return (
    <PlateElement {...props} className="my-2.5 block">
      <figure contentEditable={false} className="m-0 flex flex-col items-start gap-1.5">
        {src !== '' ? (
          <img
            src={src}
            alt={parsed.caption}
            style={widthPx !== undefined ? { width: `${widthPx}px`, maxWidth: '100%' } : undefined}
            className={cn(
              'block h-auto max-w-full rounded-md border border-border/60 object-contain',
              selected && !readOnly && 'ring-2 ring-ring ring-offset-2 ring-offset-background',
            )}
            onError={() => { setFailed(true) }}
          />
        ) : failed ? (
          <div className="flex w-full items-center gap-2 rounded-md border border-dashed border-border bg-muted/20 px-3 py-4 text-muted-foreground text-xs">
            <ImageIcon className="size-4 shrink-0" aria-hidden />
            <span className="truncate font-mono">{url}</span>
          </div>
        ) : (
          <div className="h-24 w-full max-w-md animate-pulse rounded-md border border-dashed border-border/60 bg-muted/20" />
        )}

        {parsed.caption !== '' && (readOnly || !selected) ? (
          <figcaption className="text-muted-foreground text-xs leading-snug">
            {parsed.caption}
          </figcaption>
        ) : null}

        {selected && !readOnly ? (
          <div
            className="flex w-full max-w-md flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-xs"
            onMouseDown={(event) => { event.stopPropagation() }}
          >
            <input
              type="text"
              value={captionDraft}
              placeholder={t('imageCaptionPlaceholder')}
              aria-label={t('imageCaptionPlaceholder')}
              className="h-6 min-w-28 flex-1 rounded border border-border bg-background px-2 text-foreground text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
              onChange={(event) => { setCaptionDraft(event.target.value) }}
              onBlur={() => {
                if (captionDraft !== parsed.caption) updateImageMeta(captionDraft, widthPx)
              }}
              onKeyDown={(event) => {
                event.stopPropagation()
                if (event.key === 'Enter') {
                  event.preventDefault()
                  updateImageMeta(captionDraft, widthPx)
                }
              }}
            />
            <div className="flex items-center gap-1.5">
              <input
                type="range"
                min={160}
                max={800}
                step={20}
                aria-label={t('imageWidth')}
                value={widthPx ?? 640}
                className="h-4 w-20 accent-primary"
                onChange={(event) => {
                  updateImageMeta(captionDraft, Number(event.target.value))
                }}
              />
              <span className="w-11 text-right font-mono text-[11px] text-muted-foreground tabular-nums">
                {widthPx !== undefined ? `${widthPx}px` : 'auto'}
              </span>
              {widthPx !== undefined ? (
                <button
                  type="button"
                  title={t('imageResetWidth')}
                  aria-label={t('imageResetWidth')}
                  className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                  onClick={() => { updateImageMeta(captionDraft, undefined) }}
                >
                  <RotateCcw className="size-3" />
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </figure>
      {props.children}
    </PlateElement>
  )
}

export const ImagePlugin = toPlatePlugin(BaseImagePlugin, {
  node: { component: ImageElement },
})
