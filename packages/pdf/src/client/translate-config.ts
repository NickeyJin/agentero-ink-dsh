/**
 * Client view of the host's translation settings
 * (`GET|PUT /agentero/api/translate/config`) and translated PDF sidecars
 * (`GET /agentero/api/pdf/variants`). Parsing is defensive: an older host that
 * lacks these routes yields the Harness default and no variants.
 */

export interface TranslateEngine {
  id: string
  kind: string
  label: string
  configured: boolean
  model?: string
}

export interface TranslateConfig {
  provider: string
  model: string
  targetLang: string
  presetId: string | null
  label: string
  engines: TranslateEngine[]
}

export interface PdfVariant {
  id: string
  kind: 'translated' | 'bilingual'
  lang?: string
  path: string
  filename: string
}

export interface TranslateConfigPatch {
  provider?: string
  targetLang?: string
  presetId?: string
  model?: string
}

export const DEFAULT_TARGET_LANG = 'zh-CN'

export const FALLBACK_TRANSLATE_CONFIG: TranslateConfig = {
  provider: 'harness',
  model: '',
  targetLang: DEFAULT_TARGET_LANG,
  presetId: null,
  label: 'Harness',
  engines: [],
}

/** Target languages offered in the PDF toolbar; the host accepts any BCP 47 tag. */
export const TARGET_LANGS: readonly { code: string, label: string }[] = [
  { code: 'zh-CN', label: '简体中文' },
  { code: 'zh-TW', label: '繁體中文' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'es', label: 'Español' },
  { code: 'ru', label: 'Русский' },
]

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function engineOf(value: unknown): TranslateEngine | undefined {
  const raw = record(value)
  const id = text(raw?.id)
  if (raw === undefined || id === '') return undefined
  const model = text(raw.model)
  return {
    id,
    kind: text(raw.kind) || 'free-mt',
    label: text(raw.label) || id,
    configured: raw.configured !== false,
    ...(model === '' ? {} : { model }),
  }
}

export function parseTranslateConfig(body: unknown): TranslateConfig {
  const raw = record(record(body)?.data) ?? record(body)
  if (raw === undefined) return FALLBACK_TRANSLATE_CONFIG
  const provider = text(raw.provider) || FALLBACK_TRANSLATE_CONFIG.provider
  const engines = Array.isArray(raw.engines)
    ? raw.engines.map(engineOf).filter((engine): engine is TranslateEngine => engine !== undefined)
    : []
  const presetId = text(raw.presetId)
  return {
    provider,
    model: text(raw.model),
    targetLang: text(raw.targetLang) || text(raw.target) || DEFAULT_TARGET_LANG,
    presetId: presetId === '' ? null : presetId,
    label: text(raw.label) || engines.find(engine => engine.id === provider)?.label || provider,
    engines,
  }
}

export function parsePdfVariants(body: unknown): PdfVariant[] {
  const raw = record(record(body)?.data) ?? record(body)
  const list = Array.isArray(raw?.variants) ? raw.variants : []
  return list.flatMap((value: unknown) => {
    const item = record(value)
    const id = text(item?.id)
    const path = text(item?.path)
    if (item === undefined || id === '' || path === '') return []
    const lang = text(item.lang)
    return [{
      id,
      kind: item.kind === 'bilingual' ? 'bilingual' as const : 'translated' as const,
      path,
      filename: text(item.filename) || path.slice(path.lastIndexOf('/') + 1),
      ...(lang === '' ? {} : { lang }),
    }]
  })
}

/**
 * Identity of one translation run: a changed target language or engine must
 * never repaint cached text from another engine.
 */
export function translationIdentity(paperKey: string, config: Pick<TranslateConfig, 'provider' | 'model' | 'targetLang' | 'presetId'>): string {
  return [paperKey, config.targetLang, config.provider, config.presetId ?? '', config.model].join('\u0000')
}

export function targetLangLabel(code: string): string {
  return TARGET_LANGS.find(lang => lang.code === code)?.label ?? code
}
