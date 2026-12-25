import { loadPdfEngine } from './engine'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { en, zh } from './locale'
import { pdfChatActions } from './chat-actions'
import { parseInkStrokes } from './ink-core'
import {
  parseCitationCheckResults,
  parsePdfReferences,
  referenceFallbackBibtex,
  referenceImportIdentifier,
} from './citations'
import { normalizeHighlightColor } from './palette'
import {
  PdfPanel,
  PdfTitle,
  type AddMarkResult,
  type ExternalPaperJump,
  type PaintMark,
  type PdfInjected,
} from './pdf-panel'
import { parsePdfVariants, parseTranslateConfig } from './translate-config'
import {
  isAbsolutePath,
  joinPath,
  lastSegment,
  paperAddress,
  parseFileResource,
  parsePaperAddress,
  parsePaperTarget,
  resourceName,
  vaultRelative,
} from './resource-path'

/** Right-sidebar tab identity. The body registers under this key. */
const TAB_ID = 'agentero-dsh-pdf'

/** One PDF page per pane. Opening again focuses it and replaces the paper. */
const TAB_KIND = 'agentero.pdf'

const NS = 'agentero.pdf'

/** An annotated PDF export rasterizes pages on the host: allow up to 3 minutes. */
const PDF_EXPORT_TIMEOUT_MS = 180_000


declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'agentero.pdf.notes': {
      kind: 'single'
      scope: 'session'
      owner: { paperPath: string }
    }
  }
}

interface HostVaultSummary {
  path: string
  scope: string
  name?: string
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Opener registry and HTTP bridge from the host browser plugin. */
    agentero: {
      registerThumbnail?(render: (bytes: ArrayBuffer) => Promise<Blob>): () => void
      registerOpener(kind: 'paper' | 'note', opener: (id: string) => void): () => void
      open?(kind: 'paper' | 'note', id: string): boolean
      request(url: string, init?: RequestInit): Promise<Response>
      requestForSession?(sessionId: string | undefined, url: string, init?: RequestInit): Promise<Response>
      getVault(): Promise<HostVaultSummary>
      getVaultForSession?(sessionId?: string): Promise<HostVaultSummary>
    }
  }
}

function errorText(body: unknown): string | undefined {
  if (body === null || typeof body !== 'object' || !('error' in body)) return undefined
  const error = body.error
  if (typeof error === 'string' && error.trim() !== '') return error
  if (error !== null && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message
  }
  return undefined
}

async function parseBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (text.trim() === '') return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

function envelopeData(body: unknown): Record<string, unknown> | undefined {
  const record = recordOf(body)
  if (record === undefined) return undefined
  return recordOf(record.data) ?? record
}

function markRect(value: unknown): { x: number, y: number, w: number, h: number } | undefined {
  const record = recordOf(value)
  if (record === undefined) return undefined
  const { x, y, w, h } = record
  if (typeof x !== 'number' || typeof y !== 'number' || typeof w !== 'number' || typeof h !== 'number') return undefined
  if (w <= 0 || h <= 0) return undefined
  return { x, y, w, h }
}

/** One mark as the host reads it off disk (`/agentero/api/marks`). */
function markFromWire(value: unknown, scope: string): PaintMark | undefined {
  const record = recordOf(value)
  if (record === undefined) return undefined
  const id = typeof record.id === 'string' ? record.id : ''
  const kind = typeof record.kind === 'string' ? record.kind : ''
  const page = typeof record.page === 'number' ? record.page : 0
  if (id === '' || kind === '' || page < 1) return undefined
  const rawRects = Array.isArray(record.rects) ? record.rects : []
  const rects = rawRects
    .map(markRect)
    .filter((rect): rect is { x: number, y: number, w: number, h: number } => rect !== undefined)
  const note = typeof record.note === 'string'
    ? record.note
    : typeof record.comment === 'string'
      ? record.comment
      : typeof record.question === 'string'
        ? record.question
        : ''
  const quote = typeof record.quote === 'string' && record.quote.trim() !== '' ? record.quote.trim() : undefined
  const space = record.space === 'pt' ? 'pt' : 'norm'
  const asset = typeof record.asset === 'string' && record.asset !== ''
    ? `/agentero/api/marks/asset?${new URLSearchParams({ path: record.asset, ...(scope === '' ? {} : { scope }) }).toString()}`
    : undefined
  const color = typeof record.color === 'string' && record.color.trim() !== ''
    ? normalizeHighlightColor(record.color)
    : undefined
  return {
    id,
    kind,
    page,
    rects,
    space,
    note,
    ...(quote === undefined ? {} : { quote }),
    ...(asset === undefined ? {} : { asset }),
    ...(color === undefined ? {} : { color }),
  }
}

function parseAddMarkResult(body: unknown): AddMarkResult {
  const data = envelopeData(body)
  let translation: string | undefined
  const marks = data?.marks
  if (Array.isArray(marks)) {
    for (const mark of marks) {
      const record = recordOf(mark)
      if (typeof record?.result === 'string' && record.result.trim() !== '') {
        translation = record.result
        break
      }
    }
  }
  const ids = Array.isArray(data?.ids)
    ? data.ids.filter((item): item is string => typeof item === 'string' && item !== '')
    : []
  const singleId = typeof data?.id === 'string' && data.id !== '' ? data.id : ids[0]
  const path = typeof data?.path === 'string' && data.path !== '' ? data.path : undefined
  return {
    ...(translation === undefined ? {} : { translation }),
    ...(singleId === undefined ? {} : { id: singleId }),
    ...(path === undefined ? {} : { path }),
  }
}

/** Browser plugin name. */
export const name = 'agentero-ink-pdf'

/** Slot services, the opener registry, and the session's right sidebar. */
export const inject = ['slots', 'locale', 'agentero', 'sidebarRight', 'sidebarRightTabs', 'sessions', 'conversation']

/**
 * Register the PDF page in the session's right sidebar and the paper opener.
 * The library and notes wikilinks call `agentero.open('paper', ...)`.
 */
export function apply(ctx: Context): void {
  const source = ctx.agentero
  let fallbackVaultPath: string | undefined
  const vaultCacheByWorkspace = new Map<string, HostVaultSummary>()
  void source.getVault().then((info) => {
    fallbackVaultPath = info.path
    vaultCacheByWorkspace.set('__default__', info)
  }).catch(() => {})

  const sessionCwd = (sessionId: string | undefined): string | undefined => {
    if (sessionId === undefined || sessionId === '') return undefined
    const cwd = ctx.sessions.list.getSnapshot().byId[sessionId as SessionId]?.cwd
    return typeof cwd === 'string' && cwd.trim() !== '' ? cwd.trim() : undefined
  }

  const requestFor = async (sessionId: string | undefined, url: string, init?: RequestInit): Promise<Response> => {
    const cwd = sessionCwd(sessionId)
    const headers = new Headers(init?.headers)
    if (cwd !== undefined) {
      headers.set('x-agentero-workspace', encodeURIComponent(cwd))
    }
    const nextInit: RequestInit = { ...init, headers }
    if (typeof source.requestForSession === 'function') {
      return source.requestForSession(sessionId, url, nextInit)
    }
    return source.request(url, nextInit)
  }

  const vaultFor = async (sessionId: string | undefined): Promise<HostVaultSummary> => {
    const cwd = sessionCwd(sessionId)
    const cacheKey = cwd ?? '__default__'
    if (typeof source.getVaultForSession === 'function') {
      const info = await source.getVaultForSession(sessionId)
      vaultCacheByWorkspace.set(cacheKey, info)
      if (info.path !== '') fallbackVaultPath = info.path
      return info
    }
    if (cwd !== undefined) {
      const cached = vaultCacheByWorkspace.get(cacheKey)
      if (cached !== undefined) return cached
      try {
        const res = await fetch('/agentero/api/vault', {
          cache: 'no-store',
          headers: { 'x-agentero-workspace': encodeURIComponent(cwd) },
        })
        const parsed = recordOf(await parseBody(res))
        if (res.ok && typeof parsed?.path === 'string' && typeof parsed.scope === 'string') {
          const summary: HostVaultSummary = {
            path: parsed.path,
            scope: parsed.scope,
            ...(typeof parsed.name === 'string' ? { name: parsed.name } : {}),
          }
          vaultCacheByWorkspace.set(cacheKey, summary)
          if (summary.path !== '') fallbackVaultPath = summary.path
          return summary
        }
      } catch {
        // Fall back to default host vault query below.
      }
    }
    const info = await source.getVault()
    vaultCacheByWorkspace.set(cacheKey, info)
    if (info.path !== '') fallbackVaultPath = info.path
    return info
  }

  let latestPaperJump: ExternalPaperJump | undefined
  const jumpListeners = new Set<() => void>()
  let jumpNonce = 0
  const publishPaperJump = (jump: Omit<ExternalPaperJump, 'nonce'>): void => {
    jumpNonce += 1
    latestPaperJump = { ...jump, nonce: jumpNonce }
    for (const listener of jumpListeners) listener()
  }

  const vaultRefOf = (address: string, explicitSessionId?: string): string | undefined => {
    const file = parseFileResource(address)
    if (file === undefined) return undefined
    const sid = file.scope === 'session' ? file.sessionId : explicitSessionId
    const cwd = sessionCwd(sid)
    const activeVaultPath = (cwd !== undefined ? vaultCacheByWorkspace.get(cwd)?.path : undefined)
      ?? cwd
      ?? fallbackVaultPath

    if (file.scope === 'session' && file.path.startsWith('papers/')) {
      return file.path.replace(/^\/+/, '')
    }
    if (activeVaultPath === undefined || activeVaultPath === '') return undefined
    if (file.scope === 'absolute') {
      return vaultRelative(activeVaultPath, file.path)
        ?? (fallbackVaultPath !== undefined ? vaultRelative(fallbackVaultPath, file.path) : undefined)
    }
    if (cwd === undefined || !isAbsolutePath(cwd)) return undefined
    return vaultRelative(activeVaultPath, joinPath(cwd, file.path))
  }

  ctx.effect(() => ctx.locale.register(NS, { zh, en }))
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB_ID,
    kind: TAB_KIND,
    keepMounted: true,
    patterns: ['*.pdf', 'dsh-resource://agentero-paper/**'],
    canOpen: address => parsePaperAddress(address) !== undefined || vaultRefOf(address) !== undefined,
    title: address => {
      const paper = parsePaperAddress(address)
      return (paper === undefined ? resourceName(address) : lastSegment(paper)) ?? t('title')
    },
  }))
  ctx.effect(() => ctx.agentero.registerThumbnail?.(async content => {
    const engine = await loadPdfEngine()
    const doc = await engine.openDocumentBuffer({ id: 'cover-' + crypto.randomUUID(), content }).toPromise()
    try {
      const page = doc.pages[0]
      if (!page) throw new Error('Missing PDF page')
      const scaleFactor = Math.min(1, 192 / Math.max(1, page.size.width, page.size.height))
      return await engine.renderPage(doc, page, { scaleFactor, imageType: 'image/png', withAnnotations: false }).toPromise()
    } finally {
      await engine.closeDocument(doc).toPromise().catch(() => undefined)
    }
  }) ?? (() => {}))
  ctx.effect(() => ctx.agentero.registerOpener('paper', (id) => {
    const target = parsePaperTarget(id)
    ctx.sidebarRight.openResource(paperAddress(id))
    if (target !== undefined && (target.page !== undefined || target.markId !== undefined)) {
      publishPaperJump({
        ref: target.ref,
        ...(target.page === undefined ? {} : { page: target.page }),
        ...(target.markId === undefined ? {} : { markId: target.markId }),
      })
    }
  }))

  const makeSessionFace = (sessionId: SessionId): Omit<PdfInjected, 'ask' | 'notesAvailable'> => {
    const req = (url: string, init?: RequestInit) => requestFor(sessionId, url, init)
    const markRevisions = new Map<string, string>()
    const markHeaders = (ref: string, id: string) => {
      const revision = markRevisions.get(JSON.stringify([ref, id]))
      return { 'content-type': 'application/json', ...(revision ? { 'if-match': revision } : {}) }
    }
    return {
      workspace: {
        getSnapshot: () => sessionCwd(sessionId) ?? '',
        subscribe: (listener: () => void) => ctx.sessions.list.subscribe(listener),
      },
      externalJump: {
        getSnapshot: () => latestPaperJump,
        subscribe: (listener: () => void) => {
          jumpListeners.add(listener)
          return () => { jumpListeners.delete(listener) }
        },
      },
      openPaper(targetId) {
        if (typeof source.open === 'function') {
          source.open('paper', targetId)
        } else {
          ctx.sidebarRight.openResource(paperAddress(targetId))
        }
      },
      resolveAddress: address => vaultRefOf(address, sessionId) ?? '',
      async loadPdf(ref, variant) {
        const query = new URLSearchParams({ ref, ...(variant === undefined ? {} : { variant }) })
        const response = await req(`/agentero/api/pdf?${query.toString()}`, { cache: 'no-store' })
        if (!response.ok) {
          const body = await parseBody(response)
          throw new Error(errorText(body) ?? '')
        }
        return response.arrayBuffer()
      },
      async loadMarks(ref) {
        const response = await req(`/agentero/api/marks?ref=${encodeURIComponent(ref)}`, { cache: 'no-store' })
        const body = await parseBody(response)
        if (!response.ok) throw new Error(errorText(body) ?? '')
        const data = envelopeData(body)
        const items = Array.isArray(data?.marks) ? data.marks : []
        for (const item of items) {
          if (typeof item.revision === 'string') markRevisions.set(JSON.stringify([ref, item.id]), item.revision)
        }
        let scope = ''
        try {
          scope = (await vaultFor(sessionId)).scope
        } catch {
          scope = ''
        }
        return items
          .map((item) => markFromWire(item, scope))
          .filter((mark): mark is PaintMark => mark !== undefined)
      },
      async addMark(body) {
        const wireKind = body.kind
        const wirePayload = {
          ...body,
          quote: body.quote.trim() === '' ? (body.comment ?? body.question ?? `[p.${body.page}]`) : body.quote,
          ...(body.imageBase64 === undefined
            ? {}
            : {
                imageBase64: body.imageBase64,
                asset: { mediaType: 'image/png', data: body.imageBase64 },
              }),
        }
        let response = await req('/agentero/api/marks', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(wirePayload),
          cache: 'no-store',
        })
        // Fallback to `visual` when running against an older host that only knew `visual` instead of `region`.
        if (response.status === 400 && wireKind === 'region') {
          response = await req('/agentero/api/marks', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...wirePayload, kind: 'visual' }),
            cache: 'no-store',
          })
        }
        const parsed = await parseBody(response)
        if (!response.ok) throw new Error(errorText(parsed) ?? '')
        return parseAddMarkResult(parsed)
      },
      async updateMark(body) {
        const response = await req('/agentero/api/marks', {
          method: 'PATCH',
          headers: markHeaders(body.ref, body.id),
          body: JSON.stringify(body),
          cache: 'no-store',
        })
        const parsed = await parseBody(response)
        if (!response.ok) throw new Error(errorText(parsed) ?? '')
      },
      async removeMark(ref, id) {
        const response = await req('/agentero/api/marks', {
          method: 'DELETE',
          headers: markHeaders(ref, id),
          body: JSON.stringify({ ref, id }),
          cache: 'no-store',
        })
        const parsed = await parseBody(response)
        if (!response.ok) throw new Error(errorText(parsed) ?? '')
      },
      async loadInk(ref) {
        const response = await req(`/agentero/api/ink?ref=${encodeURIComponent(ref)}`, { cache: 'no-store' })
        const body = await parseBody(response)
        if (!response.ok) throw new Error(errorText(body) ?? '')
        return parseInkStrokes(envelopeData(body)?.strokes)
      },
      async saveInk(ref, strokes) {
        const response = await req('/agentero/api/ink', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ref, strokes }),
          cache: 'no-store',
        })
        const parsed = await parseBody(response)
        if (!response.ok) throw new Error(errorText(parsed) ?? '')
      },
      async exportPdf(ref) {
        // The host rasterizes every annotated page before saving the file, which
        // can take tens of seconds. The request wrapper adds no timeout of its
        // own, so cap this generously (3 minutes) and report a clear timeout.
        const controller = new AbortController()
        const timer = setTimeout(() => { controller.abort() }, PDF_EXPORT_TIMEOUT_MS)
        try {
          const response = await req('/agentero/api/export/pdf', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ref }),
            cache: 'no-store',
            signal: controller.signal,
          })
          const parsed = await parseBody(response)
          if (!response.ok) throw new Error(errorText(parsed) ?? '')
          const data = envelopeData(parsed)
          const savedPath = typeof data?.path === 'string' ? data.path : ''
          const filename = typeof data?.filename === 'string' ? data.filename : ''
          const pages = typeof data?.pages === 'number' && Number.isFinite(data.pages) ? data.pages : 0
          if (savedPath === '' && filename === '') throw new Error('')
          return {
            path: savedPath !== '' ? savedPath : filename,
            filename: filename !== '' ? filename : savedPath,
            pages,
          }
        } catch (error) {
          if (controller.signal.aborted) throw new Error('export-timeout')
          throw error
        } finally {
          clearTimeout(timer)
        }
      },
      async saveBookmarks(ref, nodes) {
        const response = await req('/agentero/api/pdf/bookmarks', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ref, nodes }),
          cache: 'no-store',
        })
        const parsed = await parseBody(response)
        if (!response.ok) throw new Error(errorText(parsed) ?? '')
      },
      async loadLayout(ref, signal) {
        const paper = ref.toLowerCase().endsWith('.pdf') ? ref.slice(0, ref.lastIndexOf('/')) : ref
        const response = await req(`/agentero/api/notes/file?path=${encodeURIComponent(`${paper}/source/layout.json`)}`, { signal, cache: 'no-store' })
        if (response.status === 404) return undefined
        const body = await parseBody(response)
        if (!response.ok) throw new Error(errorText(body) ?? 'Could not load PDF layout')
        const text = envelopeData(body)?.text
        if (typeof text !== 'string') return undefined
        try { return JSON.parse(text) as unknown } catch { return undefined }
      },
      async loadRegions(ref, signal) {
        const response = await req(`/agentero/api/pdf/regions?ref=${encodeURIComponent(ref)}`, { signal, cache: 'no-store' })
        if (response.status === 404) return undefined
        const parsed = await parseBody(response)
        if (!response.ok) throw new Error(errorText(parsed) ?? '')
        return parsed
      },
      async loadReferences(ref, signal) {
        const response = await req(`/agentero/api/pdf/references?ref=${encodeURIComponent(ref)}`, { signal, cache: 'no-store' })
        if (response.status === 404) return []
        const parsed = await parseBody(response)
        if (!response.ok) throw new Error(errorText(parsed) ?? '')
        return parsePdfReferences(parsed)
      },
      async checkCitations(items, signal, online = false) {
        const response = await req('/agentero/api/pdf/citation-check', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ items, online }),
          signal,
          cache: 'no-store',
        })
        const parsed = await parseBody(response)
        if (!response.ok) throw new Error(errorText(parsed) ?? '')
        return parseCitationCheckResults(parsed)
      },
      async importReference(item) {
        const identifier = referenceImportIdentifier(item)
        if (identifier !== undefined) {
          const response = await req('/agentero/api/import', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: identifier }),
            cache: 'no-store',
          })
          if (response.ok) return
        }
        const bibResponse = await req('/agentero/api/import/bib', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: referenceFallbackBibtex(item) }),
          cache: 'no-store',
        })
        const parsed = await parseBody(bibResponse)
        if (!bibResponse.ok) throw new Error(errorText(parsed) ?? '')
      },
      async loadCjkFont(signal) {
        const response = await req('/agentero/api/pdf/cjk-font', { signal, cache: 'no-store' })
        if (response.status === 404) return undefined
        if (!response.ok) return undefined
        const buffer = await response.arrayBuffer()
        return buffer.byteLength > 0 ? new Uint8Array(buffer) : undefined
      },
      async saveTranslatedPdf(body, signal) {
        const response = await req('/agentero/api/pdf/translations', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal,
          cache: 'no-store',
        })
        const parsed = await parseBody(response)
        if (!response.ok) throw new Error(errorText(parsed) ?? '')
        const data = envelopeData(parsed)
        const savedPath = typeof data?.path === 'string' ? data.path : ''
        return { path: savedPath }
      },
      async translate(text, signal, options) {
        const response = await req('/agentero/api/translate', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(options?.to === undefined ? { text } : { text, to: options.to }),
          signal,
          cache: 'no-store',
        })
        const parsed = await parseBody(response)
        if (!response.ok) throw new Error(errorText(parsed) ?? '')
        const data = envelopeData(parsed)
        const translated = data?.text
        if (typeof translated !== 'string' || translated.trim() === '') throw new Error('')
        return translated
      },
      async loadTranslateConfig() {
        const response = await req('/agentero/api/translate/config', { cache: 'no-store' })
        const parsed = await parseBody(response)
        if (!response.ok) throw new Error(errorText(parsed) ?? '')
        return parseTranslateConfig(parsed)
      },
      async saveTranslateConfig(patch) {
        const response = await req('/agentero/api/translate/config', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(patch),
          cache: 'no-store',
        })
        const parsed = await parseBody(response)
        if (!response.ok) throw new Error(errorText(parsed) ?? '')
        return parseTranslateConfig(parsed)
      },
      async loadVariants(ref) {
        const response = await req(`/agentero/api/pdf/variants?ref=${encodeURIComponent(ref)}`, { cache: 'no-store' })
        if (response.status === 404) return []
        const parsed = await parseBody(response)
        if (!response.ok) throw new Error(errorText(parsed) ?? '')
        return parsePdfVariants(parsed)
      },
    }
  }

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: TAB_ID,
    locale: NS,
    children: { 'agentero.pdf.notes': { kind: 'single', scope: 'session' } },
    inject: (sessionId) => ({
      ...makeSessionFace(sessionId),
      ...pdfChatActions(ctx, sessionId),
      notesAvailable: {
        getSnapshot: () => ctx.slots.entries('agentero.pdf.notes').length > 0,
        subscribe: (listener: () => void) => ctx.slots.subscribe('agentero.pdf.notes', listener),
      },
    }),
  }, PdfPanel)))
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title',
    key: TAB_ID,
    locale: NS,
  }, PdfTitle)))
}
