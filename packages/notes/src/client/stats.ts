/** Word and character counts for mixed CJK / Latin notes. Mirrors Motif `src/lib/markdown/stats.ts`. */

const HAN = /\p{Script=Han}/gu
/** Letter/number runs that stop at Han characters, so "Python" in "使用Python编程" is its own run. */
const WORD_RUN = /(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu

/**
 * Each Han character counts as one word; each other letter/number run counts
 * as one word, even when it touches Han characters without a space.
 */
export function countWords(text: string): number {
  const trimmed = text.trim()
  if (trimmed === '') return 0
  return (trimmed.match(HAN)?.length ?? 0) + (trimmed.match(WORD_RUN)?.length ?? 0)
}

/** Characters in the text, excluding line breaks. */
export function countChars(text: string): number {
  return text.replace(/\r?\n/g, '').length
}

interface PlateNodeLike {
  type?: unknown
  text?: unknown
  texExpression?: unknown
  value?: unknown
  alias?: unknown
  embed?: unknown
  calloutType?: unknown
  title?: unknown
  children?: readonly unknown[]
}

function nodeText(raw: unknown): string {
  if (raw === null || typeof raw !== 'object') return ''
  const node = raw as PlateNodeLike
  let out = ''
  if (typeof node.text === 'string') out += node.text.replaceAll('\u200b', '')
  // Equation nodes are void: their TeX lives in `texExpression`, not in a leaf.
  if (typeof node.texExpression === 'string') out += node.texExpression
  // Void wikilink pills keep their label in `alias` or `value`.
  if (node.type === 'wikiLink' && !node.embed) {
    const label = typeof node.alias === 'string' && node.alias !== ''
      ? node.alias
      : (typeof node.value === 'string' ? node.value : '')
    out += label
  }
  if (node.type === 'callout' && typeof node.title === 'string' && node.title !== '') {
    out += `${node.title}\n`
  }
  if (Array.isArray(node.children)) for (const child of node.children) out += nodeText(child)
  return out
}

/** A Plate document's text, math source included, one block per line. */
export function plateDocumentText(nodes: readonly unknown[]): string {
  return nodes.map(nodeText).join('\n')
}

export interface NoteStats {
  words: number
  chars: number
}

export function textStats(text: string): NoteStats {
  return { words: countWords(text), chars: countChars(text) }
}
