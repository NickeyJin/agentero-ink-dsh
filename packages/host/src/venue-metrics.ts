import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import * as path from 'node:path'

export type CustomPropertyType = 'text' | 'number' | 'select' | 'checkbox' | 'url'

export const CUSTOM_PROPERTY_TYPES: readonly CustomPropertyType[] = [
  'text',
  'number',
  'select',
  'checkbox',
  'url',
]

export interface CustomPropertyColumn {
  id: string
  name: string
  type: CustomPropertyType
  options?: string[]
}

export interface VenueMetrics {
  ccf?: string
  jcr?: string
  cas?: string
  impactFactor?: number
}

interface BuiltinVenueEntry {
  patterns: readonly RegExp[]
  metrics: VenueMetrics
}

const BUILTIN_VENUE_METRICS: readonly BuiltinVenueEntry[] = [
  // AI / ML / CV / NLP / IR / Data Mining Conferences
  { patterns: [/\b(neurips|nips|neural information processing systems)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(icml|international conference on machine learning)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(iclr|international conference on learning representations)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(cvpr|computer vision and pattern recognition)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(iccv|international conference on computer vision)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(eccv|european conference on computer vision)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(acl|annual meeting of the association for computational linguistics)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(emnlp|empirical methods in natural language processing)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(naacl|north american chapter of the association for computational linguistics)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(coling|international conference on computational linguistics)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(aaai|aaai conference on artificial intelligence)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(ijcai|international joint conference on artificial intelligence)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(kdd|sigkdd|knowledge discovery and data mining)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(sigir|research and development in information retrieval)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(www|the web conference|world wide web conference)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(wsdm|web search and data mining)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(cikm|conference on information and knowledge management)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(recsys|recommender systems)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(icassp|acoustics, speech and signal processing)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(interspeech)\b/i], metrics: { ccf: 'C' } },
  { patterns: [/\b(uai|uncertainty in artificial intelligence)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(colt|conference on learning theory)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(aistats|artificial intelligence and statistics)\b/i], metrics: { ccf: 'C' } },
  { patterns: [/\b(corl|conference on robot learning)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(icra|robotics and automation)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(iros|intelligent robots and systems)\b/i], metrics: { ccf: 'C' } },
  { patterns: [/\b(miccai|medical image computing)\b/i], metrics: { ccf: 'B' } },
  { patterns: [/\b(wacv|winter conference on applications of computer vision)\b/i], metrics: { ccf: 'C' } },
  { patterns: [/\b(bmvc|british machine vision)\b/i], metrics: { ccf: 'C' } },
  // Systems / DB / Arch / PL / SE / Security / HCI / Graphics / Theory
  { patterns: [/\b(osdi|operating systems design and implementation)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(sosp|symposium on operating systems principles)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(nsdi|networked systems design and implementation)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(asplos|architectural support for programming languages)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(isca|international symposium on computer architecture)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(micro|microarchitecture)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(eurosys)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(sigcomm)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(infocom)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(sigmod|management of data)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(vldb|pvldb)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(icde|international conference on data engineering)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(pldi|programming language design and implementation)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(popl|principles of programming languages)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(oopsla)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(icse|international conference on software engineering)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(fse|esec\/fse|foundations of software engineering)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(ase|automated software engineering)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(issta|software testing and analysis)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(ccs|computer and communications security)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(usenix security)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(ieee s&p|symposium on security and privacy)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(ndss|network and distributed system security)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(chi|human factors in computing systems)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(siggraph)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(acm mm|acm multimedia)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(stoc|symposium on theory of computing)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(focs|foundations of computer science)\b/i], metrics: { ccf: 'A' } },
  { patterns: [/\b(soda|symposium on discrete algorithms)\b/i], metrics: { ccf: 'B' } },
  // CS Journals
  { patterns: [/\b(tpami|ieee transactions on pattern analysis and machine intelligence|pattern analysis and machine intelligence)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '1区', impactFactor: 20.8 } },
  { patterns: [/\b(ijcv|international journal of computer vision)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '1区', impactFactor: 11.6 } },
  { patterns: [/\b(jmlr|journal of machine learning research)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '1区', impactFactor: 6.0 } },
  { patterns: [/\b(tacl|transactions of the association for computational linguistics)\b/i], metrics: { ccf: 'B', jcr: 'Q1', cas: '2区', impactFactor: 9.8 } },
  { patterns: [/\b(tkde|ieee transactions on knowledge and data engineering)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '2区', impactFactor: 8.9 } },
  { patterns: [/\b(ieee tip|ieee transactions on image processing)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '1区', impactFactor: 10.8 } },
  { patterns: [/\b(tifs|ieee transactions on information forensics and security)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '1区', impactFactor: 6.3 } },
  { patterns: [/\b(tdsc|ieee transactions on dependable and secure computing)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '1区', impactFactor: 7.3 } },
  { patterns: [/\b(tvcg|ieee transactions on visualization and computer graphics)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '1区', impactFactor: 4.5 } },
  { patterns: [/\b(acm tog|acm transactions on graphics)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '1区', impactFactor: 7.8 } },
  { patterns: [/\b(acm tois|acm transactions on information systems)\b/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '1区', impactFactor: 5.4 } },
  { patterns: [/^artificial intelligence$/i], metrics: { ccf: 'A', jcr: 'Q1', cas: '1区', impactFactor: 5.1 } },
  { patterns: [/^neural networks$/i], metrics: { ccf: 'B', jcr: 'Q1', cas: '1区', impactFactor: 6.0 } },
  { patterns: [/^pattern recognition$/i], metrics: { ccf: 'B', jcr: 'Q1', cas: '1区', impactFactor: 7.5 } },
  // Science / Multidisciplinary / Chemistry / Materials / Physics Journals
  { patterns: [/\bnature catalysis\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 42.8 } },
  { patterns: [/\bnature machine intelligence\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 18.8 } },
  { patterns: [/\bnature computational science\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 12.0 } },
  { patterns: [/\bnature methods\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 36.1 } },
  { patterns: [/\bnature biotechnology\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 33.1 } },
  { patterns: [/\bnature chemistry\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 19.2 } },
  { patterns: [/\bnature materials\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 37.2 } },
  { patterns: [/\bnature energy\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 49.7 } },
  { patterns: [/\bnature physics\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 17.6 } },
  { patterns: [/\bnature communications\b/i, /^nat\.?\s*commun\.?$/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 14.7 } },
  { patterns: [/^nature$/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 50.5 } },
  { patterns: [/\bscience advances\b/i, /^sci\.?\s*adv\.?$/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 11.7 } },
  { patterns: [/^science$/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 44.7 } },
  { patterns: [/^cell$/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 45.5 } },
  { patterns: [/\b(jacs|journal of the american chemical society|j\.?\s*am\.?\s*chem\.?\s*soc\.?)\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 14.4 } },
  { patterns: [/\b(angewandte chemie|angew\.?\s*chem\.?)\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 16.1 } },
  { patterns: [/\b(acs catalysis|acs catal\.?)\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 11.3 } },
  { patterns: [/\b(advanced materials|adv\.?\s*mater\.?)\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 27.4 } },
  { patterns: [/\b(chemical reviews|chem\.?\s*rev\.?)\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 51.4 } },
  { patterns: [/\b(chemical society reviews|chem\.?\s*soc\.?\s*rev\.?)\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 40.4 } },
  { patterns: [/\b(pnas|proceedings of the national academy of sciences)\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 9.4 } },
  { patterns: [/\b(prl|physical review letters|phys\.?\s*rev\.?\s*lett\.?)\b/i], metrics: { jcr: 'Q1', cas: '1区', impactFactor: 8.1 } },
]

function normalizeCcf(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (trimmed === '') return undefined
  const m = /(?:^|ccf[-_\s]*)([ABC])\b/i.exec(trimmed)
  return m ? m[1]!.toUpperCase() : trimmed
}

function normalizeJcr(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (trimmed === '') return undefined
  const m = /Q?([1-4])\b/i.exec(trimmed)
  return m ? `Q${m[1]}` : trimmed
}

function normalizeCas(raw: string): string | undefined {
  const trimmed = raw.trim().replace(/^中科院\s*/u, '').replace(/^CAS\s*/i, '')
  if (trimmed === '') return undefined
  const m = /^Q?([1-4])(?:区)?$/i.exec(trimmed)
  return m ? `${m[1]}区` : trimmed
}

function parseImpactFactor(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Number(raw.toFixed(1))
  }
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/^IF\s*/i, '')
    if (/^\d+(?:\.\d+)?$/.test(cleaned)) {
      const val = Number(cleaned)
      if (Number.isFinite(val) && val > 0) return Number(val.toFixed(1))
    }
  }
  return undefined
}

export function lookupBuiltinVenueMetrics(venue: string): VenueMetrics | undefined {
  const cleaned = venue.trim().replace(/\s*\(?\b(?:19|20)\d{2}\b\)?\s*$/g, '').trim()
  if (cleaned === '') return undefined
  for (const entry of BUILTIN_VENUE_METRICS) {
    if (entry.patterns.some(pattern => pattern.test(cleaned))) {
      return { ...entry.metrics }
    }
  }
  return undefined
}

function metricsFromEasyScholarTags(tagNames: readonly string[]): VenueMetrics {
  const out: VenueMetrics = {}
  for (const rawTag of tagNames) {
    const name = rawTag.trim().replace(/^#/, '')
    if (!name.toLowerCase().startsWith('easyscholar:')) continue
    const rest = name.slice('easyscholar:'.length)
    const eq = rest.indexOf('=')
    if (eq < 0) continue
    const key = rest.slice(0, eq).trim().toLowerCase()
    const val = rest.slice(eq + 1).trim()
    if (key === 'if') {
      const parsed = parseImpactFactor(val)
      if (parsed !== undefined) out.impactFactor = parsed
    } else if (key === 'rank') {
      const sep = val.indexOf('=')
      if (sep < 0) continue
      const sys = val.slice(0, sep).trim().toUpperCase()
      const level = val.slice(sep + 1).trim()
      if (sys === 'CCF') {
        const ccf = normalizeCcf(level)
        if (ccf) out.ccf = ccf
      } else if (sys === 'SCI' || sys === 'JCR' || sys === 'SSCI') {
        const jcr = normalizeJcr(level)
        if (jcr) out.jcr = jcr
      } else if (sys === 'SCIUP' || sys === 'CAS' || sys.includes('中科院')) {
        const cas = normalizeCas(level)
        if (cas) out.cas = cas
      }
    }
  }
  return out
}

export function resolveVenueMetrics(
  venue: string,
  tagNames: readonly string[] = [],
  frontmatter: Readonly<Record<string, unknown>> = {},
): VenueMetrics | undefined {
  const dict = lookupBuiltinVenueMetrics(venue)
  const fromTags = metricsFromEasyScholarTags(tagNames)

  const fmCcf = typeof frontmatter.ccf === 'string' ? normalizeCcf(frontmatter.ccf) : undefined
  const fmJcr = typeof frontmatter.jcr === 'string' ? normalizeJcr(frontmatter.jcr) : undefined
  const fmCas = typeof frontmatter.cas === 'string' || typeof frontmatter.cas === 'number'
    ? normalizeCas(String(frontmatter.cas))
    : undefined
  const fmIf = parseImpactFactor(frontmatter.if ?? frontmatter.impactFactor ?? frontmatter.impact_factor)

  const merged: VenueMetrics = {
    ...dict,
    ...fromTags,
    ...(fmCcf !== undefined ? { ccf: fmCcf } : {}),
    ...(fmJcr !== undefined ? { jcr: fmJcr } : {}),
    ...(fmCas !== undefined ? { cas: fmCas } : {}),
    ...(fmIf !== undefined ? { impactFactor: fmIf } : {}),
  }
  if (!merged.ccf && !merged.jcr && !merged.cas && merged.impactFactor === undefined) {
    return undefined
  }
  return merged
}

// ---------------------------------------------------------------------------
// PAPER.md YAML Frontmatter Parsing & Updating

const STANDARD_PAPER_FRONTMATTER_KEYS = new Set([
  'id',
  'path',
  'title',
  'authors',
  'author',
  'venue',
  'publication',
  'journal',
  'date',
  'year',
  'doi',
  'arxiv',
  'arxiv_id',
  'arxivid',
  'status',
  'state',
  'abstract',
  'tags',
  'aliases',
  'ccf',
  'jcr',
  'cas',
  'if',
  'impact_factor',
  'impactfactor',
  'read_at',
  'readat',
  'added_at',
  'addedat',
  'updated_at',
  'updatedat',
])

function parseYamlScalar(raw: string): unknown {
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed === 'null' || trimmed === '~') return ''
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed)
    if (Number.isFinite(num)) return num
  }
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    if (trimmed.startsWith('"')) {
      try {
        return JSON.parse(trimmed) as unknown
      } catch {
        return trimmed.slice(1, -1)
      }
    }
    return trimmed.slice(1, -1).replace(/''/g, "'")
  }
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim()
    if (inner === '') return []
    return inner.split(',').map(part => parseYamlScalar(part))
  }
  return trimmed
}

export interface ParsedPaperFrontmatter {
  hasFrontmatter: boolean
  fields: Record<string, unknown>
  body: string
}

export function parsePaperFrontmatter(markdown: string): ParsedPaperFrontmatter {
  const source = markdown.charCodeAt(0) === 0xfeff ? markdown.slice(1) : markdown
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(source)
  if (match === null) {
    return { hasFrontmatter: false, fields: {}, body: source }
  }
  const yamlBlock = match[1] ?? ''
  const body = source.slice(match[0].length)
  const fields: Record<string, unknown> = {}
  const lines = yamlBlock.split(/\r?\n/)
  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) {
      i += 1
      continue
    }
    const kv = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line)
    if (kv === null) {
      i += 1
      continue
    }
    const key = kv[1]!
    const rest = kv[2] ?? ''
    if (rest.trim() === '|' || rest.trim() === '>') {
      const blockLines: string[] = []
      i += 1
      while (i < lines.length && (/^[ \t]+/.test(lines[i] ?? '') || (lines[i] ?? '').trim() === '')) {
        blockLines.push((lines[i] ?? '').replace(/^[ \t]{1,2}/, ''))
        i += 1
      }
      fields[key] = blockLines.join(rest.trim() === '>' ? ' ' : '\n').trim()
      continue
    }
    if (rest.trim() === '') {
      const items: unknown[] = []
      let j = i + 1
      while (j < lines.length && /^[ \t]*-\s+/.test(lines[j] ?? '')) {
        items.push(parseYamlScalar((lines[j] ?? '').replace(/^[ \t]*-\s+/, '')))
        j += 1
      }
      if (items.length > 0) {
        fields[key] = items
        i = j
        continue
      }
      fields[key] = ''
      i += 1
      continue
    }
    fields[key] = parseYamlScalar(rest)
    i += 1
  }
  return { hasFrontmatter: true, fields, body }
}

export function extractCustomPropertiesFromFrontmatter(
  fields: Readonly<Record<string, unknown>>,
  definedPropertyIds?: ReadonlySet<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const nested = fields.customProperties ?? fields.custom_properties
  if (nested !== null && typeof nested === 'object' && !Array.isArray(nested)) {
    for (const [k, v] of Object.entries(nested as Record<string, unknown>)) {
      if (v !== undefined && v !== null && v !== '') out[k] = v
    }
  }
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'customProperties' || key === 'custom_properties') continue
    const explicitlyDefined = definedPropertyIds?.has(key) === true
    if (!explicitlyDefined && STANDARD_PAPER_FRONTMATTER_KEYS.has(key.toLowerCase())) continue
    if (value !== undefined && value !== null && value !== '') {
      out[key] = value
    }
  }
  return out
}

import { parseDocument } from 'yaml'

export function updatePaperFrontmatter(
  existingMarkdown: string,
  patch: {
    abstract?: string
    readAt?: string | null
    customProperties?: Record<string, unknown>
  },
): string {
  const parsed = parsePaperFrontmatter(existingMarkdown)
  const fields: Record<string, unknown> = { ...parsed.fields }

  if (patch.abstract !== undefined) {
    const trimmed = patch.abstract.trim()
    if (trimmed === '') delete fields.abstract
    else fields.abstract = trimmed
  }

  if (patch.readAt !== undefined) {
    if (patch.readAt === null || patch.readAt.trim() === '') {
      delete fields.read_at
      delete fields.readAt
    } else {
      fields.readAt = patch.readAt.trim()
    }
  }

  if (patch.customProperties !== undefined) {
    for (const [rawKey, value] of Object.entries(patch.customProperties)) {
      const key = rawKey.trim()
      if (!/^[A-Za-z0-9_.-]+$/.test(key)) continue
      if (value === null || value === undefined || value === '') {
        delete fields[key]
      } else {
        fields[key] = value
      }
    }
  }

  const match = /^---[ \t]*\r?\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(existingMarkdown)
  if (existingMarkdown.startsWith('---') && !parsed.hasFrontmatter) throw new Error('Invalid frontmatter')
  const doc = parseDocument(parsed.hasFrontmatter && match ? match[1] ?? '' : '')
  if (doc.errors.length) throw new Error('Invalid frontmatter')
  for (const key of Object.keys(parsed.fields)) {
    if (!Object.hasOwn(fields, key)) doc.delete(key)
  }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== parsed.fields[key]) doc.set(key, value)
  }
  if (!doc.contents) return parsed.body
  return '---\n' + doc.toString({ lineWidth: 0 }) + '---\n' + parsed.body
}

// ---------------------------------------------------------------------------
// Custom Property Schema Store (`.agentero/dsh-custom-properties.json`)

const CUSTOM_PROPERTIES_FILE = 'dsh-custom-properties.json'
const READING_LOG_FILE = 'dsh-reading-log.json'

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

export function normalizeCustomPropertiesSchema(raw: unknown): CustomPropertyColumn[] {
  const container = recordOf(raw)
  const list = Array.isArray(container?.properties)
    ? container.properties
    : Array.isArray(raw)
      ? raw
      : []
  const out: CustomPropertyColumn[] = []
  const seen = new Set<string>()
  for (const item of list) {
    const rec = recordOf(item)
    if (rec === undefined) continue
    const rawName = typeof rec.name === 'string' ? rec.name.trim() : ''
    if (rawName === '') continue
    let id = typeof rec.id === 'string' ? rec.id.trim() : ''
    if (id === '') {
      id = rawName.toLowerCase().replace(/[^a-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '') || `prop_${out.length + 1}`
    }
    if (!/^[A-Za-z0-9_.-]+$/.test(id)) {
      id = id.replace(/[^A-Za-z0-9_.-]+/g, '_') || `prop_${out.length + 1}`
    }
    if (seen.has(id)) continue
    seen.add(id)
    const rawType = typeof rec.type === 'string' ? rec.type.trim() : 'text'
    const type: CustomPropertyType = (CUSTOM_PROPERTY_TYPES as readonly string[]).includes(rawType)
      ? rawType as CustomPropertyType
      : 'text'
    let options: string[] | undefined
    if (Array.isArray(rec.options)) {
      const opts = rec.options
        .map((opt) => {
          if (typeof opt === 'string') return opt.trim()
          const optRec = recordOf(opt)
          return typeof optRec?.name === 'string' ? optRec.name.trim() : ''
        })
        .filter(Boolean)
      if (opts.length > 0) options = [...new Set(opts)]
    }
    out.push(options !== undefined ? { id, name: rawName, type, options } : { id, name: rawName, type })
  }
  return out
}

export async function readCustomPropertiesSchema(vault: string): Promise<CustomPropertyColumn[]> {
  if (vault.trim() === '') return []
  const file = path.join(vault, '.agentero', CUSTOM_PROPERTIES_FILE)
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    return normalizeCustomPropertiesSchema(parsed)
  } catch {
    return []
  }
}

export async function writeCustomPropertiesSchema(
  vault: string,
  rawProperties: unknown,
): Promise<CustomPropertyColumn[]> {
  const properties = normalizeCustomPropertiesSchema(rawProperties)
  const dir = path.join(vault, '.agentero')
  await mkdir(dir, { recursive: true })
  const target = path.join(dir, CUSTOM_PROPERTIES_FILE)
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  try {
    await writeFile(tmp, `${JSON.stringify({ properties }, null, 2)}\n`, 'utf8')
    await rename(tmp, target)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw error
  }
  return properties
}

// ---------------------------------------------------------------------------
// Reading Log Store (`.agentero/dsh-reading-log.json`)

export async function readPaperReadingLog(vault: string): Promise<Record<string, string>> {
  if (vault.trim() === '') return {}
  const file = path.join(vault, '.agentero', READING_LOG_FILE)
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    const rec = recordOf(parsed)
    if (rec === undefined) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(rec)) {
      if (typeof v === 'string' && v.trim() !== '') out[k] = v.trim()
    }
    return out
  } catch {
    return {}
  }
}

export async function recordPaperReadTimestamp(
  vault: string,
  paperKey: string,
  read: boolean,
  timestamp = new Date().toISOString(),
): Promise<void> {
  const key = paperKey.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
  if (vault.trim() === '' || key === '') return
  const current = await readPaperReadingLog(vault)
  if (read) {
    current[key] = timestamp
  } else {
    delete current[key]
  }
  const dir = path.join(vault, '.agentero')
  await mkdir(dir, { recursive: true })
  const target = path.join(dir, READING_LOG_FILE)
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  try {
    await writeFile(tmp, `${JSON.stringify(current, null, 2)}\n`, 'utf8')
    await rename(tmp, target)
  } catch {
    await rm(tmp, { force: true }).catch(() => undefined)
  }
}
