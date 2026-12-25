// Ported from motif (Copyright (c) 2026 poco-ai, MIT). See MOTIF-LICENSE.txt.

export type FreeTranslateProviderId =
  | 'tencenttransmart'
  | 'indextranslate'
  | 'indextranslate2b'
  | 'huoshanweb'
  | 'google'
  | 'bing'
  | 'cnki'

export type CommercialTranslateProviderId = 'openaiCompatible' | 'deepl'

export type HostTranslateEngineId =
  | 'auto'
  | 'harness'
  | 'desktop'
  | FreeTranslateProviderId
  | CommercialTranslateProviderId

export type OpenAiCompatibleTranslatePresetId =
  | 'openai'
  | 'minicpm5-2b'
  | 'tencent-hy-mt3-1.8b'

export interface OpenAiCompatibleTranslatePreset {
  id: OpenAiCompatibleTranslatePresetId
  nameKey: 'openai' | 'minicpm52b' | 'tencentHyMt3Lite'
  label: string
  baseUrl: string
  /** Default model id applied on pick; empty keeps a custom model or clears another preset's model. */
  model: string
  /** Console / key-creation URL opened by "Get an API Key". */
  docsUrl: string
  /** Hostnames recognized as this preset (including regional / legacy aliases). */
  matchHosts: readonly string[]
}

export const COMMERCIAL_MT_DEFAULT_BASE_URLS: Record<CommercialTranslateProviderId, string> = {
  deepl: 'https://api-free.deepl.com',
  openaiCompatible: 'https://api.openai.com/v1',
}

export const COMMERCIAL_MT_DOCS_URLS: Record<CommercialTranslateProviderId, string> = {
  deepl: 'https://www.deepl.com/pro-api',
  openaiCompatible: 'https://platform.openai.com/api-keys',
}

export const FREE_MT_PROVIDER_IDS: readonly FreeTranslateProviderId[] = [
  'tencenttransmart',
  'indextranslate',
  'indextranslate2b',
  'huoshanweb',
  'google',
  'bing',
  'cnki',
]

export const OPENAI_COMPATIBLE_TRANSLATE_PRESETS: readonly OpenAiCompatibleTranslatePreset[] = [
  {
    id: 'openai',
    nameKey: 'openai',
    label: 'OpenAI',
    baseUrl: COMMERCIAL_MT_DEFAULT_BASE_URLS.openaiCompatible,
    model: '',
    docsUrl: COMMERCIAL_MT_DOCS_URLS.openaiCompatible,
    matchHosts: ['api.openai.com'],
  },
  {
    id: 'minicpm5-2b',
    nameKey: 'minicpm52b',
    label: 'MiniCPM5-2B',
    baseUrl: 'https://api.modelbest.cn/v1',
    model: 'MiniCPM5-2B',
    docsUrl: 'https://platform.modelbest.cn',
    matchHosts: ['api.modelbest.cn', 'api.modelbest.ai'],
  },
  {
    id: 'tencent-hy-mt3-1.8b',
    nameKey: 'tencentHyMt3Lite',
    label: 'Tencent HY-MT3-1.8B',
    baseUrl: 'https://tokenhub.tencentcloudmaas.com/v1',
    model: 'hy-mt3-lite',
    docsUrl: 'https://console.cloud.tencent.com/tokenhub',
    matchHosts: [
      'tokenhub.tencentcloudmaas.com',
      'tokenhub-intl.tencentcloudmaas.com',
      'tokenhub-us.tencentcloudmaas.com',
      'tokenhub.tencentcloudmaas.tech',
      'tokenhub-intl.tencentcloudmaas.tech',
      'tokenhub-us.tencentcloudmaas.tech',
      'tokenhub.tencentmaas.com',
    ],
  },
]

function normalizeBaseUrl(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/\/+$/, '').toLowerCase()
}

function hostnameOf(raw: string): string | null {
  try {
    return new URL(raw).hostname.toLowerCase()
  } catch {
    return null
  }
}

/**
 * Match a Base URL to a built-in OpenAI-compatible preset.
 * Empty Base URL maps to the default OpenAI preset; unknown URLs return null.
 */
export function matchOpenAiCompatibleTranslatePreset(
  baseUrl: string | undefined,
): OpenAiCompatibleTranslatePreset | null {
  const normalized = normalizeBaseUrl(baseUrl)
  if (normalized === '') {
    return OPENAI_COMPATIBLE_TRANSLATE_PRESETS[0] ?? null
  }
  const exact = OPENAI_COMPATIBLE_TRANSLATE_PRESETS.find(
    (preset) => normalizeBaseUrl(preset.baseUrl) === normalized,
  )
  if (exact !== undefined) return exact
  const host = hostnameOf(normalized)
  if (host === null) return null
  return OPENAI_COMPATIBLE_TRANSLATE_PRESETS.find((preset) => preset.matchHosts.includes(host)) ?? null
}

export function findOpenAiCompatibleTranslatePreset(
  id: string | undefined,
): OpenAiCompatibleTranslatePreset | null {
  if (id === undefined) return null
  const normalized = id.trim().toLowerCase()
  return OPENAI_COMPATIBLE_TRANSLATE_PRESETS.find((preset) => preset.id === normalized) ?? null
}

export function resolveCommercialMtDocsUrl(
  id: CommercialTranslateProviderId,
  baseUrl?: string,
): string {
  if (id !== 'openaiCompatible') {
    return COMMERCIAL_MT_DOCS_URLS[id]
  }
  return matchOpenAiCompatibleTranslatePreset(baseUrl)?.docsUrl ?? COMMERCIAL_MT_DOCS_URLS.openaiCompatible
}

/**
 * Compute the config draft patch when picking an OpenAI-compatible preset.
 * Presets with a fixed model populate it; switching back to a generic preset
 * clears another preset's prefilled model while preserving custom model ids.
 */
export function applyOpenAiCompatibleTranslatePreset(
  preset: OpenAiCompatibleTranslatePreset,
  currentModel: string,
): { baseUrl: string, model?: string } {
  if (preset.model !== '') {
    return { baseUrl: preset.baseUrl, model: preset.model }
  }
  const trimmedCurrent = currentModel.trim()
  const isOtherPresetModel = OPENAI_COMPATIBLE_TRANSLATE_PRESETS.some(
    (item) => item.model !== '' && item.model === trimmedCurrent,
  )
  return isOtherPresetModel
    ? { baseUrl: preset.baseUrl, model: '' }
    : { baseUrl: preset.baseUrl }
}

export function isFreeMtProviderId(value: string): value is FreeTranslateProviderId {
  return (FREE_MT_PROVIDER_IDS as readonly string[]).includes(value)
}
