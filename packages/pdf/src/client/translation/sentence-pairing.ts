import type { Box, Paragraph, ParagraphLayout, PlacedUnit } from './types'

export interface KeyValueLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const SOURCE_PEEK_STORAGE_KEY = 'agentero-dsh-pdf-source-peek'

function defaultStorage(): KeyValueLike | undefined {
  try {
    return typeof globalThis.localStorage === 'undefined' ? undefined : globalThis.localStorage
  } catch {
    return undefined
  }
}

/** Source Peek is ON by default in `译文` (`translated`) mode. */
export function readSourcePeekEnabled(storage: KeyValueLike | undefined = defaultStorage()): boolean {
  try {
    const raw = storage?.getItem(SOURCE_PEEK_STORAGE_KEY)
    if (raw === '0' || raw === 'false') return false
    return true
  } catch {
    return true
  }
}

export function writeSourcePeekEnabled(
  enabled: boolean,
  storage: KeyValueLike | undefined = defaultStorage(),
): void {
  try {
    storage?.setItem(SOURCE_PEEK_STORAGE_KEY, enabled ? '1' : '0')
  } catch {
    // Ignore storage quota / sandbox restrictions.
  }
}

const LATIN_SENTENCE_PUNCT = new Set(['.', '!', '?'])
const CJK_SENTENCE_PUNCT = new Set(['。', '！', '？'])

function isCloser(ch: string): boolean {
  return (
    ch === '"'
    || ch === "'"
    || ch === ')'
    || ch === ']'
    || ch === '”'
    || ch === '’'
    || ch === '）'
    || ch === '」'
    || ch === '』'
  )
}

const PROTECTED_ABBREVIATION =
  /(?:^|[\s([(])(?:secs?|figs?|tabs?|eqs?|algs?|thm|lem|def|prop|cor|refs?|nos?|vs|dr|prof|cf|approx|e\.g|i\.e|et\s+al)$/i

function isBlockStartEnumerator(before: string): boolean {
  return /^\s*(?:\d+(?:\.\d+)*|[A-Z])$/.test(before)
}

function isProtectedPeriod(text: string, index: number): boolean {
  if (text[index] !== '.') return false
  const before = text.slice(0, index)
  if (PROTECTED_ABBREVIATION.test(before)) return true
  if (isBlockStartEnumerator(before)) return true
  const prev = before[before.length - 1]
  const next = text[index + 1]
  return Boolean(prev && next && /\d/.test(prev) && /\d/.test(next))
}

export interface SentenceRange {
  index: number
  text: string
  start: number
  end: number
}

/**
 * Split text into sentence ranges preserving `[start, end)` offsets into `raw`.
 */
export function splitSentenceRanges(raw: string): SentenceRange[] {
  if (!raw || raw.trim() === '') return []
  const cuts: number[] = []
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (!ch) continue
    const cjk = CJK_SENTENCE_PUNCT.has(ch)
    if (!cjk && !LATIN_SENTENCE_PUNCT.has(ch)) continue
    if (!cjk && isProtectedPeriod(raw, i)) continue
    let end = i + 1
    while (end < raw.length && isCloser(raw[end] ?? '')) end += 1
    if (!cjk) {
      const next = raw[end]
      if (next !== undefined && !/\s/.test(next)) continue
    }
    cuts.push(end)
  }

  const trimRange = (from: number, to: number): { start: number, end: number } | null => {
    let s = from
    let e = to
    while (s < e && /\s/.test(raw[s] ?? '')) s += 1
    while (e > s && /\s/.test(raw[e - 1] ?? '')) e -= 1
    return e > s ? { start: s, end: e } : null
  }

  if (cuts.length === 0) {
    const whole = trimRange(0, raw.length)
    return whole ? [{ index: 0, text: raw.slice(whole.start, whole.end), ...whole }] : []
  }

  const out: SentenceRange[] = []
  let cursor = 0
  for (const cut of cuts) {
    const trimmed = trimRange(cursor, cut)
    if (trimmed) {
      out.push({
        index: out.length,
        text: raw.slice(trimmed.start, trimmed.end),
        start: trimmed.start,
        end: trimmed.end,
      })
    }
    cursor = cut
  }
  const tail = trimRange(cursor, raw.length)
  if (tail) {
    out.push({
      index: out.length,
      text: raw.slice(tail.start, tail.end),
      start: tail.start,
      end: tail.end,
    })
  }
  return out
}

export function splitLayoutSentences(raw: string): string[] {
  return splitSentenceRanges(raw.replace(/\s+/g, ' ').trim()).map(r => r.text)
}

/** Merge glyph/unit boxes on the same visual line into clean horizontal highlight bands. */
export function mergeLineBoxes(boxes: readonly Box[]): Box[] {
  const valid = boxes.filter(b => b.w > 0 && b.h > 0)
  if (valid.length === 0) return []
  const sorted = [...valid].sort((a, b) => a.y - b.y || a.x - b.x)
  const lines: Box[] = []
  for (const box of sorted) {
    const midY = box.y + box.h / 2
    const match = lines.find((line) => {
      const lineMidY = line.y + line.h / 2
      return Math.abs(midY - lineMidY) <= Math.max(3, Math.min(line.h, box.h) * 0.55)
    })
    if (match) {
      const right = Math.max(match.x + match.w, box.x + box.w)
      const bottom = Math.max(match.y + match.h, box.y + box.h)
      match.x = Math.min(match.x, box.x)
      match.y = Math.min(match.y, box.y)
      match.w = right - match.x
      match.h = bottom - match.y
    } else {
      lines.push({ ...box })
    }
  }
  return lines.sort((a, b) => a.y - b.y || a.x - b.x)
}

export interface SourceSentenceSpan {
  index: number
  text: string
  start: number
  end: number
  boxes: Box[]
}

/**
 * Compute sentence spans and PDF-point highlight bands for an original paragraph.
 */
export function buildSourceSentenceSpans(paragraph: Paragraph): SourceSentenceSpan[] {
  const ranges = splitSentenceRanges(paragraph.source)
  if (ranges.length === 0) return []
  if (paragraph.characters.length === 0) {
    const totalChars = Math.max(1, ranges.reduce((sum, r) => sum + r.text.length, 0))
    let yCursor = paragraph.box.y
    return ranges.map((range) => {
      const share = range.text.length / totalChars
      const h = Math.max(4, paragraph.box.h * share)
      const box = { x: paragraph.box.x, y: yCursor, w: paragraph.box.w, h }
      yCursor += h
      return { ...range, boxes: [box] }
    })
  }

  // Align non-whitespace characters of `paragraph.source` with `paragraph.characters`.
  const sourceNonWsToSentence: number[] = []
  for (let i = 0; i < paragraph.source.length; i += 1) {
    const ch = paragraph.source[i] ?? ''
    if (/\s/u.test(ch)) continue
    let sentenceIdx = ranges.length - 1
    for (const range of ranges) {
      if (i <= range.end) {
        sentenceIdx = range.index
        break
      }
    }
    sourceNonWsToSentence.push(sentenceIdx)
  }

  const charBoxesBySentence: Box[][] = ranges.map(() => [])
  let nonWsCursor = 0
  for (const chObj of paragraph.characters) {
    const compactLen = chObj.text.replace(/\s+/gu, '').length
    if (compactLen === 0) continue
    const sentenceIdx = sourceNonWsToSentence[Math.min(nonWsCursor, Math.max(0, sourceNonWsToSentence.length - 1))] ?? 0
    nonWsCursor += compactLen
    const vb = chObj.visualBox.w > 0 && chObj.visualBox.h > 0 ? chObj.visualBox : chObj.box
    charBoxesBySentence[sentenceIdx]?.push(vb)
  }

  return ranges.map((range, idx) => {
    const merged = mergeLineBoxes(charBoxesBySentence[idx] ?? [])
    return {
      ...range,
      boxes: merged.length > 0 ? merged : [paragraph.box],
    }
  })
}

export interface TranslatedSentenceSpan {
  index: number
  text: string
  unitIndexes: number[]
  boxes: Box[]
}

function unitBox(unit: PlacedUnit): Box {
  if (unit.formula) {
    return {
      x: unit.x,
      y: unit.y - unit.height,
      w: unit.width,
      h: unit.height,
    }
  }
  return {
    x: unit.x,
    y: unit.y - unit.fontSize * 0.84,
    w: unit.width,
    h: unit.fontSize * 1.12,
  }
}

/**
 * Group reflow `PlacedUnit`s into translated sentence spans using `translatedOffset`.
 */
export function buildTranslatedSentenceSpans(
  paragraph: Paragraph,
  protectedTranslation: string,
  layout: ParagraphLayout,
): TranslatedSentenceSpan[] {
  // Build display string while recording display offset for every protected offset.
  const protectedToDisplay = new Array<number>(protectedTranslation.length + 1).fill(0)
  let display = ''
  let cursor = 0
  for (const match of protectedTranslation.matchAll(/⟪(F|\/?S)(\d+)⟫|./gsu)) {
    const start = match.index ?? cursor
    const raw = match[0]
    for (let k = cursor; k <= start; k += 1) protectedToDisplay[k] = display.length
    if (match[1] === 'F') {
      const fText = paragraph.formulas.find(f => f.id === match[2])?.text ?? '◇'
      display += fText
    } else if (match[1] === 'S' || match[1] === '/S') {
      // Zero-width style tag in display text
    } else {
      display += raw
    }
    cursor = start + raw.length
    for (let k = start + 1; k <= cursor; k += 1) protectedToDisplay[k] = display.length
  }
  while (cursor <= protectedTranslation.length) {
    protectedToDisplay[cursor] = display.length
    cursor += 1
  }

  const ranges = splitSentenceRanges(display)
  if (ranges.length === 0) {
    return layout.units.length === 0
      ? []
      : [{
          index: 0,
          text: display.trim(),
          unitIndexes: layout.units.map((_, i) => i),
          boxes: mergeLineBoxes(layout.units.map(unitBox)),
        }]
  }

  const unitIndexesBySentence: number[][] = ranges.map(() => [])
  const boxesBySentence: Box[][] = ranges.map(() => [])

  layout.units.forEach((unit, unitIndex) => {
    const clampedOffset = Math.max(0, Math.min(unit.translatedOffset, protectedTranslation.length))
    const dispOffset = protectedToDisplay[clampedOffset] ?? 0
    let targetSentence = ranges.length - 1
    for (const range of ranges) {
      if (dispOffset < range.end) {
        targetSentence = range.index
        break
      }
    }
    unitIndexesBySentence[targetSentence]?.push(unitIndex)
    if (unit.text.trim() !== '' || unit.formula !== undefined) {
      boxesBySentence[targetSentence]?.push(unitBox(unit))
    }
  })

  return ranges.map((range, idx) => ({
    index: range.index,
    text: range.text,
    unitIndexes: unitIndexesBySentence[idx] ?? [],
    boxes: mergeLineBoxes(boxesBySentence[idx] ?? []),
  }))
}

/**
 * Map a sentence index in side A (`countA` sentences) to paired sentence index(es)
 * in side B (`countB` sentences). Exact 1:1 when `countA === countB`, proportional otherwise.
 */
export function mapPairedSentenceIndexes(
  indexA: number,
  countA: number,
  countB: number,
): number[] {
  if (countA <= 0 || countB <= 0) return []
  const clamped = Math.max(0, Math.min(indexA, countA - 1))
  if (countA === countB) return [clamped]
  const startRatio = clamped / countA
  const endRatio = (clamped + 1) / countA
  const matched: number[] = []
  for (let j = 0; j < countB; j += 1) {
    const center = (j + 0.5) / countB
    if (center >= startRatio - 1e-9 && center <= endRatio + 1e-9) {
      matched.push(j)
    }
  }
  if (matched.length > 0) return matched
  return [Math.min(countB - 1, Math.floor(((clamped + 0.5) * countB) / countA))]
}

export interface ParagraphPairingModel {
  paragraphId: string
  pageIndex: number
  sourceFull: string
  sourceSentences: SourceSentenceSpan[]
  translatedSentences: TranslatedSentenceSpan[]
  unitToTranslatedSentence: Map<number, number>
}

export function buildParagraphPairingModel(
  paragraph: Paragraph,
  protectedTranslation: string,
  layout: ParagraphLayout,
): ParagraphPairingModel {
  const sourceSentences = buildSourceSentenceSpans(paragraph)
  const translatedSentences = buildTranslatedSentenceSpans(paragraph, protectedTranslation, layout)
  const unitToTranslatedSentence = new Map<number, number>()
  for (const span of translatedSentences) {
    for (const uIdx of span.unitIndexes) {
      unitToTranslatedSentence.set(uIdx, span.index)
    }
  }
  return {
    paragraphId: paragraph.id,
    pageIndex: paragraph.pageIndex,
    sourceFull: paragraph.source,
    sourceSentences,
    translatedSentences,
    unitToTranslatedSentence,
  }
}

/** Hit-test a PDF-point `(ptX, ptY)` against source paragraph sentence bands. */
export function hitTestSourceSentence(
  models: readonly ParagraphPairingModel[],
  ptX: number,
  ptY: number,
): { model: ParagraphPairingModel, sourceSentenceIndex: number } | undefined {
  const PAD = 2.5
  for (const model of models) {
    for (const span of model.sourceSentences) {
      for (const box of span.boxes) {
        if (
          ptX >= box.x - PAD
          && ptX <= box.x + box.w + PAD
          && ptY >= box.y - PAD
          && ptY <= box.y + box.h + PAD
        ) {
          return { model, sourceSentenceIndex: span.index }
        }
      }
    }
  }
  return undefined
}

export interface SentenceHoverEvent {
  pageIndex: number
  paragraphId: string
  fromRole: 'source' | 'translation'
  sourceSentenceIndexes: number[]
  translatedSentenceIndexes: number[]
  sourceFull: string
  sourceRange: { start: number, end: number } | null
  sourceQuote: string
  /** Screen rect of the hovered sentence band (for Source Peek positioning). */
  anchorRect?: { left: number, top: number, right: number, bottom: number }
}

export interface SentenceHoverBus {
  getSnapshot(): SentenceHoverEvent | null
  setHover(next: SentenceHoverEvent | null): void
  subscribe(listener: () => void): () => void
}

export function createSentenceHoverBus(): SentenceHoverBus {
  let current: SentenceHoverEvent | null = null
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => current,
    setHover(next) {
      if (current === null && next === null) return
      if (
        current !== null
        && next !== null
        && current.pageIndex === next.pageIndex
        && current.paragraphId === next.paragraphId
        && current.fromRole === next.fromRole
        && current.sourceSentenceIndexes.join(',') === next.sourceSentenceIndexes.join(',')
        && current.translatedSentenceIndexes.join(',') === next.translatedSentenceIndexes.join(',')
      ) {
        return
      }
      current = next
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}
