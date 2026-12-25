/**
 * Reading marks under `<vault>/papers/<paper>/marks`, without the Agentero CLI.
 *
 * The on-disk contract is shared with the desktop reader and `agentero mark`:
 * highlights live in `annotations.json` as the EmbedPDF transfer blob, and
 * per-id marks (ask / translate / visual / region) live in `marks/<id>.json`
 * (with optional cropped region PNGs stored at `marks/<id>.png` or `marks/assets/<id>.png`).
 */

import { randomBytes, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { locateVaultPath, within } from './notes-files.js'
import { pickMainPdfFilename } from './pdf-file.js'

const ANNOTATIONS_FILE = 'annotations.json'
/** `PdfAnnotationSubtype.HIGHLIGHT` from `@embedpdf/models`. */
const HIGHLIGHT_SUBTYPE = 9
/** `HIGHLIGHT_OPACITY` from the desktop palette. */
const HIGHLIGHT_OPACITY = 0.4
/** Desktop highlight palette. Drifting breaks the picker round-trip. */
export const PALETTE: Record<string, string> = {
  yellow: '#fcd34d',
  green: '#86efac',
  blue: '#7dd3fc',
  pink: '#f9a8d4',
  purple: '#d8b4fe',
}
/** Same alphabet as `annotations::new_mark_id`. */
const MARK_ID_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz-'

export const MAIN_PDF_KEY = 'main'

const INVALID_PATH = 'invalid path'
const NOT_FOUND = 'not found'
const MAX_PNG_BASE64_CHARS = 18_000_000
const MAX_PNG_BYTES = 13_500_000

/** Page rectangle. `pt` marks use page points, `norm` marks use 0–1. */
export interface MarkRect {
  x: number
  y: number
  w: number
  h: number
}

export interface MarkItem {
  id: string
  kind: string
  /** 1-based page number. */
  page: number
  space: 'pt' | 'norm'
  rects: MarkRect[]
  note: string
  /** Quoted source text when present. */
  quote?: string
  /** Highlight palette key when the store has one. */
  color?: string
  /** Vault-relative PNG for visual region marks. */
  asset?: string
  /** Paper-relative PDF key when created on a non-main PDF (e.g. `translations/translated.pdf`). */
  sourcePdfKey?: string
  createdAt?: string
}

export type MarksReadResult =
  | { ok: true, paperPath: string, sourcePdfKey: string, marks: MarkItem[] }
  | { ok: false, status: 400 | 404, error: string }

export type MarkKind = 'highlight' | 'ask' | 'translate' | 'visual' | 'region'

export interface MarkWrite {
  ref: string
  kind: MarkKind
  quote: string
  page: number
  /** Page-point rectangles from the browser selection. */
  rects: MarkRect[]
  /** Page size at scale 1, used to normalize per-id mark anchors. */
  pageSize: { width: number, height: number }
  color?: string
  comment?: string
  question?: string
  /** Completed model translation, persisted in the desktop-compatible mark. */
  result?: string
  /** Visual region crops (Wave-2): base64 PNG (with or without `data:image/png;base64,`), saved to `marks/<id>.png`. */
  imageBase64?: string
  /** Legacy visual region crops: bare base64 PNG, stored under `marks/assets/<id>.png`. */
  asset?: { mediaType: string, data: string }
  /** Optional explicit source-PDF key (`'main'` or paper-relative PDF path). */
  sourcePdfKey?: string
}

export interface MarkPatchInput {
  ref: string
  id: string
  comment?: string
  color?: string
}

export type MarksWriteResult =
  | { ok: true, ids: string[], path: string, asset?: string }
  | { ok: false, status: 400 | 404, error: string }

function ioCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

function numberOr(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function textOr(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function normalizeSourcePdfKey(raw: string | undefined): string {
  const cleaned = (raw ?? '').trim().replaceAll('\\', '/').replace(/^\/+/, '')
  return cleaned === '' ? MAIN_PDF_KEY : cleaned
}

export function sourcePdfKeyOf(mark: { sourcePdfKey?: string }): string {
  return normalizeSourcePdfKey(mark.sourcePdfKey)
}

function rectOf(value: unknown): MarkRect | undefined {
  const record = recordOf(value)
  if (record === undefined) return undefined
  const origin = recordOf(record.origin)
  const size = recordOf(record.size)
  if (origin !== undefined && size !== undefined) {
    const x = numberOr(origin.x)
    const y = numberOr(origin.y)
    const w = numberOr(size.width)
    const h = numberOr(size.height)
    if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined
    return w > 0 && h > 0 ? { x, y, w, h } : undefined
  }
  const x = numberOr(record.x)
  const y = numberOr(record.y)
  const w = numberOr(record.w)
  const h = numberOr(record.h)
  if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined
  return w > 0 && h > 0 ? { x, y, w, h } : undefined
}

export interface PaperDir {
  /** Vault-relative paper directory, `/` separated. */
  relative: string
  /** Resolved directory on disk. */
  real: string
  /** Inferred `sourcePdfKey` when `ref` named a specific PDF inside the paper folder. */
  inferredSourcePdfKey: string
}

async function looksLikePaperFolder(dir: string): Promise<boolean> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries.some((entry) =>
      (entry.isDirectory() && (entry.name === 'marks' || entry.name === 'source' || entry.name === 'translations'))
      || (entry.isFile() && (entry.name === 'NOTES.md' || entry.name === 'PAPER.md' || entry.name.toLowerCase().endsWith('.pdf'))))
  } catch {
    return false
  }
}

async function inferSourcePdfFromFile(paperReal: string, paperRel: string, pdfReal: string): Promise<string> {
  const relToPaper = path.relative(paperReal, pdfReal).split(path.sep).join('/')
  if (relToPaper === '' || relToPaper.startsWith('..')) return MAIN_PDF_KEY
  if (relToPaper.includes('/')) return relToPaper
  const entries = await readdir(paperReal, { withFileTypes: true }).catch(() => [])
  const pdfNames = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.pdf'))
    .map((entry) => entry.name)
  const mainName = pickMainPdfFilename(path.posix.basename(paperRel), pdfNames)
  return mainName === undefined || relToPaper === mainName ? MAIN_PDF_KEY : relToPaper
}

/**
 * Resolve the paper directory behind a `papers/...` directory, a bare paper slug,
 * a PDF inside it (including `translations/*.pdf` or `attachments/*.pdf`), or any `.md` note
 * inside the paper folder (`f26d92bdc`).
 */
export async function paperDir(vault: string, ref: string): Promise<
  | { ok: true, dir: PaperDir }
  | { ok: false, status: 400 | 404, error: string }
> {
  let located = await locateVaultPath(vault, ref)
  if (located.ok && !located.location.relative.startsWith('papers') && !located.location.relative.includes('/')) {
    const underPapers = await locateVaultPath(vault, `papers/${located.location.relative}`)
    if (underPapers.ok) {
      try {
        await lstat(underPapers.location.lexical)
        located = underPapers
      } catch {
        // Keep original location so standard 400/404 behavior applies.
      }
    }
  }
  if (!located.ok) return located
  const { root, lexical } = located.location
  let real: string
  try {
    real = await realpath(lexical)
  } catch (error) {
    const code = ioCode(error)
    if (code === 'ENOENT') return { ok: false, status: 404, error: NOT_FOUND }
    if (code === 'ELOOP' || code === 'ENOTDIR') return { ok: false, status: 400, error: INVALID_PATH }
    throw error
  }
  if (!within(root, real, false)) return { ok: false, status: 400, error: INVALID_PATH }
  const stat = await lstat(real)
  const initialDir = stat.isDirectory() ? real : stat.isFile() ? path.dirname(real) : undefined
  if (initialDir === undefined || !within(root, initialDir, false)) {
    return { ok: false, status: 400, error: INVALID_PATH }
  }
  const initialRel = path.relative(root, initialDir).split(path.sep).join('/')
  if (initialRel !== 'papers' && !initialRel.startsWith('papers/')) {
    return { ok: false, status: 400, error: INVALID_PATH }
  }

  const papersRoot = path.join(root, 'papers')
  let chosenDir = initialDir
  let probe = initialDir
  const knownInnerSubdirs = new Set(['translations', 'attachments', 'marks', 'source', 'assets', 'images'])
  while (within(papersRoot, probe, false)) {
    const base = path.basename(probe)
    if (!knownInnerSubdirs.has(base) && await looksLikePaperFolder(probe)) {
      chosenDir = probe
      break
    }
    const parent = path.dirname(probe)
    if (!within(papersRoot, parent, false)) {
      if (knownInnerSubdirs.has(base)) chosenDir = probe
      break
    }
    if (knownInnerSubdirs.has(base)) {
      chosenDir = parent
    }
    probe = parent
  }

  const relative = path.relative(root, chosenDir).split(path.sep).join('/')
  if (relative !== 'papers' && !relative.startsWith('papers/')) {
    return { ok: false, status: 400, error: INVALID_PATH }
  }

  const inferredSourcePdfKey = stat.isFile() && real.toLowerCase().endsWith('.pdf')
    ? await inferSourcePdfFromFile(chosenDir, relative, real)
    : MAIN_PDF_KEY

  return { ok: true, dir: { relative, real: chosenDir, inferredSourcePdfKey } }
}

async function readAnnotations(dir: string): Promise<unknown[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path.join(dir, ANNOTATIONS_FILE), 'utf8'))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function fromAnnotation(value: unknown): MarkItem | undefined {
  const record = recordOf(value)
  if (record === undefined) return undefined
  const annotation = recordOf(record.annotation) ?? record
  const id = textOr(annotation.id)
  const pageIndex = numberOr(annotation.pageIndex)
  if (id === '' || pageIndex === undefined || pageIndex < 0) return undefined
  const rects: MarkRect[] = []
  const segments = Array.isArray(annotation.segmentRects) ? annotation.segmentRects : []
  for (const segment of segments) {
    const rect = rectOf(segment)
    if (rect !== undefined) rects.push(rect)
  }
  if (rects.length === 0) {
    const single = rectOf(annotation.rect)
    if (single === undefined) return undefined
    rects.push(single)
  }
  const custom = recordOf(annotation.custom)
  const palette = textOr(custom?.paletteKey)
  const quote = textOr(custom?.quote)
  const sourceKey = normalizeSourcePdfKey(textOr(custom?.sourcePdfKey))
  const created = textOr(annotation.created)
  return {
    id,
    kind: 'highlight',
    page: pageIndex + 1,
    space: 'pt',
    rects,
    note: textOr(annotation.contents),
    ...(quote !== '' ? { quote } : {}),
    ...(palette !== '' && palette in PALETTE ? { color: palette } : {}),
    ...(sourceKey !== MAIN_PDF_KEY ? { sourcePdfKey: sourceKey } : {}),
    ...(created !== '' ? { createdAt: created } : {}),
  }
}

function firstMessageText(messages: unknown): string {
  if (!Array.isArray(messages)) return ''
  for (const item of messages) {
    const rec = recordOf(item)
    const content = textOr(rec?.content)
    if (content !== '') return content
  }
  return ''
}

function fromMarkFile(name: string, value: unknown): MarkItem | undefined {
  const record = recordOf(value)
  if (record === undefined) return undefined
  const anchor = recordOf(record.anchor)
  const kind = textOr(record.kind)
  if (kind === '') return undefined
  const page = numberOr(record.page) ?? numberOr(anchor?.page)
  if (page === undefined || page < 1) return undefined
  let raw: unknown[] = []
  if (Array.isArray(record.rects)) raw = record.rects
  else if (anchor !== undefined && Array.isArray(anchor.rects)) raw = anchor.rects
  const rects: MarkRect[] = []
  for (const item of raw) {
    const rect = rectOf(item)
    if (rect !== undefined) rects.push(rect)
  }
  const sourceKey = normalizeSourcePdfKey(textOr(record.sourcePdfKey))
  const quote = textOr(record.quote) || textOr(anchor?.quote)
  const note = textOr(record.comment) || textOr(record.result) || textOr(record.question) || firstMessageText(record.messages)
  const color = textOr(record.color)
  const createdAt = textOr(record.createdAt)
  return {
    id: textOr(record.id) || name.replace(/\.json$/, ''),
    kind,
    page,
    space: 'norm',
    rects,
    note,
    ...(quote !== '' ? { quote } : {}),
    ...(color !== '' ? { color } : {}),
    ...(textOr(record.asset) === '' ? {} : { asset: textOr(record.asset) }),
    ...(sourceKey !== MAIN_PDF_KEY ? { sourcePdfKey: sourceKey } : {}),
    ...(createdAt !== '' ? { createdAt } : {}),
  }
}

/**
 * Every mark for one paper PDF: `annotations.json` highlights first, then per-id
 * files in filename order, deduped by id and scoped by `sourcePdfKey` (`5edd2f502`).
 * Pass `sourcePdf = '*'` to list marks across all PDFs in the paper folder.
 */
export async function readMarks(vault: string, ref: string, sourcePdf?: string): Promise<MarksReadResult> {
  const paper = await paperDir(vault, ref)
  if (!paper.ok) return paper
  const targetSourceKey = sourcePdf !== undefined && sourcePdf.trim() !== ''
    ? (sourcePdf.trim() === '*' ? '*' : normalizeSourcePdfKey(sourcePdf))
    : paper.dir.inferredSourcePdfKey
  const dir = path.join(paper.dir.real, 'marks')
  const marks: MarkItem[] = []
  const seen = new Set<string>()
  const push = (mark: MarkItem | undefined): void => {
    if (mark === undefined || seen.has(mark.id)) return
    if (targetSourceKey !== '*' && sourcePdfKeyOf(mark) !== targetSourceKey) return
    seen.add(mark.id)
    marks.push(mark)
  }

  for (const item of await readAnnotations(dir)) push(fromAnnotation(item))

  let names: string[] = []
  try {
    names = (await readdir(dir))
      .filter(name => name.endsWith('.json') && name !== ANNOTATIONS_FILE)
      .sort((left, right) => left.localeCompare(right))
  } catch {
    names = []
  }
  for (const name of names) {
    try {
      const mark = fromMarkFile(name, JSON.parse(await readFile(path.join(dir, name), 'utf8')))
      if (mark?.asset !== undefined && !mark.asset.startsWith('papers/') && !mark.asset.startsWith('/')) {
        mark.asset = `${paper.dir.relative}/${mark.asset}`
      }
      push(mark)
    } catch {
      // A half-written or hand-edited mark must not hide the others.
    }
  }
  return {
    ok: true,
    paperPath: paper.dir.relative,
    sourcePdfKey: targetSourceKey === '*' ? MAIN_PDF_KEY : targetSourceKey,
    marks,
  }
}

function nowIso(): string {
  return new Date().toISOString()
}

function newMarkId(): string {
  let out = ''
  for (const byte of randomBytes(10)) out += MARK_ID_ALPHABET[byte % 64]
  return out
}

function unionRect(rects: readonly MarkRect[]): MarkRect {
  let left = Number.POSITIVE_INFINITY
  let top = Number.POSITIVE_INFINITY
  let right = Number.NEGATIVE_INFINITY
  let bottom = Number.NEGATIVE_INFINITY
  for (const rect of rects) {
    left = Math.min(left, rect.x)
    top = Math.min(top, rect.y)
    right = Math.max(right, rect.x + rect.w)
    bottom = Math.max(bottom, rect.y + rect.h)
  }
  return { x: left, y: top, w: right - left, h: bottom - top }
}

function pagePointRect(rect: MarkRect): { origin: { x: number, y: number }, size: { width: number, height: number } } {
  return {
    origin: { x: rect.x, y: rect.y },
    size: { width: rect.w, height: rect.h },
  }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

const HIGHLIGHT_OVERLAP = 0.6

function rectArea(rect: MarkRect): number {
  return rect.w * rect.h
}

function intersectionArea(left: MarkRect, right: MarkRect): number {
  const width = Math.min(left.x + left.w, right.x + right.w) - Math.max(left.x, right.x)
  const height = Math.min(left.y + left.h, right.y + right.h) - Math.max(left.y, right.y)
  if (width <= 0 || height <= 0) return 0
  return width * height
}

function overlapRatio(left: readonly MarkRect[], right: readonly MarkRect[]): number {
  const leftArea = left.reduce((sum, rect) => sum + rectArea(rect), 0)
  const rightArea = right.reduce((sum, rect) => sum + rectArea(rect), 0)
  const smaller = Math.min(leftArea, rightArea)
  if (!(smaller > 0)) return 0
  let shared = 0
  for (const a of left) {
    for (const b of right) shared += intersectionArea(a, b)
  }
  return shared / smaller
}

function annotationRecord(item: unknown): Record<string, unknown> | undefined {
  const record = recordOf(item)
  if (record === undefined) return undefined
  return recordOf(record.annotation) ?? record
}

function annotationRects(annotation: Record<string, unknown>): MarkRect[] {
  const rects: MarkRect[] = []
  const segments = Array.isArray(annotation.segmentRects) ? annotation.segmentRects : []
  for (const segment of segments) {
    const rect = rectOf(segment)
    if (rect !== undefined) rects.push(rect)
  }
  if (rects.length === 0) {
    const single = rectOf(annotation.rect)
    if (single !== undefined) rects.push(single)
  }
  return rects
}

interface HighlightMatch {
  index: number
  annotation: Record<string, unknown>
}

function matchingHighlight(
  items: readonly unknown[],
  page: number,
  rects: readonly MarkRect[],
  sourceKey: string,
): HighlightMatch | undefined {
  let best: (HighlightMatch & { ratio: number }) | undefined
  for (let index = 0; index < items.length; index += 1) {
    const annotation = annotationRecord(items[index])
    if (annotation === undefined) continue
    const subtype = numberOr(annotation.type)
    if (subtype !== undefined && subtype !== HIGHLIGHT_SUBTYPE) continue
    const pageIndex = numberOr(annotation.pageIndex)
    if (pageIndex === undefined || pageIndex + 1 !== page) continue
    const itemSourceKey = normalizeSourcePdfKey(textOr(recordOf(annotation.custom)?.sourcePdfKey))
    if (itemSourceKey !== sourceKey) continue
    const ratio = overlapRatio(rects, annotationRects(annotation))
    if (ratio < HIGHLIGHT_OVERLAP) continue
    if (best === undefined || ratio > best.ratio) best = { index, annotation, ratio }
  }
  return best === undefined ? undefined : { index: best.index, annotation: best.annotation }
}

async function writeAnnotations(dir: string, items: unknown[]): Promise<void> {
  await mkdir(dir, { recursive: true })
  const target = path.join(dir, ANNOTATIONS_FILE)
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, `${JSON.stringify(items, null, 2)}\n`, 'utf8')
  await rename(tmp, target)
}

function decodePngBase64(raw: string): Buffer | null {
  const stripped = raw.trim().replace(/^data:image\/[A-Za-z0-9.+-]+;base64,/i, '').replace(/\s+/g, '')
  if (stripped === '' || stripped.length > MAX_PNG_BASE64_CHARS) return null
  const buf = Buffer.from(stripped, 'base64')
  if (buf.length === 0 || buf.length > MAX_PNG_BYTES) return null
  return buf
}

export async function writeMark(vault: string, body: MarkWrite): Promise<MarksWriteResult> {
  const paper = await paperDir(vault, body.ref)
  if (!paper.ok) return paper
  const quote = body.quote.trim()
  const hasVisualPayload = (body.imageBase64 !== undefined && body.imageBase64.trim() !== '')
    || body.asset !== undefined
  const quoteOptional = body.kind === 'visual' || body.kind === 'region' || hasVisualPayload
  if ((quote === '' && !quoteOptional) || body.rects.length === 0 || body.page < 1) {
    return { ok: false, status: 400, error: 'invalid body' }
  }
  const sourceKey = body.sourcePdfKey !== undefined && body.sourcePdfKey.trim() !== ''
    ? normalizeSourcePdfKey(body.sourcePdfKey)
    : paper.dir.inferredSourcePdfKey
  const sourceField = sourceKey !== MAIN_PDF_KEY ? { sourcePdfKey: sourceKey } : {}
  const dir = path.join(paper.dir.real, 'marks')
  const now = nowIso()

  if (body.kind === 'highlight') {
    const color = body.color !== undefined && body.color in PALETTE ? body.color : 'yellow'
    const comment = body.comment?.trim() ?? ''
    const existing = await readAnnotations(dir)
    const match = matchingHighlight(existing, body.page, body.rects, sourceKey)
    const storedPath = `${paper.dir.relative}/marks/${ANNOTATIONS_FILE}`
    if (match !== undefined) {
      const current = textOr(recordOf(match.annotation.custom)?.paletteKey) || 'yellow'
      const id = textOr(match.annotation.id)
      if (comment === '' && current === color) {
        existing.splice(match.index, 1)
        await writeAnnotations(dir, existing)
        return { ok: true, ids: id === '' ? [] : [id], path: storedPath }
      }
      match.annotation.strokeColor = PALETTE[color]
      match.annotation.opacity = HIGHLIGHT_OPACITY
      const custom = recordOf(match.annotation.custom) ?? { app: 'agentero', quote }
      custom.paletteKey = color
      if (sourceKey !== MAIN_PDF_KEY) custom.sourcePdfKey = sourceKey
      match.annotation.custom = custom
      if (comment !== '') match.annotation.contents = comment
      await writeAnnotations(dir, existing)
      return { ok: true, ids: id === '' ? [] : [id], path: storedPath }
    }
    const id = randomUUID()
    const annotation: Record<string, unknown> = {
      type: HIGHLIGHT_SUBTYPE,
      id,
      pageIndex: body.page - 1,
      rect: pagePointRect(unionRect(body.rects)),
      segmentRects: body.rects.map(pagePointRect),
      strokeColor: PALETTE[color],
      opacity: HIGHLIGHT_OPACITY,
      created: now,
      custom: { app: 'agentero', paletteKey: color, quote, ...sourceField },
    }
    if (comment !== '') annotation.contents = comment
    await writeAnnotations(dir, [...existing, { annotation }])
    return { ok: true, ids: [id], path: storedPath }
  }

  const width = body.pageSize.width
  const height = body.pageSize.height
  if (!(width > 0) || !(height > 0)) return { ok: false, status: 400, error: 'invalid body' }
  const geometry = body.rects.map(rect => ({
    x: clamp01(rect.x / width),
    y: clamp01(rect.y / height),
    w: clamp01(rect.w / width),
    h: clamp01(rect.h / height),
  }))

  if (body.kind === 'translate') {
    const result = body.result?.trim() ?? ''
    if (result === '') return { ok: false, status: 400, error: 'translation is empty' }
    const id = newMarkId()
    const mark = {
      version: 1,
      kind: 'translate',
      id,
      paperPath: paper.dir.relative,
      ...sourceField,
      createdAt: now,
      updatedAt: now,
      page: body.page,
      rects: geometry,
      quote,
      result,
      geometry: 'resolved',
    }
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, `${id}.json`), `${JSON.stringify(mark, null, 2)}\n`, 'utf8')
    return { ok: true, ids: [id], path: `${paper.dir.relative}/marks/${id}.json` }
  }

  const id = newMarkId()
  let savedPaperRelAsset: string | undefined

  if (body.imageBase64 !== undefined && body.imageBase64.trim() !== '') {
    const png = decodePngBase64(body.imageBase64)
    if (png === null) return { ok: false, status: 400, error: 'invalid imageBase64' }
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, `${id}.png`), png)
    savedPaperRelAsset = `marks/${id}.png`
  } else if (body.asset !== undefined) {
    if (!body.asset.mediaType.toLowerCase().startsWith('image/')) {
      return { ok: false, status: 400, error: 'invalid body' }
    }
    const png = decodePngBase64(body.asset.data)
    if (png === null) return { ok: false, status: 400, error: 'invalid body' }
    if (body.kind === 'region') {
      await mkdir(dir, { recursive: true })
      await writeFile(path.join(dir, `${id}.png`), png)
      savedPaperRelAsset = `marks/${id}.png`
    } else {
      const assetDir = path.join(dir, 'assets')
      await mkdir(assetDir, { recursive: true })
      await writeFile(path.join(assetDir, `${id}.png`), png)
      savedPaperRelAsset = `marks/assets/${id}.png`
    }
  } else if (body.kind === 'visual') {
    return { ok: false, status: 400, error: 'invalid body' }
  }

  if (body.kind === 'visual' || body.kind === 'region') {
    const comment = body.comment?.trim() ?? ''
    const color = body.color !== undefined && body.color.trim() !== '' ? body.color.trim() : undefined
    const mark = {
      version: 2,
      kind: body.kind,
      id,
      paperPath: paper.dir.relative,
      ...sourceField,
      createdAt: now,
      updatedAt: now,
      status: 'open',
      geometry: 'resolved',
      ...(savedPaperRelAsset !== undefined ? { asset: savedPaperRelAsset } : {}),
      ...(comment !== '' ? { comment } : {}),
      ...(quote !== '' ? { quote } : {}),
      ...(color !== undefined ? { color } : {}),
      anchor: {
        page: body.page,
        rects: geometry,
        quote: quote || comment,
        trigger: 'region',
      },
    }
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, `${id}.json`), `${JSON.stringify(mark, null, 2)}\n`, 'utf8')
    return {
      ok: true,
      ids: [id],
      path: `${paper.dir.relative}/marks/${id}.json`,
      ...(savedPaperRelAsset !== undefined ? { asset: `${paper.dir.relative}/${savedPaperRelAsset}` } : {}),
    }
  }

  const question = (body.question ?? body.comment ?? '').trim()
  const comment = body.comment?.trim() ?? ''
  const color = body.color !== undefined && body.color.trim() !== '' ? body.color.trim() : undefined
  const mark = {
    version: savedPaperRelAsset !== undefined ? 2 : 1,
    kind: 'ask',
    id,
    paperPath: paper.dir.relative,
    ...sourceField,
    createdAt: now,
    updatedAt: now,
    status: 'open',
    geometry: 'resolved',
    ...(savedPaperRelAsset !== undefined ? { asset: savedPaperRelAsset } : {}),
    ...(comment !== '' ? { comment } : {}),
    ...(question !== '' ? { question } : {}),
    ...(color !== undefined ? { color } : {}),
    anchor: {
      page: body.page,
      rects: geometry,
      quote,
      trigger: savedPaperRelAsset !== undefined ? 'region' : 'selection',
    },
    messages: question === ''
      ? []
      : [{ id: `${id}-q`, role: 'user', content: question, createdAt: now }],
  }
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, `${id}.json`), `${JSON.stringify(mark, null, 2)}\n`, 'utf8')
  return {
    ok: true,
    ids: [id],
    path: `${paper.dir.relative}/marks/${id}.json`,
    ...(savedPaperRelAsset !== undefined ? { asset: `${paper.dir.relative}/${savedPaperRelAsset}` } : {}),
  }
}

const MARK_ID = /^[A-Za-z0-9_-]{1,80}$/

/**
 * `PATCH` / `PUT /agentero/api/marks`: edit `comment` and/or `color` on an existing
 * highlight in `annotations.json` or a per-id mark in `marks/<id>.json`.
 */
export async function updateMark(vault: string, patch: MarkPatchInput): Promise<MarksWriteResult> {
  const id = patch.id.trim()
  if (!MARK_ID.test(id)) return { ok: false, status: 400, error: 'invalid body' }
  const paper = await paperDir(vault, patch.ref)
  if (!paper.ok) return paper
  const dir = path.join(paper.dir.real, 'marks')

  const existing = await readAnnotations(dir)
  for (const entry of existing) {
    const ann = annotationRecord(entry)
    if (ann !== undefined && textOr(ann.id) === id) {
      if (patch.comment !== undefined) {
        const trimmed = patch.comment.trim()
        if (trimmed === '') delete ann.contents
        else ann.contents = trimmed
      }
      if (patch.color !== undefined) {
        const c = patch.color.trim()
        if (c in PALETTE) {
          ann.strokeColor = PALETTE[c]
          const custom = recordOf(ann.custom) ?? { app: 'agentero' }
          custom.paletteKey = c
          ann.custom = custom
        }
      }
      await writeAnnotations(dir, existing)
      return { ok: true, ids: [id], path: `${paper.dir.relative}/marks/${ANNOTATIONS_FILE}` }
    }
  }

  const markFile = path.join(dir, `${id}.json`)
  let parsed: Record<string, unknown> | undefined
  try {
    parsed = recordOf(JSON.parse(await readFile(markFile, 'utf8')))
  } catch (error) {
    if (ioCode(error) === 'ENOENT') return { ok: false, status: 404, error: 'not found' }
    throw error
  }
  if (parsed === undefined) return { ok: false, status: 400, error: 'invalid mark record' }

  parsed.updatedAt = nowIso()
  if (patch.comment !== undefined) {
    const trimmed = patch.comment.trim()
    if (trimmed === '') delete parsed.comment
    else parsed.comment = trimmed
    if (parsed.kind === 'translate' && trimmed !== '') {
      parsed.comment = trimmed
    }
  }
  if (patch.color !== undefined) {
    const trimmed = patch.color.trim()
    if (trimmed === '') delete parsed.color
    else parsed.color = trimmed
  }

  const tmp = `${markFile}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8')
  await rename(tmp, markFile)
  return { ok: true, ids: [id], path: `${paper.dir.relative}/marks/${id}.json` }
}

/** Remove one highlight from `annotations.json`, or one per-id mark file (and its PNG crop if present). */
export async function deleteMark(vault: string, ref: string, id: string): Promise<MarksWriteResult> {
  if (!MARK_ID.test(id)) return { ok: false, status: 400, error: 'invalid body' }
  const paper = await paperDir(vault, ref)
  if (!paper.ok) return paper
  const dir = path.join(paper.dir.real, 'marks')
  const existing = await readAnnotations(dir)
  const next = existing.filter(item => textOr(annotationRecord(item)?.id) !== id)
  let removed = next.length !== existing.length
  if (removed) await writeAnnotations(dir, next)
  try {
    await rm(path.join(dir, `${id}.json`))
    removed = true
  } catch (error) {
    const code = ioCode(error)
    if (code !== 'ENOENT') throw error
  }
  await rm(path.join(dir, `${id}.png`), { force: true }).catch(() => undefined)
  await rm(path.join(dir, 'assets', `${id}.png`), { force: true }).catch(() => undefined)
  if (!removed) return { ok: false, status: 404, error: 'not found' }
  return { ok: true, ids: [id], path: `${paper.dir.relative}/marks/${ANNOTATIONS_FILE}` }
}
