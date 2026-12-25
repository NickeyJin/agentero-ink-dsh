import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'

type Translate = PropsLocale<'agentero.notes'>['t']

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function shown(message: string, fallback: string, t: Translate): string {
  if (message === 'vault is not configured') return t('vaultMissing')
  if (message === 'not found') return t('missing')
  if (message === 'exists' || /already exists|file exists|EEXIST/i.test(message)) return t('exists')
  if (message === 'unsupported') return t('unsupported')
  if (message === 'invalid name') return t('invalidName')
  if (message === 'invalid path' || message === 'invalid body' || message === 'invalid notes response') {
    return t('invalid')
  }
  if (message === '') return fallback
  return message
}

/** A single file or folder name typed by the user, or undefined when it cannot be one. */
export function cleanEntryName(input: string): string | undefined {
  const name = input.trim()
  if (name === '' || name === '.' || name === '..' || name.startsWith('.')) return undefined
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) return undefined
  return name
}

/** `name` as a Markdown file name: keeps an existing `.md`, otherwise appends it. */
export function markdownFileName(name: string): string {
  return /\.md$/i.test(name) ? name : `${name}.md`
}

export function parentOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index < 0 ? '' : path.slice(0, index)
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** File name without `.md`, used to seed rename inputs and label extra notes. */
export function noteStem(path: string): string {
  return baseName(path).replace(/\.md$/i, '')
}
