/**
 * Multi-column container (`::::columns` / `:::columns` with `:::col`) for
 * side-by-side 2-column & 3-column layouts in Rich mode with clean Markdown
 * round-trip. Mirrors Motif `src/lib/markdown/columns.ts`.
 */
import {
  convertChildrenDeserialize,
  convertNodesSerialize,
  type DeserializeMdOptions,
  type MdDecoration,
  type MdRules,
  type SerializeMdOptions,
} from '@platejs/markdown'
import {
  createSlatePlugin,
  KEYS,
  type NodeEntry,
  type SlateEditor,
  type TElement,
} from 'platejs'

export const COLUMN_GROUP_KEY = 'column_group'
export const COLUMN_KEY = 'column'
export const MAX_COLUMNS = 10

export const BaseColumnGroupPlugin = createSlatePlugin({
  key: COLUMN_GROUP_KEY,
  node: { isElement: true },
})

export const BaseColumnPlugin = createSlatePlugin({
  key: COLUMN_KEY,
  node: { isElement: true },
})

export interface TColumnElement extends TElement {
  type: typeof COLUMN_KEY
  width: string
}

export interface TColumnGroupElement extends TElement {
  type: typeof COLUMN_GROUP_KEY
  children: TColumnElement[]
}

interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
}

const FENCE_RE = /^[ \t]*(`{3,}|~{3,})/
const COL_GROUP_OPEN_RE = /^[ \t]*(:{3,})columns(?:[ \t]+.*)?$/
const COL_OPEN_RE = /^[ \t]*:{3,}col(?:umn)?(?:[ \t]+.*)?$/
const COL_CLOSE_ANY_RE = /^[ \t]*(:{3,})[ \t]*$/
const TOKEN_PREFIX = 'AGENTEROCOLGROUPTOKEN_'

interface ExtractedColumns {
  rewritten: string
  groups: string[][]
}

function nextNonEmptyLine(lines: readonly string[], from: number): string | undefined {
  for (let index = from; index < lines.length; index += 1) {
    const trimmed = (lines[index] ?? '').trim()
    if (trimmed !== '') return lines[index]
  }
  return undefined
}

/**
 * Scan top-level `::::columns ... ::::` and `:::columns ... :::` blocks outside
 * fenced code blocks and replace each with a block token so the active remark
 * parser can parse both the surrounding document and each column's inner Markdown.
 */
export function extractColumnBlocks(source: string): ExtractedColumns {
  if (!source.includes(':::')) return { rewritten: source, groups: [] }
  const lines = source.split('\n')
  const out: string[] = []
  const groups: string[][] = []
  let fence: { char: string, length: number } | undefined

  let index = 0
  while (index < lines.length) {
    const line = lines[index] ?? ''
    const fenceMatch = FENCE_RE.exec(line)?.[1]
    if (fence !== undefined) {
      if (fenceMatch !== undefined && fenceMatch[0] === fence.char && fenceMatch.length >= fence.length && line.slice(line.indexOf(fenceMatch) + fenceMatch.length).trim() === '') {
        fence = undefined
      }
      out.push(line)
      index += 1
      continue
    }
    if (fenceMatch !== undefined) {
      fence = { char: fenceMatch[0] ?? '`', length: fenceMatch.length }
      out.push(line)
      index += 1
      continue
    }

    const openMatch = COL_GROUP_OPEN_RE.exec(line)
    if (openMatch === null) {
      out.push(line)
      index += 1
      continue
    }

    const outerColons = (openMatch[1] ?? '::::').length
    const cols: string[][] = []
    let currentCol: string[] | null = null
    let innerFence: { char: string, length: number } | undefined
    let closed = false
    let cursor = index + 1

    while (cursor < lines.length) {
      const inner = lines[cursor] ?? ''
      const innerFenceMatch = FENCE_RE.exec(inner)?.[1]
      if (innerFence !== undefined) {
        if (innerFenceMatch !== undefined && innerFenceMatch[0] === innerFence.char && innerFenceMatch.length >= innerFence.length && inner.slice(inner.indexOf(innerFenceMatch) + innerFenceMatch.length).trim() === '') {
          innerFence = undefined
        }
        currentCol ??= []
        currentCol.push(inner)
        cursor += 1
        continue
      }
      if (innerFenceMatch !== undefined) {
        innerFence = { char: innerFenceMatch[0] ?? '`', length: innerFenceMatch.length }
        currentCol ??= []
        currentCol.push(inner)
        cursor += 1
        continue
      }

      if (COL_OPEN_RE.test(inner)) {
        if (currentCol !== null) cols.push(currentCol)
        currentCol = []
        cursor += 1
        continue
      }

      const closeMatch = COL_CLOSE_ANY_RE.exec(inner)
      if (closeMatch !== null) {
        const colons = (closeMatch[1] ?? '').length
        if (outerColons >= 4) {
          if (colons >= outerColons) {
            if (currentCol !== null) cols.push(currentCol)
            closed = true
            cursor += 1
            break
          }
          // `:::` closes the current `:::col` inside `::::columns`.
          if (currentCol !== null) {
            cols.push(currentCol)
            currentCol = null
          }
          cursor += 1
          continue
        }
        // `:::columns` (3-colon outer): `:::` closes current `:::col` if followed by another `:::col` or `:::`.
        const nextLine = nextNonEmptyLine(lines, cursor + 1)
        if (
          currentCol !== null
          && nextLine !== undefined
          && (COL_OPEN_RE.test(nextLine) || COL_CLOSE_ANY_RE.test(nextLine))
        ) {
          cols.push(currentCol)
          currentCol = null
          cursor += 1
          continue
        }
        if (currentCol !== null) cols.push(currentCol)
        closed = true
        cursor += 1
        break
      }

      currentCol ??= []
      currentCol.push(inner)
      cursor += 1
    }

    if (!closed || cols.length === 0) {
      out.push(line)
      index += 1
      continue
    }

    const groupIndex = groups.length
    groups.push(cols.map(colLines => colLines.join('\n').trim()))
    out.push('', `${TOKEN_PREFIX}${groupIndex}_END`, '')
    index = cursor
  }

  return { rewritten: out.join('\n'), groups }
}

function replaceColumnTokens(node: MdNode, builtGroups: readonly MdNode[]): void {
  if (!Array.isArray(node.children)) return
  node.children = node.children.flatMap((child) => {
    if (
      child.type === 'paragraph'
      && child.children?.length === 1
      && child.children[0]?.type === 'text'
      && typeof child.children[0].value === 'string'
    ) {
      const match = /^AGENTEROCOLGROUPTOKEN_(\d+)_END$/.exec(child.children[0].value.trim())
      if (match !== null) {
        const replacement = builtGroups[Number(match[1])]
        if (replacement !== undefined) return [replacement]
      }
    }
    replaceColumnTokens(child, builtGroups)
    return [child]
  })
}

interface ToMarkdownState {
  containerFlow(node: MdNode, info: unknown): string
}

interface ProcessorLike {
  parser?: (document: string, file: { value?: unknown }) => unknown
  data(): Record<string, unknown[] | undefined>
}

/**
 * Remark plugin that parses `::::columns` / `:::columns` containers (without
 * requiring `remark-directive`) and serializes `column_group` back to Motif's
 * canonical `::::columns` + `:::col` syntax.
 */
export function remarkColumns(this: ProcessorLike): void {
  const data = this.data()
  const ext = {
    handlers: {
      [COLUMN_GROUP_KEY](node: MdNode, _parent: unknown, state: ToMarkdownState, info: unknown): string {
        const cols = (node.children ?? []).map((col) => {
          const inner = state.containerFlow(col, info).trim()
          return inner === '' ? ':::col\n:::' : `:::col\n${inner}\n:::`
        })
        return `::::columns\n${cols.join('\n')}\n::::`
      },
      [COLUMN_KEY](node: MdNode, _parent: unknown, state: ToMarkdownState, info: unknown): string {
        const inner = state.containerFlow(node, info).trim()
        return inner === '' ? ':::col\n:::' : `:::col\n${inner}\n:::`
      },
    },
  }
  if (Array.isArray(data.toMarkdownExtensions)) data.toMarkdownExtensions.push(ext)
  else data.toMarkdownExtensions = [ext]

  const parse = this.parser
  if (parse === undefined) return
  this.parser = (document, file) => {
    if (!document.includes(':::')) return parse(document, file)
    const { rewritten, groups } = extractColumnBlocks(document)
    if (groups.length === 0) return parse(document, file)
    const builtGroups: MdNode[] = groups.map(cols => ({
      type: COLUMN_GROUP_KEY,
      children: cols.map((colSource) => {
        if (colSource.trim() === '') return { type: COLUMN_KEY, children: [] }
        const colFile: { value?: unknown } = { value: colSource }
        const colTree = parse(colSource, colFile) as MdNode
        return {
          type: COLUMN_KEY,
          children: colTree.children ?? [],
        }
      }),
    }))
    file.value = rewritten
    const tree = parse(rewritten, file) as MdNode
    replaceColumnTokens(tree, builtGroups)
    return tree
  }
}

export const columnsRules: MdRules = {
  [COLUMN_GROUP_KEY]: {
    deserialize: (node: MdNode, deco: MdDecoration, options: DeserializeMdOptions): TColumnGroupElement => {
      const children = convertChildrenDeserialize((node.children ?? []) as never, deco, options) as TColumnElement[]
      return {
        type: COLUMN_GROUP_KEY,
        children: children.length >= 2
          ? children
          : [
              ...children,
              ...Array.from({ length: Math.max(0, 2 - children.length) }, () => ({
                type: COLUMN_KEY,
                width: 'auto',
                children: [{ type: KEYS.p, children: [{ text: '' }] }],
              } as TColumnElement)),
            ],
      }
    },
    serialize: (node: TColumnGroupElement, options: SerializeMdOptions) => ({
      type: COLUMN_GROUP_KEY,
      children: convertNodesSerialize(node.children, options),
    }),
  },
  [COLUMN_KEY]: {
    deserialize: (node: MdNode, deco: MdDecoration, options: DeserializeMdOptions): TColumnElement => {
      const children = convertChildrenDeserialize((node.children ?? []) as never, deco, options)
      return {
        type: COLUMN_KEY,
        width: 'auto',
        children: children.length > 0 ? children : [{ type: KEYS.p, children: [{ text: '' }] }],
      }
    },
    serialize: (node: TColumnElement, options: SerializeMdOptions) => ({
      type: COLUMN_KEY,
      children: convertNodesSerialize(node.children, options),
    }),
  },
}

/** Converge column groups: drop empty columns, unwrap single-column groups. */
export function normalizeColumns(
  editor: SlateEditor,
  normalizeNode: (entry: NodeEntry) => void,
): (entry: NodeEntry) => void {
  const repair = (fn: () => void): void => {
    editor.tf.withoutNormalizing(() => {
      editor.tf.withoutSaving(fn)
    })
  }
  return ([node, path]) => {
    const element = node as TElement
    if (path.length !== 1 && !(path.length === 2 && element.type === COLUMN_KEY)) {
      normalizeNode([node, path])
      return
    }
    if (element.type === COLUMN_GROUP_KEY) {
      const children = element.children as TElement[]
      if (children.length === 0) {
        repair(() => { editor.tf.removeNodes({ at: path }) })
        return
      }
      if (children.length === 1) {
        repair(() => { editor.tf.unwrapNodes({ at: path }) })
        return
      }
      if (children.length > MAX_COLUMNS) {
        repair(() => {
          for (let index = children.length - 1; index >= MAX_COLUMNS; index -= 1) {
            editor.tf.liftNodes({ at: [...path, index] })
          }
        })
        return
      }
    }
    if (element.type === COLUMN_KEY) {
      const children = element.children as TElement[]
      if (path.length === 2) {
        if (children.length === 0) {
          repair(() => { editor.tf.removeNodes({ at: path }) })
          return
        }
        normalizeNode([node, path])
        return
      }
      if (path.length === 1) {
        repair(() => { editor.tf.unwrapNodes({ at: path }) })
        return
      }
    }
    normalizeNode([node, path])
  }
}

/** Insert a 2-column or 3-column block at `blockPath` (or current block). */
export function insertColumnGroup(editor: SlateEditor, columnCount = 2, atPath?: number[]): boolean {
  const targetPath = atPath ?? editor.api.block({ highest: true })?.[1]
  const pType = editor.getType(KEYS.p)
  const makeCols = (firstChildren?: TElement['children']): TColumnElement[] =>
    Array.from({ length: Math.max(2, Math.min(MAX_COLUMNS, columnCount)) }, (_item, index) => ({
      type: COLUMN_KEY,
      width: 'auto',
      children: [
        {
          type: pType,
          children: index === 0 && firstChildren !== undefined && firstChildren.length > 0
            ? firstChildren
            : [{ text: '' }],
        },
      ],
    }))

  if (targetPath === undefined) {
    editor.tf.insertNodes({
      type: COLUMN_GROUP_KEY,
      children: makeCols(),
    } as TColumnGroupElement)
    return true
  }

  const entry = editor.api.node(targetPath)
  const block = entry?.[0] as TElement | undefined
  if (block === undefined) return false
  const existingChildren = block.type === pType && Array.isArray(block.children) ? block.children : undefined
  editor.tf.replaceNodes(
    {
      type: COLUMN_GROUP_KEY,
      children: makeCols(existingChildren),
    } as TColumnGroupElement,
    { at: targetPath },
  )
  const firstEnd = editor.api.end([...targetPath, 0, 0])
  if (firstEnd !== undefined) editor.tf.select(firstEnd)
  return true
}
