/**
 * GFM / Obsidian Callout blocks (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`,
 * `[!WARNING]`, `[!CAUTION]`, etc.) with clean blockquote Markdown round-trip.
 * Mirrors Motif `src/lib/markdown/callout.ts`.
 */
import {
  convertChildrenDeserialize,
  convertNodesSerialize,
  type DeserializeMdOptions,
  type MdDecoration,
  type MdRules,
  type SerializeMdOptions,
} from '@platejs/markdown'
import { createSlatePlugin, KEYS, type SlateEditor, type TElement } from 'platejs'

export const CALLOUT_KEY = KEYS.callout ?? 'callout'

export const BaseCalloutPlugin = createSlatePlugin({
  key: CALLOUT_KEY,
  node: { isElement: true },
})

export interface TCalloutElement extends TElement {
  type: string
  calloutType?: string
  calloutTypeRaw?: string
  title?: string
}

interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
  calloutType?: string
  calloutTypeRaw?: string
  title?: string
  position?: {
    start?: { offset?: number }
  }
}

export interface CalloutMarker {
  type: string
  typeRaw: string
  title?: string
}

const CALLOUT_MARKER_RE = /^\[!([A-Za-z0-9_-]+)\](?:[ \t]+(.*?))?[ \t]*$/

export function parseCalloutMarker(line: string): CalloutMarker | null {
  const match = CALLOUT_MARKER_RE.exec(line)
  if (match === null) return null
  const typeRaw = match[1] ?? 'NOTE'
  const title = match[2]?.trim()
  return {
    type: typeRaw.toLowerCase(),
    typeRaw,
    ...(title ? { title } : {}),
  }
}

function calloutFromBlockquote(node: MdNode, source: string): MdNode | null {
  if (node.type !== 'blockquote') return null
  const firstParagraph = node.children?.[0]
  const firstText = firstParagraph?.children?.[0]
  if (
    firstParagraph?.type !== 'paragraph'
    || firstText?.type !== 'text'
    || typeof firstText.value !== 'string'
  ) {
    return null
  }
  const sourceOffset = firstText.position?.start?.offset
  if (sourceOffset !== undefined && source.slice(sourceOffset, sourceOffset + 3) === '\\[!') {
    return null
  }

  const newline = firstText.value.indexOf('\n')
  const header = newline < 0 ? firstText.value : firstText.value.slice(0, newline)
  const marker = parseCalloutMarker(header)
  if (marker === null) return null

  const body = [...(node.children ?? [])]
  if (newline < 0) {
    const paragraphChildren = firstParagraph.children ?? []
    if (paragraphChildren.length === 1) {
      body.shift()
    } else if (paragraphChildren[1]?.type === 'break') {
      const bodyChildren = paragraphChildren.slice(2)
      if (bodyChildren.length > 0) {
        body[0] = { ...firstParagraph, children: bodyChildren }
      } else {
        body.shift()
      }
    } else {
      // Inline node (math, highlight, wikilink) followed `[!TYPE]` on the same line:
      // only valid if there was a newline at the end of firstText, which newline < 0 excludes.
      return null
    }
  } else {
    const bodyPrefix = firstText.value.slice(newline + 1)
    const paragraphChildren = [...(firstParagraph.children ?? [])]
    if (bodyPrefix !== '') {
      paragraphChildren[0] = { ...firstText, value: bodyPrefix }
    } else {
      paragraphChildren.shift()
    }
    if (paragraphChildren.length > 0) {
      body[0] = { ...firstParagraph, children: paragraphChildren }
    } else {
      body.shift()
    }
  }

  return {
    type: CALLOUT_KEY,
    calloutType: marker.type,
    calloutTypeRaw: marker.typeRaw,
    ...(marker.title !== undefined ? { title: marker.title } : {}),
    children: body,
  }
}

function transformCalloutTree(node: MdNode, source: string): void {
  if (!Array.isArray(node.children)) return
  node.children = node.children.map((child) => {
    const replacement = calloutFromBlockquote(child, source)
    if (replacement !== null) {
      transformCalloutTree(replacement, source)
      return replacement
    }
    transformCalloutTree(child, source)
    return child
  })
}

export function remarkCallouts(): (tree: MdNode, file?: { value?: unknown }) => void {
  return (tree: MdNode, file?: { value?: unknown }) => {
    const source = typeof file?.value === 'string' ? file.value : ''
    transformCalloutTree(tree, source)
  }
}

function isSingleEmptyParagraph(nodes: readonly TElement[]): boolean {
  if (nodes.length !== 1) return false
  const first = nodes[0]
  if (first?.type !== KEYS.p || first.children.length !== 1) return false
  const leaf = first.children[0] as { text?: unknown } | undefined
  return typeof leaf?.text === 'string' && leaf.text === ''
}

export const obsidianCalloutRules: MdRules = {
  [CALLOUT_KEY]: {
    deserialize: (node: MdNode, deco: MdDecoration, options: DeserializeMdOptions): TCalloutElement => {
      const children = convertChildrenDeserialize((node.children ?? []) as never, deco, options)
      return {
        type: CALLOUT_KEY,
        calloutType: node.calloutType ?? 'note',
        calloutTypeRaw: node.calloutTypeRaw ?? node.calloutType?.toUpperCase() ?? 'NOTE',
        ...(node.title !== undefined ? { title: node.title } : {}),
        children: children.length > 0 ? children : [{ type: KEYS.p, children: [{ text: '' }] }],
      }
    },
    serialize: (node: TCalloutElement, options: SerializeMdOptions) => {
      const typeRaw = node.calloutTypeRaw || (node.calloutType ? node.calloutType.toUpperCase() : 'NOTE')
      const title = node.title ? ` ${node.title}` : ''
      const children = node.children as TElement[]
      const serializedBody = isSingleEmptyParagraph(children)
        ? []
        : convertNodesSerialize(node.children, options)
      return {
        type: 'blockquote',
        children: [
          {
            type: 'paragraph',
            children: [{ type: 'html', value: `[!${typeRaw}]${title}` }],
          },
          ...serializedBody,
        ],
      }
    },
  },
}

export function updateCalloutMetadata(
  editor: SlateEditor,
  element: TElement,
  metadata: { title: string, typeRaw: string },
): boolean {
  const marker = parseCalloutMarker(`[!${metadata.typeRaw.trim()}]`)
  const path = editor.api.findPath(element)
  if (marker === null || path === undefined) return false
  editor.tf.setNodes(
    {
      calloutType: marker.type,
      calloutTypeRaw: marker.typeRaw,
      title: metadata.title.trim() || undefined,
    },
    { at: path },
  )
  return true
}
