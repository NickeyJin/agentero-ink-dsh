/**
 * Pure React-free editor logic for `[[` / `![[` wikilink triggers, `/` slash
 * command triggers, live `H1`–`H6` TOC heading extraction, and top-level block
 * drag-and-drop index calculation. Tested directly in Node.
 */
import { ElementApi, NodeApi, type TElement } from 'platejs'

export interface ParsedWikiTrigger {
  embed: boolean
  rawQuery: string
  targetQuery: string
  aliasQuery: string | null
  startOffset: number
  endOffset: number
}

/** Detect an open `[[...` or `![[...` before `cursorOffset` in `text`. */
export function findWikiTriggerInText(
  text: string,
  cursorOffset: number,
): ParsedWikiTrigger | null {
  if (cursorOffset < 2 || cursorOffset > text.length) return null
  const before = text.slice(0, cursorOffset)
  const match = /(!?)\[\[([^\][\n]*)$/.exec(before)
  if (match === null) return null
  const embed = match[1] === '!'
  const rawQuery = match[2] ?? ''
  const pipeIndex = rawQuery.indexOf('|')
  const targetQuery = pipeIndex < 0 ? rawQuery : rawQuery.slice(0, pipeIndex)
  const aliasQuery = pipeIndex < 0 ? null : rawQuery.slice(pipeIndex + 1)
  return {
    embed,
    rawQuery,
    targetQuery,
    aliasQuery,
    startOffset: cursorOffset - match[0].length,
    endOffset: cursorOffset,
  }
}

export interface ParsedSlashTrigger {
  query: string
  startOffset: number
  endOffset: number
}

/** Detect a live `/query` at the start of `text` or after whitespace. */
export function findSlashTriggerInText(
  text: string,
  cursorOffset: number,
): ParsedSlashTrigger | null {
  if (cursorOffset < 1 || cursorOffset > text.length) return null
  if (findWikiTriggerInText(text, cursorOffset) !== null) return null
  const before = text.slice(0, cursorOffset)
  const match = /(^|\s)\/([^\s/]*)$/u.exec(before)
  if (match === null) return null
  const query = match[2] ?? ''
  return {
    query,
    startOffset: cursorOffset - query.length - 1,
    endOffset: cursorOffset,
  }
}

export interface SlashFilterable {
  keywords: readonly string[]
}

export function filterSlashItems<T extends SlashFilterable>(
  items: readonly T[],
  query: string,
  labelOf: (item: T) => string,
): T[] {
  const q = query.trim().toLowerCase()
  if (q === '') return [...items]
  return items.filter((item) => {
    if (labelOf(item).toLowerCase().includes(q)) return true
    return item.keywords.some(kw => kw.toLowerCase().includes(q))
  })
}

export interface TocHeadingItem {
  depth: number
  title: string
  path: number[]
}

const HEADING_DEPTHS: Record<string, number> = {
  h1: 1,
  h2: 2,
  h3: 3,
  h4: 4,
  h5: 5,
  h6: 6,
}

export function extractTocHeadings(nodes: readonly unknown[], prefix: number[] = []): TocHeadingItem[] {
  const out: TocHeadingItem[] = []
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]
    if (!ElementApi.isElement(node)) continue
    const el = node as TElement
    const depth = HEADING_DEPTHS[el.type]
    const currentPath = [...prefix, index]
    if (depth !== undefined) {
      const title = NodeApi.string(el).trim()
      if (title !== '') {
        out.push({ depth, title, path: currentPath })
      }
    } else if (Array.isArray(el.children)) {
      out.push(...extractTocHeadings(el.children, currentPath))
    }
  }
  return out
}

/** Compute destination index for `Transforms.moveNodes({ at: [from], to: [to] })`. */
export function computeBlockMoveIndex(fromIndex: number, targetIndex: number, edge: 'top' | 'bottom'): number | null {
  const desiredAfterSlot = edge === 'top' ? targetIndex : targetIndex + 1
  if (desiredAfterSlot === fromIndex || desiredAfterSlot === fromIndex + 1) return null
  return fromIndex < desiredAfterSlot ? desiredAfterSlot - 1 : desiredAfterSlot
}
