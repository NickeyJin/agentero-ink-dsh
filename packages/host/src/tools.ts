import type { ChildProcess } from 'node:child_process'
import type { Context } from '@deepseek-ai/cordis'
import { discoverArxiv, exportPapers, importId, type CatalogSettings } from './catalog.js'
import { resolveCliBin } from './cli-install.js'
import { runCliJson } from './cli-run.js'
import { readMarks } from './marks-store.js'
import { listPaperNotes, listVaultNotes, readVaultFile, saveAtRevision, noteRevision } from './notes-files.js'
import { listEnrichedPapers } from './paper-list.js'

/** How many catalog rows a tool result may carry. */
const PAPER_CAP = 40

/** How many note files a search may open. */
const SEARCH_CAP = 60

/** How many search hits to return. */
const HIT_CAP = 20

/** Note text returned to the model, in characters. */
const TEXT_CAP = 12_000

/** CLI search / read / annotation timeout. */
const TOOL_CLI_MS = 30_000

export interface ToolExecutionContext {
  readonly agent?: {
    readonly id?: string
    readonly session?: {
      readonly header?: {
        readonly cwd?: string
      }
    }
  }
  readonly signal?: AbortSignal
}

interface ToolRegistry {
  register(definition: {
    name: string
    description: string
    parameters: Record<string, unknown>
    output: {
      schema: Record<string, unknown>
      render: (args: unknown, value: unknown) => { type: 'text', text: string }[]
    }
    execute: (args: unknown, exec?: ToolExecutionContext) => Promise<unknown>
  }): () => void
}

const objectSchema = {
  type: 'object',
  additionalProperties: true,
} as const

function textResult(_arguments: unknown, value: unknown): { type: 'text', text: string }[] {
  return [{ type: 'text', text: JSON.stringify(value) }]
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

function stringArg(args: unknown, key: string): string {
  const row = record(args)
  const value = row?.[key]
  return typeof value === 'string' ? value.trim() : ''
}

function rawStringArg(args: unknown, key: string): string | undefined {
  const row = record(args)
  const value = row?.[key]
  return typeof value === 'string' ? value : undefined
}

function stringsArg(args: unknown, key: string): string[] {
  const row = record(args)
  const value = row?.[key]
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((s) => s.trim())
    : []
}

function boolArg(args: unknown, key: string, fallback = false): boolean {
  const row = record(args)
  const value = row?.[key]
  return typeof value === 'boolean' ? value : fallback
}

function numberArg(args: unknown, key: string): number | undefined {
  const row = record(args)
  const value = row?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * Register model tools that read, search, organize, export, and annotate the same vault as the panels.
 * @returns Disposer that unregisters every tool.
 */
export function registerTools(
  ctx: Context,
  settings: CatalogSettings,
  children: Set<ChildProcess>,
  resolveVault?: (exec?: ToolExecutionContext) => Promise<string>,
): () => void {
  const tools = (ctx as Context & { tools: ToolRegistry }).tools
  const dispose: (() => void)[] = []

  const effectiveSettings = async (exec?: ToolExecutionContext): Promise<CatalogSettings> => {
    const resolvedVault = resolveVault !== undefined
      ? (await resolveVault(exec))
      : settings.vault
    if (resolvedVault === '') throw new Error('vault is not configured')
    return { vault: resolvedVault, agenteroBin: settings.agenteroBin }
  }

  dispose.push(tools.register({
    name: 'agentero_list_papers',
    description: 'List papers in the Agentero vault, newest first and at most 40 rows. Each row has id, vault-relative path (papers/<id>), folder, title, authors, year, venue, venueMetrics, doi, arxivId, citationCount, hasPdf, noteCount, tags, state (read or unread), customProperties, and revision. Pass a query or folder to filter; do not invent a second catalog.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: 'Optional substring matched against title, authors, id, path, and tags.' },
        folder: { type: 'string', description: 'Optional vault-relative folder prefix under papers/, e.g. papers/nlp.' },
      },
    },
    output: { schema: { ...objectSchema }, render: textResult },
    async execute(args, exec) {
      const active = await effectiveSettings(exec)
      const folder = stringArg(args, 'folder').replace(/\/+$/, '').toLowerCase()
      const listed = await listEnrichedPapers(active, children, {
        query: stringArg(args, 'query'),
        limit: folder === '' ? PAPER_CAP : undefined,
      })
      if (!listed.ok) throw new Error(listed.failure.message)
      const filtered = folder === ''
        ? listed.rows
        : listed.rows.filter((row) => {
          const p = row.path.toLowerCase()
          return p === folder || p.startsWith(`${folder}/`)
        })
      return {
        papers: filtered.slice(0, PAPER_CAP),
        folders: listed.folders,
        truncated: listed.truncated || filtered.length > PAPER_CAP,
      }
    },
  }))

  dispose.push(tools.register({
    name: 'agentero_import_paper',
    description: 'Import one paper into the Agentero vault by arXiv id, DOI, or URL. Dedupes against papers already in the vault.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'arXiv id, DOI, or paper URL.' },
      },
    },
    output: { schema: { ...objectSchema }, render: textResult },
    async execute(args, exec) {
      const active = await effectiveSettings(exec)
      const text = stringArg(args, 'text')
      if (text === '') throw new Error('text is required')
      const result = await importId(active, text, children)
      if (result.status !== 200) throw new Error(result.error)
      return JSON.parse(result.raw) as unknown
    },
  }))

  dispose.push(tools.register({
    name: 'agentero_export_citations',
    description: 'Export bibliography entries or formatted citations from the Agentero vault. Supports BibTeX, BibLaTeX, RIS, CSL-JSON, and plain-text citation styles (apa, gbt7714, mla, ieee, chicago), scoped to specific paper paths/ids, a folder, tags, or the whole library.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        format: {
          type: 'string',
          description: 'bibtex (default), biblatex, ris, csl-json, text, apa, gbt7714, mla, ieee, or chicago.',
        },
        style: {
          type: 'string',
          description: 'Citation style when format is text: apa, gbt7714, mla, ieee, or chicago.',
        },
        papers: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional paper ids or vault-relative paper folder paths.',
        },
        folder: {
          type: 'string',
          description: 'Optional vault-relative folder under papers/, e.g. papers/nlp.',
        },
        flat: {
          type: 'boolean',
          description: 'When true with folder, exclude subfolders.',
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional tag names that exported papers must all carry.',
        },
      },
    },
    output: { schema: { ...objectSchema }, render: textResult },
    async execute(args, exec) {
      const active = await effectiveSettings(exec)
      const format = stringArg(args, 'format') || 'bibtex'
      const style = stringArg(args, 'style') || undefined
      const papers = stringsArg(args, 'papers')
      const folder = stringArg(args, 'folder') || undefined
      if (Object.hasOwn(Object(args), 'folder') && !folder) throw new Error('Empty export folder')
      const flat = boolArg(args, 'flat', false)
      const tags = stringsArg(args, 'tags')
      const res = await exportPapers(active, {
        format,
        ...(style !== undefined ? { style } : {}),
        ...(Object.hasOwn(Object(args), 'papers') ? { papers } : {}),
        ...(folder !== undefined ? { folder, flat } : {}),
        ...(Object.hasOwn(Object(args), 'tags') ? { tags } : {}),
      }, children)
      if (res.status !== 200) throw new Error(res.error)
      return res.payload
    },
  }))

  dispose.push(tools.register({
    name: 'agentero_list_paper_notes',
    description: 'List Markdown note files inside one paper folder (such as papers/<id>/NOTES.md and any additional .md notes in that paper folder).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['paperPath'],
      properties: {
        paperPath: { type: 'string', description: 'Vault-relative paper folder path, e.g. papers/1706.03762.' },
      },
    },
    output: { schema: { ...objectSchema }, render: textResult },
    async execute(args, exec) {
      const active = await effectiveSettings(exec)
      const paperPath = stringArg(args, 'paperPath')
      if (paperPath === '') throw new Error('paperPath is required')
      const listed = await listPaperNotes(active.vault, paperPath)
      if (listed.status !== 200) throw new Error(listed.error)
      return { paperPath: listed.paperPath, notes: listed.notes }
    },
  }))

  dispose.push(tools.register({
    name: 'agentero_read_note',
    description: 'Read one Markdown file inside the vault. Use notes/<file>.md for the notes library, or papers/<id>/<note>.md (e.g. NOTES.md) for notes beside a paper. Paths are vault-relative.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'Vault-relative path using / separators.' },
      },
    },
    output: { schema: { ...objectSchema }, render: textResult },
    async execute(args, exec) {
      const active = await effectiveSettings(exec)
      const notePath = stringArg(args, 'path')
      if (notePath === '') throw new Error('path is required')
      const file = await readVaultFile(active.vault, notePath)
      if (file.status !== 200) throw new Error(file.error)
      const truncated = file.text.length > TEXT_CAP
      return {
        path: file.path,
        revision: noteRevision(active.vault, file.text),
        text: truncated ? file.text.slice(0, TEXT_CAP) : file.text,
        truncated,
      }
    },
  }))

  dispose.push(tools.register({
    name: 'agentero_write_note',
    description: 'Create or update a Markdown note file under notes/<file>.md or inside an existing paper folder papers/<id>/<note>.md.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['path', 'text'],
      properties: {
        path: { type: 'string', description: 'Vault-relative .md path under notes/ or papers/<existingPaper>/.' },
        revision: { type: 'string', description: 'For updates supply the revision returned by agentero_read_note. Omit for new notes.' },
        text: { type: 'string', description: 'Full UTF-8 Markdown content to write.' },
      },
    },
    output: { schema: { ...objectSchema }, render: textResult },
    async execute(args, exec) {
      const active = await effectiveSettings(exec)
      const notePath = stringArg(args, 'path')
      const text = rawStringArg(args, 'text')
      if (notePath === '' || text === undefined) throw new Error('path and text are required')
      const written = await saveAtRevision(active.vault, notePath, text, stringArg(args, 'revision') || 'missing')
      if (written.status !== 200) throw new Error(written.error)
      return { path: written.path }
    },
  }))

  dispose.push(tools.register({
    name: 'agentero_search_notes',
    description: 'Search Markdown files under the vault notes/ directory (and optionally paper folder notes) by title or body.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Substring matched against the note title, path, and body.' },
        includePaperNotes: { type: 'boolean', description: 'Also search .md notes inside paper folders (default true).' },
      },
    },
    output: { schema: { ...objectSchema }, render: textResult },
    async execute(args, exec) {
      const active = await effectiveSettings(exec)
      const query = stringArg(args, 'query').toLowerCase()
      if (query === '') throw new Error('query is required')
      const includePaper = boolArg(args, 'includePaperNotes', true)
      const candidates: { path: string, title: string }[] = [...await listVaultNotes(active.vault)]
      if (includePaper) {
        const listed = await listEnrichedPapers(active, children, { limit: PAPER_CAP })
        if (listed.ok) {
          for (const row of listed.rows) {
            const pNotes = await listPaperNotes(active.vault, row.path)
            if (pNotes.status === 200) {
              for (const item of pNotes.notes) {
                candidates.push({ path: item.path, title: item.title })
              }
            }
          }
        }
      }
      const hits: { path: string, title: string, excerpt: string }[] = []
      let scanned = 0
      for (const note of candidates) {
        if (hits.length >= HIT_CAP || scanned >= SEARCH_CAP) break
        const titleHit = note.title.toLowerCase().includes(query) || note.path.toLowerCase().includes(query)
        scanned += 1
        const file = await readVaultFile(active.vault, note.path)
        if (file.status !== 200) continue
        const body = file.text
        const at = body.toLowerCase().indexOf(query)
        if (!titleHit && at < 0) continue
        const start = at < 0 ? 0 : Math.max(0, at - 80)
        hits.push({
          path: note.path,
          title: note.title,
          excerpt: body.slice(start, start + 240),
        })
      }
      return { notes: hits }
    },
  }))

  dispose.push(tools.register({
    name: 'agentero_discover_arxiv',
    description: 'Rank a short arXiv list for one keyword. Papers already in the vault are omitted. Each item has an identifier, title, authors, and score; import a chosen identifier with agentero_import_paper.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['keyword'],
      properties: {
        keyword: { type: 'string', description: 'Topic term or phrase.' },
      },
    },
    output: { schema: { ...objectSchema }, render: textResult },
    async execute(args, exec) {
      const active = await effectiveSettings(exec)
      const keyword = stringArg(args, 'keyword')
      if (keyword === '') throw new Error('keyword is required')
      const result = await discoverArxiv(active, keyword, children)
      if (result.status !== 200) throw new Error(result.error)
      return JSON.parse(result.raw) as unknown
    },
  }))

  dispose.push(tools.register({
    name: 'agentero_search',
    description: 'Search citable evidence across papers (metadata and extracted PDF bodies), notes, files, and tables in the Agentero vault via `agentero search`.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Text or keywords to match.' },
        in: { type: 'string', description: 'Optional paper or folder path to restrict search, e.g. papers/1706.03762.' },
        kind: {
          type: 'string',
          enum: ['metadata', 'body', 'note', 'file', 'table'],
          description: 'Optional resource kind filter.',
        },
        tag: { type: 'string', description: 'Optional paper tag filter.' },
        match: {
          type: 'string',
          enum: ['all', 'any'],
          description: 'Combine search terms with all (default) or any.',
        },
        cursor: { type: 'string' },
        limit: { type: 'number', description: 'Maximum hits to return (default 20, max 50).' },
      },
    },
    output: { schema: { ...objectSchema }, render: textResult },
    async execute(args, exec) {
      const active = await effectiveSettings(exec)
      const query = stringArg(args, 'query')
      if (query === '') throw new Error('query is required')
      const inScope = stringArg(args, 'in')
      const kind = stringArg(args, 'kind')
      const tag = stringArg(args, 'tag')
      const match = stringArg(args, 'match')
      const rawLimit = numberArg(args, 'limit')
      const limit = rawLimit !== undefined ? Math.max(1, Math.min(50, Math.trunc(rawLimit))) : 20

      const cliArgs = ['--vault', active.vault, '--json', '--no-input', 'search', '--limit', String(limit)]
      if (inScope !== '') cliArgs.push('--in', inScope)
      if (['metadata', 'body', 'note', 'file', 'table'].includes(kind)) cliArgs.push('--kind', kind)
      if (tag !== '') cliArgs.push('--tag', tag)
      if (match === 'all' || match === 'any') cliArgs.push('--match', match)
      if (stringArg(args, 'cursor')) cliArgs.push('--cursor', stringArg(args, 'cursor'))
      cliArgs.push('--', query)

      const bin = await resolveCliBin(active.agenteroBin)
      const result = await runCliJson(bin, cliArgs, TOOL_CLI_MS, children, 'agentero search')
      if (!result.ok) throw new Error(result.failure.message)
      return result.data
    },
  }))

  dispose.push(tools.register({
    name: 'agentero_read_paper',
    description: 'Read original paper body, specific physical PDF pages, layout regions, notes, or metadata by paper ref or citation via `agentero read`.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['source'],
      properties: {
        source: { type: 'string', description: 'Paper ID, citation, or vault-relative path (e.g. papers/1706.03762).' },
        page: { type: 'string', description: 'Optional physical page selection (1-based), e.g. "1-3" or "7".' },
        part: {
          type: 'string',
          enum: ['auto', 'body', 'notes', 'metadata', 'layout'],
          description: 'Representation to read (default auto).',
        },
        section: { type: 'string', description: 'Optional section name or ID.' },
        region: { type: 'string', description: 'Optional layout region ID.' },
        quote: { type: 'string', description: 'Optional exact text to locate.' },
        cursor: { type: 'string' },
        maxChars: { type: 'number', description: 'Maximum characters to return (default 6000, max 20000).' },
      },
    },
    output: { schema: { ...objectSchema }, render: textResult },
    async execute(args, exec) {
      const active = await effectiveSettings(exec)
      const source = stringArg(args, 'source')
      if (source === '') throw new Error('source is required')
      const page = stringArg(args, 'page')
      const part = stringArg(args, 'part')
      const section = stringArg(args, 'section')
      const region = stringArg(args, 'region')
      const quote = stringArg(args, 'quote')
      const rawMax = numberArg(args, 'maxChars')
      const maxChars = rawMax !== undefined ? Math.max(200, Math.min(20_000, Math.trunc(rawMax))) : 6000

      const cliArgs = ['--vault', active.vault, '--json', '--no-input', 'read', '--max-chars', String(maxChars)]
      if (page !== '') cliArgs.push('--page', page)
      if (['auto', 'body', 'notes', 'metadata', 'layout'].includes(part)) cliArgs.push('--part', part)
      if (section !== '') cliArgs.push('--section', section)
      if (region !== '') cliArgs.push('--region', region)
      if (quote !== '') cliArgs.push('--quote', quote)
      if (stringArg(args, 'cursor')) cliArgs.push('--cursor', stringArg(args, 'cursor'))
      cliArgs.push('--', source)

      const bin = await resolveCliBin(active.agenteroBin)
      const result = await runCliJson(bin, cliArgs, TOOL_CLI_MS, children, 'agentero read')
      if (!result.ok) throw new Error(result.failure.message)
      return result.data
    },
  }))

  dispose.push(tools.register({
    name: 'agentero_paper_annotations',
    description: 'List all PDF highlights, comments, visual region annotations, translations, and questions saved on a paper.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['ref'],
      properties: {
        ref: { type: 'string', description: 'Paper ID or vault-relative paper folder path (e.g. papers/1706.03762).' },
        page: { type: 'number', description: 'Optional 1-based page filter.' },
        cursor: { type: 'string' },
        kind: { type: 'string', description: 'Optional kind filter (highlight, region, visual, ask, translate).' },
      },
    },
    output: { schema: { ...objectSchema }, render: textResult },
    async execute(args, exec) {
      const active = await effectiveSettings(exec)
      const ref = stringArg(args, 'ref')
      if (ref === '') throw new Error('ref is required')
      const pageFilter = numberArg(args, 'page')
      const kindFilter = stringArg(args, 'kind').toLowerCase()

      const marksRes = await readMarks(active.vault, ref, '*')
      if (marksRes.ok) {
        const filtered = marksRes.marks.filter((m) => {
          if (pageFilter !== undefined && m.page !== Math.trunc(pageFilter)) return false
          if (kindFilter !== '' && m.kind.toLowerCase() !== kindFilter) return false
          return true
        })
        return {
          paperPath: marksRes.paperPath,
          count: filtered.length,
          annotations: filtered,
        }
      }

      // Fallback to `agentero annotation list` if `ref` is a catalog paper ID not matching a literal path
      const cliArgs = ['--vault', active.vault, '--json', '--no-input', 'annotation', 'list', ref]
      if (pageFilter !== undefined && pageFilter >= 1) cliArgs.push('--page', String(Math.trunc(pageFilter)))
      if (stringArg(args, 'cursor')) cliArgs.push('--cursor', stringArg(args, 'cursor'))
      const bin = await resolveCliBin(active.agenteroBin)
      const cliRes = await runCliJson(bin, cliArgs, TOOL_CLI_MS, children, 'agentero annotation list')
      if (!cliRes.ok) throw new Error(cliRes.failure.message)
      const page = cliRes.data as {items: {kind:string}[], next_cursor?:string}
      const annotations = page.items.filter(m => !kindFilter || m.kind === (kindFilter === 'region' ? 'visual' : kindFilter))
      return { paperPath: ref, annotations, count: annotations.length, next_cursor: page.next_cursor }
    },
  }))

  return () => {
    for (const remove of dispose) remove()
  }
}
