// Ported from motif (Copyright (c) 2026 poco-ai, MIT). See MOTIF-LICENSE.txt.
/** Directional terminology matching & core AI glossary constraints for translation prompts. */

export const MAX_GLOSSARY_CHARS = 16_000

const BUILTIN_ZH_AI_TERMS: readonly { aliases: readonly string[], translation: string }[] = [
  { aliases: ['LLM', 'large language model'], translation: '大语言模型' },
  { aliases: ['KV cache'], translation: 'KV 缓存' },
  { aliases: ['self-attention'], translation: '自注意力' },
  { aliases: ['cross-attention'], translation: '交叉注意力' },
  { aliases: ['multi-head attention'], translation: '多头注意力' },
  { aliases: ['chain-of-thought', 'CoT'], translation: '思维链' },
  { aliases: ['retrieval-augmented generation', 'RAG'], translation: '检索增强生成' },
  { aliases: ['fine-tuning', 'finetuning'], translation: '微调' },
  { aliases: ['pre-training', 'pretraining'], translation: '预训练' },
  { aliases: ['post-training'], translation: '后训练' },
  { aliases: ['reinforcement learning', 'RL'], translation: '强化学习' },
  { aliases: ['RLHF'], translation: '基于人类反馈的强化学习' },
  { aliases: ['tokenization'], translation: '分词' },
  { aliases: ['embedding'], translation: '嵌入' },
  { aliases: ['perplexity'], translation: '困惑度' },
  { aliases: ['ablation study'], translation: '消融实验' },
  { aliases: ['ground truth'], translation: '真实标签' },
  { aliases: ['state-of-the-art', 'SOTA'], translation: '当前最优' },
]

export function normalizeTermKey(value: string): string {
  return value
    .replace(/[\p{White_Space}\u2010-\u2015\u2212-]+/gu, ' ')
    .trim()
    .toLowerCase()
}

function foldTermText(text: string): { value: string, offsets: [number, number][] } {
  let value = ''
  let start = 0
  const offsets: [number, number][] = []
  for (const char of text) {
    const end = start + char.length
    if (/[\p{White_Space}\u2010-\u2015\u2212-]/u.test(char)) {
      const last = offsets[offsets.length - 1]
      if (value.endsWith(' ') && last !== undefined) {
        last[1] = end
      } else {
        value += ' '
        offsets.push([start, end])
      }
    } else {
      const lower = char.toLowerCase()
      value += lower
      for (let i = 0; i < lower.length; i++) offsets.push([start, end])
    }
    start = end
  }
  return { value, offsets }
}

export function parseGlossary(input: string): [string, string][] {
  if (input.length > MAX_GLOSSARY_CHARS) throw new Error('Glossary exceeds maximum length')
  const value = input.trim()
  if (value === '') return []
  let entries: [string, unknown][]
  if (value.startsWith('{')) {
    const data: unknown = JSON.parse(value)
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Invalid glossary JSON object')
    }
    entries = Object.entries(data)
  } else {
    entries = value
      .split(/[\r\n,，]+/u)
      .filter((line) => line.trim() !== '')
      .map((line) => {
        const match = /^(.+?)(?:->|→|:|：)(.*)$/u.exec(line)
        if (match === null) throw new Error('Invalid glossary entry format')
        return [match[1] ?? '', match[2] ?? '']
      })
  }
  if (entries.length > 200) throw new Error('Glossary exceeds 200 entries')
  const terms = new Map<string, string>()
  for (const [source, target] of entries) {
    if (typeof target !== 'string') throw new Error('Invalid glossary target')
    const key = source.trim()
    const translation = target.trim()
    if (key === '' || translation === '' || key.length > 120 || translation.length > 240 || /[\r\n\t]/u.test(key + translation)) {
      throw new Error('Invalid glossary entry')
    }
    terms.set(key, translation)
  }
  return [...terms].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}

export function matchingGlossaryTerms(entries: readonly [string, string][], text: string): [string, string][] {
  if (entries.length === 0 || text.trim() === '') return []
  const wordCharacter = (char: string | undefined): boolean =>
    char !== undefined && /[\p{L}\p{N}_]/u.test(char) && !/[\u4e00-\u9fff]/u.test(char)
  const folded = foldTermText(text)
  const spans: { start: number, end: number, source: string, target: string }[] = []
  const asciiLower = (value: string): string => value.replace(/[A-Z]/g, (c) => c.toLowerCase())

  for (const [source, target] of entries) {
    const key = normalizeTermKey(source)
    if (key === '') continue
    const chars = Array.from(source)
    let index = folded.value.indexOf(key)
    while (index >= 0) {
      const firstOffset = folded.offsets[index]
      const lastOffset = folded.offsets[index + key.length - 1]
      if (firstOffset !== undefined && lastOffset !== undefined) {
        const start = firstOffset[0]
        const end = lastOffset[1]
        if (
          (!wordCharacter(chars[0]) || !wordCharacter(Array.from(text.slice(0, start)).at(-1)))
          && (!wordCharacter(chars.at(-1)) || !wordCharacter(Array.from(text.slice(end))[0]))
        ) {
          const actual = text.slice(start, end)
          spans.push({
            start,
            end,
            source: asciiLower(source) === asciiLower(actual) ? source : actual,
            target,
          })
        }
      }
      index = folded.value.indexOf(key, index + 1)
    }
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end)
  const terms = new Map<string, string>()
  let end = 0
  for (const span of spans) {
    if (span.start < end) continue
    terms.set(span.source, span.target)
    end = span.end
  }
  return [...terms].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}

function excludesAiSense(text: string): boolean {
  return /master of laws|law degree|law school|voltage|electrical transformer|power transformer/i.test(text)
}

function hasAiContext(text: string): boolean {
  return !excludesAiSense(text)
    && /model|neural|attention|token|inference|learning|embedding|gpu|transformer|llm|kv cache|rag|lora/i.test(text)
}

export function effectiveGlossaryTerms(userGlossary: string, text: string, targetLang: string): [string, string][] {
  let user: [string, string][] = []
  try {
    user = parseGlossary(userGlossary)
  } catch {
    user = []
  }
  const defaults: [string, string][] = /^zh(?:-CN|-Hans)?$/i.test(targetLang) && hasAiContext(text)
    ? BUILTIN_ZH_AI_TERMS.flatMap((term) =>
      term.aliases.map((alias): [string, string] => [alias, term.translation]))
    : []
  const overridden = new Set(user.map(([key]) => key.toLowerCase()))
  const merged = [
    ...defaults.filter(([key]) => !overridden.has(key.toLowerCase())),
    ...user,
  ]
  return matchingGlossaryTerms(merged, text)
}

export function glossaryPromptConstraint(terms: readonly [string, string][]): string {
  if (terms.length === 0) return ''
  return `Required terminology (source → target; apply only to the selected text):\n${JSON.stringify(Object.fromEntries(terms))}`
}
