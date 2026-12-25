/**
 * `==highlighted text==` inline mark scanning, remark parser/serializer,
 * Plate Markdown rule, and live `==text==` input rule.
 * Mirrors Motif `src/lib/markdown/highlight-scan.ts`, `highlight.ts`, and
 * `highlight-input-rule.ts`.
 */
import {
  convertChildrenDeserialize,
  type DeserializeMdOptions,
  type MdDecoration,
} from '@platejs/markdown'
import {
  defineInputRule,
  getPluginType,
  KEYS,
  matchDelimitedInline,
  type SlateEditor,
} from 'platejs'

export interface HighlightTextRun {
  text: string
  highlight: boolean
}

const DELIMITER = '=='

function isSpace(character: string | undefined): boolean {
  return character === undefined || /\s/.test(character)
}

function findOpen(value: string, from: number): number {
  for (let index = from; index + 1 < value.length; index += 1) {
    if (value[index] !== '=' || value[index + 1] !== '=') continue
    if (index > 0 && value[index - 1] === '=') continue
    const content = value[index + 2]
    if (content === '=' || isSpace(content)) continue
    return index
  }
  return -1
}

function findClose(value: string, from: number): number {
  for (let index = from; index + 1 < value.length; index += 1) {
    if (value[index] === '\n') return -1
    if (value[index] !== '=' || value[index + 1] !== '=') continue
    if (index > 0 && value[index - 1] === '=') continue
    if (index + 2 < value.length && value[index + 2] === '=') continue
    if (isSpace(value[index - 1])) continue
    return index
  }
  return -1
}

/**
 * Split plain text into highlight / non-highlight runs. Supports CJK without
 * surrounding whitespace (`前面==高亮==后面`) while ignoring `===` and padded `== x ==`.
 */
export function splitHighlightText(value: string): HighlightTextRun[] {
  if (value === '') return []
  if (!value.includes(DELIMITER)) return [{ text: value, highlight: false }]

  const runs: HighlightTextRun[] = []
  let index = 0
  while (index < value.length) {
    const open = findOpen(value, index)
    if (open < 0) break
    const close = findClose(value, open + DELIMITER.length)
    if (close < 0) break
    if (open > index) {
      runs.push({ text: value.slice(index, open), highlight: false })
    }
    runs.push({
      text: value.slice(open + DELIMITER.length, close),
      highlight: true,
    })
    index = close + DELIMITER.length
  }
  if (index < value.length) {
    runs.push({ text: value.slice(index), highlight: false })
  }
  return runs
}

interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
}

const SKIP_CONTAINERS = new Set(['code', 'inlineCode', 'math', 'inlineMath', 'html', 'definition'])

function highlightRuns(value: string): MdNode[] {
  return splitHighlightText(value).map(run =>
    run.highlight
      ? { type: 'mark', children: [{ type: 'text', value: run.text }] }
      : { type: 'text', value: run.text })
}

function transformHighlight(node: MdNode): void {
  if (SKIP_CONTAINERS.has(node.type) || !Array.isArray(node.children)) return
  node.children = node.children.flatMap((child) => {
    if (child.type === 'text' && typeof child.value === 'string' && child.value.includes(DELIMITER)) {
      return highlightRuns(child.value)
    }
    transformHighlight(child)
    return [child]
  })
}

interface ToMarkdownState {
  enter(type: string): () => void
  containerPhrasing(node: MdNode, info: unknown): string
}

interface RemarkProcessorLike {
  data(): Record<string, unknown[] | undefined>
}

/**
 * Remark plugin that parses `==text==` into `mark` nodes and serializes `mark`
 * nodes back as `==text==`.
 */
export function remarkHighlightMark(this: RemarkProcessorLike): (tree: MdNode) => void {
  const data = this.data()
  const ext = {
    handlers: {
      mark(node: MdNode, _parent: unknown, state: ToMarkdownState, info: unknown): string {
        const exit = state.enter('mark')
        const value = state.containerPhrasing(node, {
          ...(typeof info === 'object' && info !== null ? info : {}),
          before: '=',
          after: '=',
        })
        exit()
        return `==${value}==`
      },
    },
  }
  if (Array.isArray(data.toMarkdownExtensions)) data.toMarkdownExtensions.push(ext)
  else data.toMarkdownExtensions = [ext]
  return (tree: MdNode) => {
    transformHighlight(tree)
  }
}

export const highlightMarkdownRule = {
  mark: true,
  deserialize: (mdastNode: MdNode, deco: MdDecoration, options: DeserializeMdOptions) =>
    convertChildrenDeserialize(
      (mdastNode.children ?? []) as never,
      {
        [options.editor ? getPluginType(options.editor, KEYS.highlight) : KEYS.highlight]: true,
        ...deco,
      },
      options,
    ),
  serialize: () => ({ type: 'mark' }),
}

function isLiteralContext(editor: SlateEditor): boolean {
  if (editor.selection === null) return false
  const codeBlock = editor.api.above({
    match: { type: editor.getType(KEYS.codeBlock) },
  })
  if (codeBlock !== undefined) return true
  const leaf = editor.api.node(editor.selection.anchor.path)?.[0] as Record<string, unknown> | undefined
  return Boolean(leaf?.[editor.getType(KEYS.code)])
}

function charBefore(editor: SlateEditor, at: { path: number[], offset: number }): string | undefined {
  const before = editor.api.before(at, { distance: 1, unit: 'character' })
  if (before === undefined) return undefined
  return editor.api.string({ anchor: before, focus: at })
}

/** Live `==text==` input rule (supports CJK without surrounding whitespace). */
export const highlightInputRule = defineInputRule({
  target: 'insertText',
  enabled: ({ editor }) => !isLiteralContext(editor),
  priority: 100,
  trigger: '=',
  resolve: (context) => {
    if (context.text !== '=' || context.options?.at !== undefined) return
    if (!context.getBlockStartText()?.endsWith(context.text)) return
    const match = matchDelimitedInline(context, {
      close: '=',
      open: '==',
      requireClosingDelimiter: false,
      trim: 'allow',
    })
    if (!match) return
    const content = match.content.slice(0, -context.text.length)
    if (!content || content.trim() !== content) return
    if (charBefore(context.editor, match.deleteRange.anchor) === '=') return
    return { content, deleteRange: match.deleteRange }
  },
  apply: ({ editor }, match) => {
    const { anchor: openerStart } = match.deleteRange
    const caret = editor.selection?.anchor
    if (caret === undefined) return false
    const contentStart = editor.api.after(openerStart, { distance: 2, unit: 'character' })
    const contentEnd = editor.api.before(caret, { distance: 1, unit: 'character' })
    if (contentStart === undefined || contentEnd === undefined) return false

    const highlight = editor.getType(KEYS.highlight)
    editor.tf.delete({ at: { anchor: contentEnd, focus: caret } })
    editor.tf.select({ anchor: contentStart, focus: contentEnd })
    editor.tf.addMark(highlight, true)
    editor.tf.collapse({ edge: 'end' })
    editor.tf.removeMarks([highlight], { shouldChange: false })
    editor.tf.delete({ at: { anchor: openerStart, focus: contentStart } })
    return true
  },
})
