/** Browser-side translation preset metadata and template checks for Agentero Settings. */

export type ClientTranslatePresetId = 'minicpm5-2b' | 'tencent-hy-mt3-1.8b' | 'openai'

export interface ClientTranslatePreset {
  id: ClientTranslatePresetId
  label: string
  badge?: string
  baseUrl: string
  model: string
  docsUrl: string
  matchHosts: readonly string[]
}

export const CLIENT_OPENAI_PRESETS: readonly ClientTranslatePreset[] = [
  {
    id: 'minicpm5-2b',
    label: 'MiniCPM5-2B',
    badge: 'ModelBest',
    baseUrl: 'https://api.modelbest.cn/v1',
    model: 'MiniCPM5-2B',
    docsUrl: 'https://platform.modelbest.cn',
    matchHosts: ['api.modelbest.cn', 'api.modelbest.ai'],
  },
  {
    id: 'tencent-hy-mt3-1.8b',
    label: 'Tencent HY-MT3-1.8B',
    badge: 'hy-mt3-lite',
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
  {
    id: 'openai',
    label: 'OpenAI / Custom',
    baseUrl: 'https://api.openai.com/v1',
    model: '',
    docsUrl: 'https://platform.openai.com/api-keys',
    matchHosts: ['api.openai.com'],
  },
]

export const TARGET_LANG_CHOICES: readonly { value: string, labelEn: string, labelZh: string }[] = [
  { value: 'zh-CN', labelEn: 'Simplified Chinese (zh-CN)', labelZh: '简体中文 (zh-CN)' },
  { value: 'zh-TW', labelEn: 'Traditional Chinese (zh-TW)', labelZh: '繁體中文 (zh-TW)' },
  { value: 'en', labelEn: 'English (en)', labelZh: '英语 (en)' },
  { value: 'ja', labelEn: 'Japanese (ja)', labelZh: '日语 (ja)' },
  { value: 'ko', labelEn: 'Korean (ko)', labelZh: '韩语 (ko)' },
  { value: 'de', labelEn: 'German (de)', labelZh: '德语 (de)' },
  { value: 'fr', labelEn: 'French (fr)', labelZh: '法语 (fr)' },
]

export function matchClientOpenAiPreset(baseUrl: string): ClientTranslatePreset | null {
  const normalized = baseUrl.trim().replace(/\/+$/, '').toLowerCase()
  if (normalized === '') return CLIENT_OPENAI_PRESETS.find((p) => p.id === 'openai') ?? null
  const exact = CLIENT_OPENAI_PRESETS.find((p) => p.baseUrl.toLowerCase() === normalized)
  if (exact !== undefined) return exact
  try {
    const host = new URL(normalized).hostname.toLowerCase()
    return CLIENT_OPENAI_PRESETS.find((p) => p.matchHosts.includes(host)) ?? null
  } catch {
    return null
  }
}

export function applyClientOpenAiPreset(
  preset: ClientTranslatePreset,
  currentModel: string,
): { baseUrl: string, model?: string } {
  if (preset.model !== '') {
    return { baseUrl: preset.baseUrl, model: preset.model }
  }
  const trimmed = currentModel.trim()
  const isPresetModel = CLIENT_OPENAI_PRESETS.some((p) => p.model !== '' && p.model === trimmed)
  return isPresetModel ? { baseUrl: preset.baseUrl, model: '' } : { baseUrl: preset.baseUrl }
}

const PLACEHOLDER_RE = /\{\{\s*([^{}]+?)\s*\}\}/g

export function findUnknownPlaceholders(template: string): string[] {
  const seen = new Set<string>()
  for (const m of template.matchAll(PLACEHOLDER_RE)) {
    const name = (m[1] ?? '').trim()
    if (name !== '' && name !== 'targetLang' && name !== 'sourceLang' && name !== 'text') {
      seen.add(name)
    }
  }
  return [...seen]
}

export function hasTextPlaceholder(template: string): boolean {
  return /\{\{\s*text\s*\}\}/.test(template)
}
