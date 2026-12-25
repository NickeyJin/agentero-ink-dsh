/**
 * Markdown image helpers and Plate Markdown rule: vault-relative and
 * note-relative asset path resolution, optional Obsidian width suffix
 * (`![caption|480](path)`), and image file detection.
 * Mirrors Motif `src/lib/markdown/image.ts`.
 */
import {
  defaultRules,
  type DeserializeMdOptions,
  type MdDecoration,
  type MdImage,
  type MdRules,
} from '@platejs/markdown'
import { createSlatePlugin, getPluginType, KEYS, type TElement } from 'platejs'

export const BaseImagePlugin = createSlatePlugin({
  key: KEYS.img,
  node: { isElement: true, isVoid: true },
})

export interface TNoteImageElement extends TElement {
  type: 'img'
  url: string
  alt?: string
  title?: string
  width?: number
  caption?: { text: string }[]
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|ico)(?:[?#].*)?$/i

export function isImagePath(path: string): boolean {
  return IMAGE_EXT_RE.test(path.trim())
}

export function isRemoteOrInlineImageUrl(url: string): boolean {
  return /^(?:https?:|data:|blob:)/i.test(url.trim())
}

/** Read raw alt text from a Plate `img` element (`alt` mirror or `caption` source of truth). */
export function readRawImageAlt(element: Record<string, unknown>): string {
  const caption = element.caption
  if (Array.isArray(caption) && caption.length > 0) {
    const joined = caption
      .map(leaf => (leaf !== null && typeof leaf === 'object' && 'text' in leaf
        ? String((leaf as { text?: unknown }).text ?? '')
        : ''))
      .join('')
    if (joined.length > 0) return joined
  }
  return typeof element.alt === 'string' ? element.alt : ''
}

/** Split `caption|420` or `420` into `{ caption, widthPx }`. */
export function parseImageAltAndWidth(rawAlt: string): { caption: string, widthPx?: number } {
  const trimmed = rawAlt.trim()
  const direct = /^([1-9]\d{1,3})(?:x[1-9]\d{1,3})?$/i.exec(trimmed)
  if (direct !== null) {
    return { caption: '', widthPx: Number(direct[1]) }
  }
  const pipe = /^(.*?)\|([1-9]\d{1,3})(?:x[1-9]\d{1,3})?$/i.exec(rawAlt)
  if (pipe !== null) {
    return { caption: (pipe[1] ?? '').trimEnd(), widthPx: Number(pipe[2]) }
  }
  return { caption: rawAlt }
}

export function formatImageAltAndWidth(caption: string, widthPx?: number): string {
  const cleanCaption = caption.trim()
  if (widthPx === undefined || !Number.isFinite(widthPx) || widthPx <= 0) return cleanCaption
  const rounded = Math.round(widthPx)
  return cleanCaption === '' ? String(rounded) : `${cleanCaption}|${rounded}`
}

function normalizePosix(path: string): string | null {
  const parts = path.replaceAll('\\', '/').split('/')
  const stack: string[] = []
  for (const part of parts) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (stack.length === 0) return null
      stack.pop()
      continue
    }
    stack.push(part)
  }
  return stack.length > 0 ? stack.join('/') : null
}

/**
 * Ordered candidate vault-relative paths for displaying a Markdown image `url`
 * referenced inside `notePath` (e.g. `notes/topic/a.md` or `papers/p1/NOTES.md`).
 */
export function resolveNoteAssetCandidates(notePath: string | undefined, url: string): string[] {
  const raw = url.trim()
  if (raw === '' || isRemoteOrInlineImageUrl(raw)) return []
  const cleaned = raw.replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+/, '')
  const candidates: string[] = []
  const push = (candidate: string | null): void => {
    if (candidate !== null && !candidates.includes(candidate)) candidates.push(candidate)
  }

  const dir = notePath !== undefined && notePath.includes('/')
    ? notePath.replaceAll('\\', '/').slice(0, notePath.lastIndexOf('/'))
    : ''

  // If URL already starts with `notes/` or `papers/`, try vault-relative first, then note-relative.
  if (/^(?:notes|papers)\//i.test(cleaned)) {
    push(normalizePosix(cleaned))
    if (dir !== '') push(normalizePosix(`${dir}/${cleaned}`))
  } else {
    if (dir !== '') push(normalizePosix(`${dir}/${cleaned}`))
    push(normalizePosix(cleaned))
    if (!cleaned.startsWith('notes/')) push(normalizePosix(`notes/${cleaned}`))
    if (!cleaned.startsWith('notes/assets/') && !cleaned.includes('/')) {
      push(normalizePosix(`notes/assets/${cleaned}`))
    }
  }
  return candidates
}

export const imgMarkdownRule: NonNullable<MdRules['img']> = {
  ...defaultRules.img,
  deserialize: (mdastNode: MdImage, deco: MdDecoration, options: DeserializeMdOptions) => {
    const base = defaultRules.img?.deserialize?.(mdastNode, deco, options)
    const rawAlt = base !== undefined ? readRawImageAlt(base as unknown as Record<string, unknown>) : (mdastNode.alt ?? '')
    const { widthPx } = parseImageAltAndWidth(rawAlt)
    if (!base) {
      return {
        type: options.editor ? getPluginType(options.editor, KEYS.img) : KEYS.img,
        url: mdastNode.url ?? '',
        caption: [{ text: rawAlt }],
        alt: rawAlt,
        ...(widthPx !== undefined ? { width: widthPx } : {}),
        ...(mdastNode.title ? { title: mdastNode.title } : {}),
        children: [{ text: '' }],
      } as never
    }
    return {
      ...base,
      alt: rawAlt,
      ...(widthPx !== undefined && base.width === undefined ? { width: widthPx } : {}),
    }
  },
  serialize: (slateNode, options) => {
    const record = slateNode as unknown as Record<string, unknown>
    const rawAlt = readRawImageAlt(record)
    const { caption: parsedCaption } = parseImageAltAndWidth(rawAlt)
    const explicitWidth = typeof record.width === 'number' && Number.isFinite(record.width) && record.width > 0
      ? record.width
      : parseImageAltAndWidth(rawAlt).widthPx
    const serializedAlt = formatImageAltAndWidth(parsedCaption, explicitWidth)
    const url = typeof record.url === 'string' ? record.url : ''
    const title = typeof record.title === 'string' && record.title !== '' ? record.title : undefined
    const baseSerialize = defaultRules.img?.serialize
    if (baseSerialize) {
      return baseSerialize({
        ...slateNode,
        url,
        title,
        caption: [{ text: serializedAlt }],
      } as never, options)
    }
    return {
      type: 'paragraph',
      children: [{ type: 'image', url, alt: serializedAlt, ...(title ? { title } : {}) }],
    } as never
  },
}
