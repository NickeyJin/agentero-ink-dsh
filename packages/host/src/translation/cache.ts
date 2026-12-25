import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import * as path from 'node:path'

const CACHE_MEM_LIMIT = 2048
const CACHE_SCHEMA_VERSION = 1

export interface TranslationCacheKeyInput {
  text: string
  targetLang: string
  provider: string
  model: string
  baseUrl?: string
  systemPrompt?: string
  userPrompt?: string
}

export interface PersistentTranslationCache {
  get(vault: string, keyInput: TranslationCacheKeyInput): Promise<string | undefined>
  set(vault: string, keyInput: TranslationCacheKeyInput, translated: string): Promise<void>
  clearMemory(): void
}

export function translationCacheHash(input: TranslationCacheKeyInput): string {
  return createHash('sha256')
    .update(JSON.stringify([
      CACHE_SCHEMA_VERSION,
      input.text,
      input.targetLang,
      input.provider,
      input.model,
      input.baseUrl ?? '',
      input.systemPrompt ?? '',
      input.userPrompt ?? '',
    ]))
    .digest('hex')
}

function cacheFilePath(vault: string, hash: string): string {
  return path.join(vault, '.agentero', 'cache', 'dsh-translate', hash.slice(0, 2), `${hash}.json`)
}

export function createTranslationCache(): PersistentTranslationCache {
  const memory = new Map<string, string>()

  const remember = (memKey: string, value: string): void => {
    if (memory.has(memKey)) memory.delete(memKey)
    else if (memory.size >= CACHE_MEM_LIMIT) {
      const oldest = memory.keys().next().value
      if (oldest !== undefined) memory.delete(oldest)
    }
    memory.set(memKey, value)
  }

  return {
    async get(vault, keyInput) {
      const hash = translationCacheHash(keyInput)
      const memKey = `${vault}\u0000${hash}`
      const hit = memory.get(memKey)
      if (hit !== undefined) {
        remember(memKey, hit)
        return hit
      }
      if (vault.trim() === '') return undefined
      try {
        const raw = await readFile(cacheFilePath(vault, hash), 'utf8')
        const parsed: unknown = JSON.parse(raw)
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const text = (parsed as { text?: unknown }).text
          if (typeof text === 'string' && text.trim() !== '') {
            remember(memKey, text)
            return text
          }
        }
      } catch {
        // Cache miss or corrupt entry; recompute cleanly.
      }
      return undefined
    },

    async set(vault, keyInput, translated) {
      const value = translated.trim()
      if (value === '') return
      const hash = translationCacheHash(keyInput)
      const memKey = `${vault}\u0000${hash}`
      remember(memKey, value)
      if (vault.trim() === '') return
      const file = cacheFilePath(vault, hash)
      const dir = path.dirname(file)
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
      try {
        await mkdir(dir, { recursive: true })
        await writeFile(tmp, `${JSON.stringify({
          v: CACHE_SCHEMA_VERSION,
          text: value,
          targetLang: keyInput.targetLang,
          provider: keyInput.provider,
          model: keyInput.model,
          updatedAt: new Date().toISOString(),
        })}\n`, 'utf8')
        await rename(tmp, file)
      } catch {
        await rm(tmp, { force: true }).catch(() => undefined)
      }
    },

    clearMemory() {
      memory.clear()
    },
  }
}
