import fontkit from '@pdf-lib/fontkit'
import { toPng } from 'html-to-image'
import { Download, FileCode2, FileImage, FileText, Loader2, X } from 'lucide-react'
import {
  PDFDocument,
  PDFString,
  rgb,
  StandardFonts,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib'
import { Plate, PlateContent, usePlateEditor } from 'platejs/react'
import { Portal } from 'radix-ui'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { cn } from './cn'
import { editorClassName, editorTextStyle } from './editor-surface'
import {
  frontmatterInterior,
  joinNoteFrontmatter,
  parseFrontmatterProperties,
} from './frontmatter'
import { deserializeNoteMarkdown } from './markdown-kit'
import { noteStem } from './messages'
import { NoteDocContext, useNoteDoc } from './note-doc-context'
import { notePlugins } from './plate-kit'

export type NoteExportFormat = 'pdf' | 'png' | 'md'

interface ExportTextRun {
  text: string
  x: number
  y: number
  width: number
  height: number
  fontSize: number
}

interface ExportLinkRun {
  href: string
  x: number
  y: number
  width: number
  height: number
}

interface ExportTextLayer {
  surfaceWidth: number
  surfaceHeight: number
  runs: ExportTextRun[]
  links: ExportLinkRun[]
}

const A4_WIDTH_PT = 595.28
const A4_HEIGHT_PT = 841.89

function collectExportTextLayer(surface: HTMLElement): ExportTextLayer {
  const surfaceRect = surface.getBoundingClientRect()
  const surfaceWidth = Math.max(1, surface.scrollWidth || surfaceRect.width)
  const surfaceHeight = Math.max(1, surface.scrollHeight || surfaceRect.height)
  const runs: ExportTextRun[] = []
  const links: ExportLinkRun[] = []

  const walker = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT)
  let current = walker.nextNode()
  while (current !== null) {
    const textNode = current as Text
    current = walker.nextNode()
    const raw = textNode.nodeValue ?? ''
    if (raw.trim() === '') continue
    const parent = textNode.parentElement
    if (parent === null) continue
    const tag = parent.tagName.toLowerCase()
    if (tag === 'script' || tag === 'style' || tag === 'noscript') continue
    if (parent.closest('.sr-only') !== null) continue
    const style = getComputedStyle(parent)
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue

    const fontSize = Number.parseFloat(style.fontSize) || 14
    const range = document.createRange()
    range.selectNodeContents(textNode)
    const rect = range.getBoundingClientRect()
    if (rect.width < 0.5 || rect.height < 0.5) continue
    const x = rect.left - surfaceRect.left
    const y = rect.top - surfaceRect.top
    if (x + rect.width < 0 || y + rect.height < 0 || x > surfaceWidth || y > surfaceHeight) continue
    runs.push({
      text: raw,
      x,
      y,
      width: rect.width,
      height: rect.height,
      fontSize,
    })
  }

  for (const anchor of surface.querySelectorAll<HTMLElement>('a[href]')) {
    const href = (anchor.getAttribute('href') ?? '').trim()
    if (href === '' || href === '#' || href.startsWith('javascript:')) continue
    const rect = anchor.getBoundingClientRect()
    if (rect.width < 0.5 || rect.height < 0.5) continue
    links.push({
      href,
      x: rect.left - surfaceRect.left,
      y: rect.top - surfaceRect.top,
      width: rect.width,
      height: rect.height,
    })
  }

  return { surfaceWidth, surfaceHeight, runs, links }
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',')
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => { resolve(img) }
    img.onerror = () => { reject(new Error('Failed to decode exported PNG')) }
    img.src = src
  })
}

function sampleCornerRgb(img: HTMLImageElement): { r: number, g: number, b: number } {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const ctx = canvas.getContext('2d')
  if (ctx === null) return { r: 255, g: 255, b: 255 }
  ctx.drawImage(img, 0, 0, 1, 1, 0, 0, 1, 1)
  const px = ctx.getImageData(0, 0, 1, 1).data
  return { r: px[0] ?? 255, g: px[1] ?? 255, b: px[2] ?? 255 }
}

function sliceCanvasPng(
  img: HTMLImageElement,
  yPx: number,
  heightPx: number,
  bg: { r: number, g: number, b: number },
): Uint8Array {
  const width = Math.max(1, img.naturalWidth || img.width)
  const height = Math.max(1, Math.ceil(heightPx))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (ctx === null) throw new Error('Canvas 2D unavailable')
  ctx.fillStyle = `rgb(${bg.r},${bg.g},${bg.b})`
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(img, 0, yPx, width, height, 0, 0, width, height)
  return dataUrlToBytes(canvas.toDataURL('image/png'))
}

function addPdfLinkAnnotation(
  pdfDoc: PDFDocument,
  page: PDFPage,
  rect: { x: number, y: number, width: number, height: number },
  url: string,
): void {
  const annot = pdfDoc.context.register(
    pdfDoc.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [rect.x, rect.y, rect.x + rect.width, rect.y + rect.height],
      Border: [0, 0, 0],
      A: {
        Type: 'Action',
        S: 'URI',
        URI: PDFString.of(url),
      },
    }),
  )
  page.node.addAnnot(annot)
}

async function buildSearchableNotePdf({
  pngDataUrl,
  textLayer,
  fontBytes,
  watermark,
}: {
  pngDataUrl: string
  textLayer: ExportTextLayer
  fontBytes: Uint8Array | null
  watermark: boolean
}): Promise<Uint8Array> {
  const img = await loadHtmlImage(pngDataUrl)
  const imgW = Math.max(1, img.naturalWidth || img.width)
  const imgH = Math.max(1, img.naturalHeight || img.height)
  const bg = sampleCornerRgb(img)

  const surfaceW = Math.max(1, textLayer.surfaceWidth || imgW)
  const surfaceH = Math.max(1, textLayer.surfaceHeight || imgH)
  const cssToImgX = imgW / surfaceW
  const cssToImgY = imgH / surfaceH
  const imgPxToPt = A4_WIDTH_PT / imgW
  const pageHeightImgPx = A4_HEIGHT_PT / imgPxToPt

  const pdfDoc = await PDFDocument.create()
  pdfDoc.registerFontkit(fontkit)

  const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica)
  let textFont: PDFFont = helvetica
  if (fontBytes !== null && fontBytes.byteLength > 0) {
    try {
      textFont = await pdfDoc.embedFont(fontBytes, { subset: true })
    } catch {
      textFont = helvetica
    }
  }

  let yImg = 0
  let pageCount = 0
  while (yImg < imgH - 0.5 && pageCount < 300) {
    const sliceHImg = Math.min(pageHeightImgPx, imgH - yImg)
    const sliceBytes = sliceCanvasPng(img, yImg, sliceHImg, bg)
    const sliceHeightPt = sliceHImg * imgPxToPt
    const pageTopImg = yImg
    const pageBottomImg = yImg + sliceHImg

    const page = pdfDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT])
    page.drawRectangle({
      x: 0,
      y: 0,
      width: A4_WIDTH_PT,
      height: A4_HEIGHT_PT,
      color: rgb(bg.r / 255, bg.g / 255, bg.b / 255),
    })

    const embeddedPng = await pdfDoc.embedPng(sliceBytes)
    page.drawImage(embeddedPng, {
      x: 0,
      y: A4_HEIGHT_PT - sliceHeightPt,
      width: A4_WIDTH_PT,
      height: sliceHeightPt,
    })

    for (const run of textLayer.runs) {
      const cleaned = run.text.replace(/\s+/g, ' ')
      if (cleaned.trim() === '') continue
      const xImg = run.x * cssToImgX
      const yRunImg = run.y * cssToImgY
      const hImg = run.height * cssToImgY
      const fontImg = run.fontSize * cssToImgY
      const midY = yRunImg + hImg / 2
      if (midY < pageTopImg || midY >= pageBottomImg) continue

      const sizePt = Math.max(5, fontImg * imgPxToPt)
      const xPt = xImg * imgPxToPt
      const yFromTop = yRunImg + fontImg * 0.82 - pageTopImg
      const yPt = A4_HEIGHT_PT - yFromTop * imgPxToPt
      try {
        page.drawText(cleaned, {
          x: xPt,
          y: yPt,
          size: sizePt,
          font: textFont,
          color: rgb(0, 0, 0),
          opacity: 0,
        })
      } catch {
        // Fallback when font lacks specific Unicode glyphs.
      }
    }

    for (const link of textLayer.links) {
      if (!/^(?:https?:|mailto:)/i.test(link.href)) continue
      const xImg = link.x * cssToImgX
      const yLinkImg = link.y * cssToImgY
      const wImg = link.width * cssToImgX
      const hImg = link.height * cssToImgY
      const midY = yLinkImg + hImg / 2
      if (midY < pageTopImg || midY >= pageBottomImg) continue
      const xPt = xImg * imgPxToPt
      const wPt = Math.max(4, wImg * imgPxToPt)
      const hPt = Math.max(4, hImg * imgPxToPt)
      const yPt = A4_HEIGHT_PT - (yLinkImg - pageTopImg + hImg) * imgPxToPt
      addPdfLinkAnnotation(pdfDoc, page, { x: xPt, y: yPt, width: wPt, height: hPt }, link.href)
    }

    if (watermark) {
      const label = 'Agentero'
      const w = helvetica.widthOfTextAtSize(label, 8.5)
      page.drawText(label, {
        x: A4_WIDTH_PT - 26 - w,
        y: 18,
        size: 8.5,
        font: helvetica,
        color: rgb(0.45, 0.45, 0.5),
        opacity: 0.75,
      })
    }

    yImg += sliceHImg
    pageCount += 1
  }

  return pdfDoc.save()
}

async function waitForExportSurfaceReady(surface: HTMLElement): Promise<void> {
  const deadline = Date.now() + 3500
  while (Date.now() < deadline) {
    const pendingMermaid = surface.querySelector('[data-mermaid-status="loading"]') !== null
    const images = [...surface.querySelectorAll('img')]
    const pendingImg = images.some(img => !img.complete)
    if (!pendingMermaid && !pendingImg) break
    await new Promise(resolve => window.setTimeout(resolve, 70))
  }
  await new Promise<void>(resolve => window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => { resolve() })
  }))
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => { URL.revokeObjectURL(url) }, 5000)
}

export function MarkdownExportDialog({
  open,
  notePath,
  frontmatterRaw,
  bodyMarkdown,
  onClose,
}: {
  open: boolean
  notePath?: string
  frontmatterRaw: string
  bodyMarkdown: string
  onClose: () => void
}): ReactNode {
  const doc = useNoteDoc()
  const { t } = doc
  const [format, setFormat] = useState<NoteExportFormat>('pdf')
  const [expandEmbeds, setExpandEmbeds] = useState(true)
  const [includeFrontmatter, setIncludeFrontmatter] = useState(true)
  const [watermark, setWatermark] = useState(true)
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | undefined>(undefined)
  const surfaceRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setErrorMsg(undefined)
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [busy, onClose, open])

  const stem = useMemo(() => (notePath ? noteStem(notePath) || 'note' : 'note'), [notePath])

  if (!open || typeof document === 'undefined') return null

  const handleExport = async (): Promise<void> => {
    setErrorMsg(undefined)
    if (format === 'md') {
      const mdOut = includeFrontmatter
        ? joinNoteFrontmatter(frontmatterRaw, bodyMarkdown)
        : bodyMarkdown
      triggerDownload(new Blob([mdOut], { type: 'text/markdown;charset=utf-8' }), `${stem}.md`)
      onClose()
      return
    }

    const surface = surfaceRef.current
    if (surface === null) return
    setBusy(true)
    try {
      await waitForExportSurfaceReady(surface)
      const computedBg = getComputedStyle(surface).backgroundColor
      const backgroundColor = computedBg && computedBg !== 'rgba(0, 0, 0, 0)' ? computedBg : '#ffffff'
      const pngDataUrl = await toPng(surface, {
        pixelRatio: 2,
        cacheBust: true,
        backgroundColor,
      })

      if (format === 'png') {
        const pngBytes = dataUrlToBytes(pngDataUrl)
        triggerDownload(new Blob([pngBytes as BlobPart], { type: 'image/png' }), `${stem}.png`)
        onClose()
        return
      }

      const textLayer = collectExportTextLayer(surface)
      const fontBytes = await doc.loadCjkFont()
      const pdfBytes = await buildSearchableNotePdf({
        pngDataUrl,
        textLayer,
        fontBytes,
        watermark,
      })
      triggerDownload(new Blob([pdfBytes as BlobPart], { type: 'application/pdf' }), `${stem}.pdf`)
      onClose()
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('exportFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Portal.Root asChild>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('exportTitle')}
      className="agentero-notes agentero-surface fixed inset-0 z-[190] flex items-center justify-center bg-black/50 p-4 text-foreground"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <div className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="m-0 font-semibold text-base">{t('exportTitle')}</h2>
          <button
            type="button"
            disabled={busy}
            aria-label={t('cancel')}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
            onClick={onClose}
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex flex-col gap-2">
          <span className="font-medium text-muted-foreground text-xs">{t('exportFormat')}</span>
          <div className="grid grid-cols-1 gap-1.5">
            {([
              { id: 'pdf', icon: FileText, label: t('exportFormatPdf') },
              { id: 'png', icon: FileImage, label: t('exportFormatPng') },
              { id: 'md', icon: FileCode2, label: t('exportFormatMd') },
            ] as const).map((opt) => {
              const Icon = opt.icon
              const active = format === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={busy}
                  aria-pressed={active}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs transition-colors',
                    active
                      ? 'border-primary bg-primary/10 font-medium text-foreground'
                      : 'border-border bg-background/60 text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                  )}
                  onClick={() => { setFormat(opt.id) }}
                >
                  <Icon className={cn('size-4 shrink-0', active ? 'text-primary' : 'text-muted-foreground')} aria-hidden />
                  <span>{opt.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="flex flex-col gap-2 border-t border-border/70 pt-3 text-xs">
          {frontmatterRaw !== '' ? (
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={includeFrontmatter}
                disabled={busy}
                className="size-3.5 accent-primary"
                onChange={(event) => { setIncludeFrontmatter(event.target.checked) }}
              />
              <span>{t('exportIncludeFrontmatter')}</span>
            </label>
          ) : null}
          {format !== 'md' ? (
            <>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={expandEmbeds}
                  disabled={busy}
                  className="size-3.5 accent-primary"
                  onChange={(event) => { setExpandEmbeds(event.target.checked) }}
                />
                <span>{t('exportExpandEmbeds')}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={watermark}
                  disabled={busy}
                  className="size-3.5 accent-primary"
                  onChange={(event) => { setWatermark(event.target.checked) }}
                />
                <span>{t('exportWatermark')}</span>
              </label>
            </>
          ) : null}
        </div>

        {errorMsg !== undefined ? (
          <p className="m-0 rounded-md bg-destructive/10 px-3 py-2 text-destructive text-xs">{errorMsg}</p>
        ) : null}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            className="inline-flex h-8 items-center rounded-md border border-border bg-background px-3 text-xs hover:bg-muted disabled:opacity-50"
            onClick={onClose}
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            disabled={busy}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3.5 font-medium text-primary-foreground text-xs hover:opacity-90 disabled:opacity-50"
            onClick={() => { void handleExport() }}
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Download className="size-3.5" aria-hidden />}
            <span>{busy ? t('exporting') : t('exportConfirm')}</span>
          </button>
        </div>
      </div>

      {/* Dedicated clean A4 export surface rendered off-viewport when PNG/PDF is selected. */}
      {format !== 'md' ? (
        <div
          aria-hidden
          className="pointer-events-none fixed top-0 -left-[9999px] w-[794px] overflow-visible"
        >
          <div
            ref={surfaceRef}
            style={editorTextStyle}
            className="agentero-notes agentero-surface w-[794px] bg-background px-12 py-10 text-foreground"
          >
            <ExportNoteSurface
              frontmatterRaw={includeFrontmatter ? frontmatterRaw : ''}
              bodyMarkdown={bodyMarkdown}
              expandEmbeds={expandEmbeds}
              watermark={watermark && format === 'png'}
            />
          </div>
        </div>
      ) : null}
      </div>
    </Portal.Root>
  )
}

function ExportNoteSurface({
  frontmatterRaw,
  bodyMarkdown,
  expandEmbeds,
  watermark,
}: {
  frontmatterRaw: string
  bodyMarkdown: string
  expandEmbeds: boolean
  watermark: boolean
}): ReactNode {
  const parentDoc = useNoteDoc()
  const exportDoc = useMemo(
    () => ({
      ...parentDoc,
      exportMode: true,
      expandEmbeds,
    }),
    [expandEmbeds, parentDoc],
  )
  const interior = useMemo(() => frontmatterInterior(frontmatterRaw), [frontmatterRaw])
  const parsedProps = useMemo(() => parseFrontmatterProperties(interior), [interior])

  const exportEditor = usePlateEditor(
    {
      plugins: notePlugins,
      value: next => deserializeNoteMarkdown(next, bodyMarkdown),
    },
    [bodyMarkdown],
  )

  return (
    <NoteDocContext.Provider value={exportDoc}>
      {interior.trim() !== '' && parsedProps.ok && parsedProps.properties.length > 0 ? (
        <div className="mb-6 rounded-lg border border-border/70 bg-muted/20 px-4 py-3 text-xs">
          <div className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5">
            {parsedProps.properties.map(prop => (
              <div key={prop.key} className="contents">
                <span className="truncate font-mono text-muted-foreground">{prop.key}</span>
                <span className="text-foreground">
                  {prop.kind === 'list' ? prop.items.join(', ') : prop.value}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <Plate editor={exportEditor} readOnly>
        <PlateContent readOnly className={cn(editorClassName, 'p-0')} />
      </Plate>
      {watermark ? (
        <div className="mt-8 border-t border-border/50 pt-3 text-right text-[11px] text-muted-foreground">
          Agentero
        </div>
      ) : null}
    </NoteDocContext.Provider>
  )
}
