import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import type { ChildProcess } from 'node:child_process'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { isAllowedApiHost } from './api-host.js'
import { bookmarkNodesFrom, writePdfBookmarks } from './bookmarks-write.js'
import {
  analyzePaperAssets,
  changeTag,
  deletePaper,
  discoverArxiv,
  downloadPaper,
  exportBib,
  exportPapers,
  getPaperRelations,
  importBib,
  importId,
  importPdfFiles,
  listTrash,
  managePaperFolder,
  movePapersToFolder,
  purgeTrash,
  restoreTrash,
  setRead,
  updatePaperMetadata,
  type PaperRelationDirection,
} from './catalog.js'
import { loadSystemCjkFont } from './cjk-font.js'
import { cliStatus, installManagedCli, resolveCliBin } from './cli-install.js'
import { runCliJson } from './cli-run.js'
import { deleteMark, readMarks, updateMark, writeMark, type MarkKind, type MarkRect } from './marks-store.js'
import { inkStrokesFrom, readInk, writeValidatedInk } from './ink-store.js'
import { exportAnnotatedPdf } from './export-pdf.js'
import {
  createVaultNote,
  createVaultNotesFolder,
  deleteVaultNote, noteRevision, saveAtRevision, serialized,
  listPaperNotes,
  listVaultNoteTree,
  locateVaultPath,
  readVaultFile,
  renameVaultNote,
  within,
  writeVaultNote,
} from './notes-files.js'
import type { ExportRequestInput, ExportScope } from './paper-export.js'
import { listEnrichedPapers } from './paper-list.js'
import {
  checkPaperCitations,
  getPaperReferences,
  getPaperRegions,
  type CitationCheckInputItem,
} from './pdf-citations.js'
import { listVaultPdfVariants, locateVaultPdf, readVaultPdf, saveVaultTranslatedPdf } from './pdf-file.js'
import { renderPdfCoverThumbnail } from './thumbnail.js'
import { registerTools, type ToolExecutionContext } from './tools.js'
import {
  createRichTranslator,
  describeTranslateConfig,
  translationTarget,
  type DefaultTranslationModel,
  type RichTranslateText,
  type TranslateConfigSummary,
  type TranslationLlm,
} from './translate.js'
import { createTranslationCache } from './translation/cache.js'
import {
  applyOpenAiCompatibleTranslatePreset,
  findOpenAiCompatibleTranslatePreset,
} from './translation/presets.js'
import {
  createWorkspaceVaultResolver,
  decodeWorkspaceHeader,
  selectVault,
  vaultInfo,
  vaultScope,
  type WorkspaceVaultResolver,
} from './vault.js'
import { readCustomPropertiesSchema, writeCustomPropertiesSchema } from './venue-metrics.js'
import { listWikiTargets, readNoteAsset, resolveWikiTarget, saveNoteAsset } from './wiki-notes.js'

/** Cordis plugin name. The loader row id matches this name. */
export const name = 'agentero-ink-host'

/** HTTP routes are registered on the composition web server. `agents` cites into a session. `tools` exposes the vault to the model. */
export const inject = ['webServer', 'agents', 'tools', 'settings']

/**
 * Optional host settings. Omitted fields use the defaults below. Live fields
 * arrive as volatile references so Settings & PDF toolbar edits take effect
 * immediately without remounting this plugin.
 */
export interface Config {
  /** Follow active DSH session workspace directory (`cwd`) by default. */
  followWorkspace: Volatile<boolean>
  /** Fallback vault directory when `followWorkspace` is false or no session workspace is active. */
  vault: Volatile<string>
  /** Executable name used to reach the Agentero CLI. */
  agenteroBin: Volatile<string>
  /** Agentero desktop settings file. Empty resolves `$XDG_CONFIG_HOME/agentero/settings.json`. */
  agenteroSettings: Volatile<string>
  /** Last selected knowledge bases in this DSH profile. */
  recentVaults: Volatile<string[]>
  /** Translation engine id. */
  translationEngine: Volatile<string>
  /** Default translation target language (`zh-CN`, `en`, etc.). */
  translationTargetLang: Volatile<string>
  /** Optional registered Harness route; both fields must be supplied together when overriding Harness default. */
  translationProvider: Volatile<string>
  translationModel: Volatile<string>
  /** Commercial / OpenAI-compatible translation credentials & preset fields. */
  translationApiKey: Volatile<string>
  translationBaseUrl: Volatile<string>
  translationOpenaiModel: Volatile<string>
  translationExtraBody: Volatile<string>
  /** Custom translation prompt overrides. */
  translationSystemPrompt: Volatile<string>
  translationUserPrompt: Volatile<string>
}

export const Config = z.object({
  followWorkspace: z.boolean().default(true).volatile(),
  vault: z.string().default('').volatile(),
  agenteroBin: z.string().default('agentero').volatile(),
  agenteroSettings: z.string().default('').volatile(),
  recentVaults: z.array(z.string()).default([]).volatile(),
  translationEngine: z.string().default('auto').volatile(),
  translationTargetLang: z.string().default('zh-CN').volatile(),
  translationProvider: z.string().default('').volatile(),
  translationModel: z.string().default('').volatile(),
  translationApiKey: z.string().default('').volatile(),
  translationBaseUrl: z.string().default('').volatile(),
  translationOpenaiModel: z.string().default('').volatile(),
  translationExtraBody: z.string().default('').volatile(),
  translationSystemPrompt: z.string().default('').volatile(),
  translationUserPrompt: z.string().default('').volatile(),
})

/** Plain values every handler reads; live fields delegate to their references + runtime quick-switch overlay. */
interface HostSettings {
  readonly followWorkspace: boolean
  readonly vault: string
  readonly agenteroBin: string
  readonly agenteroSettings: string
  readonly recentVaults: string[]
  readonly translationEngine: string
  readonly translationTargetLang: string
  readonly translationProvider: string
  readonly translationModel: string
  readonly translationApiKey: string
  readonly translationBaseUrl: string
  readonly translationOpenaiModel: string
  readonly translationExtraBody: string
  readonly translationSystemPrompt: string
  readonly translationUserPrompt: string
}

/** Prefix owned by this plugin. Longer paths under it are answered here. */
const API_PREFIX = '/agentero/api'
const VAULT_PATH = '/agentero/api/vault'
const VAULT_PICK_PATH = '/agentero/api/vault/pick'
const VAULT_CREATE_PATH = '/agentero/api/vault/create'

/** Downloaded CLI status and one-click install for the settings page. */
const CLI_STATUS_PATH = '/agentero/api/cli'
const CLI_INSTALL_PATH = '/agentero/api/cli/install'

/** Paper list and Wave-2 library management routes. */
const PAPERS_PATH = '/agentero/api/papers'
const PAPERS_UPDATE_PATH = '/agentero/api/papers/update'
const PAPERS_PROPERTIES_PATH = '/agentero/api/papers/properties'
const PAPERS_FOLDERS_PATH = '/agentero/api/papers/folders'
const PAPERS_MOVE_PATH = '/agentero/api/papers/move'
const PAPERS_RELATIONS_PATH = '/agentero/api/papers/relations'
const PAPERS_ANALYZE_PATH = '/agentero/api/papers/analyze'
const TAGS_PATH = '/agentero/api/papers/tags'
const DELETE_PATH = '/agentero/api/papers/delete'
const READ_PATH = '/agentero/api/papers/read'
const DOWNLOAD_PATH = '/agentero/api/papers/download'

/** Recycle bin / undo routes. */
const TRASH_PATH = '/agentero/api/trash'
const TRASH_RESTORE_PATH = '/agentero/api/trash/restore'
const TRASH_PURGE_PATH = '/agentero/api/trash/purge'

/** Markdown notes, local image assets, Wiki target/resolve, and Mermaid bundle. */
const NOTES_PATH = '/agentero/api/notes'
const NOTES_FILE_PATH = '/agentero/api/notes/file'
const NOTES_ASSET_PATH = '/agentero/api/notes/asset'
const WIKI_TARGETS_PATH = '/agentero/api/wiki/targets'
const WIKI_RESOLVE_PATH = '/agentero/api/wiki/resolve'
const MERMAID_JS_PATH = '/agentero/api/mermaid.js'

/** PDF bytes, variants, bookmarks, CJK font, sidecar translations, layout regions, and citations. */
const PDF_PATH = '/agentero/api/pdf'
const PDF_THUMBNAIL_PATH = '/agentero/api/pdf/thumbnail'
const PDF_VARIANTS_PATH = '/agentero/api/pdf/variants'
const PDF_BOOKMARKS_PATH = '/agentero/api/pdf/bookmarks'
const PDF_CJK_FONT_PATH = '/agentero/api/pdf/cjk-font'
const PDF_TRANSLATIONS_PATH = '/agentero/api/pdf/translations'
const PDF_REGIONS_PATH = '/agentero/api/pdf/regions'
const PDF_REFERENCES_PATH = '/agentero/api/pdf/references'
const PDF_CITATION_CHECK_PATH = '/agentero/api/pdf/citation-check'
const PDFIUM_WASM_PATH = '/agentero/api/pdfium.wasm'

const require = createRequire(import.meta.url)

/** List, add, edit, or delete reading marks & visual crops. */
const MARKS_PATH = '/agentero/api/marks'
/** Read or replace one paper's ink strokes (`marks/ink.json`). */
const INK_PATH = '/agentero/api/ink'
/** Serve the PNG crop behind a visual region mark. */
const MARK_ASSET_PATH = '/agentero/api/marks/asset'

/** Translate PDF text and inspect/switch active translation engine. */
const TRANSLATE_PATH = '/agentero/api/translate'
const TRANSLATE_CONFIG_PATH = '/agentero/api/translate/config'

/** Queue a citation into the still-selected dsh session. */
const CONTEXT_PATH = '/agentero/api/context'

/** Import identifier, BibTeX, or local base64 PDFs. */
const IMPORT_PATH = '/agentero/api/import'
const IMPORT_BIB_PATH = '/agentero/api/import/bib'
const IMPORT_PDF_PATH = '/agentero/api/import/pdf'

/** Scoped bibliography/citation export + legacy full-catalog BibTeX export. */
const EXPORT_PATH = '/agentero/api/export'
const EXPORT_BIB_PATH = '/agentero/api/export/bib'
/** Export the paper as an annotated "scanned" PDF saved under `<home>/Downloads`. */
const EXPORT_PDF_PATH = '/agentero/api/export/pdf'

/** Short arXiv ranking for one keyword. */
const DISCOVER_PATH = '/agentero/api/discover'

/** Scaffolding a vault writes the catalog and bundled skills. */
const VAULT_CREATE_TIMEOUT_MS = 60_000

/** `mark add` may run PDFium and a translation request. */
const MARK_ADD_TIMEOUT_MS = 90_000

/** Body size limits per route class. */
const NOTE_BODY_LIMIT = 8 * 1024 * 1024
/** Largest JSON body accepted by `PUT /agentero/api/ink` (up to 20000 strokes). */
const INK_BODY_LIMIT = 16 * 1024 * 1024
/** Largest JSON body accepted by `POST /agentero/api/export/pdf` (`{ ref }` only). */
const EXPORT_BODY_LIMIT = 16 * 1024
const MARK_BODY_LIMIT = 24 * 1024 * 1024
const NOTE_ASSET_BODY_LIMIT = 32 * 1024 * 1024
const PDF_TRANSLATION_BODY_LIMIT = 64 * 1024 * 1024
const IMPORT_PDF_BODY_LIMIT = 128 * 1024 * 1024

/** Read a loader value; a field declared volatile arrives as a live reference. */
function liveValue(value: unknown): unknown {
  if (value !== null && typeof value === 'object' && typeof (value as Volatile<unknown>).get === 'function') {
    return (value as Volatile<unknown>).get()
  }
  return value
}

function settingsFrom(config: unknown, overrides: Map<string, unknown>): HostSettings {
  const raw = config !== null && typeof config === 'object' ? config as Record<string, unknown> : {}
  const text = (key: string, fallback: string): string => {
    const overridden = overrides.get(key)
    if (typeof overridden === 'string') return overridden
    const value = liveValue(raw[key])
    return typeof value === 'string' ? value : fallback
  }
  const bool = (key: string, fallback: boolean): boolean => {
    const overridden = overrides.get(key)
    if (typeof overridden === 'boolean') return overridden
    if (overridden === 'true') return true
    if (overridden === 'false') return false
    const value = liveValue(raw[key])
    if (typeof value === 'boolean') return value
    if (value === 'true') return true
    if (value === 'false') return false
    return fallback
  }
  const strings = (key: string): string[] => {
    const value = liveValue(raw[key])
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  }
  return {
    get followWorkspace() { return bool('followWorkspace', true) },
    get vault() { return text('vault', '') },
    get agenteroBin() {
      const value = text('agenteroBin', 'agentero').trim()
      return value === '' ? 'agentero' : value
    },
    get agenteroSettings() { return text('agenteroSettings', '') },
    get recentVaults() { return strings('recentVaults') },
    get translationEngine() {
      const value = text('translationEngine', 'auto').trim()
      return value === '' ? 'auto' : value
    },
    get translationTargetLang() {
      const value = text('translationTargetLang', 'zh-CN').trim()
      return value === '' ? 'zh-CN' : value
    },
    get translationProvider() { return text('translationProvider', '') },
    get translationModel() { return text('translationModel', '') },
    get translationApiKey() { return text('translationApiKey', '') },
    get translationBaseUrl() { return text('translationBaseUrl', '') },
    get translationOpenaiModel() { return text('translationOpenaiModel', '') },
    get translationExtraBody() { return text('translationExtraBody', '') },
    get translationSystemPrompt() { return text('translationSystemPrompt', '') },
    get translationUserPrompt() { return text('translationUserPrompt', '') },
  }
}

function withResolvedVault(base: HostSettings, resolvedVault: string): HostSettings {
  return {
    get followWorkspace() { return base.followWorkspace },
    get vault() { return resolvedVault },
    get agenteroBin() { return base.agenteroBin },
    get agenteroSettings() { return base.agenteroSettings },
    get recentVaults() { return base.recentVaults },
    get translationEngine() { return base.translationEngine },
    get translationTargetLang() { return base.translationTargetLang },
    get translationProvider() { return base.translationProvider },
    get translationModel() { return base.translationModel },
    get translationApiKey() { return base.translationApiKey },
    get translationBaseUrl() { return base.translationBaseUrl },
    get translationOpenaiModel() { return base.translationOpenaiModel },
    get translationExtraBody() { return base.translationExtraBody },
    get translationSystemPrompt() { return base.translationSystemPrompt },
    get translationUserPrompt() { return base.translationUserPrompt },
  }
}

interface VaultHost {
  canPick(): boolean
  pick(signal: AbortSignal): Promise<string | null>
  save(input: string): Promise<ReturnType<typeof vaultInfo>>
  clearVault(): Promise<void>
  setFollowWorkspace(next: boolean): Promise<void>
}

interface DirectoryPickerLike {
  capability(): { kind: string, pick?: (signal: AbortSignal) => Promise<string | null> }
}

interface SettingsLike {
  mutate(namespace: string, ops: ({ op: 'set', path: string[], value: unknown } | { op: 'unset', path: string[] })[]): Promise<void>
}

interface SessionSummaryLike {
  readonly id?: string
  readonly sessionId?: string
  readonly cwd?: string
  readonly running?: boolean
  readonly updatedAt?: number
  readonly origin?: string
}

interface SessionControllerLike {
  list(request: Record<string, never>, signal: AbortSignal): Promise<{ readonly items: readonly SessionSummaryLike[] }>
}

interface WorkspaceRegistryEntryLike {
  readonly path?: unknown
  readonly sessionIds?: readonly unknown[]
}

interface WorkspaceRegistryLike {
  list?(): readonly WorkspaceRegistryEntryLike[]
}

interface ObservedSessionHandleLike {
  readonly header?: { readonly cwd?: unknown }
  [Symbol.dispose]?(): void
}

interface SessionQueryLike {
  observeSession?(id: string): Promise<ObservedSessionHandleLike>
}

export interface SessionServiceLookupLike {
  get?(name: string): unknown
  sessionController?: SessionControllerLike
}

/**
 * Resolve a DSH session's workspace `cwd` across:
 * 1. Live in-memory `agents.get(sessionId)?.session?.header?.cwd`
 * 2. `ctx.get('workspaceRegistry')?.list()` (`sessionIds` -> `path`)
 * 3. Cold `ctx.get('sessionQuery')?.observeSession(sessionId)` (disposing handle)
 * 4. `ctx.get('sessionController')?.list(...)` fallback
 */
export async function resolveSessionWorkspaceCwd(
  ctx: SessionServiceLookupLike | undefined,
  agents: unknown,
  sessionId: string | null | undefined,
): Promise<string | undefined> {
  const id = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (id === '') return undefined

  try {
    const live = (agents as { get?: (key: string) => { session?: { header?: { cwd?: unknown } } } | undefined } | undefined)?.get?.(id)
    const liveCwd = live?.session?.header?.cwd
    if (typeof liveCwd === 'string' && liveCwd.trim() !== '') {
      return liveCwd.trim()
    }
  } catch {
    // Optional live agent entry
  }

  const getService = (name: string): unknown => {
    try {
      return ctx?.get?.(name)
    } catch {
      return undefined
    }
  }

  try {
    const registry = getService('workspaceRegistry') as WorkspaceRegistryLike | undefined
    const entries = registry?.list?.()
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        if (
          typeof entry?.path === 'string'
          && entry.path.trim() !== ''
          && Array.isArray(entry.sessionIds)
          && entry.sessionIds.includes(id)
        ) {
          return entry.path.trim()
        }
      }
    }
  } catch {
    // Optional workspaceRegistry
  }

  try {
    const sessionQuery = getService('sessionQuery') as SessionQueryLike | undefined
    if (typeof sessionQuery?.observeSession === 'function') {
      const handle = await sessionQuery.observeSession(id)
      try {
        const coldCwd = handle?.header?.cwd
        if (typeof coldCwd === 'string' && coldCwd.trim() !== '') {
          return coldCwd.trim()
        }
      } finally {
        handle?.[Symbol.dispose]?.()
      }
    }
  } catch {
    // Session missing or cold sessionQuery unavailable
  }

  try {
    const sc = (getService('sessionController') ?? ctx?.sessionController) as SessionControllerLike | undefined
    if (typeof sc?.list === 'function') {
      const listed = await sc.list({}, AbortSignal.timeout(3_000))
      for (const item of listed?.items ?? []) {
        if ((item.id === id || item.sessionId === id) && typeof item.cwd === 'string' && item.cwd.trim() !== '') {
          return item.cwd.trim()
        }
      }
    }
  } catch {
    // Optional sessionController
  }

  return undefined
}

interface CliInstallState {
  running: boolean
  error: string | null
}

function cliPayload(
  status: Awaited<ReturnType<typeof cliStatus>>,
  state: CliInstallState,
): Awaited<ReturnType<typeof cliStatus>> & { installing: boolean, installError: string | null } {
  return { ...status, installing: state.running, installError: state.error }
}

function pathnameOf(req: IncomingMessage): string | undefined {
  try {
    return new URL(req.url ?? '/', 'http://127.0.0.1').pathname
  } catch {
    return undefined
  }
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

function sendRawJson(res: ServerResponse, body: string): void {
  res.statusCode = 200
  res.setHeader('content-type', 'application/json')
  res.setHeader('cache-control', 'no-store')
  res.end(body)
}

interface AgentInject {
  inject(message: {
    id: string
    role: 'user'
    content: readonly { type: 'text', text: string }[]
    source: { kind: 'user' }
  }): void
}

interface AgentRegistryLike {
  get(id: string): AgentInject | undefined
}

function queryParam(req: IncomingMessage, name: string): string | null {
  try {
    return new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get(name)
  } catch {
    return null
  }
}

function requestWorkspaceOf(req: IncomingMessage): string {
  const fromHeader = decodeWorkspaceHeader(req.headers['x-agentero-workspace'])
  if (fromHeader !== '') return fromHeader
  const fromQuery = queryParam(req, 'workspace')
  return fromQuery !== null ? decodeWorkspaceHeader(fromQuery) : ''
}

function requestSessionIdOf(req: IncomingMessage): string {
  const fromHeader = decodeWorkspaceHeader(req.headers['x-agentero-session'])
  if (fromHeader !== '') return fromHeader
  const fromQuery = queryParam(req, 'sessionId') ?? queryParam(req, 'session')
  return fromQuery !== null ? decodeWorkspaceHeader(fromQuery) : ''
}

function readTextBody(req: IncomingMessage, maxBytes = NOTE_BODY_LIMIT): Promise<string | undefined> {
  const declared = req.headers['content-length']
  if (declared !== undefined) {
    const length = Number(declared)
    if (!Number.isFinite(length) || length > maxBytes) return Promise.resolve(undefined)
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const cleanup = (): void => {
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('error', onError)
    }
    const finish = (value: string | undefined, error?: unknown): void => {
      if (settled) return
      settled = true
      cleanup()
      if (error !== undefined) reject(error instanceof Error ? error : new Error(String(error)))
      else resolve(value)
    }
    const onData = (chunk: Buffer | string): void => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > maxBytes) {
        finish(undefined)
        return
      }
      chunks.push(buffer)
    }
    const onEnd = (): void => {
      finish(Buffer.concat(chunks).toString('utf8'))
    }
    const onError = (error: Error): void => {
      finish(undefined, error)
    }
    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
  })
}

function textFromBody(raw: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    if (!('text' in parsed) || typeof parsed.text !== 'string') return undefined
    return parsed.text
  } catch {
    return undefined
  }
}

function requireVault(settings: HostSettings, res: ServerResponse): boolean {
  if (settings.vault !== '') return true
  sendJson(res, 503, { error: 'vault is not configured' })
  return false
}

async function handlePapers(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  const listed = await listEnrichedPapers(settings, children)
  if (!listed.ok) {
    sendJson(res, 502, { error: listed.failure.message })
    return
  }
  sendJson(res, 200, {
    items: listed.rows,
    folders: listed.folders,
    allTags: listed.allTags,
  })
}

async function handlePapersUpdate(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const ref = typeof body.ref === 'string' ? body.ref.trim() : ''
  if (ref === '') {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const authors = Array.isArray(body.authors)
    ? body.authors.filter((a): a is string => typeof a === 'string')
    : undefined
  const customProperties = body.customProperties !== null && typeof body.customProperties === 'object' && !Array.isArray(body.customProperties)
    ? body.customProperties as Record<string, unknown>
    : undefined
  const state = body.state === 'read' || body.state === 'unread' ? body.state : undefined

  const result = await updatePaperMetadata(settings, {
    ref,
    ...(typeof body.revision === 'string' ? { revision: body.revision } : {}),
    ...(typeof body.paperRevision === 'string' ? { paperRevision: body.paperRevision } : {}),
    ...(typeof body.title === 'string' ? { title: body.title } : {}),
    ...(authors !== undefined ? { authors } : {}),
    ...(typeof body.venue === 'string' ? { venue: body.venue } : {}),
    ...(typeof body.date === 'string' ? { date: body.date } : {}),
    ...(typeof body.doi === 'string' ? { doi: body.doi } : {}),
    ...(typeof body.arxivId === 'string' ? { arxivId: body.arxivId } : typeof body.arxiv === 'string' ? { arxivId: body.arxiv } : {}),
    ...(typeof body.status === 'string' ? { status: body.status } : {}),
    ...(state !== undefined ? { state } : {}),
    ...(typeof body.abstract === 'string' ? { abstract: body.abstract } : {}),
    ...(customProperties !== undefined ? { customProperties } : {}),
  }, children)

  if (result.status !== 200) {
    sendJson(res, result.status, { error: result.error })
    return
  }
  sendJson(res, 200, result.payload)
}

async function handlePapersProperties(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'PUT') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, PUT')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  if (req.method === 'GET') {
    const properties = await readCustomPropertiesSchema(settings.vault)
    sendJson(res, 200, { properties })
    return
  }
  const body = await readObject(req, res)
  if (body === undefined) return
  const properties = await writeCustomPropertiesSchema(settings.vault, body)
  sendJson(res, 200, { properties })
}

async function handlePapersFolders(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const op = body.op
  const folderPath = typeof body.path === 'string' ? body.path.trim() : ''
  const to = typeof body.to === 'string' ? body.to.trim() : undefined
  if ((op !== 'create' && op !== 'rename' && op !== 'delete') || folderPath === '') {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const result = await managePaperFolder(settings, { op, path: folderPath, ...(to !== undefined ? { to } : {}) }, children)
  if (result.status !== 200) {
    sendJson(res, result.status, { error: result.error })
    return
  }
  sendJson(res, 200, result.payload)
}

async function handlePapersMove(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const refs = Array.isArray(body.refs)
    ? body.refs.filter((r): r is string => typeof r === 'string' && r.trim() !== '')
    : []
  const targetFolder = typeof body.targetFolder === 'string' ? body.targetFolder.trim() : ''
  if (refs.length === 0 || targetFolder === '') {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const result = await movePapersToFolder(settings, { refs, targetFolder }, children)
  if (result.status !== 200) {
    sendJson(res, result.status, { error: result.error })
    return
  }
  sendJson(res, 200, result.payload)
}

async function handleTrashList(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  const listed = await listTrash(settings, children)
  if (listed.status !== 200) {
    sendJson(res, listed.status, { error: listed.error })
    return
  }
  sendJson(res, 200, listed.payload)
}

async function handleTrashAction(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
  action: 'restore' | 'purge',
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const id = typeof body.id === 'string' ? body.id.trim() : ''
  if (id === '') {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const result = action === 'restore'
    ? await restoreTrash(settings, id, children)
    : await purgeTrash(settings, id, children)
  await sendCatalog(res, result)
}

async function handlePapersRelations(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  const ref = queryParam(req, 'ref')?.trim() ?? ''
  if (ref === '') {
    sendJson(res, 400, { error: 'ref is required' })
    return
  }
  const rawDir = queryParam(req, 'direction')?.trim() ?? 'references'
  const direction: PaperRelationDirection = rawDir === 'cited-by' || rawDir === 'related' ? rawDir : 'references'
  const result = await getPaperRelations(settings, ref, direction, children)
  if (result.status !== 200) {
    sendJson(res, result.status, { error: result.error })
    return
  }
  sendJson(res, 200, result.payload)
}

async function handlePapersAnalyze(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const ref = typeof body.ref === 'string' ? body.ref.trim() : ''
  if (ref === '') {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const refresh = body.refresh !== false
  const result = await analyzePaperAssets(settings, ref, refresh, children)
  if (result.status !== 200) {
    sendJson(res, result.status, { error: result.error })
    return
  }
  sendJson(res, 200, result.payload)
}

async function handleNotesList(settings: HostSettings, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  const paper = queryParam(req, 'paper')
  if (paper !== null && paper.trim() !== '') {
    const includeBody = queryParam(req, 'includeBody') === '1' || queryParam(req, 'includeBody') === 'true'
    const listed = await listPaperNotes(settings.vault, paper.trim(), { includeBody })
    if (listed.status !== 200) {
      sendJson(res, listed.status, { error: listed.error })
      return
    }
    sendJson(res, 200, { paperPath: listed.paperPath, notes: listed.notes })
    return
  }
  const tree = await listVaultNoteTree(settings.vault)
  sendJson(res, 200, { notes: tree.notes, folders: tree.folders })
}

async function handleNotesFile(settings: HostSettings, req: IncomingMessage, res: ServerResponse, children: Set<ChildProcess>): Promise<void> {
  const trash = async (file: string) => {
    const removed = await deletePaper(settings, file, children)
    if (removed.status !== 200) return { status: 409 as const, error: removed.error }
    return { status: 200 as const, path: file }
  }
  if (req.method !== 'GET' && req.method !== 'PUT' && req.method !== 'POST' && req.method !== 'DELETE') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, PUT, POST, DELETE')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return

  if (req.method === 'GET') {
    const rawPath = queryParam(req, 'path')
    if (rawPath === null) {
      sendJson(res, 400, { error: 'invalid path' })
      return
    }
    const result = await readVaultFile(settings.vault, rawPath)
    if (result.status === 200) {
      sendJson(res, 200, { path: result.path, text: result.text, revision: noteRevision(settings.vault, result.text) })
      return
    }
    sendJson(res, result.status, { error: result.error })
    return
  }

  if (req.method === 'PUT') {
    const rawPath = queryParam(req, 'path')
    if (rawPath === null) {
      sendJson(res, 400, { error: 'invalid path' })
      return
    }
    const raw = await readTextBody(req)
    if (raw === undefined) {
      sendJson(res, 400, { error: 'invalid body' })
      req.destroy()
      return
    }
    const text = textFromBody(raw)
    if (text === undefined) {
      sendJson(res, 400, { error: 'invalid body' })
      return
    }
    const expected = req.headers['if-match']
    const result = typeof expected === 'string'
      ? await saveAtRevision(settings.vault, rawPath, text, expected)
      : await writeVaultNote(settings.vault, rawPath, text)
    if (result.status === 200) {
      sendJson(res, 200, { path: result.path, revision: noteRevision(settings.vault, text) })
      return
    }
    sendJson(res, result.status, { error: result.error })
    return
  }

  if (req.method === 'DELETE') {
    let targetPath = queryParam(req, 'path')
    if (targetPath === null || targetPath.trim() === '') {
      const raw = await readTextBody(req)
      const parsed = raw !== undefined && raw.trim() !== '' ? objectBody(raw) : undefined
      targetPath = typeof parsed?.path === 'string' ? parsed.path : null
    }
    if (targetPath === null || targetPath.trim() === '') {
      sendJson(res, 400, { error: 'invalid path' })
      return
    }
    const deleted = await deleteVaultNote(settings.vault, targetPath.trim(), trash)
    if (deleted.status !== 200) {
      sendJson(res, deleted.status, { error: deleted.error })
      return
    }
    sendJson(res, 200, { ok: true, path: deleted.path })
    return
  }

  // POST /agentero/api/notes/file: { op: 'create' | 'mkdir' | 'rename' | 'delete', ... }
  const body = await readObject(req, res)
  if (body === undefined) return
  const op = typeof body.op === 'string' ? body.op.trim() : ''
  if (op === 'create') {
    const targetPath = typeof body.path === 'string' ? body.path.trim() : ''
    const text = typeof body.text === 'string' ? body.text : ''
    if (targetPath === '') {
      sendJson(res, 400, { error: 'invalid path' })
      return
    }
    const created = await createVaultNote(settings.vault, targetPath, text)
    if (created.status !== 200) {
      sendJson(res, created.status, { error: created.error })
      return
    }
    sendJson(res, 200, { path: created.path })
    return
  }
  if (op === 'mkdir') {
    const targetPath = typeof body.path === 'string' ? body.path.trim() : ''
    if (targetPath === '') {
      sendJson(res, 400, { error: 'invalid path' })
      return
    }
    const created = await createVaultNotesFolder(settings.vault, targetPath)
    if (created.status !== 200) {
      sendJson(res, created.status, { error: created.error })
      return
    }
    sendJson(res, 200, { path: created.path })
    return
  }
  if (op === 'rename') {
    const from = typeof body.from === 'string' ? body.from.trim() : ''
    const to = typeof body.to === 'string' ? body.to.trim() : ''
    if (from === '' || to === '') {
      sendJson(res, 400, { error: 'invalid path' })
      return
    }
    const renamed = await renameVaultNote(settings.vault, from, to)
    if (renamed.status !== 200) {
      sendJson(res, renamed.status, { error: renamed.error })
      return
    }
    sendJson(res, 200, { from: renamed.from, to: renamed.to, path: renamed.path })
    return
  }
  if (op === 'delete') {
    const targetPath = typeof body.path === 'string' ? body.path.trim() : ''
    if (targetPath === '') {
      sendJson(res, 400, { error: 'invalid path' })
      return
    }
    const deleted = await deleteVaultNote(settings.vault, targetPath, trash)
    if (deleted.status !== 200) {
      sendJson(res, deleted.status, { error: deleted.error })
      return
    }
    sendJson(res, 200, { ok: true, path: deleted.path })
    return
  }
  sendJson(res, 400, { error: 'invalid op' })
}

async function handleNotesAsset(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  scope: string,
  workspacePath: string,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, HEAD, POST')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return

  if (req.method === 'GET' || req.method === 'HEAD') {
    const rawPath = queryParam(req, 'path') ?? ''
    const baseNotePath = queryParam(req, 'baseNotePath') ?? undefined
    const asset = await readNoteAsset(settings.vault, rawPath, baseNotePath)
    if (asset.status !== 200) {
      sendJson(res, asset.status, { error: asset.error })
      return
    }
    res.statusCode = 200
    res.setHeader('content-type', asset.mimeType)
    res.setHeader('cache-control', 'no-store')
    if (asset.mimeType === 'image/svg+xml') {
      res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'")
    }
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    res.end(asset.bytes)
    return
  }

  const body = await readObject(req, res, NOTE_ASSET_BODY_LIMIT)
  if (body === undefined) return
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const dataBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64 : ''
  const baseNotePath = typeof body.baseNotePath === 'string' ? body.baseNotePath : undefined
  if (dataBase64.trim() === '') {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const saved = await saveNoteAsset(
    settings.vault,
    { name: name || 'image.png', dataBase64, ...(baseNotePath !== undefined ? { baseNotePath } : {}) },
    { scope, ...(workspacePath !== '' ? { workspacePath } : {}) },
  )
  if (saved.status !== 200) {
    sendJson(res, saved.status, { error: saved.error })
    return
  }
  sendJson(res, 200, { path: saved.path, markdownPath: saved.markdownPath, url: saved.url })
}

async function handleWikiTargets(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  const q = queryParam(req, 'q')
  const listed = await listWikiTargets(settings, q, children)
  sendJson(res, 200, listed)
}

async function handleWikiResolve(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
  scope: string,
  workspacePath: string,
): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  const target = queryParam(req, 'target') ?? ''
  if (target.trim() === '') {
    sendJson(res, 400, { error: 'target is required' })
    return
  }
  const baseNotePath = queryParam(req, 'baseNotePath') ?? undefined
  const resolved = await resolveWikiTarget(
    settings,
    target,
    {
      scope,
      ...(workspacePath !== '' ? { workspacePath } : {}),
      ...(baseNotePath !== undefined ? { baseNotePath } : {}),
    },
    children,
  )
  sendJson(res, 200, resolved)
}

function handleMermaidJs(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, HEAD')
    res.end()
    return
  }
  let file: string
  try {
    file = require.resolve('mermaid/dist/mermaid.min.js')
  } catch {
    sendJson(res, 404, { error: 'mermaid bundle missing' })
    return
  }
  res.statusCode = 200
  res.setHeader('content-type', 'application/javascript; charset=utf-8')
  res.setHeader('cache-control', 'public, max-age=86400')
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  const stream = createReadStream(file)
  stream.on('error', () => {
    if (!res.headersSent) res.statusCode = 404
    res.end()
  })
  stream.pipe(res)
}

function pdfiumWasmFile(): string {
  return require.resolve('@embedpdf/pdfium/pdfium.wasm')
}

function handlePdfiumWasm(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, HEAD')
    res.end()
    return
  }
  let file: string
  try {
    file = pdfiumWasmFile()
  } catch {
    sendJson(res, 404, { error: 'pdfium wasm missing' })
    return
  }
  res.statusCode = 200
  res.setHeader('content-type', 'application/wasm')
  res.setHeader('cache-control', 'public, max-age=86400')
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  const stream = createReadStream(file)
  stream.on('error', () => {
    if (!res.headersSent) res.statusCode = 404
    res.end()
  })
  stream.pipe(res)
}

async function handlePdfCjkFont(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, HEAD')
    res.end()
    return
  }
  const font = await loadSystemCjkFont()
  if (font === null) {
    sendJson(res, 404, { error: 'no system CJK font found' })
    return
  }
  res.statusCode = 200
  res.setHeader('content-type', 'application/octet-stream')
  res.setHeader('content-length', String(font.bytes.length))
  res.setHeader('cache-control', 'public, max-age=86400')
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  res.end(font.bytes)
}

async function handlePdfTranslations(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res, PDF_TRANSLATION_BODY_LIMIT)
  if (body === undefined) return
  const ref = typeof body.ref === 'string' ? body.ref.trim() : ''
  const lang = typeof body.lang === 'string' ? body.lang.trim() : ''
  const dataBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64 : ''
  const kind = body.kind === 'bilingual' ? 'bilingual' : 'translated'
  const filename = typeof body.filename === 'string' ? body.filename : undefined
  if (ref === '' || lang === '' || dataBase64.trim() === '') {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const saved = await saveVaultTranslatedPdf(settings.vault, {
    ref,
    lang,
    kind,
    dataBase64,
    ...(filename !== undefined ? { filename } : {}),
  })
  if (saved.status !== 200) {
    sendJson(res, saved.status, { error: saved.error })
    return
  }
  sendJson(res, 200, { ok: true, path: saved.path, variant: saved.variant })
}

async function handlePdfRegions(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  const ref = queryParam(req, 'ref') ?? ''
  const kind = queryParam(req, 'kind') ?? undefined
  const page = queryParam(req, 'page') ?? undefined
  const result = await getPaperRegions(settings, ref, children, {
    ...(kind !== undefined ? { kind } : {}),
    ...(page !== undefined ? { page } : {}),
  })
  if (result.status !== 200) {
    sendJson(res, result.status, { error: result.error })
    return
  }
  sendJson(res, 200, result.payload)
}

async function handlePdfReferences(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  const ref = queryParam(req, 'ref') ?? ''
  const result = await getPaperReferences(settings, ref, children)
  if (result.status !== 200) {
    sendJson(res, result.status, { error: result.error })
    return
  }
  sendJson(res, 200, result.payload)
}

async function handlePdfCitationCheck(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  if (!Array.isArray(body.items)) {
    sendJson(res, 400, { error: 'items array is required' })
    return
  }
  const items: CitationCheckInputItem[] = []
  for (const entry of body.items) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    const rec = entry as Record<string, unknown>
    const id = typeof rec.id === 'string' ? rec.id.trim() : ''
    const raw = typeof rec.raw === 'string' ? rec.raw.trim() : ''
    const title = typeof rec.title === 'string' && rec.title.trim() !== '' ? rec.title.trim() : undefined
    if (id === '' || (raw === '' && title === undefined)) continue
    items.push({
      id,
      raw: raw || title || id,
      ...(title !== undefined ? { title } : {}),
      ...(typeof rec.doi === 'string' && rec.doi.trim() !== '' ? { doi: rec.doi.trim() } : {}),
      ...(typeof rec.arxivId === 'string' && rec.arxivId.trim() !== '' ? { arxivId: rec.arxivId.trim() } : {}),
      ...(typeof rec.year === 'string' && rec.year.trim() !== ''
        ? { year: rec.year.trim() }
        : typeof rec.year === 'number' && Number.isFinite(rec.year)
          ? { year: String(rec.year) }
          : {}),
    })
  }
  const checked = await checkPaperCitations(settings, items, children, fetch, body.online === true)
  sendJson(res, 200, checked)
}

async function handlePdf(settings: HostSettings, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  const ref = queryParam(req, 'ref')
  if (ref === null || ref.trim() === '') {
    sendJson(res, 400, { error: 'invalid path' })
    return
  }
  const variant = queryParam(req, 'variant')
  const result = await readVaultPdf(settings.vault, ref, variant,
    queryParam(req, 'thumbnail') === '1' ? 16 * 1024 * 1024 : undefined)
  if (result.status !== 200) {
    sendJson(res, result.status, { error: result.error })
    return
  }
  res.statusCode = 200
  res.setHeader('content-type', 'application/pdf')
  res.setHeader('cache-control', 'no-store')
  res.end(result.bytes)
}

async function handlePdfThumbnail(settings: HostSettings, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  const ref = queryParam(req, 'ref')
  if (ref === null || ref.trim() === '') {
    sendJson(res, 400, { error: 'invalid path' })
    return
  }
  const located = await locateVaultPdf(settings.vault, ref)
  if (located.status !== 200) {
    sendJson(res, located.status, { error: located.error })
    return
  }
  const png = await renderPdfCoverThumbnail(located.realPath)
  if (png === null) {
    sendJson(res, 404, { error: 'thumbnail unavailable' })
    return
  }
  res.statusCode = 200
  res.setHeader('content-type', 'image/png')
  res.setHeader('content-length', String(png.length))
  res.setHeader('cache-control', 'private, max-age=300')
  res.end(png)
}

async function handlePdfVariants(settings: HostSettings, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  const ref = queryParam(req, 'ref')
  if (ref === null || ref.trim() === '') {
    sendJson(res, 400, { error: 'invalid path' })
    return
  }
  const result = await listVaultPdfVariants(settings.vault, ref.trim())
  if (result.status !== 200) {
    sendJson(res, result.status, { error: result.error })
    return
  }
  sendJson(res, 200, {
    paperPath: result.paperPath,
    mainPdf: result.mainPdf,
    variants: result.variants,
  })
}

async function handlePdfBookmarks(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== 'POST') {
    res.statusCode = 405
    res.setHeader('allow', 'POST')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  const raw = await readTextBody(req)
  if (raw === undefined) {
    sendJson(res, 400, { error: 'invalid body' })
    req.destroy()
    return
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const record = parsed as Record<string, unknown>
  const ref = typeof record.ref === 'string' ? record.ref.trim() : ''
  if (ref === '') {
    sendJson(res, 400, { error: 'invalid path' })
    return
  }
  const nodes = bookmarkNodesFrom(record.nodes)
  if (nodes === undefined) {
    sendJson(res, 400, { error: 'invalid bookmarks' })
    return
  }
  const located = await locateVaultPdf(settings.vault, ref)
  if (located.status !== 200) {
    sendJson(res, located.status, { error: located.error })
    return
  }
  let saved: Uint8Array
  try {
    const bytes = await readFile(located.realPath)
    saved = await writePdfBookmarks(bytes, nodes)
  } catch (error) {
    const text = error instanceof Error ? error.message : ''
    sendJson(res, 422, { error: text === '' ? 'could not write bookmarks' : text })
    return
  }
  const temp = `${located.realPath}.${process.pid}.${Date.now()}.tmp`
  try {
    await writeFile(temp, saved)
    await rename(temp, located.realPath)
  } catch {
    await rm(temp, { force: true }).catch(() => undefined)
    sendJson(res, 500, { error: 'could not save bookmarks' })
    return
  }
  sendJson(res, 200, { ok: true })
}

interface MarkAddBody {
  ref: string
  kind: MarkKind
  quote: string
  page: number
  rects?: MarkRect[]
  pageSize?: { width: number, height: number }
  color?: string
  comment?: string
  question?: string
  to?: string
  sourcePdfKey?: string
  imageBase64?: string
  asset?: { mediaType: string, data: string }
}

function markRects(value: unknown): MarkRect[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined
  const rects: MarkRect[] = []
  for (const item of value) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return undefined
    const record = item as Record<string, unknown>
    const origin = record.origin !== null && typeof record.origin === 'object' ? record.origin as Record<string, unknown> : undefined
    const size = record.size !== null && typeof record.size === 'object' ? record.size as Record<string, unknown> : undefined
    const x = origin === undefined ? record.x : origin.x
    const y = origin === undefined ? record.y : origin.y
    const w = size === undefined ? record.w : size.width
    const h = size === undefined ? record.h : size.height
    if (typeof x !== 'number' || typeof y !== 'number') return undefined
    if (typeof w !== 'number' || typeof h !== 'number') return undefined
    if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined
    if (!Number.isFinite(w) || !Number.isFinite(h)) return undefined
    if (w <= 0 || h <= 0) return undefined
    rects.push({ x, y, w, h })
  }
  return rects
}

function markPageSize(value: unknown): { width: number, height: number } | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const width = record.width
  const height = record.height
  if (typeof width !== 'number' || typeof height !== 'number') return undefined
  if (!Number.isFinite(width) || !Number.isFinite(height)) return undefined
  if (!(width > 0) || !(height > 0)) return undefined
  return { width, height }
}

function markAddFrom(raw: string): MarkAddBody | undefined {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    const record = parsed as Record<string, unknown>
    const ref = typeof record.ref === 'string' ? record.ref.trim() : ''
    const quote = typeof record.quote === 'string' ? record.quote.trim() : ''
    const kind = record.kind
    const page = record.page
    if (kind !== 'highlight' && kind !== 'ask' && kind !== 'translate' && kind !== 'visual' && kind !== 'region') {
      return undefined
    }
    const imageBase64 = typeof record.imageBase64 === 'string' && record.imageBase64.trim() !== ''
      ? record.imageBase64.trim()
      : undefined
    const assetObj = record.asset !== null && typeof record.asset === 'object' && !Array.isArray(record.asset)
      ? record.asset as Record<string, unknown>
      : undefined
    const hasVisual = kind === 'visual' || kind === 'region' || imageBase64 !== undefined || assetObj !== undefined
    if (ref === '' || (quote === '' && !hasVisual)) return undefined
    if (typeof page !== 'number' || !Number.isInteger(page) || page < 1) return undefined
    const body: MarkAddBody = { ref, kind, quote, page }
    if (typeof record.comment === 'string' && record.comment.trim() !== '') body.comment = record.comment
    else if (typeof record.note === 'string' && record.note.trim() !== '') body.comment = record.note
    if (typeof record.question === 'string' && record.question.trim() !== '') body.question = record.question
    if (typeof record.to === 'string' && record.to.trim() !== '') body.to = record.to.trim()
    if (typeof record.color === 'string' && record.color.trim() !== '') body.color = record.color.trim()
    if (typeof record.sourcePdfKey === 'string' && record.sourcePdfKey.trim() !== '') body.sourcePdfKey = record.sourcePdfKey.trim()
    if (imageBase64 !== undefined) body.imageBase64 = imageBase64
    if (assetObj !== undefined) {
      const mediaType = typeof assetObj.mediaType === 'string' ? assetObj.mediaType : ''
      const data = typeof assetObj.data === 'string' ? assetObj.data : ''
      if (mediaType !== '' && data !== '') body.asset = { mediaType, data }
    }
    const rects = markRects(record.rects)
    if (rects !== undefined) body.rects = rects
    const pageSize = markPageSize(record.pageSize)
    if (pageSize !== undefined) body.pageSize = pageSize
    return body
  } catch {
    return undefined
  }
}

async function markUnchanged(vault: string, ref: string, id: string, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const expected = req.headers['if-match']
  if (expected === undefined) return true
  const latest = await readMarks(vault, ref, '*')
  const mark = latest.ok && latest.marks.find(entry => entry.id === id)
  if (mark && noteRevision(vault, JSON.stringify(mark)) === expected) return true
  sendJson(res, 409, { error: 'Annotation changed. Reload before editing.' })
  return false
}

async function handleMarks(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
  richTranslate: RichTranslateText,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'PATCH' && req.method !== 'PUT' && req.method !== 'DELETE') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, POST, PATCH, PUT, DELETE')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  if (req.method === 'GET') {
    const ref = queryParam(req, 'ref')
    if (ref === null || ref.trim() === '') {
      sendJson(res, 400, { error: 'invalid path' })
      return
    }
    const sourcePdf = queryParam(req, 'sourcePdf') ?? undefined
    const result = await readMarks(settings.vault, ref.trim(), sourcePdf)
    if (!result.ok) {
      sendJson(res, result.status, { error: result.error })
      return
    }
    sendJson(res, 200, { paperPath: result.paperPath, sourcePdfKey: result.sourcePdfKey,
      marks: result.marks.map(mark => ({ ...mark, revision: noteRevision(settings.vault, JSON.stringify(mark)) })) })
    return
  }
  if (req.method === 'PATCH' || req.method === 'PUT') {
    const body = await readObject(req, res)
    if (body === undefined) return
    const ref = typeof body.ref === 'string' ? body.ref.trim() : ''
    const id = typeof body.id === 'string' ? body.id.trim() : ''
    if (ref === '' || id === '') {
      sendJson(res, 400, { error: 'invalid body' })
      return
    }
    const comment = typeof body.comment === 'string'
      ? body.comment
      : typeof body.note === 'string'
        ? body.note
        : undefined
    const color = typeof body.color === 'string' ? body.color : undefined
    if (!await markUnchanged(settings.vault, ref, id, req, res)) return
    const patched = await updateMark(settings.vault, {
      ref,
      id,
      ...(comment !== undefined ? { comment } : {}),
      ...(color !== undefined ? { color } : {}),
    })
    if (!patched.ok) {
      sendJson(res, patched.status, { error: patched.error })
      return
    }
    sendJson(res, 200, { ok: true, id, ids: patched.ids, path: patched.path })
    return
  }
  if (req.method === 'DELETE') {
    const raw = await readTextBody(req)
    if (raw === undefined) {
      sendJson(res, 400, { error: 'invalid body' })
      req.destroy()
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      sendJson(res, 400, { error: 'invalid body' })
      return
    }
    const record = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined
    const ref = typeof record?.ref === 'string' ? record.ref.trim() : ''
    const id = typeof record?.id === 'string' ? record.id.trim() : ''
    if (ref === '' || id === '') {
      sendJson(res, 400, { error: 'invalid body' })
      return
    }
    if (!await markUnchanged(settings.vault, ref, id, req, res)) return
    const removed = await deleteMark(settings.vault, ref, id)
    if (!removed.ok) {
      sendJson(res, removed.status, { error: removed.error })
      return
    }
    sendJson(res, 200, { ok: true, ids: removed.ids, path: removed.path })
    return
  }
  const raw = await readTextBody(req, MARK_BODY_LIMIT)
  if (raw === undefined) {
    sendJson(res, 400, { error: 'invalid body' })
    req.destroy()
    return
  }
  const body = markAddFrom(raw)
  if (body === undefined) {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  if (body.kind === 'translate' && (body.rects === undefined || body.pageSize === undefined || body.quote.length > 20_000)) {
    sendJson(res, 400, { error: 'translation requires selection rectangles, page size, and at most 20000 characters' })
    return
  }
  if (body.rects !== undefined && body.pageSize !== undefined) {
    const targetLang = translationTarget(body.to, settings.translationTargetLang)
    const translated = body.kind === 'translate'
      ? (await translateForResponse(richTranslate, body.quote, { target: targetLang }, res)).text
      : undefined
    const written = await writeMark(settings.vault, {
      ref: body.ref,
      kind: body.kind,
      quote: body.quote,
      page: body.page,
      rects: body.rects,
      pageSize: body.pageSize,
      ...(translated === undefined ? {} : { result: translated }),
      ...(body.color === undefined ? {} : { color: body.color }),
      ...(body.comment === undefined ? {} : { comment: body.comment }),
      ...(body.question === undefined ? {} : { question: body.question }),
      ...(body.sourcePdfKey === undefined ? {} : { sourcePdfKey: body.sourcePdfKey }),
      ...(body.imageBase64 === undefined ? {} : { imageBase64: body.imageBase64 }),
      ...(body.asset === undefined ? {} : { asset: body.asset }),
    })
    if (!written.ok) {
      sendJson(res, written.status, { error: written.error })
      return
    }
    sendJson(res, 200, {
      ok: true,
      ...(written.ids[0] !== undefined ? { id: written.ids[0] } : {}),
      ids: written.ids,
      path: written.path,
      ...(written.asset !== undefined ? { asset: written.asset } : {}),
      ...(translated === undefined ? {} : { marks: [{ result: translated }] }),
    })
    return
  }
  if (body.kind === 'visual' || body.kind === 'region' || body.imageBase64 !== undefined) {
    sendJson(res, 400, { error: 'visual marks require selection rectangles and page size' })
    return
  }
  const args = [
    '--vault', settings.vault,
    '--json',
    'annotation', 'add', body.ref,
    '--kind', body.kind,
    '--quote', body.quote,
    '--page', String(body.page),
    '--occurrence', '1',
  ]
  if (body.color !== undefined) args.push('--mark-color', body.color)
  if (body.comment !== undefined) args.push('--comment', body.comment)
  if (body.question !== undefined) args.push('--question', body.question)
  const added = await runCliJson(
    await resolveCliBin(settings.agenteroBin),
    args,
    MARK_ADD_TIMEOUT_MS,
    children,
    'agentero annotation add',
  )
  if (!added.ok) {
    sendJson(res, 502, { error: added.failure.message })
    return
  }
  const ids = markIdsOf(added.data)
  sendJson(res, 200, { ok: true, ...(ids[0] !== undefined ? { id: ids[0] } : {}), ids })
}

/**
 * Ink strokes for one paper. GET returns `{ strokes, path }` (missing file is
 * an empty list); PUT replaces the file from `{ ref, strokes }`.
 */
async function handleInk(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'PUT') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, PUT')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  if (req.method === 'GET') {
    const ref = queryParam(req, 'ref')
    if (ref === null || ref.trim() === '') {
      sendJson(res, 400, { error: 'invalid path' })
      return
    }
    const result = await readInk(settings.vault, ref.trim())
    if (!result.ok) {
      sendJson(res, result.status, { error: result.error })
      return
    }
    sendJson(res, 200, { strokes: result.strokes, path: result.path })
    return
  }
  const raw = await readTextBody(req, INK_BODY_LIMIT)
  if (raw === undefined) {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const record = parsed as Record<string, unknown>
  const ref = typeof record.ref === 'string' ? record.ref.trim() : ''
  const strokes = inkStrokesFrom(record.strokes)
  if (ref === '' || strokes === undefined) {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const saved = await writeValidatedInk(settings.vault, ref, strokes)
  if (!saved.ok) {
    sendJson(res, saved.status, { error: saved.error })
    return
  }
  // The client already owns the normalized strokes it just sent; echoing the
  // whole drawing back would serialize and parse several MB per autosave.
  sendJson(res, 200, { ok: true, path: saved.path })
}

/**
 * Export one paper as an annotated "scanned" PDF (highlights + ink rasterized
 * page by page) and save it under `<home>/Downloads` without overwriting any
 * existing file. Responds with JSON `{ ok, path, filename, pages, bytes }`.
 * Accepts `GET ?ref=...` or `POST { "ref": "..." }`. Built from the original
 * bytes on every request; nothing in the vault is modified.
 */
async function handleExportPdf(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, POST')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  let ref: string
  if (req.method === 'POST') {
    const raw = await readTextBody(req, EXPORT_BODY_LIMIT)
    if (raw === undefined) {
      sendJson(res, 413, { error: 'payload too large' })
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      sendJson(res, 400, { error: 'invalid body' })
      return
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      sendJson(res, 400, { error: 'invalid body' })
      return
    }
    const value = (parsed as Record<string, unknown>).ref
    if (typeof value !== 'string' || value.trim() === '') {
      sendJson(res, 400, { error: 'invalid body' })
      return
    }
    ref = value.trim()
  } else {
    const query = queryParam(req, 'ref')
    if (query === null || query.trim() === '') {
      sendJson(res, 400, { error: 'invalid path' })
      return
    }
    ref = query.trim()
  }
  const result = await exportAnnotatedPdf(settings.vault, ref)
  if (!result.ok) {
    sendJson(res, result.status, { error: result.error })
    return
  }
  sendJson(res, 200, {
    ok: true,
    path: result.path,
    filename: result.filename,
    pages: result.pages,
    bytes: result.bytes,
  })
}

/** Ids of the marks `annotation add` reports. */
function markIdsOf(data: unknown): string[] {
  if (data === null || typeof data !== 'object' || !Array.isArray((data as { items?: unknown }).items)) return []
  return (data as { items: unknown[] }).items.flatMap((item) => {
    const id = item !== null && typeof item === 'object' ? (item as { id?: unknown }).id : undefined
    return typeof id === 'string' && id !== '' ? [id] : []
  })
}

async function handleMarkAsset(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, HEAD')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  const rawPath = queryParam(req, 'path')
  let relative = (rawPath ?? '').trim().replaceAll('\\', '/').replace(/^\/+/, '')
  if (relative === '') {
    const rawRef = (queryParam(req, 'ref') ?? '').trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
    const rawAsset = (queryParam(req, 'asset') ?? '').trim().replaceAll('\\', '/').replace(/^\/+/, '')
    if (rawRef !== '' && rawAsset !== '') {
      if (rawAsset.startsWith(`${rawRef}/`)) {
        relative = rawAsset
      } else if (rawAsset.startsWith('marks/')) {
        relative = `${rawRef}/${rawAsset}`
      } else {
        relative = `${rawRef}/marks/${rawAsset}`
      }
    }
  }
  if (!/(^|\/)marks\/(?:assets\/)?[^/]+\.(?:png|jpe?g|webp)$/i.test(relative)) {
    sendJson(res, 400, { error: 'invalid path' })
    return
  }
  const located = await locateVaultPath(settings.vault, relative)
  if (!located.ok) {
    sendJson(res, located.status, { error: located.error })
    return
  }
  let real: string
  try {
    real = await realpath(located.location.lexical)
  } catch {
    sendJson(res, 404, { error: 'not found' })
    return
  }
  if (!within(located.location.root, real, false)) {
    sendJson(res, 400, { error: 'invalid path' })
    return
  }
  const stat = await lstat(real)
  if (!stat.isFile()) {
    sendJson(res, 400, { error: 'invalid path' })
    return
  }
  const ext = path.extname(real).toLowerCase()
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png'
  res.statusCode = 200
  res.setHeader('content-type', mime)
  res.setHeader('cache-control', 'no-store')
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  res.end(await readFile(real))
}

async function translateForResponse(
  richTranslate: RichTranslateText,
  text: string,
  options: Parameters<RichTranslateText>[1],
  res: ServerResponse,
): Promise<Awaited<ReturnType<RichTranslateText>>> {
  const controller = new AbortController()
  const abort = (): void => { controller.abort() }
  res.once('close', abort)
  try {
    if (res.destroyed) controller.abort()
    return await richTranslate(text, options, controller.signal)
  } finally {
    res.off('close', abort)
  }
}

async function handleTranslate(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  richTranslate: RichTranslateText,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (text === '' || text.length > 20_000) {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const rawTarget = typeof body.to === 'string' && body.to.trim() !== ''
    ? body.to
    : typeof body.target === 'string' && body.target.trim() !== ''
      ? body.target
      : typeof body.targetLang === 'string' && body.targetLang.trim() !== ''
        ? body.targetLang
        : settings.translationTargetLang
  const target = translationTarget(rawTarget, settings.translationTargetLang)
  const provider = typeof body.provider === 'string' && body.provider.trim() !== '' ? body.provider.trim() : undefined
  const model = typeof body.model === 'string' && body.model.trim() !== '' ? body.model.trim() : undefined
  const noCache = body.noCache === true
  const result = await translateForResponse(richTranslate, text, { target, provider, model, noCache }, res)
  sendJson(res, 200, result)
}

async function handleTranslateConfig(
  req: IncomingMessage,
  res: ServerResponse,
  getConfig: () => Promise<TranslateConfigSummary>,
  updateConfig: (patch: { provider?: string, targetLang?: string, presetId?: string, model?: string }) => Promise<TranslateConfigSummary>,
): Promise<void> {
  if (req.method === 'GET') {
    sendJson(res, 200, await getConfig())
    return
  }
  if (req.method === 'PUT') {
    if (!trustedJsonRequest(req, res)) return
    const body = await readObject(req, res)
    if (body === undefined) return
    const patch = {
      ...(typeof body.provider === 'string' ? { provider: body.provider.trim() } : {}),
      ...(typeof body.targetLang === 'string' ? { targetLang: body.targetLang.trim() } : {}),
      ...(typeof body.presetId === 'string' ? { presetId: body.presetId.trim() } : {}),
      ...(typeof body.model === 'string' ? { model: body.model.trim() } : {}),
    }
    sendJson(res, 200, await updateConfig(patch))
    return
  }
  res.statusCode = 405
  res.setHeader('allow', 'GET, PUT')
  res.end()
}

function contextFrom(raw: string): { sessionId: string, text: string, scope?: string } | undefined {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    const record = parsed as Record<string, unknown>
    const sessionId = typeof record.sessionId === 'string' ? record.sessionId.trim() : ''
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    if (sessionId === '' || text === '') return undefined
    return { sessionId, text, ...(typeof record.scope === 'string' ? { scope: record.scope } : {}) }
  } catch {
    return undefined
  }
}

async function handleContext(
  agents: AgentRegistryLike,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== 'POST') {
    res.statusCode = 405
    res.setHeader('allow', 'POST')
    res.end()
    return
  }
  const raw = await readTextBody(req)
  if (raw === undefined) {
    sendJson(res, 400, { error: 'invalid body' })
    req.destroy()
    return
  }
  const body = contextFrom(raw)
  if (body === undefined) {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const sender = decodeWorkspaceHeader(req.headers['x-agentero-session'])
  if ((body.scope && body.scope !== firstHeader(req.headers['x-agentero-vault'])) || (sender && sender !== body.sessionId)) {
    sendJson(res, 409, { error: 'session changed' })
    return
  }
  const agent = agents.get(body.sessionId)
  if (agent === undefined) {
    sendJson(res, 404, { error: 'session not found' })
    return
  }
  agent.inject({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: body.text }],
    source: { kind: 'user' },
  })
  sendJson(res, 200, { ok: true })
}

function objectBody(raw: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    return parsed as Record<string, unknown>
  } catch {
    return undefined
  }
}

async function readObject(
  req: IncomingMessage,
  res: ServerResponse,
  maxBytes = NOTE_BODY_LIMIT,
): Promise<Record<string, unknown> | undefined> {
  const raw = await readTextBody(req, maxBytes)
  if (raw === undefined) {
    sendJson(res, 400, { error: 'invalid body' })
    req.destroy()
    return undefined
  }
  const body = objectBody(raw)
  if (body === undefined) sendJson(res, 400, { error: 'invalid body' })
  return body
}

function requirePost(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.method === 'POST') return true
  res.statusCode = 405
  res.setHeader('allow', 'POST')
  res.end()
  return false
}

function trustedJsonRequest(req: IncomingMessage, res: ServerResponse): boolean {
  const origin = req.headers.origin
  if ((origin !== undefined && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`)
    || !req.headers['content-type']?.toLowerCase().startsWith('application/json')) {
    sendJson(res, 403, { error: 'invalid origin' })
    return false
  }
  return true
}

async function handleCliStatus(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  state: CliInstallState,
): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  sendJson(res, 200, cliPayload(await cliStatus(settings), state))
}

async function handleCliInstall(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  persistBin: (bin: string) => Promise<void>,
  state: CliInstallState,
): Promise<void> {
  if (!requirePost(req, res) || !trustedJsonRequest(req, res)) return
  if (!state.running) {
    state.running = true
    state.error = null
    void installManagedCli(settings, persistBin).catch((error: unknown) => {
      state.error = error instanceof Error && error.message !== '' ? error.message : String(error)
    }).finally(() => {
      state.running = false
    })
  }
  sendJson(res, 202, cliPayload(await cliStatus(settings), state))
}

async function handleVaultCreate(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
  vaultHost: VaultHost,
): Promise<void> {
  if (!requirePost(req, res) || !trustedJsonRequest(req, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const input = typeof body.path === 'string' ? body.path.trim() : ''
  if (input === '' || !path.isAbsolute(input)) {
    sendJson(res, 400, { error: 'invalid path' })
    return
  }
  const created = await runCliJson(
    await resolveCliBin(settings.agenteroBin),
    ['--json', '--no-input', 'vault', 'create', input],
    VAULT_CREATE_TIMEOUT_MS,
    children,
    'agentero vault create',
  )
  if (!created.ok) {
    sendJson(res, 502, { error: created.failure.message })
    return
  }
  const record = created.data
  const createdPath = record !== null && typeof record === 'object' ? (record as { path?: unknown }).path : undefined
  try {
    sendJson(res, 200, await vaultHost.save(typeof createdPath === 'string' && createdPath !== '' ? createdPath : input))
  } catch (error) {
    if (error instanceof Error && error.message === 'invalid vault') sendJson(res, 400, { error: 'invalid vault' })
    else throw error
  }
}

async function sendCatalog(
  res: ServerResponse,
  result: { status: 200, raw: string } | { status: 502, error: string },
): Promise<void> {
  if (result.status !== 200) {
    sendJson(res, result.status, { error: result.error })
    return
  }
  sendRawJson(res, result.raw)
}

async function handleImport(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (text === '') {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  await sendCatalog(res, await importId(settings, text, children))
}

async function handleImportBib(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const text = typeof body.text === 'string' ? body.text : ''
  if (text.trim() === '') {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  await sendCatalog(res, await importBib(settings, text, children))
}

async function handleImportPdf(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res, IMPORT_PDF_BODY_LIMIT)
  if (body === undefined) return
  if (!Array.isArray(body.files) || body.files.length === 0) {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const files: { name: string, dataBase64: string }[] = []
  for (const item of body.files) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const name = typeof rec.name === 'string' ? rec.name : 'paper.pdf'
    const dataBase64 = typeof rec.dataBase64 === 'string' ? rec.dataBase64 : ''
    if (dataBase64.trim() === '') {
      sendJson(res, 400, { error: 'invalid body' })
      return
    }
    files.push({ name, dataBase64 })
  }
  if (files.length === 0) {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  const result = await importPdfFiles(settings, {
    files,
    ...(typeof body.into === 'string' ? { into: body.into } : {}),
    ...(typeof body.analyze === 'boolean' ? { analyze: body.analyze } : {}),
    ...(typeof body.recognize === 'boolean' ? { recognize: body.recognize } : {}),
  }, children)
  if (result.status !== 200) {
    sendJson(res, result.status, { error: result.error })
    return
  }
  sendJson(res, 200, result.payload)
}

function parseExportScope(raw: unknown): ExportScope | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rec = raw as Record<string, unknown>
  if (rec.kind === 'all') return { kind: 'all' }
  if (rec.kind === 'folder' && typeof rec.path === 'string' && rec.path.trim() !== '') {
    return { kind: 'folder', path: rec.path.trim(), ...(typeof rec.recursive === 'boolean' ? { recursive: rec.recursive } : {}) }
  }
  if (rec.kind === 'paths' && Array.isArray(rec.paths)) {
    return { kind: 'paths', paths: rec.paths.filter((p): p is string => typeof p === 'string' && p.trim() !== '') }
  }
  return undefined
}

async function handleExport(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const scope = parseExportScope(body.scope)
  if (('scope' in body && !scope) || ('folder' in body && (typeof body.folder !== 'string' || !body.folder.trim()))
      || ['papers', 'refs', 'tags'].some(k => k in body && !Array.isArray(body[k]))) {
    sendJson(res, 400, { error: 'Invalid export selection' })
    return
  }
  const papers = Array.isArray(body.papers)
    ? body.papers.filter((p): p is string => typeof p === 'string' && p.trim() !== '')
    : undefined
  const refs = Array.isArray(body.refs)
    ? body.refs.filter((p): p is string => typeof p === 'string' && p.trim() !== '')
    : undefined
  const tags = Array.isArray(body.tags)
    ? body.tags.filter((t): t is string => typeof t === 'string' && t.trim() !== '')
    : undefined
  const input: ExportRequestInput = {
    ...(typeof body.format === 'string' ? { format: body.format } : {}),
    ...(typeof body.style === 'string' ? { style: body.style } : {}),
    ...(scope !== undefined ? { scope } : {}),
    ...(papers !== undefined ? { papers } : {}),
    ...(refs !== undefined ? { refs } : {}),
    ...(typeof body.folder === 'string' ? { folder: body.folder } : {}),
    ...(typeof body.flat === 'boolean' ? { flat: body.flat } : {}),
    ...(tags !== undefined ? { tags } : {}),
  }
  const exported = await exportPapers(settings, input, children)
  if (exported.status !== 200) {
    sendJson(res, exported.status, { error: exported.error })
    return
  }
  sendJson(res, 200, exported.payload)
}

async function handleExportBib(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('allow', 'GET')
    res.end()
    return
  }
  if (!requireVault(settings, res)) return
  await sendCatalog(res, await exportBib(settings, children))
}

async function handleTags(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const ref = typeof body.ref === 'string' ? body.ref.trim() : ''
  const tag = typeof body.tag === 'string' ? body.tag.trim() : ''
  const op = body.op
  if (ref === '' || tag === '' || (op !== 'add' && op !== 'rm')) {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  await sendCatalog(res, await changeTag(settings, ref, op, tag, children))
}

async function handleDelete(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const ref = typeof body.ref === 'string' ? body.ref.trim() : ''
  if (ref === '') {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  await sendCatalog(res, await deletePaper(settings, ref, children))
}

async function handleReadFlag(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const ref = typeof body.ref === 'string' ? body.ref.trim() : ''
  const revision = typeof body.revision === 'string' ? body.revision.trim() : ''
  if (ref === '' || typeof body.read !== 'boolean' || revision === '') {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  await sendCatalog(res, await setRead(settings, ref, body.read, revision, children))
}

async function handleDownload(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const ref = typeof body.ref === 'string' ? body.ref.trim() : ''
  if (ref === '') {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  await sendCatalog(res, await downloadPaper(settings, ref, children))
}

async function handleDiscover(
  settings: HostSettings,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
): Promise<void> {
  if (!requirePost(req, res) || !requireVault(settings, res)) return
  const body = await readObject(req, res)
  if (body === undefined) return
  const keyword = typeof body.keyword === 'string' ? body.keyword.trim() : ''
  if (keyword === '') {
    sendJson(res, 400, { error: 'invalid body' })
    return
  }
  await sendCatalog(res, await discoverArxiv(settings, keyword, children))
}

const SCOPE_EXEMPT_STATIC_PATHS = new Set([
  PDFIUM_WASM_PATH,
  MERMAID_JS_PATH,
  PDF_CJK_FONT_PATH,
])

const SETTINGS_ADMIN_PATHS = new Set([
  VAULT_PATH,
  VAULT_PICK_PATH,
  VAULT_CREATE_PATH,
  CLI_STATUS_PATH,
  CLI_INSTALL_PATH,
  TRANSLATE_CONFIG_PATH,
])

async function handleApi(
  baseSettings: HostSettings,
  workspaceResolver: WorkspaceVaultResolver,
  sessionLookupCtx: SessionServiceLookupLike | undefined,
  agents: AgentRegistryLike,
  req: IncomingMessage,
  res: ServerResponse,
  children: Set<ChildProcess>,
  vaultHost: VaultHost,
  makeTranslator: (effective: HostSettings, sessionId: string) => RichTranslateText,
  getTranslateConfig: (effective: HostSettings) => Promise<TranslateConfigSummary>,
  updateTranslateConfig: (patch: { provider?: string, targetLang?: string, presetId?: string, model?: string }) => Promise<TranslateConfigSummary>,
  persistBin: (bin: string) => Promise<void>,
  cliState: CliInstallState,
  bindHost: string | undefined,
): Promise<void> {
  if (!isAllowedApiHost(req.headers.host, bindHost)) {
    sendJson(res, 403, { error: 'Agentero API is not available for this host. Open dsh on loopback or on the address it is bound to.' })
    return
  }
  const pathname = pathnameOf(req)
  if (pathname === undefined) {
    res.statusCode = 404
    res.end()
    return
  }

  // Static bundle/font endpoints do not touch vault state and can be requested by `<script>` or `fetch`.
  if (pathname === PDFIUM_WASM_PATH) {
    handlePdfiumWasm(req, res)
    return
  }
  if (pathname === MERMAID_JS_PATH) {
    handleMermaidJs(req, res)
    return
  }
  if (pathname === PDF_CJK_FONT_PATH) {
    await handlePdfCjkFont(req, res)
    return
  }

  let reqWorkspace = requestWorkspaceOf(req)
  if (reqWorkspace === '') {
    const reqSessionId = requestSessionIdOf(req)
    if (reqSessionId !== '') {
      reqWorkspace = (await resolveSessionWorkspaceCwd(sessionLookupCtx, agents, reqSessionId)) ?? ''
    }
  }
  const resolved = await workspaceResolver.resolve(baseSettings, reqWorkspace)
  const info = vaultInfo(baseSettings, vaultHost.canPick(), {
    resolvedVault: resolved.path,
    source: resolved.source,
    workspacePath: resolved.workspacePath,
  })
  const settings = withResolvedVault(baseSettings, resolved.path)

  if (pathname === VAULT_PATH && req.method === 'GET') {
    sendJson(res, 200, info)
    return
  }

  // Enforce `x-agentero-vault` scope matching against the vault resolved for this request's workspace.
  if (!SCOPE_EXEMPT_STATIC_PATHS.has(pathname)) {
    const headerScope = firstHeader(req.headers['x-agentero-vault'])
    const isImageGet = (pathname === MARK_ASSET_PATH || pathname === NOTES_ASSET_PATH)
      && (req.method === 'GET' || req.method === 'HEAD')
    const queryScope = isImageGet ? (queryParam(req, 'scope') ?? undefined) : undefined
    const suppliedScope = headerScope ?? queryScope

    if (isImageGet && (suppliedScope === undefined || suppliedScope === '')) {
      // `<img src="/agentero/api/notes/asset?path=...">` in Markdown notes carries no custom headers.
    } else if (SETTINGS_ADMIN_PATHS.has(pathname)) {
      const configuredScope = vaultScope(baseSettings.vault)
      if (suppliedScope !== info.scope && suppliedScope !== configuredScope) {
        sendJson(res, 409, { error: 'vault changed' })
        return
      }
    } else if (suppliedScope !== info.scope) {
      sendJson(res, 409, { error: 'vault changed' })
      return
    }
  }

  if (pathname === CLI_STATUS_PATH) {
    await handleCliStatus(settings, req, res, cliState)
    return
  }
  if (pathname === CLI_INSTALL_PATH) {
    await handleCliInstall(settings, req, res, persistBin, cliState)
    return
  }
  if (pathname === VAULT_CREATE_PATH) {
    await handleVaultCreate(baseSettings, req, res, children, vaultHost)
    return
  }
  if (pathname === VAULT_PATH || pathname === VAULT_PICK_PATH) {
    const expectedMethod = pathname === VAULT_PATH ? 'PUT' : 'POST'
    if (req.method !== expectedMethod) {
      res.statusCode = 405
      res.setHeader('allow', expectedMethod)
      res.end()
      return
    }
    if (!trustedJsonRequest(req, res)) return
    if (pathname === VAULT_PICK_PATH) {
      if (!vaultHost.canPick()) { sendJson(res, 409, { error: 'directory picker unavailable' }); return }
      const controller = new AbortController()
      const abort = (): void => { controller.abort() }
      res.once('close', abort)
      try { sendJson(res, 200, { path: await vaultHost.pick(controller.signal) }) }
      finally { res.off('close', abort) }
      return
    }
    const body = await readObject(req, res)
    if (body === undefined) return
    const hasPath = typeof body.path === 'string'
    const hasFollow = typeof body.followWorkspace === 'boolean'
    if (!hasPath && !hasFollow) {
      sendJson(res, 400, { error: 'invalid vault' })
      return
    }
    if (hasFollow) {
      await vaultHost.setFollowWorkspace(body.followWorkspace as boolean)
    }
    if (hasPath) {
      const trimmedPath = (body.path as string).trim()
      if (trimmedPath === '') {
        await vaultHost.clearVault()
      } else {
        try {
          await vaultHost.save(trimmedPath)
        } catch (error) {
          if (error instanceof Error && error.message === 'invalid vault') {
            sendJson(res, 400, { error: 'invalid vault' })
            return
          }
          throw error
        }
      }
    }
    const updatedResolved = await workspaceResolver.resolve(baseSettings, reqWorkspace)
    sendJson(res, 200, vaultInfo(baseSettings, vaultHost.canPick(), {
      resolvedVault: updatedResolved.path,
      source: updatedResolved.source,
      workspacePath: updatedResolved.workspacePath,
    }))
    return
  }

  // Library routes
  if (pathname === PAPERS_PATH) {
    await handlePapers(settings, req, res, children)
    return
  }
  if (pathname === PAPERS_UPDATE_PATH) {
    await handlePapersUpdate(settings, req, res, children)
    return
  }
  if (pathname === PAPERS_PROPERTIES_PATH) {
    await handlePapersProperties(settings, req, res)
    return
  }
  if (pathname === PAPERS_FOLDERS_PATH) {
    await handlePapersFolders(settings, req, res, children)
    return
  }
  if (pathname === PAPERS_MOVE_PATH) {
    await handlePapersMove(settings, req, res, children)
    return
  }
  if (pathname === PAPERS_RELATIONS_PATH) {
    await handlePapersRelations(settings, req, res, children)
    return
  }
  if (pathname === PAPERS_ANALYZE_PATH) {
    await handlePapersAnalyze(settings, req, res, children)
    return
  }
  if (pathname === TRASH_PATH) {
    await handleTrashList(settings, req, res, children)
    return
  }
  if (pathname === TRASH_RESTORE_PATH) {
    await handleTrashAction(settings, req, res, children, 'restore')
    return
  }
  if (pathname === TRASH_PURGE_PATH) {
    await handleTrashAction(settings, req, res, children, 'purge')
    return
  }

  // Notes, Wiki & Assets routes
  if (pathname === NOTES_PATH) {
    await handleNotesList(settings, req, res)
    return
  }
  if (pathname === NOTES_FILE_PATH) {
    await handleNotesFile(settings, req, res, children)
    return
  }
  if (pathname === NOTES_ASSET_PATH) {
    await handleNotesAsset(settings, req, res, info.scope, info.workspacePath)
    return
  }
  if (pathname === WIKI_TARGETS_PATH) {
    await handleWikiTargets(settings, req, res, children)
    return
  }
  if (pathname === WIKI_RESOLVE_PATH) {
    await handleWikiResolve(settings, req, res, children, info.scope, info.workspacePath)
    return
  }

  // PDF, Marks & Translation routes
  if (pathname === PDF_PATH) {
    await handlePdf(settings, req, res)
    return
  }
  if (pathname === PDF_THUMBNAIL_PATH) {
    await handlePdfThumbnail(settings, req, res)
    return
  }
  if (pathname === PDF_VARIANTS_PATH) {
    await handlePdfVariants(settings, req, res)
    return
  }
  if (pathname === PDF_BOOKMARKS_PATH) {
    await handlePdfBookmarks(settings, req, res)
    return
  }
  if (pathname === PDF_TRANSLATIONS_PATH) {
    await handlePdfTranslations(settings, req, res)
    return
  }
  if (pathname === PDF_REGIONS_PATH) {
    await handlePdfRegions(settings, req, res, children)
    return
  }
  if (pathname === PDF_REFERENCES_PATH) {
    await handlePdfReferences(settings, req, res, children)
    return
  }
  if (pathname === PDF_CITATION_CHECK_PATH) {
    await handlePdfCitationCheck(settings, req, res, children)
    return
  }
  if (pathname === MARKS_PATH) {
    const handle = () => handleMarks(settings, req, res, children, makeTranslator(settings, requestSessionIdOf(req)))
    if (req.method === 'GET') await handle()
    else await serialized('marks:' + settings.vault, handle)
    return
  }
  if (pathname === INK_PATH) {
    await handleInk(settings, req, res)
    return
  }
  if (pathname === EXPORT_PDF_PATH) {
    await handleExportPdf(settings, req, res)
    return
  }
  if (pathname === MARK_ASSET_PATH) {
    await handleMarkAsset(settings, req, res)
    return
  }
  if (pathname === TRANSLATE_CONFIG_PATH) {
    await handleTranslateConfig(req, res, () => getTranslateConfig(settings), updateTranslateConfig)
    return
  }
  if (pathname === TRANSLATE_PATH) {
    await handleTranslate(settings, req, res, makeTranslator(settings, requestSessionIdOf(req)))
    return
  }
  if (pathname === CONTEXT_PATH) {
    await handleContext(agents, req, res)
    return
  }

  // Import, Export, Catalog mutations & Discovery routes
  if (pathname === IMPORT_PDF_PATH) {
    await handleImportPdf(settings, req, res, children)
    return
  }
  if (pathname === IMPORT_BIB_PATH) {
    await handleImportBib(settings, req, res, children)
    return
  }
  if (pathname === '/agentero/api/citation/resolve') {
    if (req.method !== 'POST') { sendJson(res, 405, { error: 'POST required' }); return }
    if (!requireVault(settings, res)) return
    const body = await readObject(req, res)
    if (!body) return
    const uri = body.uri
    if (typeof uri !== 'string' || !/^agentero:\/\/cite\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+$/.test(uri) || uri.length > 65536) {
      sendJson(res, 400, { error: 'Invalid citation' })
      return
    }
    // CLI validates both the vault key and the current resource revision.
    const result = await runCliJson(await resolveCliBin(settings.agenteroBin),
      ['--vault', settings.vault, '--json', '--no-input', 'read', uri, '--max-chars', '512'],
      20000, children, 'agentero read')
    if (!result.ok) { sendJson(res, 409, { error: result.failure.message }); return }
    const data = result.data as { source?: string, evidence?: { locator?: { page?: number } }[] }
    const source = data?.source
    if (typeof source !== 'string' || !/^(notes|papers)\//.test(source) || /[\\#]/.test(source)
        || source.split('/').some(p => !p || p === '..' || p === '.')) {
      sendJson(res, 400, { error: 'Unsupported citation target' })
      return
    }
    const page = data.evidence?.[0]?.locator?.page
    const note = source.endsWith('.md') && !source.endsWith('/PAPER.md')
    const target = source.replace(/\/PAPER\.md$/, '')
    sendJson(res, 200, { kind: note ? 'note' : 'paper', target: !note && page && Number.isSafeInteger(page) && page > 0 ? target + '#page=' + page : target })
    return
  }
  if (pathname === IMPORT_PATH) {
    await handleImport(settings, req, res, children)
    return
  }
  if (pathname === EXPORT_PATH) {
    await handleExport(settings, req, res, children)
    return
  }
  if (pathname === EXPORT_BIB_PATH) {
    await handleExportBib(settings, req, res, children)
    return
  }
  if (pathname === TAGS_PATH) {
    await handleTags(settings, req, res, children)
    return
  }
  if (pathname === DELETE_PATH) {
    await handleDelete(settings, req, res, children)
    return
  }
  if (pathname === READ_PATH) {
    await handleReadFlag(settings, req, res, children)
    return
  }
  if (pathname === DOWNLOAD_PATH) {
    await handleDownload(settings, req, res, children)
    return
  }
  if (pathname === DISCOVER_PATH) {
    await handleDiscover(settings, req, res, children)
    return
  }

  res.statusCode = 404
  res.end()
}

export function apply(ctx: Context, config?: Config): void {
  const runtimeOverrides = new Map<string, unknown>()
  const settings = settingsFrom(config, runtimeOverrides)
  const agents = (ctx as Context & { agents: AgentRegistryLike }).agents
  const picker = (): ReturnType<DirectoryPickerLike['capability']> | undefined => (ctx.get('directoryPicker') as DirectoryPickerLike | undefined)?.capability()

  const persistFields = async (entries: readonly [string, unknown][]): Promise<void> => {
    for (const [k, v] of entries) runtimeOverrides.set(k, v)
    const writer = ctx.get('settings') as SettingsLike | undefined
    if (writer !== undefined) {
      await writer.mutate(
        'agentero-ink-host',
        entries.map(([key, value]) => ({ op: 'set' as const, path: [key], value })),
      ).then(() => {
        for (const [k] of entries) runtimeOverrides.delete(k)
      }).catch(() => {
        // Keep runtimeOverrides active so current session still honors the user's switch.
      })
    }
  }

  const vaultHost: VaultHost = {
    canPick: () => picker()?.kind === 'native',
    async pick(signal) {
      const capability = picker()
      if (capability?.kind !== 'native' || capability.pick === undefined) throw new Error('directory picker unavailable')
      return capability.pick(signal)
    },
    async save(input) {
      const canPick = vaultHost.canPick()
      const next = await selectVault(settings, input, async (value) => {
        runtimeOverrides.set('vault', value.vault)
        const writer = ctx.get('settings') as SettingsLike | undefined
        if (writer !== undefined) {
          await writer.mutate('agentero-ink-host', [
            { op: 'set', path: ['vault'], value: value.vault },
            { op: 'set', path: ['recentVaults'], value: value.recentVaults },
          ])
          runtimeOverrides.delete('vault')
        }
      })
      return vaultInfo(next, canPick)
    },
    async clearVault() {
      await persistFields([['vault', '']])
    },
    async setFollowWorkspace(next) {
      await persistFields([['followWorkspace', next]])
    },
  }

  const persistBin = async (bin: string): Promise<void> => {
    await persistFields([['agenteroBin', bin]])
  }
  const cliState: CliInstallState = { running: false, error: null }

  ctx.effect(() => {
    console.log('[agentero] plugin loaded')
    const children = new Set<ChildProcess>()
    const lifetime = new AbortController()
    const getLlm = (): TranslationLlm | undefined => ctx.get('llm') as TranslationLlm | undefined
    const getDefault = (): DefaultTranslationModel | undefined => ctx.get('agentDefaultModel') as DefaultTranslationModel | undefined
    const sharedTranslationCache = createTranslationCache()

    // Discovery is read-only. Only the explicit create endpoint initializes a vault.
    const workspaceResolver = createWorkspaceVaultResolver({})

    const makeTranslator = (effective: HostSettings, sessionId: string): RichTranslateText => {
      const routed = Object.assign(Object.create(effective) as HostSettings, { routingSessionId: sessionId || noteRevision(effective.vault, 'translation') })
      const base = createRichTranslator(routed, getLlm, getDefault, { cache: sharedTranslationCache })
      return (text, options, signal) => base(text, options, AbortSignal.any([signal, lifetime.signal]))
    }

    const getTranslateConfig = (effective: HostSettings): Promise<TranslateConfigSummary> =>
      describeTranslateConfig(effective, getLlm, getDefault)

    const updateTranslateConfig = async (patch: {
      provider?: string
      targetLang?: string
      presetId?: string
      model?: string
    }): Promise<TranslateConfigSummary> => {
      const updates: [string, string][] = []
      const preset = findOpenAiCompatibleTranslatePreset(patch.presetId)
        ?? findOpenAiCompatibleTranslatePreset(patch.provider)
      if (preset !== null) {
        const applied = applyOpenAiCompatibleTranslatePreset(preset, settings.translationOpenaiModel)
        updates.push(['translationEngine', 'openaiCompatible'])
        updates.push(['translationBaseUrl', applied.baseUrl])
        if (patch.model !== undefined && patch.model !== '') {
          updates.push(['translationOpenaiModel', patch.model])
        } else if (applied.model !== undefined) {
          updates.push(['translationOpenaiModel', applied.model])
        }
      } else if (patch.provider !== undefined && patch.provider !== '') {
        updates.push(['translationEngine', patch.provider])
        if (patch.model !== undefined && patch.model !== '' && patch.provider === 'openaiCompatible') {
          updates.push(['translationOpenaiModel', patch.model])
        }
      } else if (patch.model !== undefined && patch.model !== '' && settings.translationEngine === 'openaiCompatible') {
        updates.push(['translationOpenaiModel', patch.model])
      }
      if (patch.targetLang !== undefined && patch.targetLang !== '') {
        updates.push(['translationTargetLang', translationTarget(patch.targetLang, settings.translationTargetLang)])
      }
      if (updates.length > 0) {
        await persistFields(updates)
      }
      return describeTranslateConfig(settings, getLlm, getDefault)
    }

    const route: WebRoute = {
      kind: 'prefix',
      path: API_PREFIX,
      handler: (req, res) => handleApi(
        settings,
        workspaceResolver,
        ctx as unknown as SessionServiceLookupLike,
        agents,
        req,
        res,
        children,
        vaultHost,
        makeTranslator,
        getTranslateConfig,
        updateTranslateConfig,
        persistBin,
        cliState,
        ctx.webServer.host,
      ).catch((error: unknown) => {
        if (res.headersSent) return
        const message = error instanceof Error ? error.message : String(error)
        sendJson(res, 502, { error: message })
      }),
    }

    const resolveToolVault = async (exec?: ToolExecutionContext): Promise<string> => {
      if (settings.followWorkspace) {
        const directCwd = exec?.agent?.session?.header?.cwd?.trim()
        const activeCwd = directCwd !== undefined && directCwd !== ''
          ? directCwd
          : undefined
        if (activeCwd !== undefined && activeCwd !== '') {
          const resolved = await workspaceResolver.resolve(settings, activeCwd)
          if (resolved.path !== '') return resolved.path
        }
      }
      const fallback = await workspaceResolver.resolve(settings, '')
      return fallback.path
    }

    const disposeTools = registerTools(ctx, settings, children, resolveToolVault)
    const dispose = ctx.webServer.register(route)
    return () => {
      lifetime.abort()
      disposeTools()
      dispose()
      for (const child of children) {
        try {
          child.kill()
        } catch {
          // The child already exited.
        }
      }
      children.clear()
      console.log('[agentero] plugin unloaded')
    }
  })
}
