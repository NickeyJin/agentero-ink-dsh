import { FileUp } from 'lucide-react'
import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import { encodeBase64, isBibFileName, isPdfFileName, type LibraryT, type PdfImportFile } from './papers'
import { cn } from './utils'

export const INTERNAL_PAPER_DRAG_MIME = 'application/x-agentero-papers'

type LibraryPdfDropSurfaceProps = {
  t: LibraryT
  folderLabel: string
  disabled?: boolean
  onImportPdfs: (files: PdfImportFile[]) => Promise<void> | void
  onImportBibs: (texts: string[]) => Promise<void> | void
  className?: string
  children: ReactNode
}

function hasExternalFiles(event: DragEvent<HTMLElement>): boolean {
  const types = Array.from(event.dataTransfer?.types ?? [])
  if (types.includes(INTERNAL_PAPER_DRAG_MIME)) return false
  return types.includes('Files')
}

export async function readImportableFiles(fileList: Iterable<File>): Promise<{ pdfs: PdfImportFile[], bibs: string[] }> {
  const pdfs: PdfImportFile[] = []
  const bibs: string[] = []
  for (const file of fileList) {
    if (isPdfFileName(file.name, file.type)) {
      const buffer = await file.arrayBuffer()
      pdfs.push({ name: file.name, dataBase64: encodeBase64(new Uint8Array(buffer)) })
    } else if (isBibFileName(file.name)) {
      const content = await file.text()
      if (content.trim() !== '') bibs.push(content)
    }
  }
  return { pdfs, bibs }
}

/** OS file drag-and-drop wrapper for `.pdf` and `.bib` imports. */
export function LibraryPdfDropSurface({
  t,
  folderLabel,
  disabled = false,
  onImportPdfs,
  onImportBibs,
  className,
  children,
}: LibraryPdfDropSurfaceProps): ReactNode {
  const [dragOver, setDragOver] = useState(false)
  const depth = useRef(0)

  const reset = (): void => {
    depth.current = 0
    setDragOver(false)
  }

  return (
    <div
      data-library-drop-shell
      className={cn('relative flex min-h-0 min-w-0 flex-1 flex-col', className)}
      onDragEnter={(event) => {
        if (disabled || !hasExternalFiles(event)) return
        event.preventDefault()
        depth.current += 1
        setDragOver(true)
      }}
      onDragOver={(event) => {
        if (disabled || !hasExternalFiles(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        if (!dragOver) setDragOver(true)
      }}
      onDragLeave={(event) => {
        if (!hasExternalFiles(event) && depth.current === 0) return
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setDragOver(false)
      }}
      onDrop={(event) => {
        if (!hasExternalFiles(event)) return
        event.preventDefault()
        reset()
        if (disabled) return
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (files.length === 0) return
        void (async () => {
          for (const file of files) {
            const { pdfs, bibs } = await readImportableFiles([file])
            if (pdfs.length) await onImportPdfs(pdfs)
            if (bibs.length) await onImportBibs(bibs)
          }
        })()
      }}
    >
      {children}
      {dragOver ? (
        <div
          className='pointer-events-none absolute inset-0 z-30 flex items-center justify-center border-2 border-dashed border-primary/55 bg-primary/10 backdrop-blur-[1px]'
          aria-hidden
        >
          <div className='flex items-center gap-2 rounded-full border border-primary/30 bg-popover/95 px-3.5 py-1.5 text-xs font-medium text-primary shadow-lg'>
            <FileUp className='size-3.5 shrink-0' aria-hidden />
            <span>{t('dropFilesHint', { folder: folderLabel })}</span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
