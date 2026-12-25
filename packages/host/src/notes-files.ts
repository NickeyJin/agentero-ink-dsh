import { lstat, mkdir, readFile, readdir, readlink, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import * as path from 'node:path'

/** Markdown files returned from one vault `notes` directory. */
const NOTE_LIMIT = 500

export interface NoteListItem {
  path: string
  title: string
}

export interface PaperNoteListItem {
  path: string
  /** Filename relative to the paper folder, e.g. `NOTES.md` or `review.md`. */
  name: string
  title: string
  isDefault: boolean
}

export type NoteFileResult =
  | { status: 200, path: string, text: string }
  | { status: 400 | 404, error: string }

export type NoteWriteResult =
  | { status: 200, path: string }
  | { status: 400 | 404 | 409, error: string }

export type NoteRenameResult =
  | { status: 200, from: string, to: string, path: string }
  | { status: 400 | 404 | 409, error: string }

export type PaperNotesListResult =
  | { status: 200, paperPath: string, notes: PaperNoteListItem[] }
  | { status: 400 | 404, error: string }

const INVALID_PATH = 'invalid path'
const NOT_FOUND = 'not found'
const ALREADY_EXISTS = 'already exists'

const RESERVED_PAPER_DIRS = new Set(['marks', 'source', 'translations', 'attachments', 'assets', 'images'])

function ioCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

/**
 * Vault-relative path with `/` separators.
 * Absolute paths and `.` / `..` segments are rejected.
 */
function vaultRelative(input: string): string | undefined {
  if (/[\u0000-\u001f]/.test(input)) return undefined
  const unified = input.replaceAll('\\', '/')
  if (unified === '' || unified.startsWith('/') || /^[a-zA-Z]:/.test(unified)) return undefined
  if (path.win32.isAbsolute(input) || path.posix.isAbsolute(unified)) return undefined
  const segments = unified.split('/')
  if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) return undefined
  return segments.join('/')
}

export function within(parent: string, child: string, allowEqual: boolean): boolean {
  const relative = path.relative(parent, child)
  if (relative === '') return allowEqual
  if (path.isAbsolute(relative)) return false
  return relative !== '..' && !relative.startsWith(`..${path.sep}`)
}

function samePath(left: string, right: string): boolean {
  return path.relative(left, right) === ''
}

async function vaultDirectory(vault: string): Promise<string | undefined> {
  try {
    const real = await realpath(vault)
    const stat = await lstat(real)
    if (!stat.isDirectory()) return undefined
    return real
  } catch (error) {
    const code = ioCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined
    throw error
  }
}

function opensFence(line: string): { char: string, len: number } | undefined {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
  if (match === null) return undefined
  const marker = match[1] ?? ''
  const info = match[2] ?? ''
  if (marker.startsWith('`') && info.includes('`')) return undefined
  const char = marker[0]
  if (char !== '`' && char !== '~') return undefined
  return { char, len: marker.length }
}

function closesFence(line: string, open: { char: string, len: number }): boolean {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
  if (match === null) return false
  const marker = match[1] ?? ''
  return marker[0] === open.char && marker.length >= open.len
}

/** First ATX heading outside YAML frontmatter and code fences. Empty headings are skipped. */
function atxHeading(line: string): string | undefined {
  const match = /^ {0,3}(#{1,6})[ \t]+(.*)$/.exec(line)
  if (match === null) return undefined
  const text = (match[2] ?? '').replace(/[ \t]+#+\s*$/, '').trim()
  if (text === '') return undefined
  return text
}

function stripLeadingFrontmatter(source: string): string[] {
  const lines = source.split(/\r?\n/)
  if (lines[0]?.trimEnd() !== '---') return lines
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (line === '---' || line === '...' || /^---\s*$/.test(line) || /^\.\.\.\s*$/.test(line)) {
      return lines.slice(i + 1)
    }
  }
  return lines
}

function noteTitle(text: string, filename: string): string {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  let fence: { char: string, len: number } | undefined
  for (const line of stripLeadingFrontmatter(source)) {
    if (fence !== undefined) {
      if (closesFence(line, fence)) fence = undefined
      continue
    }
    const opened = opensFence(line)
    if (opened !== undefined) {
      fence = opened
      continue
    }
    const heading = atxHeading(line)
    if (heading !== undefined) return heading
  }
  return filename
}

async function walkNotes(dir: string, relPosix: string, out: NoteListItem[], folders: string[]): Promise<void> {
  if (out.length >= NOTE_LIMIT) return
  const entries = await readdir(dir, { withFileTypes: true })
  entries.sort((left, right) => left.name.localeCompare(right.name))
  const files: string[] = []
  const dirs: string[] = []
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.')) continue
      dirs.push(entry.name)
      continue
    }
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue
    files.push(entry.name)
  }
  for (const name of files) {
    if (out.length >= NOTE_LIMIT) return
    const rel = `${relPosix}/${name}`
    let title = name
    try {
      title = noteTitle(await readFile(path.join(dir, name), 'utf8'), name)
    } catch {
      title = name
    }
    out.push({ path: rel, title })
  }
  for (const name of dirs) {
    if (out.length >= NOTE_LIMIT) return
    const subRel = `${relPosix}/${name}`
    folders.push(subRel)
    await walkNotes(path.join(dir, name), subRel, out, folders)
  }
}

/** Markdown files and directory paths under `<vault>/notes`. */
export async function listVaultNoteTree(vault: string): Promise<{ notes: NoteListItem[], folders: string[] }> {
  const root = await vaultDirectory(vault)
  if (root === undefined) return { notes: [], folders: [] }
  const notesLexical = path.join(root, 'notes')
  let notesReal: string
  try {
    notesReal = await realpath(notesLexical)
  } catch (error) {
    if (ioCode(error) === 'ENOENT') return { notes: [], folders: [] }
    throw error
  }
  const stat = await lstat(notesReal)
  if (!stat.isDirectory() || !within(root, notesReal, false)) return { notes: [], folders: [] }
  const notes: NoteListItem[] = []
  const folders: string[] = []
  await walkNotes(notesReal, 'notes', notes, folders)
  notes.sort((left, right) => left.path.localeCompare(right.path))
  folders.sort((left, right) => left.localeCompare(right))
  return { notes, folders }
}

/** Markdown files under `<vault>/notes`. A missing notes directory is an empty list. */
export async function listVaultNotes(vault: string): Promise<NoteListItem[]> {
  return (await listVaultNoteTree(vault)).notes
}

/**
 * List `.md` note files inside one paper folder (`papers/<dir>/*.md` and non-reserved subfolders).
 * `NOTES.md` is ordered first (`isDefault: true`), and `PAPER.md` is excluded unless `includeBody` is true.
 */
export async function listPaperNotes(
  vault: string,
  rawPaperPath: string,
  options: { includeBody?: boolean } = {},
): Promise<PaperNotesListResult> {
  const relative = vaultRelative(rawPaperPath.trim())
  if (relative === undefined) return { status: 400, error: INVALID_PATH }
  const segments = relative.split('/')
  if (segments.length < 2 || segments[0] !== 'papers' || segments.some((s) => s.startsWith('.'))) {
    return { status: 400, error: INVALID_PATH }
  }
  const root = await vaultDirectory(vault)
  if (root === undefined) return { status: 404, error: NOT_FOUND }
  const lexical = path.join(root, ...segments)
  let dirReal: string
  try {
    dirReal = await realpath(lexical)
  } catch (error) {
    const code = ioCode(error)
    if (code === 'ENOENT') return { status: 404, error: NOT_FOUND }
    if (code === 'ELOOP' || code === 'ENOTDIR') return { status: 400, error: INVALID_PATH }
    throw error
  }
  if (!within(root, dirReal, false)) return { status: 400, error: INVALID_PATH }
  const dirStat = await lstat(dirReal)
  if (!dirStat.isDirectory()) return { status: 400, error: INVALID_PATH }

  const items: PaperNoteListItem[] = []
  const walkPaperDir = async (currentReal: string, relPrefix: string): Promise<void> => {
    if (items.length >= NOTE_LIMIT) return
    const entries = await readdir(currentReal, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (items.length >= NOTE_LIMIT) return
      if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue
      if (entry.isDirectory()) {
        if (RESERVED_PAPER_DIRS.has(entry.name)) continue
        const nextName = relPrefix === '' ? entry.name : `${relPrefix}/${entry.name}`
        await walkPaperDir(path.join(currentReal, entry.name), nextName)
        continue
      }
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue
      const relName = relPrefix === '' ? entry.name : `${relPrefix}/${entry.name}`
      if (relName === 'PAPER.md' && options.includeBody !== true) continue
      const fullVaultRel = `${relative}/${relName}`
      let title = entry.name
      try {
        title = noteTitle(await readFile(path.join(currentReal, entry.name), 'utf8'), entry.name)
      } catch {
        title = entry.name
      }
      items.push({
        path: fullVaultRel,
        name: relName,
        title,
        isDefault: relName === 'NOTES.md',
      })
    }
  }

  await walkPaperDir(dirReal, '')
  items.sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1
    return a.name.localeCompare(b.name)
  })
  return { status: 200, paperPath: relative, notes: items }
}

/** Read a UTF-8 file whose real path stays inside the vault. */
export async function readVaultFile(vault: string, rawPath: string): Promise<NoteFileResult> {
  const relative = vaultRelative(rawPath)
  if (relative === undefined) return { status: 400, error: INVALID_PATH }
  const root = await vaultDirectory(vault)
  if (root === undefined) return { status: 404, error: NOT_FOUND }
  const lexical = path.join(root, ...relative.split('/'))
  if (!within(root, lexical, false)) return { status: 400, error: INVALID_PATH }
  try {
    const stat = await lstat(lexical)
    if (stat.isSymbolicLink()) {
      const target = await readlink(lexical)
      const resolved = path.resolve(path.dirname(lexical), target)
      if (!within(root, resolved, false)) return { status: 400, error: INVALID_PATH }
    }
  } catch (error) {
    const code = ioCode(error)
    if (code === 'ENOENT') return { status: 404, error: NOT_FOUND }
    if (code === 'ELOOP' || code === 'ENOTDIR') return { status: 400, error: INVALID_PATH }
    throw error
  }
  let real: string
  try {
    real = await realpath(lexical)
  } catch (error) {
    const code = ioCode(error)
    if (code === 'ENOENT') return { status: 404, error: NOT_FOUND }
    if (code === 'ELOOP' || code === 'ENOTDIR') return { status: 400, error: INVALID_PATH }
    throw error
  }
  if (!within(root, real, false)) return { status: 400, error: INVALID_PATH }
  const stat = await lstat(real)
  if (!stat.isFile()) return { status: 400, error: INVALID_PATH }
  const text = await readFile(real, 'utf8')
  return { status: 200, path: relative, text }
}

interface Ancestor {
  lexical: string
  real: string
  missing: string[]
}

/** Nearest existing directory at or above `start`. */
async function firstExisting(start: string): Promise<Ancestor | 'bad'> {
  const missing: string[] = []
  let current = start
  for (;;) {
    let stat
    try {
      stat = await lstat(current)
    } catch (error) {
      if (ioCode(error) !== 'ENOENT') throw error
      missing.push(current)
      const parent = path.dirname(current)
      if (parent === current) return 'bad'
      current = parent
      continue
    }
    if (!stat.isDirectory() && !stat.isSymbolicLink()) return 'bad'
    let real: string
    try {
      real = await realpath(current)
    } catch (error) {
      const code = ioCode(error)
      if (code === 'ENOENT' || code === 'ELOOP' || code === 'ENOTDIR') return 'bad'
      throw error
    }
    const realStat = await lstat(real)
    if (!realStat.isDirectory()) return 'bad'
    return { lexical: current, real, missing }
  }
}

function notesFile(relative: string): boolean {
  if (!relative.startsWith('notes/') || relative.length <= 'notes/'.length) return false
  const segments = relative.split('/')
  return segments.slice(1).every((s) => s !== '' && !s.startsWith('.'))
}

/**
 * `papers/<...>/<name>.md` inside an existing paper directory (Motif 0.20+ multi-note support).
 * `papers/NOTES.md` (`< 3` segments) is not a paper note. Reserved sidecar folders (`marks/`, `source/`,
 * `translations/`, `attachments/`) and hidden `.` segments are refused.
 */
function paperNotesFile(relative: string): boolean {
  const segments = relative.split('/')
  if (segments.length < 3 || segments[0] !== 'papers') return false
  const filename = segments[segments.length - 1] ?? ''
  if (!filename.endsWith('.md') || filename.startsWith('.')) return false
  const middle = segments.slice(1, -1)
  if (middle.some((segment) => segment === '' || segment === '.' || segment === '..' || segment.startsWith('.') || RESERVED_PAPER_DIRS.has(segment))) {
    return false
  }
  return true
}

export interface VaultLocation {
  root: string
  relative: string
  lexical: string
}

/**
 * Resolve a vault-relative path to a lexical path inside the vault.
 * Does not require the target to exist.
 */
export async function locateVaultPath(vault: string, rawPath: string): Promise<
  | { ok: true, location: VaultLocation }
  | { ok: false, status: 400 | 404, error: string }
> {
  const relative = vaultRelative(rawPath)
  if (relative === undefined) return { ok: false, status: 400, error: INVALID_PATH }
  const root = await vaultDirectory(vault)
  if (root === undefined) return { ok: false, status: 404, error: NOT_FOUND }
  const lexical = path.join(root, ...relative.split('/'))
  if (!within(root, lexical, false)) return { ok: false, status: 400, error: INVALID_PATH }
  return { ok: true, location: { root, relative, lexical } }
}

/**
 * Create or replace `papers/<...>/*.md`.
 * The containing directory inside `papers/` must already exist; this does not create missing paper folders.
 */
async function replaceMarkdown(filename: string, text: string, exists: boolean): Promise<void> {
  if (!exists) return writeFile(filename, text, { encoding: 'utf8', flag: 'wx' })
  const tmp = filename + '.' + randomUUID() + '.tmp'
  try {
    const before = await lstat(filename)
    if (!before.isFile()) throw new Error(INVALID_PATH)
    await writeFile(tmp, text, { flag: 'wx', mode: before.mode })
    const current = await lstat(filename)
    if (current.ino !== before.ino || current.mtimeMs !== before.mtimeMs) throw new Error('File changed during save')
    await rename(tmp, filename)
  } finally {
    await rm(tmp, { force: true })
  }
}

export function noteRevision(vault: string, text: string): string {
  return createHash('sha256').update(vault).update('\0').update(text).digest('hex')
}

const pending = new Map<string, Promise<void>>()

export async function serialized<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = pending.get(key) ?? Promise.resolve()
  const result = previous.then(work)
  const tail = result.then(() => {}, () => {})
  pending.set(key, tail)
  try { return await result } finally {
    if (pending.get(key) === tail) pending.delete(key)
  }
}

export function saveAtRevision(vault: string, file: string, text: string, expected: string): Promise<NoteWriteResult> {
  return serialized<NoteWriteResult>(path.resolve(vault, file), async () => {
    const before = await readVaultFile(vault, file)
    if (before.status === 404 && expected === 'missing') return createVaultNote(vault, file, text)
    if (before.status !== 200 || noteRevision(vault, before.text) !== expected) {
      return { status: 409, error: 'Note changed. Reload before saving.' }
    }
    return writeVaultNote(vault, file, text)
  })
}

async function writePaperNotes(vault: string, relative: string, text: string, exclusive: boolean): Promise<NoteWriteResult> {
  const located = await locateVaultPath(vault, relative)
  if (!located.ok) return { status: located.status, error: located.error }
  const { root, lexical } = located.location
  const parentLexical = path.dirname(lexical)
  let parentReal: string
  try {
    parentReal = await realpath(parentLexical)
  } catch (error) {
    const code = ioCode(error)
    if (code === 'ENOENT') return { status: 404, error: NOT_FOUND }
    if (code === 'ELOOP' || code === 'ENOTDIR') return { status: 400, error: INVALID_PATH }
    throw error
  }
  if (!within(root, parentReal, false)) return { status: 400, error: INVALID_PATH }
  const parentStat = await lstat(parentReal)
  if (!parentStat.isDirectory()) return { status: 400, error: INVALID_PATH }

  let exists = false
  try {
    await lstat(lexical)
    exists = true
  } catch (error) {
    if (ioCode(error) !== 'ENOENT') throw error
  }
  if (exists) {
    if (exclusive) return { status: 409, error: ALREADY_EXISTS }
    let fileReal: string
    try {
      fileReal = await realpath(lexical)
    } catch (error) {
      const code = ioCode(error)
      if (code === 'ENOENT' || code === 'ELOOP' || code === 'ENOTDIR') return { status: 400, error: INVALID_PATH }
      throw error
    }
    if (!within(parentReal, fileReal, false)) return { status: 400, error: INVALID_PATH }
    const fileStat = await lstat(fileReal)
    if (!fileStat.isFile()) return { status: 400, error: INVALID_PATH }
  }
  try {
    await replaceMarkdown(lexical, text, exists)
  } catch (error) {
    if (ioCode(error) === 'EEXIST') return { status: 409, error: ALREADY_EXISTS }
    throw error
  }
  return { status: 200, path: relative }
}

async function validateNotesWriteTarget(
  root: string,
  relative: string,
  allowDirectoryTarget: boolean,
): Promise<
  | { ok: true, notesLexical: string, fileLexical: string, exists: boolean }
  | { ok: false, status: 400 | 404, error: string }
> {
  const notesLexical = path.join(root, 'notes')
  const fileLexical = path.join(root, ...relative.split('/'))
  if (!within(notesLexical, fileLexical, false)) {
    return { ok: false, status: 400, error: INVALID_PATH }
  }
  const ancestor = await firstExisting(path.dirname(fileLexical))
  if (ancestor === 'bad' || !within(root, ancestor.real, true)) {
    return { ok: false, status: 400, error: INVALID_PATH }
  }
  if (samePath(ancestor.real, root)) {
    try {
      await lstat(notesLexical)
      return { ok: false, status: 400, error: INVALID_PATH }
    } catch (error) {
      if (ioCode(error) !== 'ENOENT') throw error
    }
    const underNotes = ancestor.missing.every(dir =>
      samePath(dir, notesLexical) || within(notesLexical, dir, false))
    if (!underNotes) return { ok: false, status: 400, error: INVALID_PATH }
  } else {
    let notesReal: string
    try {
      notesReal = await realpath(notesLexical)
    } catch (error) {
      const code = ioCode(error)
      if (code === 'ENOENT' || code === 'ELOOP' || code === 'ENOTDIR') {
        return { ok: false, status: 400, error: INVALID_PATH }
      }
      throw error
    }
    const notesStat = await lstat(notesReal)
    if (!notesStat.isDirectory() || !within(root, notesReal, false)) {
      return { ok: false, status: 400, error: INVALID_PATH }
    }
    if (!within(notesReal, ancestor.real, true)) {
      return { ok: false, status: 400, error: INVALID_PATH }
    }
    const projected = ancestor.missing.every(dir => {
      const suffix = path.relative(ancestor.lexical, dir)
      if (suffix === '' || path.isAbsolute(suffix) || suffix === '..' || suffix.startsWith(`..${path.sep}`)) return false
      return within(notesReal, path.resolve(ancestor.real, suffix), true)
    })
    if (!projected) return { ok: false, status: 400, error: INVALID_PATH }
  }

  let exists = false
  try {
    await lstat(fileLexical)
    exists = true
  } catch (error) {
    if (ioCode(error) !== 'ENOENT') throw error
  }
  if (exists) {
    let fileReal: string
    let notesReal: string
    try {
      fileReal = await realpath(fileLexical)
      notesReal = await realpath(notesLexical)
    } catch (error) {
      const code = ioCode(error)
      if (code === 'ENOENT' || code === 'ELOOP' || code === 'ENOTDIR') {
        return { ok: false, status: 400, error: INVALID_PATH }
      }
      throw error
    }
    if (!within(root, fileReal, false) || !within(root, notesReal, false) || !within(notesReal, fileReal, false)) {
      return { ok: false, status: 400, error: INVALID_PATH }
    }
    const fileStat = await lstat(fileReal)
    if (!allowDirectoryTarget && !fileStat.isFile()) {
      return { ok: false, status: 400, error: INVALID_PATH }
    }
  }
  return { ok: true, notesLexical, fileLexical, exists }
}

async function writeVaultNoteImpl(
  vault: string,
  rawPath: string,
  text: string,
  exclusive: boolean,
): Promise<NoteWriteResult> {
  const relative = vaultRelative(rawPath)
  if (relative === undefined) return { status: 400, error: INVALID_PATH }
  if (paperNotesFile(relative)) return writePaperNotes(vault, relative, text, exclusive)
  if (!notesFile(relative)) return { status: 400, error: INVALID_PATH }
  const root = await vaultDirectory(vault)
  if (root === undefined) return { status: 404, error: NOT_FOUND }
  const checked = await validateNotesWriteTarget(root, relative, false)
  if (!checked.ok) return { status: checked.status, error: checked.error }
  if (checked.exists && exclusive) return { status: 409, error: ALREADY_EXISTS }
  if (!checked.exists) await mkdir(path.dirname(checked.fileLexical), { recursive: true })
  try {
    await replaceMarkdown(checked.fileLexical, text, checked.exists)
  } catch (error) {
    if (ioCode(error) === 'EEXIST') return { status: 409, error: ALREADY_EXISTS }
    throw error
  }
  return { status: 200, path: relative }
}

/**
 * Write UTF-8 under `<vault>/notes`, or create/replace a `.md` note inside an existing paper folder.
 * Parent directories are created only inside `notes/`.
 */
export async function writeVaultNote(vault: string, rawPath: string, text: string): Promise<NoteWriteResult> {
  return writeVaultNoteImpl(vault, rawPath, text, false)
}

/**
 * Create a new `.md` note under `<vault>/notes` or an existing paper folder, failing with `409` if it exists.
 */
export async function createVaultNote(vault: string, rawPath: string, text = ''): Promise<NoteWriteResult> {
  const relative = vaultRelative(rawPath)
  if (relative === undefined || !relative.endsWith('.md')) return { status: 400, error: INVALID_PATH }
  return writeVaultNoteImpl(vault, relative, text, true)
}

/** Create a subfolder inside `<vault>/notes`. */
export async function createVaultNotesFolder(vault: string, rawPath: string): Promise<NoteWriteResult> {
  const relative = vaultRelative(rawPath)
  if (relative === undefined || !notesFile(relative)) return { status: 400, error: INVALID_PATH }
  const root = await vaultDirectory(vault)
  if (root === undefined) return { status: 404, error: NOT_FOUND }
  const checked = await validateNotesWriteTarget(root, relative, true)
  if (!checked.ok) return { status: checked.status, error: checked.error }
  if (checked.exists) {
    const stat = await lstat(checked.fileLexical)
    if (!stat.isDirectory()) return { status: 409, error: ALREADY_EXISTS }
    return { status: 200, path: relative }
  }
  await mkdir(checked.fileLexical, { recursive: true })
  return { status: 200, path: relative }
}

/**
 * Rename or move a note (or subfolder inside `notes/`).
 * - Notes/folders under `notes/` stay inside `notes/`.
 * - Paper notes under `papers/<dir>/` stay `.md` files inside the same parent directory (`PAPER.md` cannot be renamed).
 */
export async function renameVaultNote(vault: string, rawFrom: string, rawTo: string): Promise<NoteRenameResult> {
  const fromRel = vaultRelative(rawFrom)
  const toRel = vaultRelative(rawTo)
  if (fromRel === undefined || toRel === undefined) return { status: 400, error: INVALID_PATH }
  if (fromRel === toRel) return { status: 200, from: fromRel, to: toRel, path: toRel }
  const root = await vaultDirectory(vault)
  if (root === undefined) return { status: 404, error: NOT_FOUND }

  if (notesFile(fromRel) && notesFile(toRel)) {
    const fromCheck = await validateNotesWriteTarget(root, fromRel, true)
    if (!fromCheck.ok) return { status: fromCheck.status, error: fromCheck.error }
    if (!fromCheck.exists) return { status: 404, error: NOT_FOUND }
    const fromStat = await lstat(fromCheck.fileLexical)
    if (fromStat.isSymbolicLink()) return { status: 400, error: INVALID_PATH }
    if (fromStat.isFile() && (!fromRel.endsWith('.md') || !toRel.endsWith('.md'))) {
      return { status: 400, error: INVALID_PATH }
    }
    if (fromStat.isDirectory() && within(fromCheck.fileLexical, path.join(root, ...toRel.split('/')), true)) {
      return { status: 400, error: INVALID_PATH }
    }
    const toCheck = await validateNotesWriteTarget(root, toRel, true)
    if (!toCheck.ok) return { status: toCheck.status, error: toCheck.error }
    if (toCheck.exists) return { status: 409, error: ALREADY_EXISTS }
    await mkdir(path.dirname(toCheck.fileLexical), { recursive: true })
    await rename(fromCheck.fileLexical, toCheck.fileLexical)
    return { status: 200, from: fromRel, to: toRel, path: toRel }
  }

  if (paperNotesFile(fromRel) && paperNotesFile(toRel)) {
    if (path.posix.basename(fromRel) === 'PAPER.md' || path.posix.basename(toRel) === 'PAPER.md') {
      return { status: 400, error: INVALID_PATH }
    }
    if (path.posix.dirname(fromRel) !== path.posix.dirname(toRel)) {
      return { status: 400, error: INVALID_PATH }
    }
    const fromLexical = path.join(root, ...fromRel.split('/'))
    const toLexical = path.join(root, ...toRel.split('/'))
    const parentLexical = path.dirname(fromLexical)
    let parentReal: string
    try {
      parentReal = await realpath(parentLexical)
    } catch (error) {
      const code = ioCode(error)
      if (code === 'ENOENT') return { status: 404, error: NOT_FOUND }
      return { status: 400, error: INVALID_PATH }
    }
    if (!within(root, parentReal, false)) return { status: 400, error: INVALID_PATH }
    let fromStat
    try {
      fromStat = await lstat(fromLexical)
    } catch (error) {
      if (ioCode(error) === 'ENOENT') return { status: 404, error: NOT_FOUND }
      throw error
    }
    if (!fromStat.isFile() || fromStat.isSymbolicLink()) return { status: 400, error: INVALID_PATH }
    try {
      await lstat(toLexical)
      return { status: 409, error: ALREADY_EXISTS }
    } catch (error) {
      if (ioCode(error) !== 'ENOENT') throw error
    }
    await rename(fromLexical, toLexical)
    return { status: 200, from: fromRel, to: toRel, path: toRel }
  }

  return { status: 400, error: INVALID_PATH }
}

/**
 * Delete a `.md` note (or subfolder inside `notes/`).
 * Generated `PAPER.md` inside paper folders is protected from note deletion.
 */
export async function deleteVaultNote(vault: string, rawPath: string, trash?: (file: string) => Promise<NoteWriteResult>): Promise<NoteWriteResult> {
  const relative = vaultRelative(rawPath)
  if (relative === undefined) return { status: 400, error: INVALID_PATH }
  const root = await vaultDirectory(vault)
  if (root === undefined) return { status: 404, error: NOT_FOUND }

  if (notesFile(relative)) {
    const checked = await validateNotesWriteTarget(root, relative, true)
    if (!checked.ok) return { status: checked.status, error: checked.error }
    if (!checked.exists) return { status: 404, error: NOT_FOUND }
    const stat = await lstat(checked.fileLexical)
    if (stat.isSymbolicLink()) return { status: 400, error: INVALID_PATH }
    if (stat.isFile() && !relative.endsWith('.md')) return { status: 400, error: INVALID_PATH }
    if (trash) return trash(relative)
    await rm(checked.fileLexical, { recursive: stat.isDirectory() })
    return { status: 200, path: relative }
  }

  if (paperNotesFile(relative)) {
    if (path.posix.basename(relative) === 'PAPER.md') {
      return { status: 400, error: INVALID_PATH }
    }
    const lexical = path.join(root, ...relative.split('/'))
    const parentLexical = path.dirname(lexical)
    let parentReal: string
    try {
      parentReal = await realpath(parentLexical)
    } catch (error) {
      if (ioCode(error) === 'ENOENT') return { status: 404, error: NOT_FOUND }
      return { status: 400, error: INVALID_PATH }
    }
    if (!within(root, parentReal, false)) return { status: 400, error: INVALID_PATH }
    let stat
    try {
      stat = await lstat(lexical)
    } catch (error) {
      if (ioCode(error) === 'ENOENT') return { status: 404, error: NOT_FOUND }
      throw error
    }
    if (!stat.isFile() || stat.isSymbolicLink()) return { status: 400, error: INVALID_PATH }
    if (trash) return trash(relative)
    await rm(lexical)
    return { status: 200, path: relative }
  }

  return { status: 400, error: INVALID_PATH }
}
