/**
 * File resources the right Sidebar routes to this plugin.
 *
 * PDF links and mentions arrive as `dsh-resource://file/...` addresses. A
 * Session-scoped address keeps the path as the caller wrote it (workspace
 * relative or absolute); the absolute form drops the leading slash. The host
 * only reads files inside the vault, so an address has to be mapped back to a
 * vault-relative ref before the panel can open it.
 */

/** The scheme and type every file address opens with. */
const FILE_PREFIX = 'dsh-resource://file/'

/**
 * Addresses that name a whole paper rather than one file.
 *
 * The panel reads and writes a paper through its directory, and a right-sidebar
 * tab keeps only its address across reloads — navigation parameters are not part
 * of the persisted layout. Naming the paper in the address therefore keeps a
 * restored tab pointing at the same paper.
 */
const PAPER_PREFIX = 'dsh-resource://agentero-paper/'

export interface PaperJumpTarget {
  readonly ref: string
  readonly page?: number
  readonly markId?: string
}

function parseJumpParams(raw: string): { page?: number, markId?: string } {
  const cleaned = raw.replace(/^[?#]+/, '').trim()
  if (cleaned === '') return {}
  let page: number | undefined
  let markId: string | undefined
  if (cleaned.includes('=')) {
    const params = new URLSearchParams(cleaned)
    const rawPage = params.get('page') ?? params.get('p')
    if (rawPage !== null && /^\d+$/.test(rawPage.trim())) {
      const parsed = Number.parseInt(rawPage.trim(), 10)
      if (Number.isInteger(parsed) && parsed >= 1) page = parsed
    }
    const rawMark = params.get('mark') ?? params.get('annotation') ?? params.get('id')
    if (rawMark !== null && rawMark.trim() !== '') {
      markId = rawMark.trim()
    }
  } else if (/^p(?:age)?[-_:]?(\d+)$/i.test(cleaned)) {
    const match = /^p(?:age)?[-_:]?(\d+)$/i.exec(cleaned)
    const parsed = Number.parseInt(match?.[1] ?? '', 10)
    if (Number.isInteger(parsed) && parsed >= 1) page = parsed
  } else {
    try {
      const decoded = decodeURIComponent(cleaned).trim()
      if (decoded !== '') markId = decoded
    } catch {
      markId = cleaned
    }
  }
  return {
    ...(page === undefined ? {} : { page }),
    ...(markId === undefined ? {} : { markId }),
  }
}

function formatJumpFragment(target: { page?: number, markId?: string }): string {
  const parts: string[] = []
  if (target.page !== undefined && Number.isInteger(target.page) && target.page >= 1) {
    parts.push(`page=${target.page}`)
  }
  if (target.markId !== undefined && target.markId.trim() !== '') {
    parts.push(`mark=${encodeURIComponent(target.markId.trim())}`)
  }
  return parts.length > 0 ? `#${parts.join('&')}` : ''
}

function normalizePaperTargetRef(rawRef: string): string {
  const normalized = rawRef.replaceAll('\\', '/').replace(/\/+$/, '').trim()
  const segments = normalized.split('/').filter(part => part !== '')
  if (segments.length >= 3 && segments[0] === 'papers') {
    const tail = segments[segments.length - 1] ?? ''
    if (/\.[mM][dD]$/.test(tail) || tail === 'NOTES') {
      return segments.slice(0, -1).join('/')
    }
  }
  return segments.join('/')
}

/**
 * Parse a paper opener target or `dsh-resource://agentero-paper/...` address,
 * extracting optional `#page=N` / `#mark=<markId>` / `@<markId>` jump anchors.
 */
export function parsePaperTarget(input: string): PaperJumpTarget | undefined {
  const trimmed = input.trim()
  if (trimmed === '') return undefined
  let pathPart = trimmed
  let queryAndHash = ''

  if (trimmed.startsWith(PAPER_PREFIX)) {
    const ref = parsePaperAddress(trimmed)
    if (ref === undefined) return undefined
    pathPart = ref
    const end = trimmed.search(/[?#]/)
    queryAndHash = end === -1 ? '' : trimmed.slice(end)
  } else if (trimmed.includes('://')) {
    return undefined
  } else {
    const end = trimmed.search(/[?#]/)
    if (end !== -1) {
      pathPart = trimmed.slice(0, end)
      queryAndHash = trimmed.slice(end)
    }
  }

  let inlineMarkId: string | undefined
  const atIndex = pathPart.lastIndexOf('@')
  if (atIndex > 0) {
    const candidate = pathPart.slice(atIndex + 1).trim()
    const before = pathPart.slice(0, atIndex).trim()
    if (before !== '' && candidate !== '' && !candidate.includes('/')) {
      pathPart = before
      inlineMarkId = candidate
    }
  }

  const ref = normalizePaperTargetRef(pathPart)
  if (ref === '') return undefined

  let page: number | undefined
  let markId = inlineMarkId

  if (queryAndHash !== '') {
    const hashIndex = queryAndHash.indexOf('#')
    const queryPart = hashIndex === -1 ? queryAndHash : queryAndHash.slice(0, hashIndex)
    const hashPart = hashIndex === -1 ? '' : queryAndHash.slice(hashIndex + 1)
    if (queryPart !== '') {
      const fromQuery = parseJumpParams(queryPart)
      if (fromQuery.page !== undefined) page = fromQuery.page
      if (fromQuery.markId !== undefined) markId = fromQuery.markId
    }
    if (hashPart !== '') {
      const fromHash = parseJumpParams(hashPart)
      if (fromHash.page !== undefined) page = fromHash.page
      if (fromHash.markId !== undefined) markId = fromHash.markId
    }
  }

  return {
    ref,
    ...(page === undefined ? {} : { page }),
    ...(markId === undefined ? {} : { markId }),
  }
}

/**
 * Address that opens one vault paper (preserving optional `#page=N` or `#mark=<id>`).
 * @param ref - vault-relative paper directory or target such as `papers/1706.03762#page=3`.
 * @returns its `dsh-resource://agentero-paper/...` address.
 */
export function paperAddress(ref: string): string {
  const parsed = parsePaperTarget(ref)
  if (parsed !== undefined) {
    const segments = parsed.ref.split('/').filter(part => part !== '')
    return PAPER_PREFIX + segments.map(encodeURIComponent).join('/') + formatJumpFragment(parsed)
  }
  const end = ref.search(/[?#]/)
  const base = end === -1 ? ref : ref.slice(0, end)
  const segments = base.split('/').filter(part => part !== '')
  return PAPER_PREFIX + segments.map(encodeURIComponent).join('/')
}

/**
 * Paper directory an address names.
 * @param address - candidate address.
 * @returns the vault-relative ref, or undefined for another resource or a malformed address.
 */
export function parsePaperAddress(address: string): string | undefined {
  if (!address.startsWith(PAPER_PREFIX)) return undefined
  const end = address.search(/[?#]/)
  const rest = address.slice(PAPER_PREFIX.length, end === -1 ? undefined : end)
  if (rest === '') return undefined
  try {
    return rest.split('/').map(decodeURIComponent).join('/')
  } catch {
    // decodeURIComponent throws on a malformed escape; such an address names nothing.
    return undefined
  }
}

/**
 * Final segment of a slash-separated path.
 * @param path - any path or ref.
 * @returns the last non-empty segment, or undefined when there is none.
 */
export function lastSegment(path: string): string | undefined {
  const segments = path.split('/').filter(part => part !== '')
  return segments[segments.length - 1]
}

/** A file address split into its scope and decoded path. */
export type FileResource =
  | {
    readonly scope: 'session'
    readonly sessionId: string
    /** Absolute or workspace-relative path; `/`-separated. */
    readonly path: string
  }
  | {
    readonly scope: 'absolute'
    /** Absolute path: `/a/b` on POSIX, `C:/a/b` on Windows, `//server/share/a` for UNC. */
    readonly path: string
  }

function isDriveSegment(segment: string | undefined): boolean {
  return segment !== undefined && /^[A-Za-z]:$/.test(segment)
}

/**
 * Parse one `dsh-resource://file/` address.
 * @param address - candidate address.
 * @returns its scope and decoded path, or undefined for another resource or a malformed address.
 */
export function parseFileResource(address: string): FileResource | undefined {
  if (!address.startsWith(FILE_PREFIX)) return undefined
  try {
    const end = address.search(/[?#]/)
    const [scope, ...rest] = address.slice(FILE_PREFIX.length, end === -1 ? undefined : end).split('/')
    if (scope === 'session') {
      const [sessionId, ...segments] = rest
      if (sessionId === undefined || sessionId === '' || segments.length === 0) return undefined
      return { scope, sessionId: decodeURIComponent(sessionId), path: segments.map(decodeURIComponent).join('/') }
    }
    if (scope === 'absolute') {
      const unc = rest[0] === '' && rest.length > 1
      const segments = (unc ? rest.slice(1) : rest).map(decodeURIComponent)
      if (segments.length === 0 || segments[0] === '') return undefined
      if (unc) return { scope, path: `//${segments.join('/')}` }
      return { scope, path: isDriveSegment(segments[0]) ? segments.join('/') : `/${segments.join('/')}` }
    }
    return undefined
  } catch {
    // decodeURIComponent throws on a malformed escape; such an address names nothing.
    return undefined
  }
}

/** Whether a path is absolute in either spelling the host accepts. */
export function isAbsolutePath(value: string): boolean {
  return value.startsWith('/') || /^[A-Za-z]:[/\\]/.test(value) || value.startsWith('\\\\')
}

/** Join a relative path onto an absolute base, using `/` separators. */
export function joinPath(base: string, relative: string): string {
  return `${base.replace(/\\/g, '/').replace(/\/+$/, '')}/${relative.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')}`
}

/**
 * Strip the vault root from an absolute path.
 * @param vaultPath - configured vault directory.
 * @param absolutePath - absolute path to test.
 * @returns the vault-relative path, or undefined when it lies outside the vault.
 */
export function vaultRelative(vaultPath: string, absolutePath: string): string | undefined {
  const root = vaultPath.replace(/\\/g, '/').replace(/\/+$/, '')
  if (root === '') return undefined
  const normalized = absolutePath.replace(/\\/g, '/')
  const windows = /^[A-Za-z]:/.test(root)
  const prefix = `${root}/`
  const candidate = windows ? normalized.toLowerCase() : normalized
  const expected = windows ? prefix.toLowerCase() : prefix
  if (!candidate.startsWith(expected)) return undefined
  return normalized.slice(prefix.length)
}

/**
 * Final path segment of a file-resource address.
 * @param address - candidate address.
 * @returns the decoded basename, or undefined when the address is not a file resource.
 */
export function resourceName(address: string): string | undefined {
  const file = parseFileResource(address)
  if (file === undefined) return undefined
  const name = file.path.slice(file.path.lastIndexOf('/') + 1)
  return name === '' ? undefined : name
}

const PDF_FILE_NAME = /\.[pP][dD][fF]$/

/**
 * Paper directory accepted by the notes write API.
 *
 * Vaults group papers as `papers/<group>/<paper>` as well as `papers/<paper>`.
 * A ref may name that directory or a PDF inside it. `papers` itself and a PDF
 * sitting directly in `papers/` are not paper directories. `.` and `..` segments
 * are rejected.
 */
export function notesPaperPath(ref: string): string | undefined {
  const normalized = ref.replaceAll('\\', '/').replace(/\/+$/, '')
  const segments = normalized.split('/')
  if (segments.length < 2 || segments[0] !== 'papers') return undefined
  if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) return undefined
  const last = segments[segments.length - 1] ?? ''
  const directory = PDF_FILE_NAME.test(last) ? segments.slice(0, -1) : segments
  if (directory.length < 2) return undefined
  return directory.join('/')
}
