import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { apply as applyHost } from '../lib/index.js'
import { createRichTranslator, describeTranslateConfig } from '../lib/translate.js'
import {
  applyOpenAiCompatibleTranslatePreset,
  matchOpenAiCompatibleTranslatePreset,
  OPENAI_COMPATIBLE_TRANSLATE_PRESETS,
} from '../lib/translation/presets.js'
import {
  buildOpenAiChatBody,
  cnkiEncryptWords,
  readDesktopTranslateSettings,
  samplingForOpenAiModel,
  translateIndexTranslate,
} from '../lib/translation/providers.js'
import { effectiveGlossaryTerms, parseGlossary } from '../lib/translation/glossary.js'
import { maskInlineTokens, restoreInlineTokens } from '../lib/translation/mask.js'
import {
  applyClientOpenAiPreset,
  CLIENT_OPENAI_PRESETS,
  findUnknownPlaceholders,
  hasTextPlaceholder,
  matchClientOpenAiPreset,
} from '../src/client/translate-presets.ts'

const signal = () => new AbortController().signal

test('OpenAI-compatible presets match Motif hosts and swap prefilled models cleanly', () => {
  const minicpm = OPENAI_COMPATIBLE_TRANSLATE_PRESETS.find((p) => p.id === 'minicpm5-2b')
  const tencent = OPENAI_COMPATIBLE_TRANSLATE_PRESETS.find((p) => p.id === 'tencent-hy-mt3-1.8b')
  const openai = OPENAI_COMPATIBLE_TRANSLATE_PRESETS.find((p) => p.id === 'openai')
  assert.ok(minicpm && tencent && openai)

  assert.equal(matchOpenAiCompatibleTranslatePreset('https://api.modelbest.ai/v1/')?.id, 'minicpm5-2b')
  assert.equal(matchOpenAiCompatibleTranslatePreset('https://tokenhub-intl.tencentcloudmaas.com/v1')?.id, 'tencent-hy-mt3-1.8b')
  assert.equal(matchOpenAiCompatibleTranslatePreset('')?.id, 'openai')
  assert.equal(matchOpenAiCompatibleTranslatePreset('https://custom.local/v1'), null)

  assert.deepEqual(applyOpenAiCompatibleTranslatePreset(minicpm, ''), {
    baseUrl: 'https://api.modelbest.cn/v1',
    model: 'MiniCPM5-2B',
  })
  // Switching from MiniCPM5-2B back to generic OpenAI clears the preset model, while custom models survive.
  assert.deepEqual(applyOpenAiCompatibleTranslatePreset(openai, 'MiniCPM5-2B'), {
    baseUrl: 'https://api.openai.com/v1',
    model: '',
  })
  assert.deepEqual(applyOpenAiCompatibleTranslatePreset(openai, 'gpt-4.1-mini'), {
    baseUrl: 'https://api.openai.com/v1',
  })
})

test('CNKI encryption matches Motif pinned vector and model sampling matches Motif rules', () => {
  assert.equal(cnkiEncryptWords('agentero'), '6Y2hoeHwsh4XN47UPPzBMg==')

  assert.deepEqual(samplingForOpenAiModel('gpt-5'), {
    omitTemperature: true,
    reasoningEffort: 'none',
    enableThinkingFalse: false,
    thinkingDisabled: false,
  })
  assert.equal(samplingForOpenAiModel('qwen3-32b').enableThinkingFalse, true)
  assert.equal(samplingForOpenAiModel('deepseek-reasoner').thinkingDisabled, true)
  assert.equal(samplingForOpenAiModel('MiniCPM5-2B').omitTemperature, false)

  const body = buildOpenAiChatBody('hy-mt3-lite', 'sys', 'usr')
  assert.equal(body.temperature, 0.2)
  const overridden = buildOpenAiChatBody('gpt-5', 'sys', 'usr', '{"temperature":0.1}')
  assert.equal(overridden.temperature, 0.1)
  assert.equal(overridden.reasoning_effort, undefined)
  assert.throws(() => buildOpenAiChatBody('gpt-4o', 'sys', 'usr', '{"model":"evil"}'))
})

test('display math closing $$ does not swallow prose into a later inline $ formula', () => {
  const input = 'Given $$E = mc^2$$ for mass, we test $x + 1$ on GPU.'
  const masked = maskInlineTokens(input)
  assert.ok(masked.text.includes('for mass, we test'))
  assert.equal(masked.tokens.length, 2)
  assert.equal(restoreInlineTokens(masked.text, masked.tokens).text, input)
})

test('AI terminology glossary injects domain constraints and respects user overrides', () => {
  assert.deepEqual(parseGlossary('KV cache -> 键值缓存\nRAG: 检索增强'), [
    ['KV cache', '键值缓存'],
    ['RAG', '检索增强'],
  ])
  const terms = effectiveGlossaryTerms('KV cache -> 键值缓存', 'The LLM uses KV cache during inference.', 'zh-CN')
  assert.deepEqual(terms, [
    ['KV cache', '键值缓存'],
    ['LLM', '大语言模型'],
  ])
})

test('Index-Translate 2B retries on 35B when prompt template is echoed', async () => {
  const askedModels = []
  const fakeFetch = async (_url, init) => {
    const payload = JSON.parse(init.body)
    askedModels.push(payload.model)
    const content = payload.model === 'Index-Translate-2B'
      ? '请将以下文本翻译成中文，并且严格遵循所有约束要求。\n\n【源文】\nHello\n\n【约束要求】\n只输出译文，不要有任何额外说明。'
      : '<think>reasoning</think>\n你好世界'
    return new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const out = await translateIndexTranslate({
    text: 'Hello world',
    targetLang: 'zh-CN',
    signal: signal(),
    fetchImpl: fakeFetch,
  }, 'indextranslate2b')
  assert.equal(out, '你好世界')
  assert.deepEqual(askedModels, ['Index-Translate-2B', 'Index-Translate-35B-A3B'])
})

test('auto engine falls back to Free MT when no Harness model exists and persists disk cache', async () => {
  const vault = await mkdtemp(path.join(tmpdir(), 'agentero-tr-cache-'))
  try {
    let networkCalls = 0
    const fakeFetch = async (url) => {
      networkCalls += 1
      if (String(url).includes('volcengine')) {
        return new Response(JSON.stringify({ translation: '自注意力机制提高了并行度。' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('offline', { status: 503 })
    }

    const settings = {
      vault,
      agenteroSettings: path.join(vault, 'no-desktop-settings.json'),
      translationEngine: 'auto',
      translationTargetLang: 'zh-CN',
      translationProvider: '',
      translationModel: '',
    }
    const translator = createRichTranslator(settings, () => undefined, () => undefined, { fetchImpl: fakeFetch })
    const first = await translator('Self-attention improves parallelism.', {}, signal())
    assert.equal(first.text, '自注意力机制提高了并行度。')
    assert.equal(first.cached, false)
    assert.ok(networkCalls >= 1)

    const callsAfterFirst = networkCalls
    // Fresh translator instance reads from the vault's persistent disk cache without hitting network!
    const reopened = createRichTranslator(settings, () => undefined, () => undefined, { fetchImpl: fakeFetch })
    const second = await reopened('Self-attention improves parallelism.', {}, signal())
    assert.equal(second.text, '自注意力机制提高了并行度。')
    assert.equal(second.cached, true)
    assert.equal(networkCalls, callsAfterFirst)

    const summary = await describeTranslateConfig(settings, () => undefined, () => undefined)
    assert.equal(summary.provider, 'auto')
    assert.equal(summary.targetLang, 'zh-CN')
    assert.ok(summary.engines.some((e) => e.id === 'minicpm5-2b'))
    assert.ok(summary.engines.some((e) => e.id === 'tencent-hy-mt3-1.8b'))
    assert.ok(summary.engines.some((e) => e.id === 'indextranslate' && e.configured))
  } finally {
    await rm(vault, { recursive: true, force: true })
  }
})

test('desktop settings.json reader ignores masked secrets and resolves commercial presets', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'agentero-desktop-cfg-'))
  try {
    const file = path.join(dir, 'settings.json')
    await writeFile(file, JSON.stringify({
      translate: {
        provider: 'openaiCompatible',
        targetLang: 'zh-CN',
        providerConfigs: {
          openaiCompatible: {
            apiKey: '********',
            baseUrl: 'https://api.modelbest.cn/v1',
            model: 'MiniCPM5-2B',
          },
          deepl: {
            apiKey: 'real-deepl-key',
            baseUrl: 'https://api-free.deepl.com',
          },
        },
        customSystem: 'Keep concise.',
      },
    }))
    const cfg = await readDesktopTranslateSettings(file)
    assert.equal(cfg.found, true)
    assert.equal(cfg.openaiCompatible.apiKey, '')
    assert.equal(cfg.openaiCompatible.model, 'MiniCPM5-2B')
    assert.equal(cfg.deepl.apiKey, 'real-deepl-key')
    assert.equal(cfg.customSystem, 'Keep concise.')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('client settings preset helpers and template validators behave identically to upstream', () => {
  assert.equal(matchClientOpenAiPreset('https://api.modelbest.cn/v1')?.id, 'minicpm5-2b')
  assert.equal(matchClientOpenAiPreset('https://tokenhub.tencentcloudmaas.com/v1')?.id, 'tencent-hy-mt3-1.8b')
  const openaiPreset = CLIENT_OPENAI_PRESETS.find((p) => p.id === 'openai')
  assert.deepEqual(applyClientOpenAiPreset(openaiPreset, 'hy-mt3-lite'), {
    baseUrl: 'https://api.openai.com/v1',
    model: '',
  })
  assert.deepEqual(findUnknownPlaceholders('Translate {{text}} to {{targetLang}} with {{badVar}}'), ['badVar'])
  assert.equal(hasTextPlaceholder('Quote: {{ text }}'), true)
  assert.equal(hasTextPlaceholder('No placeholder'), false)
})

test('HTTP routes serve translate/config, pdf/variants and multi-note CRUD end-to-end', async () => {
  const vault = await mkdtemp(path.join(tmpdir(), 'agentero-http-routes-'))
  await mkdir(path.join(vault, 'papers/1706.03762/translations'), { recursive: true })
  await writeFile(path.join(vault, 'papers/1706.03762/1706.03762.pdf'), '%PDF-MAIN')
  await writeFile(path.join(vault, 'papers/1706.03762/translations/translated.pdf'), '%PDF-ZH')
  await writeFile(path.join(vault, 'papers/1706.03762/NOTES.md'), '# Main Notes\n')

  let registeredRoute
  let cleanupEffect
  const mutated = []
  const liveConfig = {
    vault,
    agenteroBin: path.join(vault, 'missing-test-cli'),
    translationEngine: 'auto',
    translationTargetLang: 'zh-CN',
  }
  const fakeCtx = {
    agents: { get: () => undefined },
    tools: { register: () => () => {} },
    webServer: {
      host: '127.0.0.1',
      register(route) {
        registeredRoute = route
        return () => {}
      },
    },
    get(service) {
      if (service === 'settings') {
        return {
          async mutate(_ns, ops) {
            mutated.push(...ops)
            for (const op of ops) {
              liveConfig[op.path[0]] = op.value
            }
          },
        }
      }
      return undefined
    },
    effect(fn) {
      cleanupEffect = fn()
    },
  }

  applyHost(fakeCtx, liveConfig)
  const server = createServer((req, res) => registeredRoute.handler(req, res))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}`

  try {
    const vaultRes = await fetch(`${base}/agentero/api/vault`)
    const vaultJson = await vaultRes.json()
    const headers = {
      'x-agentero-vault': vaultJson.scope,
      'content-type': 'application/json',
    }

    // 1. GET & PUT /agentero/api/translate/config
    const cfg1 = await (await fetch(`${base}/agentero/api/translate/config`, { headers })).json()
    assert.equal(cfg1.provider, 'auto')
    const cfg2 = await (await fetch(`${base}/agentero/api/translate/config`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ provider: 'openaiCompatible', presetId: 'minicpm5-2b', targetLang: 'en' }),
    })).json()
    assert.equal(cfg2.provider, 'openaiCompatible')
    assert.equal(cfg2.presetId, 'minicpm5-2b')
    assert.equal(cfg2.model, 'MiniCPM5-2B')
    assert.equal(cfg2.targetLang, 'en')

    // 2. GET /agentero/api/pdf/variants & GET /agentero/api/pdf?variant=translated
    const variants = await (await fetch(`${base}/agentero/api/pdf/variants?ref=papers/1706.03762`, { headers })).json()
    assert.equal(variants.mainPdf, 'papers/1706.03762/1706.03762.pdf')
    assert.equal(variants.variants.length, 1)
    assert.equal(variants.variants[0].id, 'translated')

    const pdfBytes = await (await fetch(`${base}/agentero/api/pdf?ref=papers/1706.03762&variant=translated`, { headers })).text()
    assert.equal(pdfBytes, '%PDF-ZH')

    // 3. Multi-note paper folder CRUD via /agentero/api/notes & /agentero/api/notes/file
    const createRes = await fetch(`${base}/agentero/api/notes/file`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ op: 'create', path: 'papers/1706.03762/idea.md', text: '# New Idea\n' }),
    })
    assert.equal(createRes.status, 200)

    const paperNotes = await (await fetch(`${base}/agentero/api/notes?paper=papers/1706.03762`, { headers })).json()
    assert.equal(paperNotes.notes.length, 2)
    assert.equal(paperNotes.notes[0].name, 'NOTES.md')
    assert.equal(paperNotes.notes[1].name, 'idea.md')
    assert.equal(paperNotes.notes[1].title, 'New Idea')

    const renameRes = await fetch(`${base}/agentero/api/notes/file`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ op: 'rename', from: 'papers/1706.03762/idea.md', to: 'papers/1706.03762/summary.md' }),
    })
    assert.equal(renameRes.status, 200)

    const delRes = await fetch(`${base}/agentero/api/notes/file?path=papers/1706.03762/summary.md`, {
      method: 'DELETE',
      headers,
    })
    // A missing trash provider must not fall back to permanent deletion.
    assert.equal(delRes.status, 409)
    assert.equal(await readFile(path.join(vault, 'papers/1706.03762/summary.md'), 'utf8'), '# New Idea\n')
  } finally {
    cleanupEffect?.()
    await new Promise((resolve) => server.close(resolve))
    await rm(vault, { recursive: true, force: true })
  }
})
