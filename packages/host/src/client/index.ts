import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import {
  AgenteroPluginSettings,
  AgenteroSettings,
  en as settingsEn,
  zh as settingsZh,
  type SettingsCliStatus,
  type SettingsFace,
} from './settings'
import { AgenteroSettingsModel, type AgenteroCliSettings } from './settings-model'

export interface VaultInfo {
  path: string
  name: string
  scope: string
  source?: 'workspace' | 'configured' | 'none'
  workspacePath?: string
  followWorkspace?: boolean
  recentVaults: { path: string, name: string }[]
  canPick: boolean
}

/** Document a later panel can open. */
export type AgenteroOpenerKind = 'paper' | 'note'

/** Open one document id. The host does not register openers in this step. */
export type AgenteroOpener = (id: string) => void

/** Browser service other Agentero panels reach through `ctx.get('agentero')`. */
export interface AgenteroClient {
  getVault(): Promise<VaultInfo>
  getVaultForSession?(sessionId?: string): Promise<VaultInfo>
  /** Requests remain tied to the workspace/vault resolved for the active or specified session. */
  request(url: string, init?: RequestInit): Promise<Response>
  requestForSession?(sessionId: string | undefined, url: string, init?: RequestInit): Promise<Response>
  /**
   * Replace the opener for one kind.
   * @param kind - Document kind.
   * @param opener - Called by {@link AgenteroClient.open}.
   * @returns Disposer that removes this opener when it is still current.
   */
  registerThumbnail(render: (bytes: ArrayBuffer) => Promise<Blob>): () => void
  thumbnail(bytes: ArrayBuffer): Promise<Blob | undefined>
  registerOpener(kind: AgenteroOpenerKind, opener: AgenteroOpener): () => void
  /**
   * Open a document when an opener is registered.
   * @param kind - Document kind.
   * @param id - Document id.
   * @returns False when no opener is registered for `kind`.
   */
  open(kind: AgenteroOpenerKind, id: string): boolean
}

/** Owner props for the notes column beside a PDF page. */
export interface PdfNotesOwner {
  /** Vault-relative paper directory, for example `papers/1706.03762`. */
  paperPath: string
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'agentero.host': 'vaultChanged' | 'unavailable'
  }
  interface SlotMap {
    /**
     * Single notes column declared by the PDF panel.
     * The notes plugin fills it. An empty slot leaves the page full width.
     */
    'agentero.pdf.notes': {
      kind: 'single'
      scope: 'session'
      owner: PdfNotesOwner
    }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Agentero document openers and workspace-aware HTTP client. */
    agentero: AgenteroClient
  }
}

interface OptionalSessionsService {
  list?: {
    getSnapshot(): {
      byId?: Record<string, { cwd?: string } | undefined>
    }
  }
}

interface OptionalSidebarRightService {
  mounted?: {
    getSnapshot(): unknown
  }
}

/** Browser plugin name. The service key is the same name. */
export const name = 'agentero'

/** Locale, slots, and the shared configuration form serve the panels and Settings. */
export const inject = ['slots', 'locale', 'configForms']

/** Settings section namespace in the Settings dialog. */
const SETTINGS_NS = 'agentero.settings'

async function bodyOf(response: Response): Promise<unknown> {
  const text = await response.text()
  if (text.trim() === '') return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

function failureText(body: unknown): string | undefined {
  if (body === null || typeof body !== 'object' || !('error' in body)) return undefined
  const error = body.error
  if (typeof error === 'string' && error.trim() !== '') return error
  return undefined
}

function decodeWorkspaceHeaderValue(raw: string | null): string {
  if (raw === null) return ''
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  try {
    return decodeURIComponent(trimmed).trim()
  } catch {
    return trimmed
  }
}

/**
 * Provide the `agentero` service. Openers stay empty until a later step.
 * @param ctx - Browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('agentero.host', {
    en: {
      vaultChanged: 'The knowledge base has changed. Save any unsaved text elsewhere, then reload this page.',
      unavailable: 'Could not connect to the knowledge base.',
    },
    zh: {
      vaultChanged: '知识库已切换，请另存未保存的内容后刷新页面。',
      unavailable: '无法连接知识库。',
    },
  }))
  const t = ctx.locale.bind('agentero.host')

  const resolveSessionTarget = (explicitSessionId?: string): { sessionId: string, cwd: string } => {
    let sessionId = explicitSessionId?.trim() ?? ''
    try {
      const getService = (ctx as unknown as { get?: (key: string) => unknown }).get?.bind(ctx)
      if (getService === undefined) return { sessionId, cwd: '' }
      if (sessionId === '') {
        const sidebarRight = getService('sidebarRight') as OptionalSidebarRightService | undefined
        const mountedRaw = sidebarRight?.mounted?.getSnapshot()
        sessionId = typeof mountedRaw === 'string' ? mountedRaw.trim() : ''
      }
      const sessions = getService('sessions') as OptionalSessionsService | undefined
      const byId = sessions?.list?.getSnapshot()?.byId
      const cwd = sessionId !== '' && byId !== undefined
        ? (byId[sessionId]?.cwd?.trim() ?? '')
        : ''
      return { sessionId, cwd }
    } catch {
      // Optional session services may be absent in standalone harness tests.
      return { sessionId, cwd: '' }
    }
  }

  const vaultByWorkspace = new Map<string, Promise<VaultInfo>>()

  const fetchVaultForTarget = (
    target: { sessionId: string, cwd: string },
    forceRefresh = false,
  ): Promise<VaultInfo> => {
    const cwd = target.cwd.trim()
    const sessionId = target.sessionId.trim()
    const key = JSON.stringify([sessionId, cwd])
    if (forceRefresh) {
      vaultByWorkspace.delete(key)
    }
    let pending = vaultByWorkspace.get(key)
    if (pending === undefined) {
      const headers: Record<string, string> = {}
      if (cwd !== '') {
        headers['x-agentero-workspace'] = encodeURIComponent(cwd)
      }
      if (sessionId !== '') {
        headers['x-agentero-session'] = encodeURIComponent(sessionId)
      }
      pending = fetch('/agentero/api/vault', {
        cache: 'no-store',
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      }).then(async (response) => {
        const text = await response.text()
        let body: unknown
        try {
          body = text.trim() === '' ? undefined : JSON.parse(text) as unknown
        } catch {
          body = undefined
        }
        if (!response.ok || body === null || typeof body !== 'object'
          || !('path' in body) || typeof body.path !== 'string'
          || !('scope' in body) || typeof body.scope !== 'string') throw new Error(t('unavailable'))
        return body as VaultInfo
      }).catch((error: unknown) => {
        vaultByWorkspace.delete(key)
        throw error
      })
      vaultByWorkspace.set(key, pending)
    }
    return pending
  }

  const getVaultForSession = (sessionId?: string): Promise<VaultInfo> =>
    fetchVaultForTarget(resolveSessionTarget(sessionId))

  const getVault = (): Promise<VaultInfo> => getVaultForSession(undefined)

  const requestForSession = async (
    sessionId: string | undefined,
    url: string,
    init?: RequestInit,
  ): Promise<Response> => {
    const headers = new Headers(init?.headers)
    const explicitHeaderCwd = decodeWorkspaceHeaderValue(headers.get('x-agentero-workspace'))
    const explicitHeaderSid = decodeWorkspaceHeaderValue(headers.get('x-agentero-session'))
    const resolved = resolveSessionTarget(sessionId)
    const cwd = explicitHeaderCwd !== '' ? explicitHeaderCwd : resolved.cwd
    const sid = explicitHeaderSid !== '' ? explicitHeaderSid : resolved.sessionId
    if (cwd !== '') {
      headers.set('x-agentero-workspace', encodeURIComponent(cwd))
    }
    if (sid !== '') {
      headers.set('x-agentero-session', encodeURIComponent(sid))
    }
    const target = { sessionId: sid, cwd }
    const cacheKey = JSON.stringify([sid, cwd])
    const vault = await fetchVaultForTarget(target)
    headers.set('x-agentero-vault', vault.scope)
    let response = await fetch(url, { ...init, headers })

    if (response.status === 409) {
      const body = await response.clone().json().catch(() => undefined) as { error?: unknown } | undefined
      if (body?.error === 'vault changed') {
        vaultByWorkspace.delete(cacheKey)
        if (['GET', 'HEAD'].includes((init?.method ?? 'GET').toUpperCase()) && (cwd !== '' || sid !== '')) {
          const refreshed = await fetchVaultForTarget(target, true).catch(() => undefined)
          if (refreshed !== undefined && refreshed.scope !== vault.scope) {
            const retryHeaders = new Headers(headers)
            retryHeaders.set('x-agentero-vault', refreshed.scope)
            response = await fetch(url, { ...init, headers: retryHeaders })
            if (response.status !== 409) return response
          }
        }
        return new Response(JSON.stringify({ error: t('vaultChanged') }), {
          status: 409,
          headers: { 'content-type': 'application/json' },
        })
      }
    }
    return response
  }

  let renderThumbnail: ((bytes: ArrayBuffer) => Promise<Blob>) | undefined
  const openers = new Map<AgenteroOpenerKind, AgenteroOpener>()
  const agentero: AgenteroClient = {
    getVault,
    getVaultForSession,
    request(url, init) {
      return requestForSession(undefined, url, init)
    },
    requestForSession,
    registerThumbnail(render) {
      renderThumbnail = render
      return () => { if (renderThumbnail === render) renderThumbnail = undefined }
    },
    async thumbnail(bytes) { return renderThumbnail?.(bytes) },
    registerOpener(kind, opener) {
      openers.set(kind, opener)
      return () => {
        if (openers.get(kind) === opener) openers.delete(kind)
      }
    },
    open(kind, id) {
      const opener = openers.get(kind)
      if (opener === undefined) return false
      opener(id)
      return true
    },
  }
  ctx.provide('agentero', agentero)
  ctx.effect(() => ctx.locale.register(SETTINGS_NS, { en: settingsEn, zh: settingsZh }))
  const tSettings = ctx.locale.bind(SETTINGS_NS)
  const settingsFace: SettingsFace = {
    async loadVault() {
      const vault = await fetchVaultForTarget(resolveSessionTarget(), true)
      return {
        path: vault.path,
        canPick: vault.canPick,
        followWorkspace: vault.followWorkspace !== false,
        source: vault.source ?? (vault.path !== '' ? 'configured' : 'none'),
        workspacePath: vault.workspacePath ?? '',
      }
    },
    async pickVault() {
      const response = await agentero.request('/agentero/api/vault/pick', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      })
      const body = await bodyOf(response)
      if (!response.ok) throw new Error(failureText(body) ?? 'directory picker unavailable')
      const path = body !== null && typeof body === 'object' ? (body as { path?: unknown }).path : undefined
      return typeof path === 'string' ? path : null
    },
    async saveVault(path) {
      const response = await agentero.request('/agentero/api/vault', {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }),
      })
      if (!response.ok) throw new Error(failureText(await bodyOf(response)) ?? 'invalid vault')
      vaultByWorkspace.clear()
    },
    async setFollowWorkspace(followWorkspace) {
      const response = await agentero.request('/agentero/api/vault', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ followWorkspace }),
      })
      if (!response.ok) throw new Error(failureText(await bodyOf(response)) ?? 'invalid vault')
      vaultByWorkspace.clear()
    },
    async createVault(path) {
      const response = await agentero.request('/agentero/api/vault/create', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }),
      })
      if (!response.ok) throw new Error(failureText(await bodyOf(response)) ?? 'could not create vault')
      vaultByWorkspace.clear()
    },
    async loadCli() {
      const response = await agentero.request('/agentero/api/cli', { cache: 'no-store' })
      const body = await bodyOf(response)
      if (!response.ok || body === null || typeof body !== 'object') {
        throw new Error(failureText(body) ?? 'CLI status unavailable')
      }
      return body as SettingsCliStatus
    },
    async installCli() {
      const response = await agentero.request('/agentero/api/cli/install', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      })
      const body = await bodyOf(response)
      if (!response.ok || body === null || typeof body !== 'object') {
        throw new Error(failureText(body) ?? 'CLI install failed')
      }
      return body as SettingsCliStatus
    },
    reload() { window.location.reload() },
  }
  const settingsModel = new AgenteroSettingsModel(ctx.configForms.get<AgenteroCliSettings>('agentero-ink-host'))
  ctx.effect(() => () => { settingsModel.dispose() })
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'agentero',
    order: 16,
    label: () => tSettings('nav'),
    locale: SETTINGS_NS,
    inject: () => ({ ...settingsFace, ...settingsModel.inject() }),
  }, AgenteroSettings))
  ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
    name: 'plugins.row.config',
    key: 'agentero-ink-dsh#agentero-ink-host',
    locale: SETTINGS_NS,
    inject: () => ({ ...settingsFace, ...settingsModel.inject() }),
  }, AgenteroPluginSettings))
}
