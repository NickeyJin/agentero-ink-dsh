/** Multi-engine PDF & selection translation: Harness LLM, Free MT, OpenAI-compatible presets, DeepL, and Desktop settings. */

import { createTranslationCache, type PersistentTranslationCache } from './translation/cache.js'
import { effectiveGlossaryTerms, glossaryPromptConstraint } from './translation/glossary.js'
import { translateDocumentText } from './translation/pipeline.js'
import {
  findOpenAiCompatibleTranslatePreset,
  FREE_MT_PROVIDER_IDS,
  isFreeMtProviderId,
  matchOpenAiCompatibleTranslatePreset,
  OPENAI_COMPATIBLE_TRANSLATE_PRESETS,
  type FreeTranslateProviderId,
  type OpenAiCompatibleTranslatePresetId,
} from './translation/presets.js'
import { buildTranslateMessages } from './translation/prompt.js'
import {
  readDesktopTranslateSettings,
  targetLangDisplayName,
  translateFreeMtRace,
  translateWithCommercialProvider,
  translateWithFreeProvider,
  type FetchLike,
} from './translation/providers.js'
import { retryTranslation } from './translation/retry.js'

export interface TranslationSettings {
  readonly routingSessionId?: string
  readonly vault?: string
  readonly agenteroSettings?: string
  /**
   * Selected translation engine:
   * - `undefined` or `'harness'`: strictly use Harness LLM (backward-compatible default for `createTranslator`)
   * - `'auto'`: prefer Harness LLM when configured, else Desktop settings if commercial/free configured, else Free MT race
   * - Free MT id (`'tencenttransmart'` | `'indextranslate'` | `'indextranslate2b'` | `'huoshanweb'` | `'google'` | `'bing'` | `'cnki'`)
   * - Commercial id (`'openaiCompatible'` | `'deepl'`)
   * - Preset id shorthand (`'minicpm5-2b'` | `'tencent-hy-mt3-1.8b'` | `'openai'`)
   * - `'desktop'`: follow Agentero Desktop `settings.json`
   */
  readonly translationEngine?: string
  readonly translationTargetLang?: string
  readonly translationProvider: string
  readonly translationModel: string
  readonly translationApiKey?: string
  readonly translationBaseUrl?: string
  readonly translationOpenaiModel?: string
  readonly translationExtraBody?: string
  readonly translationSystemPrompt?: string
  readonly translationUserPrompt?: string
  readonly translationGlossary?: string
}

interface CallControls {
  temperature?: number
  maxTokens?: number
  reasoningEffort?: string
}

interface CallConfig extends CallControls {
  sessionId?: string
  provider: string
  model: string
}

/** Minimal public dsh-llm seam, like the host's other injected service faces. */
export interface TranslationLlm {
  prepareCall(
    config: CallConfig,
    signal: AbortSignal,
    configure: (controls: CallControls, model: {
      reasoning?: { efforts: readonly { id: string }[] }
    }) => CallControls,
  ): Promise<{
    config: CallConfig
    stream(options: CallConfig & {
      system: string
      messages: { role: 'user', content: { type: 'text', text: string }[] }[]
      signal: AbortSignal
    }): AsyncIterable<{
      type: string
      index?: number
      block?: { type: string, text?: string }
      reason?: { kind: string, failure?: { message: string, status?: number, statusCode?: number, code?: string } }
    }>
  }>
}

export interface DefaultTranslationModel {
  currentSelection(): { provider: string, model: string }
}

export type TranslateText = (text: string, target: string, signal: AbortSignal) => Promise<string>

export interface TranslateRunOptions {
  target?: string
  provider?: string
  model?: string
  noCache?: boolean
}

export interface TranslateRunResult {
  text: string
  sourceLang: 'auto'
  targetLang: string
  provider: string
  model: string
  cached: boolean
}

export type RichTranslateText = (
  text: string,
  options: TranslateRunOptions,
  signal: AbortSignal,
) => Promise<TranslateRunResult>

export interface TranslateEngineOption {
  id: string
  kind: 'harness' | 'free-mt' | 'commercial-mt' | 'preset' | 'desktop'
  label: string
  configured: boolean
  model?: string
}

export interface TranslateConfigSummary {
  provider: string
  engine: string
  model: string
  targetLang: string
  presetId: OpenAiCompatibleTranslatePresetId | null
  label: string
  engines: TranslateEngineOption[]
}

export function translationTarget(value: unknown, fallback = 'zh-CN'): string {
  const target = typeof value === 'string' ? value.trim() : ''
  if (/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/.test(target)) return target
  const fb = fallback.trim()
  return /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/.test(fb) ? fb : 'zh-CN'
}

/** The prompt rules and customization semantics are shared with motif. */
export function translationMessages(
  text: string,
  target: string,
  settings: TranslationSettings,
): { system: string, user: string } {
  const normalizedTarget = translationTarget(target, settings.translationTargetLang)
  const language = targetLangDisplayName(normalizedTarget)
  const glossaryTerms = effectiveGlossaryTerms(settings.translationGlossary ?? '', text, normalizedTarget)
  const glossary = glossaryPromptConstraint(glossaryTerms)
  return buildTranslateMessages({
    text,
    targetLangName: language,
    customSystem: settings.translationSystemPrompt,
    customUser: settings.translationUserPrompt,
    ...(glossary !== '' ? { glossary } : {}),
  })
}

const FREE_ENGINE_LABELS: Record<FreeTranslateProviderId, string> = {
  tencenttransmart: 'Tencent TranSmart',
  indextranslate: 'Index-Translate 35B',
  indextranslate2b: 'Index-Translate 2B',
  huoshanweb: 'Volcengine Translate',
  google: 'Google Translate',
  bing: 'Bing Translate',
  cnki: 'CNKI Academic',
}

function resolveHarnessRoute(
  settings: TranslationSettings,
  getLlm: () => TranslationLlm | undefined,
  getDefault: () => DefaultTranslationModel | undefined,
): { available: boolean, llm?: TranslationLlm, provider: string, model: string, pairInvalid: boolean } {
  const provider = settings.translationProvider.trim()
  const model = settings.translationModel.trim()
  const pairInvalid = (provider === '') !== (model === '')
  if (pairInvalid) {
    return { available: false, provider, model, pairInvalid: true }
  }
  const route = provider === '' ? getDefault()?.currentSelection() : { provider, model }
  const llm = getLlm()
  if (llm === undefined || route === undefined || route.provider.trim() === '' || route.model.trim() === '') {
    return {
      available: false,
      provider: route?.provider ?? '',
      model: route?.model ?? '',
      pairInvalid: false,
    }
  }
  return { available: true, llm, provider: route.provider.trim(), model: route.model.trim(), pairInvalid: false }
}

async function callHarnessChunk(
  llm: TranslationLlm,
  route: { provider: string, model: string },
  source: string,
  target: string,
  settings: TranslationSettings,
  operationSignal: AbortSignal,
): Promise<string> {
  return retryTranslation(async () => {
    const signal = AbortSignal.any([operationSignal, AbortSignal.timeout(90_000)])
    signal.throwIfAborted()
    const call = await llm.prepareCall(
      { provider: route.provider, model: route.model, temperature: 0.2, maxTokens: 8192 },
      signal,
      (controls, info) => {
        const effort = info.reasoning?.efforts[0]?.id
        return { ...controls, ...(effort === undefined ? {} : { reasoningEffort: effort }) }
      },
    )
    signal.throwIfAborted()
    const messages = translationMessages(source, target, settings)
    const blocks = new Map<number, string>()
    let complete = false
    for await (const chunk of call.stream({
      ...call.config,
      ...(settings.routingSessionId ? { sessionId: settings.routingSessionId } : {}),
      system: messages.system,
      messages: [{ role: 'user', content: [{ type: 'text', text: messages.user }] }],
      signal,
    })) {
      signal.throwIfAborted()
      if (chunk.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string' && typeof chunk.index === 'number') {
        blocks.set(chunk.index, chunk.block.text)
      }
      if (chunk.type === 'finish') {
        if (chunk.reason?.kind !== 'stop') {
          const error = new Error(chunk.reason?.failure?.message ?? `Translation incomplete (${chunk.reason?.kind ?? 'unknown'}). Try a smaller selection.`)
          Object.assign(error, chunk.reason?.failure)
          if (chunk.reason?.kind === 'max-tokens') Object.assign(error, { code: 'TRANSLATION_INCOMPLETE' })
          throw error
        }
        complete = true
      }
    }
    signal.throwIfAborted()
    if (!complete) throw new Error('Translation stream ended before completion. Please retry.')
    const result = [...blocks].sort(([a], [b]) => a - b).map(([, value]) => value).join('\n').trim()
    if (result === '') throw new Error('The model returned no translation. Please retry or select another model.')
    return result
  }, operationSignal)
}

interface ResolvedBackend {
  providerId: string
  modelId: string
  baseUrl: string
  label: string
  presetId: OpenAiCompatibleTranslatePresetId | null
  systemPrompt: string
  userPrompt: string
  runChunk: (source: string, target: string, operationSignal: AbortSignal) => Promise<string>
}

async function resolveBackend(
  settings: TranslationSettings,
  overrideProvider: string | undefined,
  overrideModel: string | undefined,
  getLlm: () => TranslationLlm | undefined,
  getDefault: () => DefaultTranslationModel | undefined,
  fetchImpl?: FetchLike,
): Promise<ResolvedBackend> {
  const rawEngine = (overrideProvider?.trim() || settings.translationEngine?.trim() || 'harness')
  const lower = rawEngine.toLowerCase()
  const desktop = await readDesktopTranslateSettings(settings.agenteroSettings ?? '')
  const systemPrompt = settings.translationSystemPrompt?.trim() || desktop.customSystem || desktop.customPrompt
  const userPrompt = settings.translationUserPrompt?.trim() || desktop.customUser

  const buildHarnessBackend = (strict: boolean): ResolvedBackend | null => {
    const harness = resolveHarnessRoute(settings, getLlm, getDefault)
    if (harness.pairInvalid) {
      if (strict) throw new Error('Configure translationProvider and translationModel together in agentero-ink-host.')
      return null
    }
    if (!harness.available || harness.llm === undefined) {
      if (!strict) return null
      if (getLlm() === undefined && (harness.provider !== '' || getDefault()?.currentSelection() !== undefined)) {
        const sel = settings.translationProvider.trim() === '' ? getDefault()?.currentSelection() : { provider: harness.provider, model: harness.model }
        if (sel === undefined || sel.provider === '' || sel.model === '') {
          throw new Error('Select a default model in Harness, or configure translationProvider and translationModel in agentero-ink-host.')
        }
        throw new Error('Harness LLM service is unavailable. Enable a model provider for PDF translation.')
      }
      throw new Error('Select a default model in Harness, or configure translationProvider and translationModel in agentero-ink-host.')
    }
    const llm = harness.llm
    const route = {
      provider: harness.provider,
      model: overrideModel?.trim() || harness.model,
    }
    return {
      providerId: `harness:${route.provider}`,
      modelId: route.model,
      baseUrl: '',
      label: `Harness (${route.model})`,
      presetId: null,
      systemPrompt: settings.translationSystemPrompt ?? '',
      userPrompt: settings.translationUserPrompt ?? '',
      runChunk: (source, target, opSignal) => callHarnessChunk(llm, route, source, target, settings, opSignal),
    }
  }

  const buildFreeBackend = (freeId: FreeTranslateProviderId): ResolvedBackend => ({
    providerId: freeId,
    modelId: freeId === 'indextranslate' ? 'Index-Translate-35B-A3B' : freeId === 'indextranslate2b' ? 'Index-Translate-2B' : '',
    baseUrl: '',
    label: FREE_ENGINE_LABELS[freeId],
    presetId: null,
    systemPrompt: '',
    userPrompt: '',
    runChunk: (source, target, opSignal) => retryTranslation(
      () => translateWithFreeProvider(freeId, {
        text: source,
        targetLang: target,
        glossary: settings.translationGlossary,
        signal: opSignal,
        fetchImpl,
      }),
      opSignal,
    ),
  })

  const buildFreeRaceBackend = (): ResolvedBackend => ({
    providerId: 'free-auto',
    modelId: '',
    baseUrl: '',
    label: 'Free MT (Auto)',
    presetId: null,
    systemPrompt: '',
    userPrompt: '',
    runChunk: async (source, target, opSignal) => {
      const res = await translateFreeMtRace({
        text: source,
        targetLang: target,
        glossary: settings.translationGlossary,
        signal: opSignal,
        fetchImpl,
      })
      return res.text
    },
  })

  const buildOpenAiBackend = (opts: {
    apiKey: string
    baseUrl: string
    model: string
    extraRequestBody: string
    sysPrompt: string
    usrPrompt: string
  }): ResolvedBackend => {
    const preset = matchOpenAiCompatibleTranslatePreset(opts.baseUrl)
    const effectiveModel = overrideModel?.trim() || opts.model.trim() || preset?.model || ''
    const effectiveBaseUrl = opts.baseUrl.trim() || preset?.baseUrl || 'https://api.openai.com/v1'
    const label = preset !== null && preset.id !== 'openai'
      ? preset.label
      : effectiveModel !== '' ? `OpenAI (${effectiveModel})` : 'OpenAI-Compatible'
    return {
      providerId: 'openaiCompatible',
      modelId: effectiveModel,
      baseUrl: effectiveBaseUrl,
      label,
      presetId: preset?.id ?? null,
      systemPrompt: opts.sysPrompt,
      userPrompt: opts.usrPrompt,
      runChunk: (source, target, opSignal) => retryTranslation(
        () => translateOpenAiCompatibleCompat({
          text: source,
          targetLang: target,
          apiKey: opts.apiKey,
          baseUrl: effectiveBaseUrl,
          model: effectiveModel,
          extraRequestBody: opts.extraRequestBody,
          customSystem: opts.sysPrompt,
          customUser: opts.usrPrompt,
          glossary: settings.translationGlossary,
          signal: opSignal,
          fetchImpl,
        }),
        opSignal,
      ),
    }
  }

  const buildDeepLBackend = (apiKey: string, baseUrl: string): ResolvedBackend => ({
    providerId: 'deepl',
    modelId: '',
    baseUrl: baseUrl.trim() || 'https://api-free.deepl.com',
    label: 'DeepL',
    presetId: null,
    systemPrompt: '',
    userPrompt: '',
    runChunk: (source, target, opSignal) => retryTranslation(
      () => translateWithCommercialProvider('deepl', {
        text: source,
        targetLang: target,
        apiKey,
        baseUrl,
        signal: opSignal,
        fetchImpl,
      }),
      opSignal,
    ),
  })

  if (lower === 'harness') {
    return buildHarnessBackend(true)!
  }

  if (isFreeMtProviderId(lower)) {
    return buildFreeBackend(lower)
  }

  if (lower === 'free' || lower === 'free-auto') {
    return buildFreeRaceBackend()
  }

  const presetMatch = findOpenAiCompatibleTranslatePreset(lower)
  if (presetMatch !== null || lower === 'openaicompatible' || lower === 'openai-compatible') {
    const baseUrl = presetMatch !== null
      ? presetMatch.baseUrl
      : (settings.translationBaseUrl?.trim() || desktop.openaiCompatible.baseUrl || 'https://api.openai.com/v1')
    const model = overrideModel?.trim()
      || (presetMatch !== null && presetMatch.model !== '' ? presetMatch.model : '')
      || settings.translationOpenaiModel?.trim()
      || desktop.openaiCompatible.model
    const apiKey = settings.translationApiKey?.trim() || desktop.openaiCompatible.apiKey
    const extraRequestBody = settings.translationExtraBody?.trim() || desktop.openaiCompatible.extraRequestBody
    return buildOpenAiBackend({
      apiKey,
      baseUrl,
      model,
      extraRequestBody,
      sysPrompt: systemPrompt,
      usrPrompt: userPrompt,
    })
  }

  if (lower === 'deepl') {
    const apiKey = settings.translationApiKey?.trim() || desktop.deepl.apiKey
    const baseUrl = settings.translationBaseUrl?.trim() || desktop.deepl.baseUrl
    return buildDeepLBackend(apiKey, baseUrl)
  }

  if (lower === 'desktop') {
    const dp = desktop.provider.toLowerCase()
    if (dp === 'openaicompatible' && desktop.openaiCompatible.apiKey !== '' && desktop.openaiCompatible.model !== '') {
      return buildOpenAiBackend({
        apiKey: desktop.openaiCompatible.apiKey,
        baseUrl: desktop.openaiCompatible.baseUrl,
        model: desktop.openaiCompatible.model,
        extraRequestBody: desktop.openaiCompatible.extraRequestBody,
        sysPrompt: desktop.customSystem || desktop.customPrompt,
        usrPrompt: desktop.customUser,
      })
    }
    if (dp === 'deepl' && desktop.deepl.apiKey !== '') {
      return buildDeepLBackend(desktop.deepl.apiKey, desktop.deepl.baseUrl)
    }
    if (isFreeMtProviderId(dp)) {
      return buildFreeBackend(dp)
    }
    if (dp === 'agent') {
      const harness = buildHarnessBackend(false)
      if (harness !== null) return harness
    }
    return buildFreeRaceBackend()
  }

  if (lower === 'auto') {
    const harness = buildHarnessBackend(false)
    if (harness !== null) return harness
    if ((settings.translationApiKey?.trim() ?? '') !== '' && (settings.translationOpenaiModel?.trim() ?? '') !== '') {
      return buildOpenAiBackend({
        apiKey: settings.translationApiKey?.trim() ?? '',
        baseUrl: settings.translationBaseUrl?.trim() ?? '',
        model: settings.translationOpenaiModel?.trim() ?? '',
        extraRequestBody: settings.translationExtraBody?.trim() ?? '',
        sysPrompt: systemPrompt,
        usrPrompt: userPrompt,
      })
    }
    if (desktop.found) {
      const dp = desktop.provider.toLowerCase()
      if (dp === 'openaicompatible' && desktop.openaiCompatible.apiKey !== '' && desktop.openaiCompatible.model !== '') {
        return buildOpenAiBackend({
          apiKey: desktop.openaiCompatible.apiKey,
          baseUrl: desktop.openaiCompatible.baseUrl,
          model: desktop.openaiCompatible.model,
          extraRequestBody: desktop.openaiCompatible.extraRequestBody,
          sysPrompt: systemPrompt,
          usrPrompt: userPrompt,
        })
      }
      if (dp === 'deepl' && desktop.deepl.apiKey !== '') {
        return buildDeepLBackend(desktop.deepl.apiKey, desktop.deepl.baseUrl)
      }
    }
    return buildFreeRaceBackend()
  }

  throw new Error(`Unknown translation provider: ${rawEngine}`)
}

function translateOpenAiCompatibleCompat(args: Parameters<typeof translateWithCommercialProvider>[1]): Promise<string> {
  return translateWithCommercialProvider('openaiCompatible', args)
}

export async function describeTranslateConfig(
  settings: TranslationSettings,
  getLlm: () => TranslationLlm | undefined,
  getDefault: () => DefaultTranslationModel | undefined,
): Promise<TranslateConfigSummary> {
  const desktop = await readDesktopTranslateSettings(settings.agenteroSettings ?? '')
  const harness = resolveHarnessRoute(settings, getLlm, getDefault)
  const rawEngine = settings.translationEngine?.trim() || 'auto'
  const targetLang = translationTarget(
    settings.translationTargetLang?.trim() || (desktop.found ? desktop.targetLang : 'zh-CN'),
  )
  const oaiApiKey = settings.translationApiKey?.trim() || desktop.openaiCompatible.apiKey
  const oaiBaseUrl = settings.translationBaseUrl?.trim() || desktop.openaiCompatible.baseUrl
  const oaiModel = settings.translationOpenaiModel?.trim() || desktop.openaiCompatible.model
  const matchedPreset = matchOpenAiCompatibleTranslatePreset(oaiBaseUrl)
  const deeplConfigured = (settings.translationApiKey?.trim() || desktop.deepl.apiKey) !== ''
  const oaiConfigured = oaiApiKey !== '' && oaiModel !== ''

  const engines: TranslateEngineOption[] = [
    {
      id: 'auto',
      kind: 'harness',
      label: harness.available ? `Auto (Harness: ${harness.model})` : 'Auto (Built-in Free MT)',
      configured: true,
      ...(harness.available ? { model: harness.model } : {}),
    },
    {
      id: 'harness',
      kind: 'harness',
      label: harness.available ? `Harness (${harness.model})` : 'Harness Default Model',
      configured: harness.available,
      ...(harness.model !== '' ? { model: harness.model } : {}),
    },
    ...FREE_MT_PROVIDER_IDS.map((id): TranslateEngineOption => ({
      id,
      kind: 'free-mt',
      label: FREE_ENGINE_LABELS[id],
      configured: true,
      ...(id === 'indextranslate' ? { model: 'Index-Translate-35B-A3B' } : id === 'indextranslate2b' ? { model: 'Index-Translate-2B' } : {}),
    })),
    ...OPENAI_COMPATIBLE_TRANSLATE_PRESETS.map((preset): TranslateEngineOption => ({
      id: preset.id,
      kind: 'preset',
      label: preset.model !== '' ? `${preset.label} (${preset.model})` : preset.label,
      configured: oaiApiKey !== '' && (preset.model !== '' || oaiModel !== ''),
      ...(preset.model !== '' ? { model: preset.model } : oaiModel !== '' ? { model: oaiModel } : {}),
    })),
    {
      id: 'openaiCompatible',
      kind: 'commercial-mt',
      label: matchedPreset !== null && matchedPreset.id !== 'openai'
        ? matchedPreset.label
        : oaiModel !== '' ? `OpenAI-Compatible (${oaiModel})` : 'OpenAI-Compatible',
      configured: oaiConfigured,
      ...(oaiModel !== '' ? { model: oaiModel } : {}),
    },
    {
      id: 'deepl',
      kind: 'commercial-mt',
      label: 'DeepL API',
      configured: deeplConfigured,
    },
    {
      id: 'desktop',
      kind: 'desktop',
      label: desktop.found ? `Agentero Desktop (${desktop.provider || 'free'})` : 'Agentero Desktop Settings',
      configured: desktop.found,
    },
  ]

  let resolvedProvider = rawEngine
  let activeModel = ''
  let activeLabel = rawEngine
  let activePresetId: OpenAiCompatibleTranslatePresetId | null = null
  try {
    const resolved = await resolveBackend(settings, undefined, undefined, getLlm, getDefault)
    resolvedProvider = resolved.providerId
    activeModel = resolved.modelId
    activeLabel = resolved.label
    activePresetId = resolved.presetId
  } catch {
    resolvedProvider = rawEngine
    activePresetId = matchedPreset?.id ?? null
  }

  // Keep `provider` aligned with selectable `engines[].id` for UI dropdown state.
  const uiProvider = engines.some((e) => e.id === rawEngine)
    ? rawEngine
    : resolvedProvider.startsWith('harness:') ? 'harness' : rawEngine

  return {
    provider: uiProvider,
    engine: rawEngine,
    model: activeModel,
    targetLang,
    presetId: activePresetId,
    label: activeLabel,
    engines,
  }
}

export function createRichTranslator(
  settings: TranslationSettings,
  getLlm: () => TranslationLlm | undefined,
  getDefault: () => DefaultTranslationModel | undefined,
  options: {
    cache?: PersistentTranslationCache
    fetchImpl?: FetchLike
  } = {},
): RichTranslateText {
  const cache = options.cache ?? createTranslationCache()
  return async (input, runOpts, parentSignal) => {
    const text = input.trim()
    if (text === '' || text.length > 20_000) {
      throw new Error('Translation requires 1–20000 characters.')
    }
    const targetLang = translationTarget(runOpts.target, settings.translationTargetLang)
    const backend = await resolveBackend(
      settings,
      runOpts.provider,
      runOpts.model,
      getLlm,
      getDefault,
      options.fetchImpl,
    )
    parentSignal.throwIfAborted()
    const vault = settings.vault ?? ''
    const cacheKey = {
      text,
      targetLang,
      provider: backend.providerId,
      model: backend.modelId,
      baseUrl: backend.baseUrl,
      systemPrompt: backend.systemPrompt,
      userPrompt: backend.userPrompt,
    }
    if (runOpts.noCache !== true) {
      const hit = await cache.get(vault, cacheKey)
      if (hit !== undefined) {
        return {
          text: hit,
          sourceLang: 'auto',
          targetLang,
          provider: backend.providerId,
          model: backend.modelId,
          cached: true,
        }
      }
    }
    const operationSignal = AbortSignal.any([parentSignal, AbortSignal.timeout(300_000)])
    const translated = await translateDocumentText(
      text,
      targetLang,
      (chunk) => backend.runChunk(chunk, targetLang, operationSignal),
      operationSignal,
    )
    await cache.set(vault, cacheKey, translated)
    return {
      text: translated,
      sourceLang: 'auto',
      targetLang,
      provider: backend.providerId,
      model: backend.modelId,
      cached: false,
    }
  }
}

export function createTranslator(
  settings: TranslationSettings,
  getLlm: () => TranslationLlm | undefined,
  getDefault: () => DefaultTranslationModel | undefined,
): TranslateText {
  const rich = createRichTranslator(settings, getLlm, getDefault)
  return async (input, target, parentSignal) => {
    const res = await rich(input, { target }, parentSignal)
    return res.text
  }
}
