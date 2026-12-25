import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { createContext, useContext } from 'react'
import type { AssetUploadResult, WikiResolveResult, WikiTargetItem } from './types'

export type NotesT = PropsLocale<'agentero.notes'>['t']

export const MAX_WIKI_EMBED_DEPTH = 2

export interface NoteDocContextValue {
  notePath?: string
  t: NotesT
  /** Nesting depth for `![[note]]` embeds; `0` is the primary editor. */
  embedDepth: number
  /** Ancestor note paths / targets to prevent cyclic `A -> B -> A` embeds. */
  embedAncestry: readonly string[]
  /** True when rendering inside the offscreen PNG/PDF export surface. */
  exportMode: boolean
  /** Whether embeds should expand without max-height clipping during export. */
  expandEmbeds: boolean
  searchWikiTargets(query?: string): Promise<WikiTargetItem[]>
  resolveWikiTarget(target: string): Promise<WikiResolveResult>
  uploadImageBlob(blob: Blob, preferredName?: string): Promise<AssetUploadResult>
  loadAssetDataUrl(urlOrVaultPath: string): Promise<string | null>
  loadCjkFont(): Promise<Uint8Array | null>
  navigateWikiTarget(rawTarget: string, preResolved?: WikiResolveResult): Promise<void>
  openImagePicker?(): void
}

const fallbackT = ((key: string) => key) as unknown as NotesT

export const defaultNoteDocContext: NoteDocContextValue = {
  t: fallbackT,
  embedDepth: 0,
  embedAncestry: [],
  exportMode: false,
  expandEmbeds: false,
  async searchWikiTargets() {
    return []
  },
  async resolveWikiTarget() {
    return { kind: 'missing' }
  },
  async uploadImageBlob() {
    throw new Error('unsupported')
  },
  async loadAssetDataUrl() {
    return null
  },
  async loadCjkFont() {
    return null
  },
  async navigateWikiTarget() {},
}

export const NoteDocContext = createContext<NoteDocContextValue>(defaultNoteDocContext)

export function useNoteDoc(): NoteDocContextValue {
  return useContext(NoteDocContext)
}

/** Encode a browser `Blob` / `File` into raw base64 (without `data:...;base64,` prefix). */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read image file'))
    }
    reader.readAsDataURL(blob)
  })
}

/** Encode a browser `Blob` into a complete `data:<mime>;base64,...` URL. */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('Failed to read asset blob'))
    }
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read asset blob'))
    }
    reader.readAsDataURL(blob)
  })
}
