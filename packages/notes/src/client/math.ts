import katex from 'katex'
import './katex-setup'

const CACHE_LIMIT = 500
const cache = new Map<string, string>()

/**
 * MathML for one formula, cached by input. MathML needs no KaTeX fonts or CSS,
 * which the client bundle cannot ship, and it aligns on the text baseline.
 */
export function mathHtml(tex: string, displayMode: boolean): string {
  const source = tex.trim() === '' ? '\\,' : tex
  const key = `${displayMode ? '1' : '0'}\u0000${source}`
  const hit = cache.get(key)
  if (hit !== undefined) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  const html = katex.renderToString(source, {
    displayMode,
    output: 'mathml',
    throwOnError: false,
    trust: false,
    strict: 'ignore',
  })
  cache.set(key, html)
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (typeof oldest !== 'string') break
    cache.delete(oldest)
  }
  return html
}

/** Whether KaTeX accepts the formula (mhchem included). */
export function mathRenders(tex: string, displayMode: boolean): boolean {
  try {
    katex.renderToString(tex, { displayMode, throwOnError: true, trust: false, strict: 'ignore', output: 'mathml' })
    return true
  } catch {
    return false
  }
}

const ENTITIES: Record<string, string> = {
  '&#123;': '{',
  '&#125;': '}',
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
}

/**
 * Notes saved by older pipelines may carry `&#123;` / `&lt;` inside formulas.
 * Decode once, and only when that turns a KaTeX failure into a valid formula,
 * so literal examples stay as written. Mirrors Motif `repair-note-math.ts`.
 */
export function repairNoteEquation(tex: string, displayMode: boolean): string {
  if (!tex.includes('&')) return tex
  const candidate = tex.replace(/(?<!\\)&(?:#123|#125|lt|gt|amp);/g, entity => ENTITIES[entity] ?? entity)
  if (candidate === tex || mathRenders(tex, displayMode) || !mathRenders(candidate, displayMode)) return tex
  return candidate
}
