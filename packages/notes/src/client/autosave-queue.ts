type Writer = (path: string, text: string) => Promise<unknown>

/** Last write chain per writer and path, so a remounted editor reads after the previous one saved. */
const pendingWrites = new WeakMap<Writer, Map<string, Promise<void>>>()

/** Every mounted editor buffer. Mount identity, not path, owns a registration. */
const live = new Set<AutosaveQueue>()

export interface AutosaveQueue {
  readonly path: string
  /** Remember the latest text and save it after a pause. */
  schedule(text: string): void
  /** Write the pending text now. Resolves after every earlier write for this path. */
  flush(): Promise<void>
  /** Whether an edit is waiting to be written. */
  isDirty(): boolean
  /** Drop the pending edit and refuse later ones (the file was renamed or deleted). */
  discard(): void
  /** Flush, then unregister. Called when the editor unmounts or switches files. */
  dispose(): Promise<void>
}

/** A remounted editor must read after the previous editor's final write. */
export function waitForAutosave(path: string, write: Writer): Promise<void> {
  return pendingWrites.get(write)?.get(path) ?? Promise.resolve()
}

function covers(scope: string, path: string): boolean {
  return path === scope || path.startsWith(`${scope.replace(/\/+$/, '')}/`)
}

/**
 * Flush every live buffer, or only those for `scope` (a file or a folder).
 * Switching between the Vault notes panel and a paper rail, renaming, and
 * hiding the page all go through here, so no draft is left behind.
 */
export async function flushAutosaves(scope?: string): Promise<void> {
  await Promise.all([...live]
    .filter(queue => scope === undefined || covers(scope, queue.path))
    .map(queue => queue.flush()))
}

/** Drop pending edits for a file or folder that is about to move or disappear. */
export function discardAutosaves(scope: string): void {
  for (const queue of [...live]) {
    if (covers(scope, queue.path)) queue.discard()
  }
}

/** Whether any live buffer for `scope` still has unsaved text. */
export function hasPendingAutosave(scope?: string): boolean {
  return [...live].some(queue => (scope === undefined || covers(scope, queue.path)) && queue.isDirty())
}

/**
 * A path-bound writer: one per mounted editor buffer. Writes are serialized
 * with every other buffer for the same path, and a buffer only ever writes
 * its own path, so switching notes cannot overwrite another file.
 */
export function createAutosaveQueue(
  path: string,
  write: Writer,
  onResult: (error?: unknown) => void,
  delay = 400,
): AutosaveQueue {
  let pending: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let chain = Promise.resolve()
  let saved: string | undefined
  let discarded = false
  let conflict = false

  function flush(): Promise<void> {
    clearTimeout(timer)
    timer = undefined
    const text = pending
    pending = undefined
    if (conflict || text === undefined || path === '' || discarded) return chain
    const previous = waitForAutosave(path, write)
    chain = Promise.all([chain, previous]).then(async () => {
      if (conflict || text === saved || discarded) return
      try {
        await write(path, text)
        saved = text
        onResult()
      } catch (error) {
        // The editor keeps its draft on conflict. Retrying after a different
        // reader refreshed its revision could silently overwrite the other edit.
        if (error instanceof Error && 'status' in error && error.status === 409) {
          conflict = true
          pending = undefined
        } else pending ??= text
        onResult(error)
      }
    })
    let paths = pendingWrites.get(write)
    if (paths === undefined) {
      paths = new Map()
      pendingWrites.set(write, paths)
    }
    paths.set(path, chain)
    const writing = chain
    void writing.then(() => {
      if (paths.get(path) === writing) paths.delete(path)
    })
    return chain
  }

  const queue: AutosaveQueue = {
    path,
    schedule(text) {
      if (discarded || path === '') return
      pending = text
      clearTimeout(timer)
      timer = setTimeout(() => { void flush() }, delay)
    },
    flush,
    isDirty: () => pending !== undefined,
    discard() {
      discarded = true
      clearTimeout(timer)
      timer = undefined
      pending = undefined
      live.delete(queue)
    },
    async dispose() {
      try {
        await flush()
      } finally {
        if (pending === undefined) live.delete(queue)
      }
    },
  }
  if (path !== '') live.add(queue)
  return queue
}
