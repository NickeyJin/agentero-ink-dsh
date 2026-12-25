/**
 * Cross-surface note navigation. `agentero.open('note', path)` lands here and
 * the Vault notes panel or the paper rail that shows the path picks it up.
 */

type Listener = (path: string) => void

let pendingRequest: string | undefined
const listeners = new Set<Listener>()

export function requestNote(path: string): void {
  pendingRequest = path
  for (const listener of listeners) listener(path)
}

/** A request made before the target panel mounted. */
export function takeNoteRequest(match: (path: string) => boolean): string | undefined {
  const path = pendingRequest
  if (path === undefined || !match(path)) return undefined
  pendingRequest = undefined
  return path
}

export function onNoteRequest(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function clearNoteRequest(path: string): void {
  if (pendingRequest === path) pendingRequest = undefined
}

const PAPER_NOTE_KEY = 'agentero-dsh-notes.paper-note:'

/** Last note shown for a paper folder, shared by every rail of that paper. */
export function rememberedPaperNote(paperDir: string): string | undefined {
  try {
    return globalThis.localStorage?.getItem(PAPER_NOTE_KEY + paperDir) ?? undefined
  } catch {
    return undefined
  }
}

export function rememberPaperNote(paperDir: string, path: string | undefined): void {
  try {
    if (path === undefined) globalThis.localStorage?.removeItem(PAPER_NOTE_KEY + paperDir)
    else globalThis.localStorage?.setItem(PAPER_NOTE_KEY + paperDir, path)
  } catch {
    // Storage can be unavailable (private mode); the rail falls back to NOTES.md.
  }
}

/** `papers/<dir>/x.md` → `papers/<dir>`; anything else → undefined. */
export function paperDirOfNote(path: string): string | undefined {
  const segments = path.split('/')
  if (segments.length < 3 || segments[0] !== 'papers' || !/\.md$/i.test(path)) return undefined
  return segments.slice(0, -1).join('/')
}
