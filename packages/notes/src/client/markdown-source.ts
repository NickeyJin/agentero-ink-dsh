/**
 * Note-source recovery for the Markdown parser, ported from Motif
 * `src/lib/markdown/deserialize.ts` (3678349b1, 8c4021da4, f3ef8510a,
 * 1a31065fd, 504ea8e34). It reuses the active remark parser and only rewrites
 * the gaps between literal mdast nodes (code, inline code, math, html), so
 * entities and TeX inside fenced or inline code are never touched.
 *
 * - `\[…\]` / `\(…\)` become dollar math carrying an invisible delimiter mark,
 *   so a save can write the original delimiter back.
 * - Compact display math (`$$a\nb$$`, `$$x$$` alone on its line, also inside
 *   quotes and lists) becomes a fenced block instead of inline math.
 * - A display fence that remark-math closed only at its container boundary is
 *   escaped so the rest of the note is not swallowed into one formula.
 */

interface NotePoint {
  line: number
  offset?: number
}

export interface NoteNode {
  type: string
  value?: string
  children?: NoteNode[]
  position?: { start: NotePoint, end: NotePoint }
  data?: { noteClosed?: boolean } & Record<string, unknown>
}

interface Range {
  start: number
  end: number
}

interface Edit extends Range {
  value: string
  reparseTail?: boolean
}

/** Delimiter a note formula was written with; kept so a save can restore it. */
export type TexDelimiter = 'bracket' | 'paren'

/** Private-use marks carrying `\[…\]` / `\(…\)` through the parse. */
const TEX_DELIMITER_MARK: Record<TexDelimiter, string> = {
  bracket: '\uE000',
  paren: '\uE001',
}

export function texDelimiterMarker(delimiter: TexDelimiter): string {
  return TEX_DELIMITER_MARK[delimiter]
}

/** Split a deserialized `texExpression` into its TeX and original delimiter. */
export function readTexDelimiter(tex: string): { tex: string, delimiter?: TexDelimiter } {
  if (tex.startsWith(TEX_DELIMITER_MARK.bracket)) return { tex: tex.slice(1), delimiter: 'bracket' }
  if (tex.startsWith(TEX_DELIMITER_MARK.paren)) return { tex: tex.slice(1), delimiter: 'paren' }
  return { tex }
}

export function hasTexDelimiterMark(text: string): boolean {
  return text.includes(TEX_DELIMITER_MARK.bracket) || text.includes(TEX_DELIMITER_MARK.paren)
}

export function stripTexDelimiterMarks(text: string): string {
  return hasTexDelimiterMark(text) ? text.replace(/[\uE000\uE001]/g, '') : text
}

const LITERAL_TYPES = new Set([
  'inlineCode',
  'code',
  'math',
  'inlineMath',
  'html',
  'definition',
  'image',
  'imageReference',
])

const ALTERNATE_DELIMITER = /(?<!\\)((?:\\\\)*)\\(?:\[([\s\S]*?)\\\]|\(([\s\S]*?)\\\))/g

interface FromMarkdownContext {
  data: { mathFlowInside?: boolean }
  stack: NoteNode[]
}

/** remark-math can end a flow math node at its container boundary without a closing fence. */
const closingFence = {
  enter: {
    mathFlowFenceSequence(this: FromMarkdownContext) {
      if (this.data.mathFlowInside !== true) return
      const equation = this.stack.find(node => node.type === 'math')
      if (equation !== undefined) equation.data = { ...equation.data, noteClosed: true }
    },
  },
}

function displayFence(source: string, start: number, end: number, body: string): string | undefined {
  const lineStart = source.lastIndexOf('\n', start - 1) + 1
  const prefix = source.slice(lineStart, start)
  const newline = source.indexOf('\n', end)
  if (!/^[ \t>]*$/.test(prefix) || source.slice(end, newline < 0 ? source.length : newline).trim() !== '') return undefined
  return `$$\n${body.split('\n').map(line => prefix + line).join('\n')}\n${prefix}$$`
}

function addAlternateDelimiters(source: string, start: number, end: number, edits: Edit[]): void {
  const gap = source.slice(start, end)
  for (const match of gap.matchAll(ALTERNATE_DELIMITER)) {
    const from = start + (match.index ?? 0) + (match[1] ?? '').length
    const to = start + (match.index ?? 0) + match[0].length
    const bracket = match[2] !== undefined
    const inner = (bracket ? match[2] : match[3]) ?? ''
    if (inner.trim() === '') continue
    const marker = texDelimiterMarker(bracket ? 'bracket' : 'paren')
    if (!bracket) {
      edits.push({ start: from, end: to, value: `$${marker}${inner}$` })
      continue
    }
    const prefix = source.slice(source.lastIndexOf('\n', from - 1) + 1, from)
    const body = inner
      .split('\n')
      .map((line, index) => index > 0 && prefix !== '' && line.startsWith(prefix) ? line.slice(prefix.length) : line)
      .join('\n')
      .trim()
    const marked = marker + body
    edits.push({ start: from, end: to, value: displayFence(source, from, to, marked) ?? `$$${marked}$$` })
  }
}

/**
 * An attached opening delimiter (`$$a` on the first line) is read by remark as
 * flow math with metadata. Read it again in phrasing context to find where the
 * formula really ends, keeping list/quote continuations.
 */
function attachedDisplayMath(source: string, start: number, end: number, parse: (text: string) => NoteNode): Edit | undefined {
  if (!/^\$\$[^\s$]/.test(source.slice(start, start + 3))) return undefined
  const offset = start + 2
  let node: NoteNode | undefined = parse(`${source.slice(0, start)}x ${source.slice(start, end)}`)
  while (node?.children !== undefined) {
    node = node.children.find(child =>
      (child.position?.start.offset ?? Number.POSITIVE_INFINITY) <= offset && (child.position?.end.offset ?? 0) > offset)
  }
  const close = node?.position?.end.offset
  if (node?.type !== 'inlineMath' || node.position?.start.offset !== offset || close === undefined) return undefined
  const to = close - 2
  const closingLine = source.slice(source.lastIndexOf('\n', to - 3) + 1, to - 2)
  if (closingLine.replace(/^[>\s]*/, '') === '') return undefined
  const value = displayFence(source, start, to, node.value ?? '')
  return value === undefined ? undefined : { start, end: to, value, reparseTail: true }
}

function mathEdits(tree: NoteNode, source: string, parse: (text: string) => NoteNode): Edit[] {
  const edits: Edit[] = []
  const alternate = /\\[[(]/.test(source)
  let cursor = 0
  const protect = (start: number, end: number): void => {
    if (alternate) addAlternateDelimiters(source, cursor, start, edits)
    cursor = end
  }
  const visit = (node: NoteNode): void => {
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start === undefined || end === undefined) return
    if (LITERAL_TYPES.has(node.type)) {
      protect(start, end)
      if (node.type === 'math') {
        const attached = attachedDisplayMath(source, start, end, parse)
        if (attached !== undefined) edits.push(attached)
        else if (node.data?.noteClosed !== true) edits.push({ start, end: start, value: '\\' })
      }
      if (
        node.type === 'inlineMath'
        && node.position?.start.line === node.position?.end.line
        && source.startsWith('$$', start)
        && !source.startsWith('$$$', start)
      ) {
        const fence = displayFence(source, start, end, node.value ?? '')
        if (fence !== undefined) edits.push({ start, end, value: fence })
      }
      return
    }
    // Delimiters are allowed in link labels; destinations and titles are not TeX.
    const children = node.children ?? []
    const link = node.type === 'link' || node.type === 'linkReference'
    if (link) protect(start, children[0]?.position?.start.offset ?? end)
    for (const child of children) visit(child)
    if (link) protect(children.at(-1)?.position?.end.offset ?? end, end)
  }
  visit(tree)
  if (alternate) addAlternateDelimiters(source, cursor, source.length, edits)
  return edits.sort((left, right) => left.start - right.start)
}

interface ProcessorLike {
  parser?: (document: string, file: { value?: unknown }) => unknown
  data(): Record<string, unknown>
}

/**
 * Remark plugin. Place it after `remark-math` and `remark-gfm`. An ordinary
 * note takes one parse; only actual delimiter edits need a reparse.
 */
export function remarkNoteSource(this: ProcessorLike): void {
  const parse = this.parser
  if (parse === undefined) return
  const data = this.data() as { fromMarkdownExtensions?: unknown[] }
  data.fromMarkdownExtensions ??= []
  data.fromMarkdownExtensions.push(closingFence)
  this.parser = (document, file) => {
    const read = (source: string, top: boolean, depth: number): NoteNode => {
      const tree = parse(source, file) as NoteNode
      if (depth > 8 || !/\\[[(]|\$\$/.test(source)) return tree
      const edits = mathEdits(tree, source, text => parse(text, file) as NoteNode)
      let out = ''
      let cursor = 0
      for (const edit of edits) {
        if (edit.start < cursor) continue
        out += source.slice(cursor, edit.start) + edit.value
        cursor = edit.end
        // Recovering a flow opener may free a later fence to open its own block.
        if (edit.reparseTail === true) break
      }
      if (out === '') return tree
      const prepared = out + source.slice(cursor)
      if (prepared === source) return tree
      if (top) file.value = prepared
      return read(prepared, top, depth + 1)
    }
    return read(document, true, 0)
  }
}
