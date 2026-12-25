/**
 * YAML frontmatter that lives outside the Plate AST. The editor keeps the
 * block as a byte-exact string when untouched and re-serializes structured
 * properties when edited visually in Rich mode.
 * Mirrors Motif `src/lib/markdown/frontmatter.ts`.
 */

/** A note's YAML header, kept out of the editor and written back on save. */
export interface NoteFrontmatter {
  /** Original fenced block (BOM, fences and the newline after the closing fence included). Empty when absent. */
  raw: string
  body: string
}

const OPEN_FENCE = /^---[ \t]*$/
/** YAML document markers start at column 0; an indented `---` / `...` is block-scalar content. */
const CLOSE_FENCE = /^(?:---|\.\.\.)[ \t]*$/

/** Split a leading `---` YAML header so the editor never treats it as Markdown. */
export function splitNoteFrontmatter(markdown: string): NoteFrontmatter {
  const start = markdown.startsWith('\uFEFF') ? 1 : 0
  let lineStart = start
  let lineIndex = 0
  while (lineStart <= markdown.length) {
    const newline = markdown.indexOf('\n', lineStart)
    const lineEnd = newline === -1 ? markdown.length : newline
    const line = markdown.slice(lineStart, lineEnd).replace(/\r$/, '')
    const next = newline === -1 ? markdown.length : newline + 1
    if (lineIndex === 0) {
      if (!OPEN_FENCE.test(line)) return { raw: '', body: markdown }
    } else if (CLOSE_FENCE.test(line)) {
      return { raw: markdown.slice(0, next), body: markdown.slice(next) }
    }
    if (newline === -1) break
    lineStart = next
    lineIndex += 1
  }
  return { raw: '', body: markdown }
}

/** Put the header back in front of an edited body. */
export function joinNoteFrontmatter(raw: string, body: string): string {
  if (raw === '') return body
  const fence = raw.endsWith('\n') ? raw : `${raw}\n`
  return `${fence}${body.replace(/^\n+/, '')}`
}

/** YAML between the fences; empty when there is no frontmatter block. */
export function frontmatterInterior(raw: string): string {
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/)
  if (!OPEN_FENCE.test(lines[0] ?? '')) return ''
  lines.shift()
  const close = lines.findIndex(line => CLOSE_FENCE.test(line))
  if (close >= 0) lines.splice(close)
  return lines.join('\n').replace(/\n+$/, '')
}

/** Build a disk-ready `---\n...\n---\n` frontmatter block from YAML interior. */
export function wrapFrontmatter(interior: string): string {
  const body = interior.replace(/^\uFEFF/, '').replace(/\s+$/, '')
  if (body.trim() === '') return ''
  return `---\n${body}\n---\n`
}

export type FrontmatterPropertyKind = 'scalar' | 'list' | 'checkbox' | 'date'

export interface FrontmatterProperty {
  key: string
  kind: FrontmatterPropertyKind
  /** Scalar / date text, or checkbox `"true"` / `"false"`. */
  value: string
  /** List items when kind is `list`. */
  items: string[]
}

export type FrontmatterParseResult =
  | { ok: true, properties: FrontmatterProperty[] }
  | { ok: false }

const LIST_KEYS = new Set(['aliases', 'tags', 'cssclasses'])
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function stripInlineComment(raw: string): string {
  let single = false
  let double = false
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index]
    if (char === '\'' && !double) single = !single
    else if (char === '"' && !single && raw[index - 1] !== '\\') double = !double
    else if (char === '#' && !single && !double && (index === 0 || /\s/.test(raw[index - 1] ?? ''))) {
      return raw.slice(0, index).trimEnd()
    }
  }
  return raw
}

function unquote(raw: string): string {
  const value = stripInlineComment(raw).trim()
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replace(/\\(n|t|r|\\|")/g, (_match, char: string) => {
      if (char === 'n') return '\n'
      if (char === 't') return '\t'
      if (char === 'r') return '\r'
      return char
    })
  }
  if (value.length >= 2 && value.startsWith('\'') && value.endsWith('\'')) return value.slice(1, -1).replace(/''/g, '\'')
  return value
}

export function quoteYamlScalar(value: string): string {
  if (value === '') return '""'
  if (
    /^[A-Za-z0-9_./+-][A-Za-z0-9_./+ -]*$/.test(value)
    && !/^[-?:]/.test(value)
    && !/:\s/.test(value)
    && !/^(?:true|false|null|~)$/i.test(value)
    && !ISO_DATE.test(value)
  ) {
    return value
  }
  return `"${value
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('\n', '\\n')}"`
}

function normalizeCheckboxValue(value: string): 'true' | 'false' {
  return /^(true|yes|1)$/i.test(value.trim()) ? 'true' : 'false'
}

function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value.trim())) return false
  const parts = value.trim().split('-').map(Number)
  const y = parts[0] ?? 0
  const m = parts[1] ?? 0
  const d = parts[2] ?? 0
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function inlineList(raw: string): string[] | undefined {
  const body = stripInlineComment(raw).trim()
  if (!body.startsWith('[') || !body.endsWith(']')) return undefined
  const inner = body.slice(1, -1).trim()
  if (inner === '') return []
  const items: string[] = []
  let current = ''
  let single = false
  let double = false
  for (let index = 0; index < inner.length; index += 1) {
    const char = inner[index] ?? ''
    if (char === '\'' && !double) single = !single
    else if (char === '"' && !single && inner[index - 1] !== '\\') double = !double
    if (char === ',' && !single && !double) {
      const item = unquote(current)
      if (item !== '') items.push(item)
      current = ''
      continue
    }
    current += char
  }
  if (single || double) return undefined
  const last = unquote(current)
  if (last !== '') items.push(last)
  return items
}

/**
 * Parse simple top-level properties (text, list, checkbox, date). Returns
 * `{ ok: false }` when the YAML needs raw source editing (nested maps,
 * multi-line scalars, flow maps).
 */
export function parseFrontmatterProperties(interior: string): FrontmatterParseResult {
  const lines = interior.replace(/\r\n/g, '\n').split('\n')
  const properties: FrontmatterProperty[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index] ?? ''
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      index += 1
      continue
    }
    if (/^\s/.test(line)) return { ok: false }
    const match = /^([^:#\s][^:]*?)\s*:\s*(.*)$/.exec(line)
    if (match === null) return { ok: false }
    const key = (match[1] ?? '').trim()
    const rest = (match[2] ?? '').trim()
    if (key === '') return { ok: false }
    if (rest === '|' || rest === '>' || rest === '|-' || rest === '>-' || rest.startsWith('{')) return { ok: false }
    if (rest === '') {
      const items: string[] = []
      let cursor = index + 1
      while (cursor < lines.length) {
        const next = lines[cursor] ?? ''
        if (next.trim() === '' || next.trim().startsWith('#')) {
          cursor += 1
          continue
        }
        if (!/^\s/.test(next)) break
        const item = /^-\s*(.*)$/.exec(next.trim())
        if (item === null) return { ok: false }
        const value = unquote(item[1] ?? '')
        if (value !== '') items.push(value)
        cursor += 1
      }
      properties.push(items.length > 0 || LIST_KEYS.has(key)
        ? { key, kind: 'list', value: '', items }
        : { key, kind: 'scalar', value: '', items: [] })
      index = cursor
      continue
    }
    if (rest.startsWith('[')) {
      const items = inlineList(rest)
      if (items === undefined) return { ok: false }
      properties.push({ key, kind: 'list', value: '', items })
      index += 1
      continue
    }
    const value = unquote(rest)
    if (/^(true|false)$/i.test(value)) properties.push({ key, kind: 'checkbox', value: value.toLowerCase(), items: [] })
    else if (isIsoDate(value)) properties.push({ key, kind: 'date', value: value.trim(), items: [] })
    else properties.push({ key, kind: 'scalar', value, items: [] })
    index += 1
  }
  return { ok: true, properties }
}

/** Count top-level `key:` lines for the Properties badge. */
export function countFrontmatterProperties(
  interior: string,
  parsed: FrontmatterParseResult = parseFrontmatterProperties(interior),
): number {
  if (parsed.ok) return parsed.properties.length
  return interior
    .split(/\r?\n/)
    .filter(line => line.trim() !== '' && !/^\s/.test(line) && !line.trimStart().startsWith('#') && /^[^:\s#][^:]*:/.test(line))
    .length
}

/** Serialize structured properties to a YAML interior (no fences). */
export function serializeFrontmatterProperties(properties: readonly FrontmatterProperty[]): string {
  const lines: string[] = []
  for (const property of properties) {
    const key = property.key.trim()
    if (key === '') continue
    if (property.kind === 'list') {
      lines.push(`${key}:`)
      for (const item of property.items) {
        const text = item.trim()
        if (text === '') continue
        lines.push(`  - ${quoteYamlScalar(text)}`)
      }
      continue
    }
    if (property.kind === 'checkbox') {
      lines.push(`${key}: ${normalizeCheckboxValue(property.value)}`)
      continue
    }
    if (property.kind === 'date') {
      const date = property.value.trim()
      lines.push(date === '' ? `${key}:` : `${key}: ${date}`)
      continue
    }
    if (property.value === '') {
      lines.push(`${key}:`)
    } else {
      lines.push(`${key}: ${quoteYamlScalar(property.value)}`)
    }
  }
  return lines.join('\n')
}

export function createEmptyProperty(key = '', kind?: FrontmatterPropertyKind): FrontmatterProperty {
  const resolved: FrontmatterPropertyKind = kind ?? (LIST_KEYS.has(key.trim()) ? 'list' : 'scalar')
  return {
    key,
    kind: resolved,
    value: resolved === 'checkbox' ? 'false' : '',
    items: [],
  }
}

export function convertPropertyKind(property: FrontmatterProperty, kind: FrontmatterPropertyKind): FrontmatterProperty {
  if (property.kind === kind) return property
  const asText = (): string => {
    if (property.kind === 'list') return property.items.join(', ')
    if (property.kind === 'checkbox') return property.value === 'true' ? 'true' : 'false'
    return property.value
  }
  if (kind === 'list') {
    const text = asText().trim()
    return {
      ...property,
      kind: 'list',
      value: '',
      items: text === '' ? [] : text.split(',').map(item => item.trim()).filter(Boolean),
    }
  }
  if (kind === 'checkbox') {
    return { ...property, kind: 'checkbox', value: normalizeCheckboxValue(asText() || 'false'), items: [] }
  }
  if (kind === 'date') {
    const text = asText().trim()
    return { ...property, kind: 'date', value: isIsoDate(text) ? text : '', items: [] }
  }
  return { ...property, kind: 'scalar', value: asText(), items: [] }
}
