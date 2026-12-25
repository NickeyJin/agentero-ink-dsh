/**
 * Markdown pipeline shared by the Vault notes panel, the PDF paper-note rail,
 * read-only note embed projections, and Node unit tests.
 * Mirrors Motif `deserialize-md.ts` / `serialize.ts` / `markdown-kit.tsx`.
 * This module has no React imports so tests can load it in Node.
 */
import { defaultRules, MarkdownPlugin, type MdRules } from '@platejs/markdown'
import {
  ElementApi,
  KEYS,
  TextApi,
  type AnyPluginConfig,
  type Descendant,
  type SlateEditor,
  type TElement,
  type TEquationElement,
  type TText,
  type Value,
} from 'platejs'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { CALLOUT_KEY, obsidianCalloutRules, remarkCallouts } from './callout'
import { COLUMN_GROUP_KEY, COLUMN_KEY, columnsRules, remarkColumns } from './columns'
import { highlightMarkdownRule, remarkHighlightMark } from './highlight'
import { imgMarkdownRule } from './image'
import {
  hasTexDelimiterMark,
  readTexDelimiter,
  remarkNoteSource,
  stripTexDelimiterMarks,
  type TexDelimiter,
} from './markdown-source'
import { repairNoteEquation } from './math'
import { remarkWikiLinks, wikiLinkRules } from './wikilink-model'

/**
 * Pipeline order matters:
 * 1. `remarkMath` + `remarkGfm` register micromark syntax extensions.
 * 2. `remarkNoteSource` normalizes `\[…\]` / `\(…\)` and compact `$$…$$`.
 * 3. `remarkColumns` extracts `::::columns` / `:::columns` containers using the math-aware parser.
 * 4. `remarkHighlightMark`, `remarkWikiLinks`, and `remarkCallouts` transform mdast nodes and attach `toMarkdownExtensions`.
 */
import remarkCjkFriendly from 'remark-cjk-friendly'

export const noteRemarkPlugins = [
  remarkCjkFriendly,
  remarkMath,
  remarkGfm,
  remarkNoteSource,
  remarkColumns,
  remarkHighlightMark,
  remarkWikiLinks,
  remarkCallouts,
] as unknown as never[]

type DelimitedEquation = TEquationElement & { texDelimiter?: TexDelimiter }

function delimiterOf(node: TEquationElement): TexDelimiter | undefined {
  const value = (node as DelimitedEquation).texDelimiter
  return value === 'bracket' || value === 'paren' ? value : undefined
}

function isEmptyText(child: Descendant): boolean {
  return TextApi.isText(child) && child.text === ''
}

function isMarkedEmptyText(child: Descendant): boolean {
  return isEmptyText(child) && Object.keys(child).length > 1
}

const serializeParagraph = defaultRules.p?.serialize

const paragraphMarkdownRule: NonNullable<MdRules['p']> = {
  ...defaultRules.p,
  ...(!serializeParagraph
    ? {}
    : {
        serialize: (node, options) => {
          if (!node.children.some(isMarkedEmptyText)) {
            return serializeParagraph(node, options)
          }
          const children = node.children.every(isEmptyText)
            ? [{ text: '' }]
            : node.children.map(child => (isMarkedEmptyText(child) ? { text: '' } : child))
          return serializeParagraph({ ...node, children }, options)
        },
      }),
}

/**
 * `\[…\]` / `\(…\)` equations, `==highlight==`, `[[wikilink]]` / `![[embed]]`,
 * `> [!CALLOUT]`, `::::columns`, and `![alt|width](url)` rules.
 */
export const noteMarkdownRules = {
  p: paragraphMarkdownRule,
  equation: {
    serialize: (node: TEquationElement) => {
      const tex = node.texExpression ?? ''
      const delimiter = delimiterOf(node)
      if (tex.trim() !== '' && delimiter === 'bracket') return { type: 'html', value: `\\[\n${tex}\n\\]` }
      if (tex.trim() !== '' && delimiter === 'paren') return { type: 'html', value: `\\(${tex}\\)` }
      return { type: 'math', value: tex }
    },
  },
  inline_equation: {
    serialize: (node: TEquationElement) => {
      const tex = node.texExpression ?? ''
      const delimiter = delimiterOf(node)
      if (tex.trim() !== '' && delimiter === 'bracket') return { type: 'html', value: `\\[${tex}\\]` }
      if (tex.trim() !== '' && delimiter === 'paren') return { type: 'html', value: `\\(${tex}\\)` }
      return { type: 'inlineMath', value: tex }
    },
  },
  highlight: highlightMarkdownRule,
  ...wikiLinkRules,
  ...obsidianCalloutRules,
  ...columnsRules,
  img: imgMarkdownRule,
} as unknown as MdRules

/** Same stringify choices as Motif `noteStringifyOptions`, so both apps write the same Markdown. */
export const noteStringifyOptions = {
  rule: '*',
  setext: false,
  fences: true,
} as const

/** Markdown plugin configured for notes. Add it after the node plugins. */
export const noteMarkdownPlugin: AnyPluginConfig = MarkdownPlugin.configure({
  options: {
    remarkPlugins: noteRemarkPlugins,
    remarkStringifyOptions: noteStringifyOptions,
    rules: noteMarkdownRules,
  },
})

const FENCE_LINE = /^(?:[ \t]*(?:>[ \t]?)*)*(?:[-*+][ \t]+|\d{1,9}[.)][ \t]+)?[ \t]*(`{3,}|~{3,})/
const ESCAPED_WIKI_LINK = /(!?)\\\[\\\[((?:\\.|[^\]\\\n])+)\]\]/g

function restoreWikiLinksInLine(line: string): string {
  if (!line.includes('\\[\\[')) return line
  return line.split(/(`+[^`]*`+)/).map((part, index) => index % 2 === 1
    ? part
    : part.replace(ESCAPED_WIKI_LINK, (_match, bang: string, body: string) => `${bang}[[${body}]]`)).join('')
}

/**
 * Fallback unescaper if a partial/malformed wikilink stayed literal text and
 * remark-stringify escaped its opening brackets. Code spans/fences stay untouched.
 */
export function restoreWikiLinks(markdown: string): string {
  if (!markdown.includes('\\[\\[')) return markdown
  let fence: { char: string, length: number } | undefined
  return markdown.split('\n').map((line) => {
    const marker = FENCE_LINE.exec(line)?.[1]
    if (fence !== undefined) {
      if (marker !== undefined && marker[0] === fence.char && marker.length >= fence.length) fence = undefined
      return line
    }
    if (marker !== undefined) {
      fence = { char: marker[0] ?? '`', length: marker.length }
      return line
    }
    if (/^(?: {4}|\t)/.test(line)) return line
    return restoreWikiLinksInLine(line)
  }).join('\n')
}

/** TeX KaTeX renders only in display mode (`\tag`, `align`, …). */
const INLINE_DISPLAY_ONLY =
  /(?<!\\)\\tag\*?(?![a-zA-Z])|(?<!\\)\\begin\{(?:align|alignat|eqnarray|equation|flalign|gather|multline)\*?\}/

const BLOCK_CONTAINERS = new Set(['blockquote', CALLOUT_KEY, COLUMN_GROUP_KEY, COLUMN_KEY])

/** Move the parser's delimiter marks onto equation nodes and repair escaped TeX. */
function adoptTexDelimiters(nodes: Descendant[]): void {
  for (const node of nodes) {
    if (TextApi.isText(node)) {
      if (hasTexDelimiterMark(node.text)) node.text = stripTexDelimiterMarks(node.text)
      continue
    }
    if (!ElementApi.isElement(node)) continue
    const element = node as TElement
    if ((element.type === KEYS.equation || element.type === KEYS.inlineEquation) && typeof (element as DelimitedEquation).texExpression === 'string') {
      const equation = element as DelimitedEquation
      const { tex, delimiter } = readTexDelimiter(equation.texExpression)
      equation.texExpression = repairNoteEquation(tex, element.type === KEYS.equation || INLINE_DISPLAY_ONLY.test(tex))
      if (delimiter !== undefined) equation.texDelimiter = delimiter
    }
    adoptTexDelimiters(element.children as Descendant[])
  }
}

function displayOnlyInline(node: Descendant): node is DelimitedEquation {
  const element = node as DelimitedEquation & { type?: string }
  return element.type === KEYS.inlineEquation
    && typeof element.texExpression === 'string'
    && INLINE_DISPLAY_ONLY.test(element.texExpression)
}

function trimmedRun(run: Descendant[]): Descendant[] {
  const out = [...run]
  const first = out[0]
  if (first !== undefined && TextApi.isText(first)) out[0] = { ...first, text: first.text.replace(/^\s+/, '') }
  const last = out[out.length - 1]
  if (last !== undefined && TextApi.isText(last)) out[out.length - 1] = { ...last, text: last.text.replace(/\s+$/, '') }
  return out
}

function promoteParagraph(paragraph: TElement): TElement[] {
  const out: TElement[] = []
  let run: Descendant[] = []
  const flush = (): void => {
    const trimmed = trimmedRun(run)
    if (trimmed.some(child => !TextApi.isText(child) || (child as TText).text !== '')) {
      const { id: _id, ...rest } = paragraph as TElement & { id?: string }
      out.push({ ...rest, children: trimmed } as TElement)
    }
    run = []
  }
  for (const child of paragraph.children) {
    if (displayOnlyInline(child)) {
      flush()
      out.push({
        type: KEYS.equation,
        texExpression: child.texExpression,
        ...(child.texDelimiter === undefined ? {} : { texDelimiter: child.texDelimiter }),
        children: [{ text: '' }],
      } as TElement)
      continue
    }
    run.push(child)
  }
  flush()
  return out
}

/** Inline formulas with display-only TeX become block equations, where they render. */
export function promoteDisplayOnlyInlineEquations(value: Value): Value {
  return value.flatMap<TElement>((node) => {
    const element = node as TElement
    if (element.type === KEYS.p && Array.isArray(element.children) && element.children.some(displayOnlyInline)) {
      return promoteParagraph(element)
    }
    if (BLOCK_CONTAINERS.has(element.type) && Array.isArray(element.children)) {
      return [{ ...element, children: promoteDisplayOnlyInlineEquations(element.children as Value) } as TElement]
    }
    return [element]
  })
}

/** Parse a note body (frontmatter already split off). Never throws. */
export function deserializeNoteMarkdown(editor: SlateEditor, body: string): Value {
  if (body.trim() === '') return [{ type: KEYS.p, children: [{ text: '' }] }]
  try {
    const value = editor.getApi(MarkdownPlugin).markdown.deserialize(body, {
      withoutMdx: true,
      onError(error) {
        throw error
      },
    })
    adoptTexDelimiters(value)
    return promoteDisplayOnlyInlineEquations(value)
  } catch {
    return [{ type: KEYS.p, children: [{ text: body }] }]
  }
}

/** Serialize the editor (or a given value) back to Markdown. */
export function serializeNoteMarkdown(editor: SlateEditor, value?: Value): string {
  return restoreWikiLinks(editor.getApi(MarkdownPlugin).markdown.serialize(value === undefined ? undefined : { value }))
}
