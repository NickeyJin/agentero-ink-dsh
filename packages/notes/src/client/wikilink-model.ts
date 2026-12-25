/**
 * Portable Obsidian-style `[[target|alias]]` and `![[embed]]` syntax, remark
 * parser/serializer extension, and Plate Markdown rules.
 * Mirrors Motif `src/lib/wiki/wikilink-model.ts` without external remark deps.
 */
import { createSlatePlugin, type TElement } from 'platejs'

export const WIKILINK_KEY = 'wikiLink'

export const BaseWikiLinkPlugin = createSlatePlugin({
  key: WIKILINK_KEY,
  node: { isElement: true, isInline: true, isVoid: true },
})

export interface WikiSlateNode extends TElement {
  type: typeof WIKILINK_KEY
  value: string
  heading?: string
  alias?: string | null
  embed?: boolean
  children: { text: string }[]
}

/** Strip CommonMark ASCII punctuation escapes (`\_` → `_`, `\|` → `|`, etc.). */
export function unescapeWikiLinkText(raw: string): string {
  return raw.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1')
}

/** Escape `\` `]` `[` and (outside table cells where divider is `\|`) `|`. */
export function escapeWikiLinkAlias(alias: string, escapePipe = true): string {
  return escapePipe
    ? alias.replace(/[\\[\]|]/g, '\\$&')
    : alias.replace(/[\\[\]]/g, '\\$&').replace(/\|/g, '\\|')
}

/**
 * Split a wikilink main target (without alias) into `{ target, heading }`.
 * Supports `#heading`, `#page=N`, `#mark=<id>`, `^block`, and `@annotationId` sugar.
 */
export function splitWikiLinkTarget(raw: string): { target: string, heading: string } {
  const text = unescapeWikiLinkText(raw).trim()
  const hashIndex = text.indexOf('#')
  if (hashIndex >= 0) {
    return {
      target: text.slice(0, hashIndex),
      heading: text.slice(hashIndex + 1),
    }
  }
  const atIndex = text.lastIndexOf('@')
  if (atIndex >= 0) {
    const id = text.slice(atIndex + 1).trim()
    if (id.length > 0 && /^[\p{L}\p{N}_-]+$/u.test(id)) {
      return {
        target: text.slice(0, atIndex),
        heading: `@${id}`,
      }
    }
  }
  return { target: text, heading: '' }
}

function findWikiLinkAliasSeparator(raw: string): number {
  for (let index = 0; index < raw.length; index += 1) {
    if (raw[index] !== '|') continue
    let backslashes = 0
    for (let cursor = index - 1; cursor >= 0 && raw[cursor] === '\\'; cursor -= 1) {
      backslashes += 1
    }
    if (backslashes % 2 === 0) return index
  }
  return -1
}

/** Full target string (`value` + `#heading` or `@id`) sent to `/agentero/api/wiki/resolve`. */
export function wikiLinkFullTarget(node: { value: string, heading?: string | null }): string {
  const value = node.value ?? ''
  const heading = node.heading ?? ''
  if (!heading) return value
  if (heading.startsWith('@')) return value ? `${value}${heading}` : heading
  return value ? `${value}#${heading}` : `#${heading}`
}

/** Convert a structured wikilink node back to portable Markdown text. */
export function wikiLinkToMarkdown(
  node: {
    value: string
    heading?: string | null
    alias?: string | null
    embed?: boolean
  },
  inTableCell = false,
): string {
  const target = wikiLinkFullTarget(node)
  const divider = inTableCell ? '\\|' : '|'
  const alias = node.alias ? `${divider}${escapeWikiLinkAlias(node.alias, !inTableCell)}` : ''
  return `${node.embed ? '!' : ''}[[${target}${alias}]]`
}

export function parseWikiLinkBody(body: string, embed: boolean): WikiSlateNode | null {
  let pipe = findWikiLinkAliasSeparator(body)
  let separatorLen = 1
  // Fallback when raw table syntax `[[a\|b]]` is passed directly outside remark-gfm.
  if (pipe < 0) {
    const escapedPipe = body.indexOf('\\|')
    if (escapedPipe >= 0) {
      pipe = escapedPipe
      separatorLen = 2
    }
  }
  const targetWithHeading = pipe < 0 ? body : body.slice(0, pipe)
  const rawAlias = pipe < 0 ? null : body.slice(pipe + separatorLen)
  const aliasText = rawAlias === null ? null : unescapeWikiLinkText(rawAlias)
  if (targetWithHeading.endsWith('#') || aliasText === '') return null
  const { target, heading } = splitWikiLinkTarget(targetWithHeading)
  if (target === '' && heading === '') return null
  return {
    type: WIKILINK_KEY,
    value: target,
    ...(heading !== '' ? { heading } : {}),
    ...(aliasText !== null ? { alias: aliasText } : {}),
    ...(embed ? { embed: true } : {}),
    children: [{ text: '' }],
  }
}

/** Parse a complete `[[...]]` or `![[...]]` token, or `null` if incomplete/invalid. */
export function parseWikiLinkMarkdown(raw: string): WikiSlateNode | null {
  const match = /^(!?)\[\[((?:\\.|[^\]\\\n])+)\]\]$/.exec(raw.trim())
  if (match === null) return null
  return parseWikiLinkBody(match[2] ?? '', match[1] === '!')
}

export function isWikiLinkNode(node: unknown): node is WikiSlateNode {
  return (
    typeof node === 'object'
    && node !== null
    && (node as { type?: unknown }).type === WIKILINK_KEY
    && typeof (node as { value?: unknown }).value === 'string'
  )
}

interface MdWikiNode {
  type: string
  value?: string
  heading?: string
  alias?: string | null
  embed?: boolean
  children?: MdWikiNode[]
}

const SKIP_CONTAINERS = new Set(['code', 'inlineCode', 'math', 'inlineMath', 'html', 'definition'])
const WIKI_TOKEN_RE = /(!?)\[\[((?:\\.|[^\]\\\n])+)\]\]/g

function splitTextWikiLinks(value: string): MdWikiNode[] {
  if (!value.includes('[[')) return [{ type: 'text', value }]
  const out: MdWikiNode[] = []
  let cursor = 0
  for (const match of value.matchAll(WIKI_TOKEN_RE)) {
    const start = match.index ?? 0
    const raw = match[0]
    const embed = match[1] === '!'
    const body = match[2] ?? ''
    const parsed = parseWikiLinkBody(body, embed)
    if (parsed === null) continue
    if (start > cursor) {
      out.push({ type: 'text', value: value.slice(cursor, start) })
    }
    out.push({
      type: WIKILINK_KEY,
      value: parsed.value,
      heading: parsed.heading,
      alias: parsed.alias ?? null,
      embed: parsed.embed === true,
    })
    cursor = start + raw.length
  }
  if (out.length === 0) return [{ type: 'text', value }]
  if (cursor < value.length) {
    out.push({ type: 'text', value: value.slice(cursor) })
  }
  return out
}

function transformWikiLinks(node: MdWikiNode): void {
  if (SKIP_CONTAINERS.has(node.type) || !Array.isArray(node.children)) return
  node.children = node.children.flatMap((child) => {
    if (child.type === 'text' && typeof child.value === 'string' && child.value.includes('[[')) {
      return splitTextWikiLinks(child.value)
    }
    transformWikiLinks(child)
    return [child]
  })
}

interface RemarkProcessorLike {
  data(): Record<string, unknown[] | undefined>
}

/**
 * Remark plugin that parses `[[target|alias]]` / `![[embed]]` in prose & tables
 * and registers a literal `toMarkdown` serializer so underscores are never
 * escaped and table cell pipes stay escaped as `\|`.
 */
export function remarkWikiLinks(this: RemarkProcessorLike): (tree: MdWikiNode) => void {
  const data = this.data()
  const write = (node: MdWikiNode, _parent: unknown, state: { stack?: string[] }): string => {
    const inTable = Array.isArray(state?.stack) && state.stack.includes('tableCell')
    return wikiLinkToMarkdown({
      value: node.value ?? '',
      heading: node.heading,
      alias: node.alias,
      embed: node.embed === true,
    }, inTable)
  }
  const ext = { handlers: { [WIKILINK_KEY]: write } }
  if (Array.isArray(data.toMarkdownExtensions)) data.toMarkdownExtensions.push(ext)
  else data.toMarkdownExtensions = [ext]
  return (tree: MdWikiNode) => {
    transformWikiLinks(tree)
  }
}

export const wikiLinkRules = {
  [WIKILINK_KEY]: {
    deserialize: (mdastNode: MdWikiNode): WikiSlateNode => ({
      type: WIKILINK_KEY,
      value: mdastNode.value ?? '',
      ...(mdastNode.heading ? { heading: mdastNode.heading } : {}),
      ...(mdastNode.alias ? { alias: mdastNode.alias } : {}),
      ...(mdastNode.embed ? { embed: true } : {}),
      children: [{ text: '' }],
    }),
    serialize: (node: WikiSlateNode): MdWikiNode => ({
      type: WIKILINK_KEY,
      value: node.value ?? '',
      heading: node.heading,
      alias: node.alias ?? null,
      embed: node.embed === true,
    }),
  },
}
