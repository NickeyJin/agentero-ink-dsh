import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createElement, type ReactNode } from 'react'
import { LibraryPanel } from './papers-library'
import { LibraryFeedback, type LibraryNotice } from './library-feedback'
import { en, zh } from './locale'
import {
  customPropertiesFrom,
  discoverItems,
  errorText,
  extractTrashId,
  getJson,
  postJson,
  readJson,
  requestExport,
  sendJson,
  setPaperRead,
  trashItemsFrom,
  withWorkspaceHeader,
  type LibraryFace,
  type Request,
  type VaultInfo,
} from './papers'

/** Right-sidebar tab identity. The body registers under this key. */
const TAB_ID = 'agentero-dsh-library'

/** Page kind opened from the session guide. */
const TAB_KIND = 'agentero.library'

const NS = 'agentero.library'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Library panel copy. */
    'agentero.library': keyof typeof zh
  }
}

/** Document opener & workspace-aware HTTP client provided by `agentero-host`. */
interface AgenteroLike {
  thumbnail?(bytes: ArrayBuffer): Promise<Blob | undefined>
  open(kind: 'paper' | 'note', id: string): boolean
  getVault(): Promise<VaultInfo>
  getVaultForSession?(sessionId?: string): Promise<VaultInfo>
  request(url: string, init?: RequestInit): Promise<Response>
  requestForSession?(sessionId: string | undefined, url: string, init?: RequestInit): Promise<Response>
}

/** Minimal face of `ctx.get('sessions')` so we never hard-depend on session internals. */
interface SessionsLike {
  list?: {
    getSnapshot(): {
      byId?: Record<string, { cwd?: string } | undefined>
    }
    subscribe(listener: () => void): () => void
  }
}

function LibraryArtwork({ size = 36, className }: { size?: number | undefined, className?: string | undefined }): ReactNode {
  return createElement('svg', {
    width: size,
    height: size,
    className,
    viewBox: '0 0 36 36',
    fill: 'none',
    'aria-hidden': true,
  },
  createElement('rect', { x: 8, y: 7, width: 20, height: 22, rx: 2, stroke: '#8AB4F8', strokeWidth: 2 }),
  createElement('path', { d: 'M13 14h10M13 19h10M13 24h6', stroke: '#8AB4F8', strokeWidth: 2, strokeLinecap: 'round' }))
}

/** Clipboard API first; the textarea fallback covers insecure origins and older WebViews. */
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    // Fall through to the selection-based copy.
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  const ok = document.execCommand('copy')
  area.remove()
  if (!ok) throw new Error('')
}

/** Browser plugin name. */
export const name = 'agentero-ink-library'

/**
 * Slot and locale services. `agentero` and `sessions` stay optional: a row asks
 * `ctx.get('agentero')` / `ctx.get('sessions')` safely at runtime.
 */
export const inject = ['slots', 'locale', 'sidebarRightTabs']

/**
 * Register the library as one page in the session's right sidebar.
 * Each tab instance binds to its owning `sessionId` and follows that session's workspace (`cwd`).
 * @param ctx - Browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }))
  const t = ctx.locale.bind(NS)
  let source: AgenteroLike | undefined
  const agentero = (): AgenteroLike => {
    const service = source ??= ctx.get('agentero') as AgenteroLike | undefined
    if (service === undefined) throw new Error(t('vaultMissing'))
    return service
  }
  const sessions = (): SessionsLike | undefined => ctx.get('sessions') as SessionsLike | undefined
  const readSessionCwd = (sid: string): string => {
    if (sid === '') return ''
    try {
      return sessions()?.list?.getSnapshot()?.byId?.[sid]?.cwd?.trim() ?? ''
    } catch {
      return ''
    }
  }

  const notice = createSnapshotStore<LibraryNotice>(null)
  let sequence = 0
  ctx.effect(() => () => { notice.set(null) })
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'agentero-library.feedback',
    inject: () => ({ hooks: { notice }, dismiss: () => { notice.set(null) } }),
  }, LibraryFeedback))

  const opener = (): AgenteroLike | undefined => {
    const service = ctx.get('agentero') as AgenteroLike | undefined
    return service === undefined || typeof service.open !== 'function' ? undefined : service
  }

  const createSessionFace = (rawSessionId: unknown): LibraryFace => {
    const sid = rawSessionId === undefined || rawSessionId === null ? '' : String(rawSessionId)
    const getWorkspace = (): string => readSessionCwd(sid)

    const request: Request = (url, init) => {
      const service = agentero()
      const cwd = getWorkspace()
      const nextInit = withWorkspaceHeader(init, cwd)
      if (typeof service.requestForSession === 'function') {
        return service.requestForSession(sid || undefined, url, nextInit)
      }
      return service.request(url, nextInit)
    }

    const post = (url: string, body: unknown): Promise<unknown> => postJson(url, body, request)

    return {
      notifyError(message) { notice.set({ text: message, sequence: ++sequence }) },
      notify(message) { notice.set({ text: message, sequence: ++sequence }) },
      getWorkspace,
      subscribeWorkspace(listener) {
        const list = sessions()?.list
        if (list === undefined || typeof list.subscribe !== 'function') return () => {}
        let last = getWorkspace()
        return list.subscribe(() => {
          const next = getWorkspace()
          if (next !== last) {
            last = next
            listener(next)
          }
        })
      },
      async loadVault() {
        const service = agentero()
        if (typeof service.getVaultForSession === 'function') {
          return service.getVaultForSession(sid || undefined)
        }
        const cwd = getWorkspace()
        if (cwd !== '') {
          const response = await fetch('/agentero/api/vault', withWorkspaceHeader({ cache: 'no-store' }, cwd))
          const body = await readJson(response)
          if (response.ok && body !== null && typeof body === 'object' && 'path' in body && 'scope' in body) {
            return body as VaultInfo
          }
        }
        return service.getVault()
      },
      async loadPapers() {
        const response = await request('/agentero/api/papers', { cache: 'no-store' })
        const body = await readJson(response)
        if (!response.ok) throw new Error(errorText(body) ?? '')
        if (body === undefined) throw new Error('invalid papers response')
        return body
      },
      async thumbnail(ref, signal) {
        const service = agentero()
        if (!service.thumbnail) return
        const response = await request('/agentero/api/pdf?' + new URLSearchParams({ ref, thumbnail: '1' }), { signal })
        const size = Number(response.headers.get('content-length'))
        if (!response.ok || size > 16 * 1024 * 1024) {
          await response.body?.cancel()
          return
        }
        const bytes = await response.arrayBuffer()
        signal.throwIfAborted()
        return service.thumbnail(bytes)
      },
      async loadThumbnail(ref, signal) {
        const params = new URLSearchParams({ ref })
        const response = await request(`/agentero/api/pdf/thumbnail?${params.toString()}`, { signal })
        if (!response.ok) return null
        return response.blob()
      },
      async openCitation(uri) {
        const cwd = getWorkspace()
        const result = await post('/agentero/api/citation/resolve', { uri }) as { kind: 'paper' | 'note', target: string }
        if (cwd !== getWorkspace() || !opener()?.open(result.kind, result.target)) throw new Error(t('vaultMissing'))
      },
      openPaper(id) { return opener()?.open('paper', id) ?? false },
      openNote(path) { return opener()?.open('note', path) ?? false },
      async importId(text) {
        await post('/agentero/api/import', { text })
      },
      async importBib(text) {
        await post('/agentero/api/import/bib', { text })
      },
      async importPdfs(files, into) {
        const res = await post('/agentero/api/import/pdf', { files, into: into ?? 'papers' })
        if (res !== null && typeof res === 'object' && 'items' in res && Array.isArray((res as { items?: unknown }).items)) {
          return (res as { items: unknown[] }).items.length || files.length
        }
        return files.length
      },
      exportPapers(input) { return requestExport(input, request) },
      async discover(keyword) {
        return discoverItems(await post('/agentero/api/discover', { keyword }))
      },
      async addTag(ref, tag) {
        await post('/agentero/api/papers/tags', { ref, op: 'add', tag })
      },
      async removeTag(ref, tag) {
        await post('/agentero/api/papers/tags', { ref, op: 'rm', tag })
      },
      async deletePaper(ref) {
        const res = await post('/agentero/api/papers/delete', { ref })
        return extractTrashId(res)
      },
      async download(ref) {
        await post('/agentero/api/papers/download', { ref })
      },
      setRead(ref, read, revision) { return setPaperRead(ref, read, revision, request) },
      async updatePaper(patch) {
        await post('/agentero/api/papers/update', patch)
      },
      async loadProperties() {
        const response = await request('/agentero/api/papers/properties', { cache: 'no-store' })
        if (response.status === 404) return []
        const body = await readJson(response)
        if (!response.ok) throw new Error(errorText(body) ?? '')
        return customPropertiesFrom(body)
      },
      async saveProperties(properties) {
        const body = await sendJson('PUT', '/agentero/api/papers/properties', { properties }, request)
        return customPropertiesFrom(body)
      },
      async createFolder(path) {
        await post('/agentero/api/papers/folders', { op: 'create', path })
      },
      async renameFolder(path, to) {
        await post('/agentero/api/papers/folders', { op: 'rename', path, to })
      },
      async deleteFolder(path) {
        await post('/agentero/api/papers/folders', { op: 'delete', path })
      },
      async movePapers(refs, targetFolder) {
        await post('/agentero/api/papers/move', { refs, targetFolder })
      },
      async loadTrash() {
        return trashItemsFrom(await getJson('/agentero/api/trash', request))
      },
      async restoreTrash(id) {
        await post('/agentero/api/trash/restore', { id })
      },
      async purgeTrash(id) {
        await post('/agentero/api/trash/purge', { id })
      },
      async loadRelations(ref, direction) {
        const params = new URLSearchParams({ ref, direction })
        return getJson(`/agentero/api/papers/relations?${params.toString()}`, request)
      },
      async analyzePaper(ref) {
        const result = await post('/agentero/api/papers/analyze', { ref, refresh: true }) as { extractError?: string, analyzeError?: string }
        return result.extractError ? 'Extract: ' + result.extractError : result.analyzeError ? 'Analyze: ' + result.analyzeError : undefined
      },
      activeSession: () => sid,
      async addToChat(text, target = sid, scope) {
        if (!sid || !target) throw new Error(t('noSession'))
        const service = agentero()
        if (!scope || (await service.getVaultForSession?.(target))?.scope !== scope) throw new Error(t('vaultMissing'))
        if (target !== sid && (!sessions()?.list?.getSnapshot().byId?.[target] || !service.requestForSession)) {
          throw new Error(t('noSession'))
        }
        await postJson('/agentero/api/context', { sessionId: target, text, scope }, (url, init) =>
          service.requestForSession ? service.requestForSession(target, url, init) : request(url, init))
      },
      copyText,
    }
  }

  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB_ID,
    kind: TAB_KIND,
    title: () => t('title'),
    guide: [{
      id: 'library',
      order: 40,
      title: () => t('title'),
      description: () => t('guideDescription'),
      icon: LibraryArtwork,
    }],
  }))
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: TAB_ID,
    locale: NS,
    inject: sessionId => createSessionFace(sessionId),
  }, LibraryPanel)))
}
