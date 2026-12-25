import type { ChildProcess } from 'node:child_process'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import type { CatalogSettings } from './catalog.js'
import { readMarks, type MarkItem } from './marks-store.js'
import { listPaperNotes, listVaultNotes, locateVaultPath, readVaultFile, within } from './notes-files.js'
import { listEnrichedPapers, type EnrichedPaperRow } from './paper-list.js'
import { resolvePaperDirFromRef } from './pdf-file.js'
import { parsePaperFrontmatter } from './venue-metrics.js'

const MAX_WIKI_TARGETS = 120
const MAX_NOTE_ASSET_BYTES = 25 * 1024 * 1024

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
}

const EXT_BY_IMAGE_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
}

function imageMimeForPath(relPath: string): string | undefined {
  const ext = path.posix.extname(relPath).toLowerCase()
  return IMAGE_MIME_BY_EXT[ext]
}

export function unescapeWikiText(raw: string): string {
  return raw.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1')
}

function findUnescapedPipe(raw: string): number {
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] !== '|') continue
    let backslashes = 0
    for (let j = i - 1; j >= 0 && raw[j] === '\\'; j -= 1) backslashes += 1
    if (backslashes % 2 === 0) return i
  }
  return -1
}

export interface ParsedWikiReference {
  embed: boolean
  baseTarget: string
  alias?: string
  page?: number
  markId?: string
  heading?: string
}

export function parseWikiReference(input: string): ParsedWikiReference {
  let text = input.trim()
  let embed = false
  const bracketMatch = /^(!?)\[\[([\s\S]*)\]\]$/.exec(text)
  if (bracketMatch !== null) {
    embed = bracketMatch[1] === '!'
    text = (bracketMatch[2] ?? '').trim()
  }
  const pipeIdx = findUnescapedPipe(text)
  const rawMain = pipeIdx >= 0 ? text.slice(0, pipeIdx) : text
  const alias = pipeIdx >= 0 ? unescapeWikiText(text.slice(pipeIdx + 1)).trim() || undefined : undefined
  const unescaped = unescapeWikiText(rawMain).trim()

  let baseTarget = unescaped
  let fragment = ''
  const hashIdx = unescaped.indexOf('#')
  if (hashIdx >= 0) {
    baseTarget = unescaped.slice(0, hashIdx).trim()
    fragment = unescaped.slice(hashIdx + 1).trim()
  } else {
    const atIdx = unescaped.lastIndexOf('@')
    if (atIdx >= 0) {
      const candidateId = unescaped.slice(atIdx + 1).trim()
      if (/^[A-Za-z0-9_-]{4,80}$/.test(candidateId)) {
        baseTarget = unescaped.slice(0, atIdx).trim()
        fragment = `@${candidateId}`
      }
    }
  }

  let page: number | undefined
  let markId: string | undefined
  let heading: string | undefined

  if (fragment !== '') {
    const pageMatch = /^(?:page|p)=(\d+)$/i.exec(fragment)
    const markMatch = /^(?:mark|annotation)=([A-Za-z0-9_-]+)$/i.exec(fragment)
    const atMarkMatch = /^@([A-Za-z0-9_-]+)$/.exec(fragment)
    if (pageMatch !== null) {
      const n = Number.parseInt(pageMatch[1]!, 10)
      if (Number.isInteger(n) && n >= 1) page = n
    } else if (markMatch !== null) {
      markId = markMatch[1]!
    } else if (atMarkMatch !== null) {
      markId = atMarkMatch[1]!
    } else {
      heading = fragment
    }
  }

  baseTarget = baseTarget.replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+|\/+$/g, '')
  return {
    embed,
    baseTarget,
    ...(alias !== undefined ? { alias } : {}),
    ...(page !== undefined ? { page } : {}),
    ...(markId !== undefined ? { markId } : {}),
    ...(heading !== undefined ? { heading } : {}),
  }
}

// ---------------------------------------------------------------------------
// 1. `GET /agentero/api/wiki/targets?q=<optional>`

export interface WikiTargetItem {
  kind: 'note' | 'paper' | 'annotation'
  target: string
  title: string
  subtitle?: string
  paperPath?: string
  page?: number
  markId?: string
  excerpt?: string
}

export async function listWikiTargets(
  settings: CatalogSettings,
  rawQuery: string | null | undefined,
  children: Set<ChildProcess>,
): Promise<{ items: WikiTargetItem[] }> {
  const vault = settings.vault
  if (vault.trim() === '') return { items: [] }

  const [vaultNotes, listedPapers] = await Promise.all([
    listVaultNotes(vault),
    listEnrichedPapers(settings, children),
  ])
  const papers: EnrichedPaperRow[] = listedPapers.ok ? listedPapers.rows : []

  const allItems: WikiTargetItem[] = []

  // 1. Vault Notes (`notes/**/*.md`)
  for (const note of vaultNotes) {
    allItems.push({
      kind: 'note',
      target: note.path,
      title: note.title,
      subtitle: note.path,
    })
  }

  // 2. Papers, Paper Notes, and Saved Marks across Papers
  await Promise.all(papers.map(async (paper) => {
    const paperTitle = paper.title || paper.id || path.posix.basename(paper.path)
    const subtitleParts = [paper.authors[0], paper.year, paper.venue].filter(Boolean)
    allItems.push({
      kind: 'paper',
      target: paper.path,
      title: paperTitle,
      subtitle: subtitleParts.length > 0 ? subtitleParts.join(' · ') : paper.path,
      paperPath: paper.path,
      ...(paper.abstract ? { excerpt: paper.abstract.slice(0, 180) } : {}),
    })

    const [pNotes, pMarks] = await Promise.all([
      listPaperNotes(vault, paper.path),
      readMarks(vault, paper.path, '*'),
    ])

    if (pNotes.status === 200) {
      for (const note of pNotes.notes) {
        allItems.push({
          kind: 'note',
          target: note.path,
          title: note.title,
          subtitle: `${paperTitle} · ${note.name}`,
          paperPath: paper.path,
        })
      }
    }

    if (pMarks.ok) {
      for (const mark of pMarks.marks) {
        const snippet = (mark.note || mark.quote || '').trim()
        const kindBadge = mark.kind === 'region' || mark.kind === 'visual' ? 'Visual' : mark.kind
        allItems.push({
          kind: 'annotation',
          target: `${paper.path}#mark=${mark.id}`,
          title: snippet !== '' ? snippet.slice(0, 80) : `${paperTitle} (${kindBadge} · p. ${mark.page})`,
          subtitle: `${paperTitle} · p. ${mark.page}`,
          paperPath: paper.path,
          page: mark.page,
          markId: mark.id,
          ...(snippet !== '' ? { excerpt: snippet.slice(0, 200) } : {}),
        })
      }
    }
  }))

  const needle = (rawQuery ?? '').trim().toLowerCase()
  if (needle === '') {
    return { items: allItems.slice(0, MAX_WIKI_TARGETS) }
  }

  const scored: { item: WikiTargetItem, score: number }[] = []
  for (const item of allItems) {
    const titleLower = item.title.toLowerCase()
    const targetLower = item.target.toLowerCase()
    const subLower = (item.subtitle ?? '').toLowerCase()
    const excLower = (item.excerpt ?? '').toLowerCase()
    const markLower = (item.markId ?? '').toLowerCase()

    let score = 0
    if (titleLower === needle || targetLower === needle || markLower === needle) score = 100
    else if (titleLower.startsWith(needle) || targetLower.endsWith(`/${needle}`) || targetLower.endsWith(`/${needle}.md`)) score = 80
    else if (titleLower.includes(needle)) score = 60
    else if (targetLower.includes(needle)) score = 50
    else if (subLower.includes(needle)) score = 35
    else if (excLower.includes(needle)) score = 20

    if (score > 0) scored.push({ item, score })
  }

  scored.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
  return { items: scored.slice(0, MAX_WIKI_TARGETS).map(s => s.item) }
}

// ---------------------------------------------------------------------------
// 2. `GET /agentero/api/wiki/resolve?target=<raw>`

export interface WikiResolveResult {
  kind: 'note' | 'paper' | 'annotation' | 'image' | 'missing'
  path?: string
  paperPath?: string
  title?: string
  content?: string
  page?: number
  mark?: MarkItem
  assetUrl?: string
}

function buildAssetQueryUrl(
  endpoint: string,
  vaultRelPath: string,
  scope: string,
  workspacePath?: string,
): string {
  const params = new URLSearchParams({ path: vaultRelPath })
  if (scope !== '') params.set('scope', scope)
  if (workspacePath && workspacePath.trim() !== '') params.set('workspace', workspacePath.trim())
  return `${endpoint}?${params.toString()}`
}

function extractMarkdownHeadingSection(markdown: string, heading: string): string {
  const body = parsePaperFrontmatter(markdown).body
  const target = heading.trim().toLowerCase()
  if (target === '') return body
  const lines = body.split(/\r?\n/)
  let startLine = -1
  let startLevel = 0
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^ {0,3}(#{1,6})[ \t]+(.*)$/.exec(lines[i] ?? '')
    if (m === null) continue
    const level = m[1]!.length
    const text = (m[2] ?? '').replace(/[ \t]+#+\s*$/, '').trim().toLowerCase()
    if (startLine < 0) {
      if (text === target || text.replace(/[^\p{L}\p{N}]+/gu, '-') === target.replace(/[^\p{L}\p{N}]+/gu, '-')) {
        startLine = i
        startLevel = level
      }
    } else if (level <= startLevel) {
      return lines.slice(startLine, i).join('\n').trim()
    }
  }
  return startLine >= 0 ? lines.slice(startLine).join('\n').trim() : body
}

function findPaperMatch(
  baseTarget: string,
  papers: readonly EnrichedPaperRow[],
): EnrichedPaperRow | undefined {
  const needle = baseTarget.trim().replace(/\/+$/, '')
  if (needle === '') return undefined
  const lower = needle.toLowerCase()
  return papers.find(p => p.path.toLowerCase() === lower)
    ?? papers.find(p => p.path.toLowerCase() === `papers/${lower}`)
    ?? papers.find(p => p.id.toLowerCase() === lower)
    ?? papers.find(p => path.posix.basename(p.path).toLowerCase() === lower)
    ?? papers.find(p => p.arxivId !== '' && p.arxivId.toLowerCase() === lower)
    ?? papers.find(p => p.doi !== '' && p.doi.toLowerCase() === lower)
    ?? papers.find(p => p.title !== '' && p.title.trim().toLowerCase() === lower)
}

async function locateImageInVault(
  vault: string,
  targetPath: string,
  baseNotePath?: string,
): Promise<{ root: string, real: string, relative: string, mimeType: string } | null> {
  const cleaned = targetPath.trim().replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+|\/+$/g, '')
  if (cleaned === '' || cleaned.includes('..')) return null
  const mime = imageMimeForPath(cleaned)
  if (mime === undefined) return null

  const candidates: string[] = []
  const push = (p: string): void => {
    const norm = p.replace(/\/{2,}/g, '/').replace(/^\/+|\/+$/g, '')
    if (norm !== '' && !norm.includes('..') && !candidates.includes(norm)) candidates.push(norm)
  }

  const baseDir = baseNotePath && baseNotePath.includes('/')
    ? baseNotePath.replaceAll('\\', '/').slice(0, baseNotePath.lastIndexOf('/'))
    : ''

  if (cleaned.startsWith('notes/') || cleaned.startsWith('papers/')) {
    push(cleaned)
    if (baseDir !== '') push(`${baseDir}/${cleaned}`)
  } else {
    if (baseDir !== '') {
      push(`${baseDir}/${cleaned}`)
      if (!cleaned.includes('/')) push(`${baseDir}/assets/${cleaned}`)
    }
    push(`notes/${cleaned}`)
    push(`notes/assets/${cleaned}`)
    push(cleaned)
  }

  for (const cand of candidates) {
    if (!cand.startsWith('notes/') && !cand.startsWith('papers/')) continue
    const located = await locateVaultPath(vault, cand)
    if (!located.ok) continue
    try {
      const real = await realpath(located.location.lexical)
      if (!within(located.location.root, real, false)) continue
      const st = await lstat(real)
      if (!st.isFile()) continue
      const rel = path.relative(located.location.root, real).split(path.sep).join('/')
      if (!rel.startsWith('notes/') && !rel.startsWith('papers/')) continue
      return { root: located.location.root, real, relative: rel, mimeType: mime }
    } catch {
      // Try next candidate.
    }
  }

  // Basename search inside `notes/assets` and `papers/*/assets` when bare `![[photo.png]]` is used.
  if (!cleaned.includes('/')) {
    let rootReal: string
    try {
      rootReal = await realpath(vault)
    } catch {
      return null
    }
    const lowerName = cleaned.toLowerCase()
    const searchDirs = [path.join(rootReal, 'notes', 'assets'), path.join(rootReal, 'notes')]
    for (const dir of searchDirs) {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
      const hit = entries.find(e => e.isFile() && !e.isSymbolicLink() && (
        e.name.toLowerCase() === lowerName || e.name.toLowerCase().endsWith(`-${lowerName}`)
      ))
      if (hit) {
        const real = await realpath(path.join(dir, hit.name))
        if (within(rootReal, real, false)) {
          const rel = path.relative(rootReal, real).split(path.sep).join('/')
          return { root: rootReal, real, relative: rel, mimeType: mime }
        }
      }
    }
  }

  return null
}

export async function resolveWikiTarget(
  settings: CatalogSettings,
  rawTarget: string,
  options: { scope: string, workspacePath?: string, baseNotePath?: string },
  children: Set<ChildProcess>,
): Promise<WikiResolveResult> {
  const vault = settings.vault
  if (vault.trim() === '' || rawTarget.trim() === '') {
    return { kind: 'missing', title: rawTarget.trim() }
  }

  const parsed = parseWikiReference(rawTarget)
  const { baseTarget, page, markId, heading } = parsed

  // 1. Image target (`![[diagram.png]]` or `notes/assets/diagram.png`)
  if (baseTarget !== '' && imageMimeForPath(baseTarget) !== undefined) {
    const img = await locateImageInVault(vault, baseTarget, options.baseNotePath)
    if (img !== null) {
      return {
        kind: 'image',
        path: img.relative,
        title: path.posix.basename(img.relative),
        assetUrl: buildAssetQueryUrl('/agentero/api/notes/asset', img.relative, options.scope, options.workspacePath),
      }
    }
    return { kind: 'missing', title: baseTarget }
  }

  const [vaultNotes, listedPapers] = await Promise.all([
    listVaultNotes(vault),
    listEnrichedPapers(settings, children),
  ])
  const papers: EnrichedPaperRow[] = listedPapers.ok ? listedPapers.rows : []

  // 2. Explicit annotation (`#mark=<id>`, `#@<id>`, `paper@<id>`, or `@<id>`)
  if (markId !== undefined) {
    const candidatePapers = baseTarget !== ''
      ? (() => {
        const matched = findPaperMatch(baseTarget, papers)
        return matched !== undefined ? [matched] : papers
      })()
      : papers

    if (baseTarget !== '' && candidatePapers.length === 0) {
      const directMarks = await readMarks(vault, baseTarget, '*')
      if (directMarks.ok) {
        const found = directMarks.marks.find(m => m.id === markId)
        if (found !== undefined) {
          return {
            kind: 'annotation',
            path: `${directMarks.paperPath}#mark=${found.id}`,
            paperPath: directMarks.paperPath,
            title: path.posix.basename(directMarks.paperPath),
            page: found.page,
            content: found.quote || found.note,
            mark: found,
            ...(found.asset
              ? { assetUrl: buildAssetQueryUrl('/agentero/api/marks/asset', found.asset, options.scope, options.workspacePath) }
              : {}),
          }
        }
      }
    }

    for (const paper of candidatePapers) {
      const marksRes = await readMarks(vault, paper.path, '*')
      if (!marksRes.ok) continue
      const found = marksRes.marks.find(m => m.id === markId)
      if (found !== undefined) {
        return {
          kind: 'annotation',
          path: `${paper.path}#mark=${found.id}`,
          paperPath: paper.path,
          title: paper.title || paper.id,
          page: found.page,
          content: found.quote || found.note,
          mark: found,
          ...(found.asset
            ? { assetUrl: buildAssetQueryUrl('/agentero/api/marks/asset', found.asset, options.scope, options.workspacePath) }
            : {}),
        }
      }
    }
    return { kind: 'missing', title: `${baseTarget}#mark=${markId}` }
  }

  // 3. Explicit `#page=N` on a paper
  if (page !== undefined && baseTarget !== '') {
    const matchedPaper = findPaperMatch(baseTarget, papers)
    if (matchedPaper !== undefined) {
      return {
        kind: 'paper',
        path: `${matchedPaper.path}#page=${page}`,
        paperPath: matchedPaper.path,
        title: matchedPaper.title || matchedPaper.id,
        content: matchedPaper.abstract,
        page,
      }
    }
    const resolvedDir = await resolvePaperDirFromRef(vault, baseTarget)
    if (resolvedDir.status === 200) {
      return {
        kind: 'paper',
        path: `${resolvedDir.paperRel}#page=${page}`,
        paperPath: resolvedDir.paperRel,
        title: path.posix.basename(resolvedDir.paperRel),
        page,
      }
    }
  }

  // 4. Note resolution (`notes/**/*.md` and `papers/<id>/*.md`)
  if (baseTarget !== '') {
    const lower = baseTarget.toLowerCase()
    const lowerWithMd = lower.endsWith('.md') ? lower : `${lower}.md`
    const stemLower = path.posix.basename(lower).replace(/\.md$/, '')

    let matchedNotePath: string | undefined
    let matchedNoteTitle: string | undefined
    let owningPaperPath: string | undefined

    // Exact path under `notes/` or `papers/<id>/*.md`
    const directVaultNote = vaultNotes.find(n =>
      n.path.toLowerCase() === lowerWithMd
      || n.path.toLowerCase() === `notes/${lowerWithMd}`)
    if (directVaultNote !== undefined) {
      matchedNotePath = directVaultNote.path
      matchedNoteTitle = directVaultNote.title
    }

    if (matchedNotePath === undefined && (lower.startsWith('papers/') || lower.includes('/notes'))) {
      const candidateRel = baseTarget.endsWith('.md') ? baseTarget : `${baseTarget}.md`
      if (candidateRel.startsWith('papers/') && candidateRel.split('/').length >= 3) {
        const readCheck = await readVaultFile(vault, candidateRel)
        if (readCheck.status === 200) {
          matchedNotePath = readCheck.path
          owningPaperPath = candidateRel.split('/').slice(0, -1).join('/')
        }
      }
    }

    // Match by note title or filename stem in `notes/`
    if (matchedNotePath === undefined) {
      const byTitle = vaultNotes.find(n => n.title.trim().toLowerCase() === lower)
        ?? vaultNotes.find(n => path.posix.basename(n.path).replace(/\.md$/i, '').toLowerCase() === stemLower && !lower.includes('/'))
      if (byTitle !== undefined) {
        matchedNotePath = byTitle.path
        matchedNoteTitle = byTitle.title
      }
    }

    // Match frontmatter `aliases` in `notes/`
    if (matchedNotePath === undefined && !lower.startsWith('papers/')) {
      for (const note of vaultNotes) {
        const file = await readVaultFile(vault, note.path)
        if (file.status !== 200) continue
        const fm = parsePaperFrontmatter(file.text)
        const aliases = Array.isArray(fm.fields.aliases) ? fm.fields.aliases : []
        if (aliases.some(a => String(a).trim().toLowerCase() === lower)) {
          matchedNotePath = note.path
          matchedNoteTitle = note.title
          break
        }
      }
    }

    if (matchedNotePath !== undefined) {
      const file = await readVaultFile(vault, matchedNotePath)
      if (file.status === 200) {
        const content = heading !== undefined && heading !== ''
          ? extractMarkdownHeadingSection(file.text, heading)
          : parsePaperFrontmatter(file.text).body
        return {
          kind: 'note',
          path: file.path,
          ...(owningPaperPath !== undefined ? { paperPath: owningPaperPath } : {}),
          title: matchedNoteTitle ?? path.posix.basename(file.path, '.md'),
          content,
        }
      }
    }
  }

  // 5. Paper resolution (by path, id, slug, arXiv, DOI, or title)
  if (baseTarget !== '') {
    const matchedPaper = findPaperMatch(baseTarget, papers)
    if (matchedPaper !== undefined) {
      return {
        kind: 'paper',
        path: matchedPaper.path,
        paperPath: matchedPaper.path,
        title: matchedPaper.title || matchedPaper.id,
        content: matchedPaper.abstract,
      }
    }
    const diskPaper = await resolvePaperDirFromRef(vault, baseTarget)
    if (diskPaper.status === 200) {
      return {
        kind: 'paper',
        path: diskPaper.paperRel,
        paperPath: diskPaper.paperRel,
        title: path.posix.basename(diskPaper.paperRel),
      }
    }
  }

  // 6. Bare mark ID fallback (`[[abc123XYZ]]`)
  if (baseTarget !== '' && /^[A-Za-z0-9_-]{4,80}$/.test(baseTarget)) {
    for (const paper of papers) {
      const marksRes = await readMarks(vault, paper.path, '*')
      if (!marksRes.ok) continue
      const found = marksRes.marks.find(m => m.id === baseTarget)
      if (found !== undefined) {
        return {
          kind: 'annotation',
          path: `${paper.path}#mark=${found.id}`,
          paperPath: paper.path,
          title: paper.title || paper.id,
          page: found.page,
          content: found.quote || found.note,
          mark: found,
          ...(found.asset
            ? { assetUrl: buildAssetQueryUrl('/agentero/api/marks/asset', found.asset, options.scope, options.workspacePath) }
            : {}),
        }
      }
    }
  }

  return { kind: 'missing', title: baseTarget || rawTarget.trim() }
}

// ---------------------------------------------------------------------------
// 3. Note Image Assets (`GET` & `POST /agentero/api/notes/asset`)

export interface SaveNoteAssetInput {
  baseNotePath?: string
  name: string
  dataBase64: string
}

export type SaveNoteAssetResult =
  | { status: 200, path: string, markdownPath: string, url: string }
  | { status: 400 | 404 | 500, error: string }

export type ReadNoteAssetResult =
  | { status: 200, path: string, mimeType: string, bytes: Buffer }
  | { status: 400 | 404, error: string }

export async function saveNoteAsset(
  vault: string,
  input: SaveNoteAssetInput,
  options: { scope: string, workspacePath?: string },
): Promise<SaveNoteAssetResult> {
  if (vault.trim() === '') return { status: 404, error: 'vault not found' }
  let rootReal: string
  try {
    rootReal = await realpath(vault)
  } catch {
    return { status: 404, error: 'vault not found' }
  }

  const rawData = input.dataBase64.trim()
  const dataUrlMatch = /^data:(image\/[A-Za-z0-9.+-]+);base64,([\s\S]+)$/i.exec(rawData)
  const mimeHint = dataUrlMatch?.[1]?.toLowerCase() ?? ''
  const base64Body = (dataUrlMatch ? dataUrlMatch[2]! : rawData).replace(/\s+/g, '')
  if (base64Body === '') {
    return { status: 400, error: 'empty image data' }
  }
  const bytes = Buffer.from(base64Body, 'base64')
  if (bytes.length === 0 || bytes.length > MAX_NOTE_ASSET_BYTES) {
    return { status: 400, error: 'invalid image size' }
  }

  const rawBase = path.posix.basename((input.name || 'image').replaceAll('\\', '/')).trim()
  const rawExt = path.posix.extname(rawBase).toLowerCase()
  const ext = rawExt in IMAGE_MIME_BY_EXT
    ? rawExt
    : (EXT_BY_IMAGE_MIME[mimeHint] ?? '')
  if (ext === '' || !(ext in IMAGE_MIME_BY_EXT)) {
    return { status: 400, error: 'unsupported image format (allowed: png, jpg, webp, gif, svg)' }
  }

  const stemRaw = rawExt !== '' ? rawBase.slice(0, -rawExt.length) : rawBase
  const cleanStem = stemRaw
    .replace(/[^A-Za-z0-9._\u4e00-\u9fa5-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'image'
  const filename = `${Date.now()}-${cleanStem}${ext}`

  let assetDirRel = 'notes/assets'
  const baseNote = (input.baseNotePath ?? '').trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
  if (baseNote.startsWith('papers/')) {
    const parentRef = baseNote.endsWith('.md') ? path.posix.dirname(baseNote) : baseNote
    const resolvedPaper = await resolvePaperDirFromRef(vault, parentRef)
    if (resolvedPaper.status === 200) {
      assetDirRel = `${resolvedPaper.paperRel}/assets`
    }
  }

  const assetDirLexical = path.join(rootReal, ...assetDirRel.split('/'))
  if (!within(rootReal, assetDirLexical, false)) {
    return { status: 400, error: 'invalid asset destination' }
  }
  await mkdir(assetDirLexical, { recursive: true })
  const assetDirReal = await realpath(assetDirLexical)
  if (!within(rootReal, assetDirReal, false)) {
    return { status: 400, error: 'invalid asset destination' }
  }

  const destFile = path.join(assetDirReal, filename)
  const tmpFile = `${destFile}.${process.pid}.tmp`
  try {
    await writeFile(tmpFile, bytes)
    await rename(tmpFile, destFile)
  } catch {
    await rm(tmpFile, { force: true }).catch(() => undefined)
    return { status: 500, error: 'could not save image asset' }
  }

  const vaultRelPath = `${assetDirRel}/${filename}`
  const url = buildAssetQueryUrl('/agentero/api/notes/asset', vaultRelPath, options.scope, options.workspacePath)
  return {
    status: 200,
    path: vaultRelPath,
    markdownPath: vaultRelPath,
    url,
  }
}

export async function readNoteAsset(
  vault: string,
  rawPath: string,
  baseNotePath?: string,
): Promise<ReadNoteAssetResult> {
  if (vault.trim() === '') return { status: 404, error: 'vault not found' }
  const trimmed = rawPath.trim()
  if (trimmed === '' || imageMimeForPath(trimmed) === undefined) {
    return { status: 400, error: 'invalid image path' }
  }
  const located = await locateImageInVault(vault, trimmed, baseNotePath)
  if (located === null) {
    return { status: 404, error: 'not found' }
  }
  const bytes = await readFile(located.real)
  return {
    status: 200,
    path: located.relative,
    mimeType: located.mimeType,
    bytes,
  }
}
