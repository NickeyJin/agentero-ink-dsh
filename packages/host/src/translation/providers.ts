// Ported from motif (Copyright (c) 2026 poco-ai, MIT). See MOTIF-LICENSE.txt.
import { createCipheriv } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import * as path from 'node:path'
import { effectiveGlossaryTerms, glossaryPromptConstraint } from './glossary.js'
import { buildTranslateMessages } from './prompt.js'
import {
  COMMERCIAL_MT_DEFAULT_BASE_URLS,
  type CommercialTranslateProviderId,
  type FreeTranslateProviderId,
} from './presets.js'

const BROWSER_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const DEFAULT_HTTP_TIMEOUT_MS = 30_000
const INDEX_API_ROOT = 'https://index-translate.bilibili.com/v1'
const INDEX_MODEL_35B = 'Index-Translate-35B-A3B'
const INDEX_MODEL_2B = 'Index-Translate-2B'

export type FetchLike = typeof globalThis.fetch

export interface ProviderCallArgs {
  text: string
  sourceLang?: string
  targetLang: string
  apiKey?: string
  baseUrl?: string
  model?: string
  extraRequestBody?: string
  customPrompt?: string
  customSystem?: string
  customUser?: string
  glossary?: string
  signal: AbortSignal
  fetchImpl?: FetchLike
}

export interface DesktopTranslateConfig {
  found: boolean
  filePath: string
  provider: string
  targetLang: string
  openaiCompatible: {
    apiKey: string
    baseUrl: string
    model: string
    extraRequestBody: string
  }
  deepl: {
    apiKey: string
    baseUrl: string
  }
  customPrompt: string
  customSystem: string
  customUser: string
}

export function defaultDesktopSettingsPath(explicit = ''): string {
  const trimmed = explicit.trim()
  if (trimmed !== '') return trimmed
  const xdg = process.env.XDG_CONFIG_HOME?.trim()
  if (xdg !== undefined && xdg !== '') {
    return path.join(xdg, 'agentero', 'settings.json')
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA?.trim() || path.join(homedir(), 'AppData', 'Roaming')
    return path.join(appData, 'agentero', 'settings.json')
  }
  return path.join(homedir(), '.config', 'agentero', 'settings.json')
}

function isSecretMask(value: string): boolean {
  const trimmed = value.trim()
  return trimmed !== '' && /^\*+$/.test(trimmed)
}

function cleanSecret(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  return isSecretMask(trimmed) ? '' : trimmed
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function strOf(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback
}

export async function readDesktopTranslateSettings(explicitPath = ''): Promise<DesktopTranslateConfig> {
  const filePath = defaultDesktopSettingsPath(explicitPath)
  const empty: DesktopTranslateConfig = {
    found: false,
    filePath,
    provider: '',
    targetLang: 'zh-CN',
    openaiCompatible: { apiKey: '', baseUrl: '', model: '', extraRequestBody: '' },
    deepl: { apiKey: '', baseUrl: '' },
    customPrompt: '',
    customSystem: '',
    customUser: '',
  }
  let raw: string
  try {
    raw = await readFile(filePath, 'utf8')
  } catch {
    return empty
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return empty
  }
  const root = recordOf(parsed)
  const tr = recordOf(root?.translate)
  if (tr === undefined) return { ...empty, found: true }
  const configs = recordOf(tr.providerConfigs)
  const oai = recordOf(configs?.openaiCompatible)
  const deepl = recordOf(configs?.deepl)
  return {
    found: true,
    filePath,
    provider: strOf(tr.provider, 'tencenttransmart'),
    targetLang: strOf(tr.targetLang, 'zh-CN') === 'ui' ? 'zh-CN' : strOf(tr.targetLang, 'zh-CN'),
    openaiCompatible: {
      apiKey: cleanSecret(oai?.apiKey),
      baseUrl: strOf(oai?.baseUrl),
      model: strOf(oai?.model),
      extraRequestBody: strOf(oai?.extraRequestBody),
    },
    deepl: {
      apiKey: cleanSecret(deepl?.apiKey),
      baseUrl: strOf(deepl?.baseUrl),
    },
    customPrompt: strOf(tr.customPrompt),
    customSystem: strOf(tr.customSystem),
    customUser: strOf(tr.customUser),
  }
}

export function normalizeLang(raw: string, allowAuto: boolean): string {
  const s = raw.trim()
  if (s === '') return allowAuto ? 'auto' : ''
  const lower = s.toLowerCase()
  if (allowAuto && (lower === 'auto' || lower === 'detect')) return 'auto'
  if (lower === 'zh' || lower === 'zh-cn' || lower === 'zh-hans' || lower === 'chinese') return 'zh-CN'
  if (lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-hant') return 'zh-TW'
  if (lower === 'en' || lower.startsWith('en-') || lower === 'english') return 'en'
  return s
}

function langBase(code: string): string {
  return code.split('-')[0] ?? code
}

export function targetLangDisplayName(target: string): string {
  const t = target.trim()
  const lower = t.toLowerCase()
  if (lower === 'zh' || lower === 'zh-cn' || lower === 'zh-hans' || lower === 'chinese') return 'Simplified Chinese'
  if (lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-hant') return 'Traditional Chinese'
  if (lower === 'en' || lower.startsWith('en-') || lower === 'english') return 'English'
  if (lower === 'ja' || lower.startsWith('ja-')) return 'Japanese'
  if (lower === 'ko' || lower.startsWith('ko-')) return 'Korean'
  if (lower === 'de' || lower.startsWith('de-')) return 'German'
  if (lower === 'fr' || lower.startsWith('fr-')) return 'French'
  if (lower === 'es' || lower.startsWith('es-')) return 'Spanish'
  if (lower === 'ru' || lower.startsWith('ru-')) return 'Russian'
  return t
}

export function optionalEndpoint(baseUrl: string | undefined, defaultRoot: string, suffix: string): string {
  const base = (baseUrl?.trim() || defaultRoot).replace(/\/+$/, '')
  return base.endsWith(suffix) ? base : `${base}${suffix}`
}

function withTimeout(parent: AbortSignal, ms = DEFAULT_HTTP_TIMEOUT_MS): AbortSignal {
  return AbortSignal.any([parent, AbortSignal.timeout(ms)])
}

async function httpError(label: string, response: Response): Promise<Error> {
  const text = (await response.text().catch(() => '')).trim().slice(0, 280)
  const err = new Error(`${label} failed (HTTP ${response.status})${text ? `: ${text}` : ''}`)
  return Object.assign(err, { status: response.status })
}

// ---------- Free MT: Tencent TranSmart ----------

export async function translateTencentTransmart(args: ProviderCallArgs): Promise<string> {
  const fetchFn = args.fetchImpl ?? globalThis.fetch
  const source = normalizeLang(args.sourceLang ?? 'auto', true)
  const target = normalizeLang(args.targetLang, false)
  const from = source === 'auto' ? 'auto' : langBase(source)
  const to = langBase(target)
  const response = await fetchFn('https://transmart.qq.com/api/imt', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': BROWSER_USER_AGENT,
      referer: 'https://transmart.qq.com/zh-CN/index',
    },
    body: JSON.stringify({
      header: {
        fn: 'auto_translation',
        client_key: 'browser-chrome-110.0.0-Mac OS-df4bd4c5-a65d-44b2-a40f-42f34f3535f2-1677486696487',
      },
      type: 'plain',
      model_category: 'normal',
      source: { lang: from, text_list: [args.text] },
      target: { lang: to },
    }),
    signal: withTimeout(args.signal),
  })
  if (!response.ok) throw await httpError('Tencent TranSmart', response)
  const data = await response.json() as { auto_translation?: unknown }
  if (Array.isArray(data.auto_translation)) {
    const parts = data.auto_translation.filter((item): item is string => typeof item === 'string')
    const joined = parts.join('\n').trim()
    if (joined !== '') return joined
  }
  throw new Error('Unexpected Tencent TranSmart translation response')
}

// ---------- Free MT: Volcengine / Huoshan Web ----------

export async function translateHuoshanWeb(args: ProviderCallArgs): Promise<string> {
  const fetchFn = args.fetchImpl ?? globalThis.fetch
  const source = normalizeLang(args.sourceLang ?? 'auto', true)
  const target = normalizeLang(args.targetLang, false)
  const from = source === 'auto' ? 'auto' : langBase(source)
  const to = langBase(target)
  let lastError: Error | undefined
  for (let attempt = 0; attempt < 3; attempt += 1) {
    args.signal.throwIfAborted()
    if (attempt > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 400 * attempt)
        args.signal.addEventListener('abort', () => {
          clearTimeout(timer)
          reject(args.signal.reason ?? new DOMException('Aborted', 'AbortError'))
        }, { once: true })
      })
    }
    const response = await fetchFn('https://translate.volcengine.com/crx/translate/v1', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': BROWSER_USER_AGENT,
      },
      body: JSON.stringify({
        source_language: from,
        target_language: to,
        text: args.text,
      }),
      signal: withTimeout(args.signal),
    })
    if (!response.ok) {
      const err = await httpError('Volcengine Web', response)
      if (response.status >= 500 || response.status === 429) {
        lastError = err
        continue
      }
      throw err
    }
    const data = await response.json() as { translation?: unknown }
    if (typeof data.translation === 'string' && data.translation.trim() !== '') {
      return data.translation.trim()
    }
    throw new Error('Unexpected Volcengine translation response')
  }
  throw lastError ?? new Error('Volcengine translation failed')
}

// ---------- Free MT: Google Translate (GTX keyless) ----------

export async function translateGoogleFree(args: ProviderCallArgs): Promise<string> {
  const fetchFn = args.fetchImpl ?? globalThis.fetch
  const source = normalizeLang(args.sourceLang ?? 'auto', true)
  const target = normalizeLang(args.targetLang, false)
  const url = new URL('https://translate.googleapis.com/translate_a/single')
  url.searchParams.set('client', 'gtx')
  url.searchParams.set('sl', source === 'auto' ? 'auto' : source)
  url.searchParams.set('tl', target)
  url.searchParams.set('dt', 't')
  url.searchParams.set('q', args.text)
  const response = await fetchFn(url.toString(), {
    method: 'GET',
    headers: { 'user-agent': BROWSER_USER_AGENT },
    signal: withTimeout(args.signal),
  })
  if (!response.ok) throw await httpError('Google Translate', response)
  const data: unknown = await response.json()
  if (Array.isArray(data) && Array.isArray(data[0])) {
    const out = (data[0] as unknown[])
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('')
      .trim()
    if (out !== '') return out
  }
  throw new Error('Unexpected Google Translate response')
}

// ---------- Free MT: Bing / Microsoft Edge Keyless ----------

let bingTokenCache: { token: string, expiresAt: number } | undefined

async function getBingEdgeToken(fetchFn: FetchLike, signal: AbortSignal): Promise<string> {
  if (bingTokenCache !== undefined && Date.now() < bingTokenCache.expiresAt) {
    return bingTokenCache.token
  }
  const response = await fetchFn('https://edge.microsoft.com/translate/auth', {
    method: 'GET',
    headers: { 'user-agent': BROWSER_USER_AGENT },
    signal: withTimeout(signal, 10_000),
  })
  if (!response.ok) throw await httpError('Bing Translate auth', response)
  const token = (await response.text()).trim()
  if (token === '') throw new Error('Bing Translate auth returned an empty token')
  bingTokenCache = { token, expiresAt: Date.now() + 8 * 60_000 }
  return token
}

export async function translateBingFree(args: ProviderCallArgs): Promise<string> {
  const fetchFn = args.fetchImpl ?? globalThis.fetch
  const source = normalizeLang(args.sourceLang ?? 'auto', true)
  const target = normalizeLang(args.targetLang, false)
  const to = /^zh(?:-cn|-hans)?$/i.test(target) ? 'zh-Hans'
    : /^zh-(?:tw|hk|hant)$/i.test(target) ? 'zh-Hant'
      : target
  const token = await getBingEdgeToken(fetchFn, args.signal)
  const url = new URL('https://api-edge.cognitive.microsofttranslator.com/translate')
  url.searchParams.set('api-version', '3.0')
  url.searchParams.set('to', to)
  if (source !== 'auto') {
    const from = /^zh(?:-cn|-hans)?$/i.test(source) ? 'zh-Hans' : langBase(source)
    url.searchParams.set('from', from)
  }
  const response = await fetchFn(url.toString(), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': BROWSER_USER_AGENT,
    },
    body: JSON.stringify([{ Text: args.text }]),
    signal: withTimeout(args.signal),
  })
  if (response.status === 401) bingTokenCache = undefined
  if (!response.ok) throw await httpError('Bing Translate', response)
  const data: unknown = await response.json()
  if (Array.isArray(data) && data[0] !== null && typeof data[0] === 'object') {
    const translations = (data[0] as { translations?: unknown }).translations
    if (Array.isArray(translations) && translations[0] !== null && typeof translations[0] === 'object') {
      const text = (translations[0] as { text?: unknown }).text
      if (typeof text === 'string' && text.trim() !== '') return text.trim()
    }
  }
  throw new Error('Unexpected Bing Translate response')
}

// ---------- Free MT: Bilibili Index-Translate (35B & 2B) ----------

function indexLangName(code: string): string | undefined {
  switch (langBase(code.trim()).toLowerCase()) {
    case 'zh': return '中文'
    case 'en': return '英语'
    case 'ja': return '日语'
    case 'ko': return '韩语'
    case 'de': return '德语'
    case 'fr': return '法语'
    case 'es': return '西班牙语'
    case 'ru': return '俄语'
    default: return undefined
  }
}

export function buildIndexTranslatePrompt(
  text: string,
  source: string,
  target: string,
  glossary: readonly [string, string][],
): string {
  const tgt = indexLangName(target)
  if (tgt === undefined) throw new Error(`Index-Translate: unsupported target language ${target}`)
  const srcTrim = source.trim()
  const src = srcTrim === '' || srcTrim.toLowerCase() === 'auto' ? undefined : indexLangName(srcTrim)
  const constraints: string[] = []
  if (glossary.length > 0) {
    constraints.push(`【硬性要求】专名/术语对照: ${glossary.map(([s, t]) => `${s}→${t}`).join('、')}`)
  }
  constraints.push('【注意】数学公式、符号、变量名、单位、行内代码、URL 与引用标记（如 [12]）原样保留，包括 ⟦n⟧ 占位符')
  if (text.includes('[[1]]')) {
    constraints.push('【硬性要求】保留每个 [[n]] 标记，编号与顺序不变，不得合并、移动或删除标记')
  }
  const headerSrc = src === undefined ? '文本' : `${src}文本`
  const reqs = constraints.map((c, index) => `${index + 1}. ${c}`).join('\n')
  return `请将以下${headerSrc}翻译成${tgt}，并且严格遵循所有约束要求。\n\n【源文】\n${text.trim()}\n\n【约束要求】\n${reqs}\n\n只输出译文，不要有任何额外说明。`
}

const INDEX_PROMPT_ECHO_MARKERS = [
  '【源文】',
  '【约束要求】',
  '只输出译文',
  '不要有任何额外说明',
  '【注意】数学公式、符号、变量名、单位、行内代码、URL 与引用标记',
  '【硬性要求】保留每个 [[n]] 标记',
  '专名/术语对照',
]

function stripThinkBlock(raw: string): string {
  const idx = raw.indexOf('</think>')
  const rest = idx >= 0 ? raw.slice(idx + '</think>'.length) : raw
  return rest.trim().replace(/^<think>/i, '').trim()
}

function earliestIndexPromptEcho(text: string): number | undefined {
  let best: number | undefined
  let from = 0
  for (;;) {
    const start = text.indexOf('请将以下', from)
    if (start < 0) break
    const after = text.slice(start)
    const endRel = after.indexOf('严格遵循所有约束要求')
    if (endRel >= 0 && endRel <= 120 && after.slice(0, endRel).includes('翻译成')) {
      best = start
      break
    }
    from = start + '请将以下'.length
  }
  for (const marker of INDEX_PROMPT_ECHO_MARKERS) {
    const idx = text.indexOf(marker)
    if (idx >= 0) best = best === undefined ? idx : Math.min(best, idx)
  }
  return best
}

function classifyIndexOutput(raw: string, source: string): { kind: 'ok', text: string } | { kind: 'empty' | 'echo' } {
  const cleaned = stripThinkBlock(raw)
  const cut = earliestIndexPromptEcho(cleaned)
  if (cut === undefined) {
    return cleaned === '' ? { kind: 'empty' } : { kind: 'ok', text: cleaned }
  }
  const remainder = cleaned.slice(0, cut).trim()
  const fold = (v: string): string => v.split(/\s+/).filter(Boolean).join(' ')
  if (remainder === '' || earliestIndexPromptEcho(remainder) !== undefined || fold(remainder) === fold(source.trim())) {
    return { kind: 'echo' }
  }
  return /[\p{L}\p{N}\u4e00-\u9fff]/u.test(remainder) ? { kind: 'ok', text: remainder } : { kind: 'echo' }
}

export async function translateIndexTranslate(
  args: ProviderCallArgs,
  tier: 'indextranslate' | 'indextranslate2b',
): Promise<string> {
  const fetchFn = args.fetchImpl ?? globalThis.fetch
  const source = normalizeLang(args.sourceLang ?? 'auto', true)
  const target = normalizeLang(args.targetLang, false)
  const terms = effectiveGlossaryTerms(args.glossary ?? '', args.text, target)
  const prompt = buildIndexTranslatePrompt(args.text, source, target, terms)
  const model = tier === 'indextranslate2b' ? INDEX_MODEL_2B : INDEX_MODEL_35B
  const url = optionalEndpoint(undefined, INDEX_API_ROOT, '/chat/completions')

  const callModel = async (modelId: string): Promise<string> => {
    const response = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.0,
        max_tokens: 4096,
        stream: false,
        chat_template_kwargs: { enable_thinking: false },
      }),
      signal: withTimeout(args.signal),
    })
    if (!response.ok) throw await httpError('Index-Translate', response)
    const data = await response.json() as Record<string, unknown>
    return extractChatCompletionText('Index-Translate', data)
  }

  const first = classifyIndexOutput(await callModel(model), args.text)
  if (first.kind === 'ok') return first.text
  if (first.kind === 'echo' && model === INDEX_MODEL_2B) {
    const retried = classifyIndexOutput(await callModel(INDEX_MODEL_35B), args.text)
    if (retried.kind === 'ok') return retried.text
  }
  throw new Error(first.kind === 'echo' ? 'Index-Translate echoed the prompt template' : 'Empty translation result')
}

// ---------- Free MT: CNKI Academic ----------

const CNKI_AES_KEY = Buffer.from('4e87183cfd3a45fe', 'utf8')
const CNKI_MAX_CHARS = 800
let cnkiSession: { token: string, cookie: string, expiresAt: number } | undefined

export function cnkiEncryptWords(text: string): string {
  const cipher = createCipheriv('aes-128-ecb', CNKI_AES_KEY, null)
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return encrypted.toString('base64').replaceAll('/', '_').replaceAll('+', '-')
}

function splitCnkiChunks(text: string): { text: string, cjkBoundary: boolean }[] {
  const isCjkPunct = (c: string): boolean => c === '。' || c === '！' || c === '？' || c === '；' || c === '…'
  const chars = Array.from(text)
  const sentences: string[] = []
  let current = ''
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i] ?? ''
    current += c
    const boundary = isCjkPunct(c)
      || ((c === '.' || c === '!' || c === '?' || c === ';') && (chars[i + 1] === undefined || /\s/u.test(chars[i + 1] ?? '')))
    if (boundary) {
      sentences.push(current)
      current = ''
    }
  }
  if (current !== '') sentences.push(current)
  const chunks: { text: string, cjkBoundary: boolean }[] = []
  let pending = ''
  const finish = (s: string): { text: string, cjkBoundary: boolean } => ({
    text: s,
    cjkBoundary: isCjkPunct(Array.from(s).at(-1) ?? ''),
  })
  for (const sentence of sentences) {
    const sChars = Array.from(sentence)
    if (sChars.length > CNKI_MAX_CHARS) {
      if (pending !== '') { chunks.push(finish(pending)); pending = '' }
      for (let idx = 0; idx < sChars.length; idx += CNKI_MAX_CHARS) {
        chunks.push(finish(sChars.slice(idx, idx + CNKI_MAX_CHARS).join('')))
      }
      continue
    }
    if (pending !== '' && Array.from(pending).length + sChars.length > CNKI_MAX_CHARS) {
      chunks.push(finish(pending))
      pending = ''
    }
    pending += sentence
  }
  if (pending !== '') chunks.push(finish(pending))
  return chunks
}

export async function translateCnki(args: ProviderCallArgs): Promise<string> {
  const fetchFn = args.fetchImpl ?? globalThis.fetch
  const base = langBase(normalizeLang(args.targetLang, false)).toLowerCase()
  if (base !== 'zh' && base !== 'en') {
    throw new Error('CNKI translates between Chinese and English only')
  }
  const ensureToken = async (force = false): Promise<{ token: string, cookie: string }> => {
    if (!force && cnkiSession !== undefined && Date.now() < cnkiSession.expiresAt) {
      return cnkiSession
    }
    const resp = await fetchFn('https://dict.cnki.net/fyzs-front-api/getToken', {
      method: 'GET',
      headers: { 'user-agent': BROWSER_USER_AGENT },
      signal: withTimeout(args.signal),
    })
    if (!resp.ok) throw await httpError('CNKI token', resp)
    const setCookies = typeof resp.headers.getSetCookie === 'function' ? resp.headers.getSetCookie() : []
    const cookie = setCookies.map((item) => item.split(';')[0] ?? '').filter(Boolean).join('; ')
    const json = await resp.json() as { data?: unknown, token?: unknown }
    const token = typeof json.data === 'string' && json.data !== '' ? json.data
      : typeof json.token === 'string' ? json.token : ''
    if (token === '') throw new Error('CNKI token empty')
    cnkiSession = { token, cookie, expiresAt: Date.now() + 4 * 60_000 }
    return cnkiSession
  }

  let session = await ensureToken(false)
  const chunks = splitCnkiChunks(args.text)
  const parts: { text: string, cjkBoundary: boolean }[] = []
  for (const chunk of chunks) {
    const words = cnkiEncryptWords(chunk.text)
    const sendOnce = async (sess: { token: string, cookie: string }): Promise<Response> =>
      fetchFn('https://dict.cnki.net/fyzs-front-api/translate/literaltranslation', {
        method: 'POST',
        headers: {
          'content-type': 'application/json;charset=UTF-8',
          'user-agent': BROWSER_USER_AGENT,
          Token: sess.token,
          ...(sess.cookie ? { Cookie: sess.cookie } : {}),
        },
        body: JSON.stringify({ words, translateType: null }),
        signal: withTimeout(args.signal),
      })
    let resp = await sendOnce(session)
    if (!resp.ok) throw await httpError('CNKI', resp)
    let body = await resp.json() as { code?: unknown, data?: { mResult?: unknown, isInputVerificationCode?: unknown } }
    if (body.code === 401) {
      session = await ensureToken(true)
      resp = await sendOnce(session)
      if (!resp.ok) throw await httpError('CNKI', resp)
      body = await resp.json() as { code?: unknown, data?: { mResult?: unknown, isInputVerificationCode?: unknown } }
    }
    if (body.data?.isInputVerificationCode === true || body.code === 1004) {
      throw new Error('CNKI requires human verification (rate-limited). Switch to Tencent TranSmart, Index-Translate, or Google Translate.')
    }
    const translated = typeof body.data?.mResult === 'string' ? body.data.mResult : ''
    if (translated.trim() === '') throw new Error('Unexpected CNKI translation response')
    parts.push({ text: translated, cjkBoundary: chunk.cjkBoundary })
  }
  let out = ''
  for (const part of parts) {
    out += part.text
    if (!part.cjkBoundary) out += ' '
  }
  return out.trimEnd()
}

// ---------- Commercial BYOK: DeepL ----------

export async function translateDeepL(args: ProviderCallArgs): Promise<string> {
  const fetchFn = args.fetchImpl ?? globalThis.fetch
  const key = (args.apiKey ?? '').trim()
  if (key === '') throw new Error('DeepL requires an API key in Agentero translation settings.')
  const url = optionalEndpoint(args.baseUrl, COMMERCIAL_MT_DEFAULT_BASE_URLS.deepl, '/v2/translate')
  const source = normalizeLang(args.sourceLang ?? 'auto', true)
  const target = normalizeLang(args.targetLang, false)
  const targetLang = target === 'zh-CN' ? 'ZH-HANS'
    : target === 'zh-TW' ? 'ZH-HANT'
      : target === 'en' ? 'EN-US'
        : langBase(target).toUpperCase()
  const form = new URLSearchParams()
  form.set('text', args.text)
  form.set('target_lang', targetLang)
  if (source !== 'auto') {
    form.set('source_lang', source === 'zh-CN' ? 'ZH' : source === 'en' ? 'EN' : langBase(source).toUpperCase())
  }
  const response = await fetchFn(url, {
    method: 'POST',
    headers: {
      authorization: `DeepL-Auth-Key ${key}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
    signal: withTimeout(args.signal),
  })
  if (!response.ok) throw await httpError('DeepL', response)
  const data = await response.json() as { translations?: { text?: unknown }[] }
  const text = data.translations?.[0]?.text
  if (typeof text === 'string' && text.trim() !== '') return text.trim()
  throw new Error('Unexpected DeepL translation response')
}

// ---------- Commercial BYOK & Built-in Presets: OpenAI-Compatible ----------

interface ModelSampling {
  omitTemperature: boolean
  reasoningEffort?: 'none' | 'low'
  enableThinkingFalse: boolean
  thinkingDisabled: boolean
}

export function samplingForOpenAiModel(model: string): ModelSampling {
  const full = model.trim().toLowerCase()
  const leaf = (full.split('/').at(-1) ?? full).trim()
  const glmForced = leaf.startsWith('glm-5.3')
  const minimaxFlash = leaf.startsWith('minimax-m3.1-flash')
  const kimiK3 = leaf === 'kimi-k3' || leaf.startsWith('kimi-k3.') || leaf.startsWith('kimi-k3-')
  if (glmForced || minimaxFlash || kimiK3) {
    return {
      omitTemperature: minimaxFlash || kimiK3,
      reasoningEffort: 'low',
      enableThinkingFalse: false,
      thinkingDisabled: false,
    }
  }
  if (leaf.startsWith('kimi-k2.7')) {
    return { omitTemperature: true, enableThinkingFalse: false, thinkingDisabled: false }
  }
  if (leaf.startsWith('kimi-k2.5') || leaf.startsWith('kimi-k2.6') || leaf === 'minimax-m3' || leaf.startsWith('minimax-m3-')) {
    return { omitTemperature: true, enableThinkingFalse: false, thinkingDisabled: true }
  }
  if (leaf.startsWith('o1') || leaf.startsWith('o3') || leaf.startsWith('o4')) {
    return { omitTemperature: true, reasoningEffort: 'low', enableThinkingFalse: false, thinkingDisabled: false }
  }
  if ((leaf.startsWith('gpt-5') || leaf.startsWith('gpt5')) && !leaf.includes('chat')) {
    return { omitTemperature: true, reasoningEffort: 'none', enableThinkingFalse: false, thinkingDisabled: false }
  }
  const qwen = full.includes('qwen3') || full.includes('qwen-3')
    || ['qwen-plus', 'qwen-plus-latest', 'qwen-flash', 'qwen-flash-latest'].includes(leaf)
  const qwenFixed = full.includes('thinking') || full.includes('instruct') || full.includes('omni')
    || leaf.startsWith('qwen3.8-2.4t') || ['qwen3.7-max-preview', 'qwen3.7-max-2026-05-17'].includes(leaf)
  if (qwen && !qwenFixed) {
    return { omitTemperature: false, enableThinkingFalse: true, thinkingDisabled: false }
  }
  const deepseekHybrid = full.includes('deepseek')
    && (full.includes('reasoner') || full.includes('-v3.1') || full.includes('-v3.2') || full.includes('-v4')
      || leaf === 'deepseek-flash' || leaf.startsWith('deepseek-flash-'))
  const glm = full.includes('glm-4.5') || full.includes('glm-4.6') || full.includes('glm-4.7') || full.includes('glm-5')
  if (deepseekHybrid || glm) {
    return { omitTemperature: false, enableThinkingFalse: false, thinkingDisabled: true }
  }
  return { omitTemperature: false, enableThinkingFalse: false, thinkingDisabled: false }
}

export function buildOpenAiChatBody(
  model: string,
  system: string,
  user: string,
  extraRequestBody?: string,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  }
  const rawExtra = extraRequestBody?.trim() ?? ''
  if (rawExtra !== '') {
    let parsed: unknown
    try {
      parsed = JSON.parse(rawExtra)
    } catch {
      throw new Error('Extra request parameters must be a valid JSON object')
    }
    const extra = recordOf(parsed)
    if (extra === undefined) {
      throw new Error('Extra request parameters must be a valid JSON object')
    }
    for (const reserved of ['model', 'messages', 'stream']) {
      if (reserved in extra) {
        throw new Error(`Extra request parameters cannot override ${reserved}`)
      }
    }
    return { ...body, ...extra }
  }
  const sampling = samplingForOpenAiModel(model)
  if (!sampling.omitTemperature) body.temperature = 0.2
  if (sampling.reasoningEffort !== undefined) body.reasoning_effort = sampling.reasoningEffort
  if (sampling.enableThinkingFalse) body.enable_thinking = false
  if (sampling.thinkingDisabled) body.thinking = { type: 'disabled' }
  return body
}

function isIncompleteFinishReason(reason: string): boolean {
  return reason === 'length' || reason === 'max_tokens' || reason === 'content_filter' || reason === 'filter'
}

export function extractChatCompletionText(label: string, payload: Record<string, unknown>): string {
  const choices = Array.isArray(payload.choices) ? payload.choices : []
  const first = recordOf(choices[0])
  if (first === undefined) throw new Error(`${label}: missing choices in response`)
  const finishReason = typeof first.finish_reason === 'string' ? first.finish_reason : undefined
  if (finishReason !== undefined && isIncompleteFinishReason(finishReason)) {
    throw Object.assign(
      new Error(`${label} translation incomplete (finish_reason=${finishReason})`),
      { code: 'TRANSLATION_INCOMPLETE' },
    )
  }
  const message = recordOf(first.message)
  const rawContent = message?.content
  let text = ''
  if (typeof rawContent === 'string') {
    text = rawContent
  } else if (Array.isArray(rawContent)) {
    text = rawContent
      .map((part) => {
        const rec = recordOf(part)
        return rec?.type === 'text' && typeof rec.text === 'string' ? rec.text : ''
      })
      .join('')
  }
  const cleaned = stripThinkBlock(text)
  if (cleaned === '') throw new Error(`${label} returned an empty translation`)
  return cleaned
}

export async function translateOpenAiCompatible(args: ProviderCallArgs): Promise<string> {
  const fetchFn = args.fetchImpl ?? globalThis.fetch
  const key = (args.apiKey ?? '').trim()
  if (key === '') {
    throw new Error('OpenAI-compatible translation requires an API key in Agentero settings.')
  }
  const model = (args.model ?? '').trim()
  if (model === '') {
    throw new Error('OpenAI-compatible translation requires a model name in Agentero settings.')
  }
  const target = normalizeLang(args.targetLang, false)
  const terms = effectiveGlossaryTerms(args.glossary ?? '', args.text, target)
  const glossaryBlock = glossaryPromptConstraint(terms)
  const messages = buildTranslateMessages({
    text: args.text,
    targetLangName: targetLangDisplayName(target),
    customPrompt: args.customPrompt,
    customSystem: args.customSystem,
    customUser: args.customUser,
    ...(glossaryBlock !== '' ? { glossary: glossaryBlock } : {}),
  })
  const url = optionalEndpoint(args.baseUrl, COMMERCIAL_MT_DEFAULT_BASE_URLS.openaiCompatible, '/chat/completions')
  const body = buildOpenAiChatBody(model, messages.system, messages.user, args.extraRequestBody)
  const response = await fetchFn(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: withTimeout(args.signal, 90_000),
  })
  if (!response.ok) throw await httpError('OpenAI-compatible', response)
  const data = await response.json() as Record<string, unknown>
  return extractChatCompletionText('OpenAI-compatible', data)
}

// ---------- Dispatchers & Keyless Free-MT Race ----------

export async function translateWithFreeProvider(
  provider: FreeTranslateProviderId,
  args: ProviderCallArgs,
): Promise<string> {
  switch (provider) {
    case 'tencenttransmart': return translateTencentTransmart(args)
    case 'indextranslate': return translateIndexTranslate(args, 'indextranslate')
    case 'indextranslate2b': return translateIndexTranslate(args, 'indextranslate2b')
    case 'huoshanweb': return translateHuoshanWeb(args)
    case 'google': return translateGoogleFree(args)
    case 'bing': return translateBingFree(args)
    case 'cnki': return translateCnki(args)
  }
}

export async function translateWithCommercialProvider(
  provider: CommercialTranslateProviderId,
  args: ProviderCallArgs,
): Promise<string> {
  switch (provider) {
    case 'deepl': return translateDeepL(args)
    case 'openaiCompatible': return translateOpenAiCompatible(args)
  }
}

/**
 * Race reliable keyless free-MT providers in parallel (`huoshanweb`, `indextranslate`, `tencenttransmart`, `google`)
 * and cancel losing requests once the first non-empty translation finishes.
 */
export async function translateFreeMtRace(
  args: ProviderCallArgs,
): Promise<{ text: string, provider: FreeTranslateProviderId }> {
  const candidates: readonly FreeTranslateProviderId[] = ['huoshanweb', 'indextranslate', 'tencenttransmart', 'google']
  const raceAbort = new AbortController()
  const signal = AbortSignal.any([args.signal, raceAbort.signal])
  try {
    return await Promise.any(candidates.map(async (id) => {
      const text = (await translateWithFreeProvider(id, { ...args, signal })).trim()
      if (text === '') throw new Error(`${id} returned empty translation`)
      return { text, provider: id }
    }))
  } catch (error) {
    args.signal.throwIfAborted()
    const reasons = error instanceof AggregateError
      ? error.errors.map((e) => (e instanceof Error ? e.message : String(e))).join('; ')
      : error instanceof Error ? error.message : String(error)
    throw new Error(`Free MT translation failed: ${reasons}`)
  } finally {
    raceAbort.abort()
  }
}
