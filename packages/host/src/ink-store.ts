/**
 * Ink (stylus / freehand) strokes for one paper, stored beside its marks in
 * `<vault>/<paper>/marks/ink.json`.
 *
 * On-disk contract (version 2):
 *   { "version": 2, "strokes": [ { id, page, color, width, widthNorm, points: [{ x, y, p }] } ] }
 *
 * - `page` is 1-based.
 * - `x` / `y` are normalized 0..1 relative to the page display area's
 *   top-left corner, measured on the page exactly as the viewer shows it
 *   (for pages without /Rotate this is the unrotated MediaBox).
 * - `p` is pressure 0..1 (default 0.5).
 * - `widthNorm` is the stroke width at 100% pressure as a fraction of the
 *   displayed page width. Rendering at a page CSS width (or exporting at the
 *   displayed page width in points) multiplies by that width, so the ink
 *   scales with the page and matches between the viewer and the PDF export.
 * - `width` is the pen's CSS-pixel width at drawing time. It is kept for
 *   backward compatibility and for old v1 records without `widthNorm`, which
 *   are interpreted as drawn at 500% on a 612 pt-wide page (3060 CSS px).
 * - `color` is `#rrggbb`.
 * - `strokes` is in drawing order; erasing removes whole strokes client-side.
 *
 * Writes mirror `marks-store.ts`: 2-space JSON, trailing newline, atomic
 * replace via a temporary file in the same directory.
 */

import { randomBytes } from 'node:crypto'
import { mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { paperDir, type PaperDir } from './marks-store.js'
import { within } from './notes-files.js'

export const INK_FILE = 'ink.json'
export const INK_VERSION = 2

/** Compatibility baseline for v1 ink records written before `widthNorm`. */
export const INK_LEGACY_PAGE_WIDTH_CSS = 612 * 5

/** Validation bounds shared by the HTTP body, the store and the exporter. */
export const INK_LIMITS = {
  maxStrokes: 20_000,
  maxPointsPerStroke: 20_000,
  minWidth: 0.25,
  maxWidth: 64,
  minWidthNorm: 0.00001,
  maxWidthNorm: 0.5,
  minIdLength: 1,
  maxIdLength: 100,
} as const

export interface InkPoint {
  x: number
  y: number
  p: number
}

export interface InkStroke {
  id: string
  /** 1-based page number. */
  page: number
  /** `#rrggbb`. */
  color: string
  /** Line width in CSS pixels at 100% zoom. */
  width: number
  /** Line width at 100% pressure as a fraction of the displayed page width. */
  widthNorm: number
  points: InkPoint[]
}

export type InkReadResult =
  | { ok: true, strokes: InkStroke[], path: string }
  | { ok: false, status: 400 | 404, error: string }

export type InkWriteResult =
  | { ok: true, strokes: InkStroke[], path: string }
  | { ok: false, status: 400 | 404, error: string }

const INVALID_PATH = 'invalid path'
const COLOR = /^#[0-9a-fA-F]{6}$/

function ioCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/**
 * Validate untrusted strokes (typically `body.strokes` from JSON).
 * Returns normalized strokes with only the contract fields, or `undefined`
 * when anything is malformed or outside the limits.
 */
export function inkStrokesFrom(value: unknown): InkStroke[] | undefined {
  if (!Array.isArray(value) || value.length > INK_LIMITS.maxStrokes) return undefined
  const strokes: InkStroke[] = []
  for (const item of value) {
    const record = recordOf(item)
    if (record === undefined) return undefined
    const id = record.id
    if (typeof id !== 'string' || id.length < INK_LIMITS.minIdLength || id.length > INK_LIMITS.maxIdLength || id.trim() === '') {
      return undefined
    }
    const page = record.page
    if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1) return undefined
    const color = record.color
    if (typeof color !== 'string' || !COLOR.test(color)) return undefined
    const width = record.width
    if (typeof width !== 'number' || !Number.isFinite(width) || width < INK_LIMITS.minWidth || width > INK_LIMITS.maxWidth) {
      return undefined
    }
    const rawPoints = record.points
    if (!Array.isArray(rawPoints) || rawPoints.length < 1 || rawPoints.length > INK_LIMITS.maxPointsPerStroke) {
      return undefined
    }
    const points: InkPoint[] = []
    for (const point of rawPoints) {
      const entry = recordOf(point)
      if (entry === undefined) return undefined
      const x = entry.x
      const y = entry.y
      if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) return undefined
      const rawPressure = entry.p
      if (rawPressure !== undefined && (typeof rawPressure !== 'number' || !Number.isFinite(rawPressure))) return undefined
      points.push({
        x: clamp01(x),
        y: clamp01(y),
        p: rawPressure === undefined ? 0.5 : clamp01(rawPressure),
      })
    }
    const rawWidthNorm = record.widthNorm
    let widthNorm: number
    if (rawWidthNorm === undefined) {
      // Legacy v1 record: resolve using the documented 500% / 612 pt baseline.
      widthNorm = width / INK_LEGACY_PAGE_WIDTH_CSS
      if (!(widthNorm >= INK_LIMITS.minWidthNorm && widthNorm <= INK_LIMITS.maxWidthNorm)) return undefined
    } else {
      if (
        typeof rawWidthNorm !== 'number' ||
        !Number.isFinite(rawWidthNorm) ||
        rawWidthNorm < INK_LIMITS.minWidthNorm ||
        rawWidthNorm > INK_LIMITS.maxWidthNorm
      ) {
        return undefined
      }
      widthNorm = rawWidthNorm
    }
    strokes.push({ id, page, color, width, widthNorm, points })
  }
  return strokes
}

interface InkTarget {
  paper: PaperDir
  dir: string
  relative: string
}

async function inkTarget(vault: string, ref: string): Promise<
  | { ok: true, target: InkTarget }
  | { ok: false, status: 400 | 404, error: string }
> {
  const paper = await paperDir(vault, ref)
  if (!paper.ok) return paper
  return {
    ok: true,
    target: {
      paper: paper.dir,
      dir: path.join(paper.dir.real, 'marks'),
      relative: `${paper.dir.relative}/marks/${INK_FILE}`,
    },
  }
}

/**
 * Read every stored stroke for one paper. A missing or unreadable file is an
 * empty list; individually malformed stored strokes are skipped so one bad
 * entry does not hide the rest.
 */
export async function readInk(vault: string, ref: string): Promise<InkReadResult> {
  const resolved = await inkTarget(vault, ref)
  if (!resolved.ok) return resolved
  const { dir, relative } = resolved.target
  let raw: string
  try {
    raw = await readFile(path.join(dir, INK_FILE), 'utf8')
  } catch (error) {
    const code = ioCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return { ok: true, strokes: [], path: relative }
    throw error
  }
  const strokes: InkStroke[] = []
  try {
    const record = recordOf(JSON.parse(raw))
    const stored = record?.strokes
    if (!Array.isArray(stored)) return { ok: true, strokes, path: relative }
    for (const item of stored) {
      if (strokes.length >= INK_LIMITS.maxStrokes) break
      const one = inkStrokesFrom([item])
      const stroke = one === undefined ? undefined : one[0]
      if (stroke !== undefined) strokes.push(stroke)
    }
  } catch {
    return { ok: true, strokes, path: relative }
  }
  return { ok: true, strokes, path: relative }
}

/**
 * Replace the paper's ink file with `strokes`. The caller is expected to have
 * validated them with `inkStrokesFrom`; they are re-validated defensively.
 * The write is atomic (unique tmp file in the same directory + rename).
 */
export async function writeInk(vault: string, ref: string, strokes: unknown): Promise<InkWriteResult> {
  const valid = inkStrokesFrom(strokes)
  if (valid === undefined) return { ok: false, status: 400, error: 'invalid body' }
  return writeValidatedInk(vault, ref, valid)
}

/**
 * Write strokes that the caller just validated with `inkStrokesFrom`. The
 * array must be a fresh, normalized snapshot (not caller-mutated afterwards).
 * This avoids walking a large drawing twice on every autosave.
 */
export async function writeValidatedInk(vault: string, ref: string, valid: InkStroke[]): Promise<InkWriteResult> {
  const resolved = await inkTarget(vault, ref)
  if (!resolved.ok) return resolved
  const { paper, dir, relative } = resolved.target
  await mkdir(dir, { recursive: true })
  let realDir: string
  try {
    realDir = await realpath(dir)
  } catch (error) {
    const code = ioCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') return { ok: false, status: 400, error: INVALID_PATH }
    throw error
  }
  // `marks/` must stay strictly inside the paper directory (no symlink escape).
  if (!within(paper.real, realDir, false)) return { ok: false, status: 400, error: INVALID_PATH }
  const file = path.join(realDir, INK_FILE)
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  const document = { version: INK_VERSION, strokes: valid }
  try {
    await writeFile(tmp, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
    await rename(tmp, file)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw error
  }
  return { ok: true, strokes: valid, path: relative }
}
