export interface NoteListItem {
  path: string
  title: string
}

export interface NotesListing {
  notes: NoteListItem[]
  /** Folders under `notes/`, including empty ones (newer hosts only). */
  folders: string[]
}

export interface NoteFile {
  draft?: string
  path: string
  text: string
}

/** One Markdown note inside a paper folder. */
export interface PaperNoteItem {
  path: string
  /** File name, e.g. `NOTES.md`. */
  name: string
  title: string
  /** The paper's canonical `NOTES.md`. */
  isDefault: boolean
}

export interface WikiTargetItem {
  kind: 'note' | 'paper' | 'annotation' | 'image'
  target: string
  title: string
  subtitle?: string
  paperPath?: string
  page?: number
  markId?: string
  excerpt?: string
}

export interface WikiResolveResult {
  kind: 'note' | 'paper' | 'annotation' | 'image' | 'missing'
  path?: string
  paperPath?: string
  title?: string
  content?: string
  page?: number
  mark?: unknown
  assetUrl?: string
}

export interface AssetUploadResult {
  path: string
  markdownPath: string
  url: string
}

export interface NotesWorkspaceBinding {
  /** Current workspace directory (`cwd`) of the owning DSH session, if known. */
  getWorkspaceCwd?(): string | undefined
  /** Subscribe to changes in the owning DSH session's workspace directory. */
  subscribeWorkspace?(listener: (cwd: string | undefined) => void): () => void
}

export interface NotesWikiFace {
  searchWikiTargets?(query?: string): Promise<WikiTargetItem[]>
  resolveWikiTarget?(target: string): Promise<WikiResolveResult>
  uploadNoteAsset?(params: { baseNotePath?: string, name: string, dataBase64: string }): Promise<AssetUploadResult>
  fetchAssetDataUrl?(urlOrVaultPath: string): Promise<string | null>
  fetchCjkFont?(): Promise<Uint8Array | null>
  openTarget?(kind: 'note' | 'paper', id: string): boolean
}

export interface NotesFace extends NotesWorkspaceBinding, NotesWikiFace {
  loadNotes(): Promise<NotesListing>
  readNote(path: string): Promise<NoteFile>
  writeNote(path: string, text: string): Promise<{ path: string }>
  /** Create a note; rejects with `exists` when the path is taken. */
  createNote(path: string, text?: string): Promise<{ path: string }>
  createFolder(path: string): Promise<{ path: string }>
  renameNote(from: string, to: string): Promise<{ path: string }>
  deleteNote(path: string): Promise<void>
  /** Notes in one paper folder; `undefined` when the host cannot list them. */
  listPaperNotes(paperPath: string): Promise<PaperNoteItem[] | undefined>
}

/** Bound to the sidebar's own session. */
export interface NotesChat {
  sendToChat(text: string): Promise<void>
}
