import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { flushAutosaves } from './autosave-queue'
import { blobToDataUrl } from './note-doc-context'
import { paperDirOfNote, rememberPaperNote, requestNote } from './note-requests'
import { NotesArtwork, NotesPanel } from './notes-panel'
import { PaperNotes } from './paper-notes'
import type {
  AssetUploadResult,
  NoteFile,
  NoteListItem,
  NotesChat,
  NotesFace,
  NotesListing,
  PaperNoteItem,
  WikiResolveResult,
  WikiTargetItem,
} from './types'

/** Right-sidebar tab identity. The body registers under this key. */
const TAB_ID = 'agentero-dsh-notes'

/** Page kind opened from the session guide. */
const TAB_KIND = 'agentero.notes'

const NS = 'agentero.notes'

const zh = {
  title: '笔记',
  guideDescription: '打开这个会话的笔记',
  loading: '加载中…',
  empty: '没有笔记',
  loadFailed: '无法加载笔记',
  vaultMissing: '尚未配置 Vault',
  invalid: '无法读取笔记',
  missing: '找不到笔记',
  readFailed: '无法打开笔记',
  downloadDraft: '下载未保存的草稿',
  saveFailed: '无法保存笔记',
  edit: '编辑',
  save: '保存',
  cancel: '取消',
  select: '选择一篇笔记',
  collapseList: '收起笔记列表',
  expandList: '展开笔记列表',
  paperEmpty: '这篇论文还没有笔记',
  find: '查找',
  replace: '替换',
  findNext: '下一个',
  findPrevious: '上一个',
  replaceOne: '替换',
  replaceAll: '全部替换',
  bold: '加粗',
  italic: '斜体',
  strike: '删除线',
  code: '代码',
  highlight: '高亮',
  heading: '标题',
  heading1: '一级标题',
  heading2: '二级标题',
  heading3: '三级标题',
  bulletList: '无序列表',
  numberedList: '有序列表',
  todoList: '待办列表',
  quote: '引用',
  callout: '提示块',
  calloutType: '切换提示类型',
  calloutTitlePlaceholder: '提示标题',
  calloutNote: '备注',
  calloutTip: '技巧',
  calloutImportant: '重要',
  calloutWarning: '警告',
  calloutCaution: '注意',
  calloutAbstract: '摘要',
  calloutInfo: '信息',
  calloutTodo: '待办',
  calloutSuccess: '成功',
  calloutQuestion: '问题',
  calloutDanger: '危险',
  calloutExample: '示例',
  calloutQuote: '引述',
  codeBlock: '代码块',
  copyCode: '复制代码',
  copied: '已复制',
  mermaidDiagram: 'Mermaid 图表',
  mermaidPreview: '预览',
  mermaidCode: '源码',
  mermaidSplit: '分栏',
  mermaidCopySource: '复制源码',
  mermaidCopySvg: '复制 SVG',
  mermaidFullscreen: '全屏查看',
  mermaidExitFullscreen: '退出全屏',
  mermaidZoomIn: '放大',
  mermaidZoomOut: '缩小',
  mermaidResetZoom: '重置缩放',
  mermaidFit: '适应窗口',
  mermaidError: 'Mermaid 语法错误，请检查图表源码',
  image: '图片',
  uploadImage: '上传图片',
  imageUploading: '正在上传图片…',
  imageUploadFailed: '图片上传失败',
  imageCaptionPlaceholder: '添加图片说明…',
  imageWidth: '图片宽度',
  imageResetWidth: '自动宽度',
  columns2: '双栏布局',
  columns3: '三栏布局',
  addColumn: '添加一栏',
  unwrapColumns: '取消分栏',
  horizontalRule: '分割线',
  link: '链接',
  wikilink: '双链引用',
  wikiSuggestTitle: '链接或嵌入知识库内容',
  wikiSuggestEmpty: '没有匹配项',
  wikiSuggestHint: '↑↓ 选择 · Enter 插入 · | 添加别名 · Esc 关闭',
  wikiKindNote: '笔记',
  wikiKindPaper: '论文',
  wikiKindAnnotation: '批注',
  wikiKindImage: '图片',
  embedLoading: '正在加载嵌入内容…',
  embedMissing: '找不到嵌入的目标',
  embedMaxDepth: '已达到最大嵌套深度',
  locateInPdf: '在 PDF 中定位',
  openNote: '打开笔记',
  pageBadge: '第 {page} 页',
  slashMenuLabel: '插入块命令',
  slashEmpty: '没有匹配的命令',
  findClose: '关闭查找',
  findToggleReplace: '展开/收起替换',
  findNoResults: '无结果',
  outline: '大纲目录',
  outlineEmpty: '当前笔记暂无标题',
  dragBlock: '拖动排序块',
  insertBlockBelow: '在下方插入段落',
  table: '表格',
  equation: '公式',
  inlineEquation: '行内公式',
  equationPlaceholder: '输入 TeX，例如 \\ce{H2O}',
  equationDone: '完成',
  sourceMode: '查看 Markdown 源码',
  richMode: '返回富文本编辑',
  sourceLabel: 'Markdown 源码',
  words: '字',
  characters: '字符',
  sendToChat: '添加到对话',
  sendSelectionToChat: '将选中内容添加到对话',
  sentToChat: '已添加到对话',
  sendFailed: '无法添加到对话',
  properties: '属性',
  editInSource: '在源码中编辑',
  addProperty: '添加属性',
  removeProperty: '删除属性',
  propertyKeyPlaceholder: '属性名',
  propertyValuePlaceholder: '属性值',
  propertyItemPlaceholder: '输入后按回车添加…',
  propertyType: '属性类型',
  propertyTypeText: '文本',
  propertyTypeList: '列表 / 标签',
  propertyTypeCheckbox: '复选框',
  propertyTypeDate: '日期',
  propertyYamlMode: 'YAML 源码',
  propertyFormMode: '表单视图',
  propertyComplexFallback: '包含多行或嵌套 YAML，使用源码编辑',
  exportNote: '导出笔记',
  exportTitle: '导出笔记',
  exportFormat: '导出格式',
  exportFormatPng: 'PNG 长图',
  exportFormatPdf: 'PDF 文档（可选中文字）',
  exportFormatMd: 'Markdown (.md)',
  exportExpandEmbeds: '完整展开内嵌卡片',
  exportIncludeFrontmatter: '包含 YAML 属性头',
  exportWatermark: '显示页脚水印',
  exportConfirm: '导出',
  exporting: '正在导出…',
  exportFailed: '导出失败',
  workspaceFollowing: '当前工作区',
  newNote: '新建笔记',
  newFolder: '新建文件夹',
  newNoteIn: '在此文件夹中新建笔记',
  rename: '重命名',
  delete: '删除',
  deleteConfirm: '删除“{name}”？此操作无法撤销。',
  search: '搜索笔记',
  clearSearch: '清除搜索',
  noMatches: '没有匹配的笔记',
  namePlaceholder: '名称',
  folderPlaceholder: '文件夹名称',
  exists: '已存在同名文件',
  invalidName: '名称无效',
  createFailed: '无法创建',
  renameFailed: '无法重命名',
  deleteFailed: '无法删除',
  unsupported: '需要更新 Agentero Host 才能执行此操作',
  mainNote: '主笔记',
  paperNotes: '论文笔记',
  switchNote: '切换笔记',
  untitled: '未命名',
}

const en: typeof zh = {
  title: 'Notes',
  guideDescription: 'Open notes for this session',
  loading: 'Loading…',
  empty: 'No notes',
  loadFailed: 'Could not load notes',
  vaultMissing: 'Vault is not configured',
  invalid: 'Could not read notes',
  missing: 'Note not found',
  readFailed: 'Could not open the note',
  downloadDraft: 'Download unsaved draft',
  saveFailed: 'Could not save the note',
  edit: 'Edit',
  save: 'Save',
  cancel: 'Cancel',
  select: 'Select a note',
  collapseList: 'Hide notes',
  expandList: 'Show notes',
  paperEmpty: 'This paper has no notes yet',
  find: 'Find',
  replace: 'Replace',
  findNext: 'Next',
  findPrevious: 'Previous',
  replaceOne: 'Replace',
  replaceAll: 'Replace all',
  bold: 'Bold',
  italic: 'Italic',
  strike: 'Strikethrough',
  code: 'Code',
  highlight: 'Highlight',
  heading: 'Heading',
  heading1: 'Heading 1',
  heading2: 'Heading 2',
  heading3: 'Heading 3',
  bulletList: 'Bulleted list',
  numberedList: 'Numbered list',
  todoList: 'Todo list',
  quote: 'Quote',
  callout: 'Callout',
  calloutType: 'Change callout type',
  calloutTitlePlaceholder: 'Callout title',
  calloutNote: 'Note',
  calloutTip: 'Tip',
  calloutImportant: 'Important',
  calloutWarning: 'Warning',
  calloutCaution: 'Caution',
  calloutAbstract: 'Abstract',
  calloutInfo: 'Info',
  calloutTodo: 'Todo',
  calloutSuccess: 'Success',
  calloutQuestion: 'Question',
  calloutDanger: 'Danger',
  calloutExample: 'Example',
  calloutQuote: 'Quote',
  codeBlock: 'Code block',
  copyCode: 'Copy code',
  copied: 'Copied',
  mermaidDiagram: 'Mermaid diagram',
  mermaidPreview: 'Preview',
  mermaidCode: 'Code',
  mermaidSplit: 'Split',
  mermaidCopySource: 'Copy source',
  mermaidCopySvg: 'Copy SVG',
  mermaidFullscreen: 'Fullscreen',
  mermaidExitFullscreen: 'Exit fullscreen',
  mermaidZoomIn: 'Zoom in',
  mermaidZoomOut: 'Zoom out',
  mermaidResetZoom: 'Reset zoom',
  mermaidFit: 'Fit to view',
  mermaidError: 'Mermaid syntax error — check diagram source',
  image: 'Image',
  uploadImage: 'Upload image',
  imageUploading: 'Uploading image…',
  imageUploadFailed: 'Could not upload image',
  imageCaptionPlaceholder: 'Add image caption…',
  imageWidth: 'Image width',
  imageResetWidth: 'Auto width',
  columns2: '2-column layout',
  columns3: '3-column layout',
  addColumn: 'Add column',
  unwrapColumns: 'Unwrap columns',
  horizontalRule: 'Divider',
  link: 'Link',
  wikilink: 'Wikilink',
  wikiSuggestTitle: 'Link or embed vault item',
  wikiSuggestEmpty: 'No matching targets',
  wikiSuggestHint: '↑↓ Select · Enter insert · | alias · Esc close',
  wikiKindNote: 'Note',
  wikiKindPaper: 'Paper',
  wikiKindAnnotation: 'Annotation',
  wikiKindImage: 'Image',
  embedLoading: 'Loading embedded content…',
  embedMissing: 'Embedded target not found',
  embedMaxDepth: 'Maximum embed nesting depth reached',
  locateInPdf: 'Locate in PDF',
  openNote: 'Open note',
  pageBadge: 'p. {page}',
  slashMenuLabel: 'Insert block commands',
  slashEmpty: 'No matching commands',
  findClose: 'Close find',
  findToggleReplace: 'Toggle replace',
  findNoResults: 'No results',
  outline: 'Outline',
  outlineEmpty: 'No headings in this note',
  dragBlock: 'Drag to reorder block',
  insertBlockBelow: 'Insert block below',
  table: 'Table',
  equation: 'Equation',
  inlineEquation: 'Inline equation',
  equationPlaceholder: 'TeX, e.g. \\ce{H2O}',
  equationDone: 'Done',
  sourceMode: 'Show Markdown source',
  richMode: 'Back to rich text',
  sourceLabel: 'Markdown source',
  words: 'words',
  characters: 'characters',
  sendToChat: 'Add to chat',
  sendSelectionToChat: 'Add selection to chat',
  sentToChat: 'Added to chat',
  sendFailed: 'Could not add to chat',
  properties: 'Properties',
  editInSource: 'Edit in source',
  addProperty: 'Add property',
  removeProperty: 'Delete property',
  propertyKeyPlaceholder: 'Property name',
  propertyValuePlaceholder: 'Value',
  propertyItemPlaceholder: 'Type and press Enter…',
  propertyType: 'Property type',
  propertyTypeText: 'Text',
  propertyTypeList: 'List / Tags',
  propertyTypeCheckbox: 'Checkbox',
  propertyTypeDate: 'Date',
  propertyYamlMode: 'YAML source',
  propertyFormMode: 'Form view',
  propertyComplexFallback: 'Complex YAML — editing as raw source',
  exportNote: 'Export note',
  exportTitle: 'Export Note',
  exportFormat: 'Format',
  exportFormatPng: 'PNG Long Image',
  exportFormatPdf: 'Searchable PDF Document',
  exportFormatMd: 'Markdown (.md)',
  exportExpandEmbeds: 'Expand embedded cards',
  exportIncludeFrontmatter: 'Include YAML frontmatter',
  exportWatermark: 'Include footer watermark',
  exportConfirm: 'Export',
  exporting: 'Exporting…',
  exportFailed: 'Export failed',
  workspaceFollowing: 'Active workspace',
  newNote: 'New note',
  newFolder: 'New folder',
  newNoteIn: 'New note in this folder',
  rename: 'Rename',
  delete: 'Delete',
  deleteConfirm: 'Delete “{name}”? This cannot be undone.',
  search: 'Search notes',
  clearSearch: 'Clear search',
  noMatches: 'No matching notes',
  namePlaceholder: 'Name',
  folderPlaceholder: 'Folder name',
  exists: 'A file with this name already exists',
  invalidName: 'Invalid name',
  createFailed: 'Could not create',
  renameFailed: 'Could not rename',
  deleteFailed: 'Could not delete',
  unsupported: 'Update the Agentero host to use this action',
  mainNote: 'Main note',
  paperNotes: 'Paper notes',
  switchNote: 'Switch note',
  untitled: 'Untitled',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Notes panel copy. */
    'agentero.notes': keyof typeof zh
  }

  interface SlotMap {
    /** Notes column beside an open PDF. Declared by the PDF panel. */
    'agentero.pdf.notes': {
      kind: 'single'
      scope: 'session'
      owner: { paperPath: string }
    }
  }
}

interface AgenteroSource {
  request(url: string, init?: RequestInit): Promise<Response>
  requestForSession?(sessionId: string | undefined, url: string, init?: RequestInit): Promise<Response>
  registerOpener?(kind: 'paper' | 'note', opener: (id: string) => void): () => void
  open?(kind: 'paper' | 'note', id: string): boolean
}

interface SessionsSnapshot {
  byId?: Record<string, { cwd?: string } | undefined>
}

interface SessionsService {
  list?: {
    getSnapshot(): SessionsSnapshot
    subscribe(listener: () => void): () => void
  }
}

function errorText(body: unknown): string | undefined {
  if (body === null || typeof body !== 'object' || !('error' in body)) return undefined
  const error = body.error
  if (typeof error === 'string' && error.trim() !== '') return error
  if (error !== null && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message
  }
  return undefined
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  return typeof value === 'string' ? value : ''
}

function numberField(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function listingFrom(body: unknown): NotesListing {
  const record = recordOf(body)
  if (record === undefined || !Array.isArray(record.notes)) throw new Error('invalid notes response')
  const notes: NoteListItem[] = []
  for (const item of record.notes) {
    const entry = recordOf(item)
    if (entry === undefined) continue
    const path = stringField(entry, 'path')
    if (path === '') continue
    notes.push({ path, title: stringField(entry, 'title') })
  }
  const folders = Array.isArray(record.folders)
    ? record.folders.filter((item): item is string => typeof item === 'string' && item !== '')
    : []
  return { notes, folders }
}

function noteFileFrom(body: unknown): NoteFile {
  const record = recordOf(body)
  const path = record === undefined ? '' : stringField(record, 'path')
  const text = record !== undefined && typeof record.text === 'string' ? record.text : undefined
  if (path === '' || text === undefined) throw new Error('invalid notes response')
  return { path, text }
}

function pathFrom(body: unknown, fallback: string): { path: string } {
  const record = recordOf(body)
  const path = record === undefined ? '' : stringField(record, 'path') || stringField(record, 'to')
  return { path: path === '' ? fallback : path }
}

function paperNotesFrom(body: unknown, paperDir: string): PaperNoteItem[] | undefined {
  const record = recordOf(body)
  if (record === undefined || !Array.isArray(record.notes)) return undefined
  const prefix = `${paperDir}/`
  const notes: PaperNoteItem[] = []
  for (const item of record.notes) {
    const entry = recordOf(item)
    if (entry === undefined) continue
    const path = stringField(entry, 'path')
    if (!path.startsWith(prefix) || path.slice(prefix.length).includes('/') || !/\.md$/i.test(path)) continue
    const name = stringField(entry, 'name') || path.slice(prefix.length)
    notes.push({
      path,
      name,
      title: stringField(entry, 'title'),
      isDefault: entry.isDefault === true || name === 'NOTES.md',
    })
  }
  if (notes.length === 0 && typeof record.paperPath !== 'string') return undefined
  return notes.sort((left, right) => Number(right.isDefault) - Number(left.isDefault) || left.name.localeCompare(right.name))
}

function wikiTargetsFrom(body: unknown): WikiTargetItem[] {
  const record = recordOf(body)
  if (record === undefined || !Array.isArray(record.items)) return []
  const items: WikiTargetItem[] = []
  for (const raw of record.items) {
    const entry = recordOf(raw)
    if (entry === undefined) continue
    const target = stringField(entry, 'target')
    if (target === '') continue
    const rawKind = stringField(entry, 'kind')
    const kind: WikiTargetItem['kind'] =
      rawKind === 'paper' || rawKind === 'annotation' || rawKind === 'image' ? rawKind : 'note'
    items.push({
      kind,
      target,
      title: stringField(entry, 'title') || target,
      ...(stringField(entry, 'subtitle') !== '' ? { subtitle: stringField(entry, 'subtitle') } : {}),
      ...(stringField(entry, 'paperPath') !== '' ? { paperPath: stringField(entry, 'paperPath') } : {}),
      ...(numberField(entry, 'page') !== undefined ? { page: numberField(entry, 'page') } : {}),
      ...(stringField(entry, 'markId') !== '' ? { markId: stringField(entry, 'markId') } : {}),
      ...(stringField(entry, 'excerpt') !== '' ? { excerpt: stringField(entry, 'excerpt') } : {}),
    })
  }
  return items
}

function wikiResolveFrom(body: unknown): WikiResolveResult {
  const record = recordOf(body)
  if (record === undefined) return { kind: 'missing' }
  const rawKind = stringField(record, 'kind')
  const kind: WikiResolveResult['kind'] =
    rawKind === 'note' || rawKind === 'paper' || rawKind === 'annotation' || rawKind === 'image'
      ? rawKind
      : 'missing'
  return {
    kind,
    ...(stringField(record, 'path') !== '' ? { path: stringField(record, 'path') } : {}),
    ...(stringField(record, 'paperPath') !== '' ? { paperPath: stringField(record, 'paperPath') } : {}),
    ...(stringField(record, 'title') !== '' ? { title: stringField(record, 'title') } : {}),
    ...(typeof record.content === 'string' ? { content: record.content } : {}),
    ...(numberField(record, 'page') !== undefined ? { page: numberField(record, 'page') } : {}),
    ...(record.mark !== undefined ? { mark: record.mark } : {}),
    ...(stringField(record, 'assetUrl') !== '' ? { assetUrl: stringField(record, 'assetUrl') } : {}),
  }
}

function assetUploadFrom(body: unknown): AssetUploadResult {
  const record = recordOf(body)
  if (record === undefined) throw new Error('invalid notes response')
  const path = stringField(record, 'path')
  const markdownPath = stringField(record, 'markdownPath') || path
  const url = stringField(record, 'url')
  if (path === '' && markdownPath === '') throw new Error('invalid notes response')
  return { path: path || markdownPath, markdownPath, url }
}

async function bodyOf(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => '')
  if (text.trim() === '') return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

function failure(response: Response, body: unknown): Error {
  if (response.status === 409) return Object.assign(new Error(errorText(body) ?? 'exists'), { status: 409 })
  if (response.status === 405 || (response.status === 404 && errorText(body) === undefined)) return new Error('unsupported')
  return new Error(errorText(body) ?? (response.ok ? 'invalid notes response' : ''))
}

function fileUrl(notePath: string): string {
  return `/agentero/api/notes/file?${new URLSearchParams({ path: notePath }).toString()}`
}

const CHAT_LIMIT = 40_000
const ASSET_CACHE_LIMIT = 64

/** Browser plugin name. */
export const name = 'agentero-ink-notes'

/**
 * Slot, locale and sidebar services. The panels receive note IO through their
 * inject face and do not take the plugin context.
 */
export const inject = ['agentero', 'slots', 'locale', 'sidebarRight', 'sidebarRightTabs']

/**
 * Register the notes library as one page in the session's right sidebar and
 * the paper-note rail beside an open PDF.
 * @param ctx - Browser plugin context.
 */
export function apply(ctx: Context): void {
  let source: AgenteroSource | undefined
  const agentero = (): AgenteroSource | undefined => source ??= ctx.get('agentero') as AgenteroSource | undefined
  const sessions = (): SessionsService | undefined => ctx.get('sessions') as SessionsService | undefined

  const getSessionCwd = (sessionId: string | undefined): string | undefined => {
    if (sessionId === undefined || sessionId === '') return undefined
    const cwd = sessions()?.list?.getSnapshot()?.byId?.[sessionId]?.cwd
    return typeof cwd === 'string' && cwd.trim() !== '' ? cwd.trim() : undefined
  }

  const subscribeSessionWorkspace = (
    sessionId: string | undefined,
    listener: (cwd: string | undefined) => void,
  ): (() => void) => {
    const list = sessions()?.list
    if (sessionId === undefined || sessionId === '' || list === undefined) return () => {}
    let previous = getSessionCwd(sessionId)
    return list.subscribe(() => {
      const next = getSessionCwd(sessionId)
      if (next !== previous) {
        previous = next
        listener(next)
      }
    })
  }

  const requestForSession = (
    sessionId: string | undefined,
    url: string,
    init?: RequestInit,
  ): Promise<Response> => {
    const client = agentero()
    if (client === undefined) return Promise.reject(new Error('vault is not configured'))
    const cwd = getSessionCwd(sessionId)
    const headers = new Headers(init?.headers)
    if (cwd !== undefined && !headers.has('x-agentero-workspace')) {
      headers.set('x-agentero-workspace', encodeURIComponent(cwd))
    }
    const mergedInit: RequestInit = { ...init, headers }
    if (typeof client.requestForSession === 'function') {
      return client.requestForSession(sessionId, url, mergedInit)
    }
    return client.request(url, mergedInit)
  }

  const assetCache = new Map<string, Promise<string | null>>()
  let cjkFontPromise: Promise<Uint8Array | null> | undefined

  ctx.effect(() => ctx.locale.register(NS, { zh, en }))
  const t = ctx.locale.bind(NS)

  const openNotePath = (notePath: string): boolean => {
    const clean = notePath.split('#')[0] ?? notePath
    const paperDir = paperDirOfNote(clean)
    if (paperDir !== undefined) {
      rememberPaperNote(paperDir, clean)
      requestNote(clean)
      return agentero()?.open?.('paper', paperDir) ?? false
    }
    requestNote(clean)
    ctx.sidebarRight.openTab(TAB_KIND)
    return true
  }

  const faceCache = new Map<string, NotesFace & NotesChat>()

  const faceFor = (rawSessionId: unknown): NotesFace & NotesChat => {
    const sessionKey = rawSessionId === undefined || rawSessionId === null ? '' : String(rawSessionId)
    const existing = faceCache.get(sessionKey)
    if (existing !== undefined) return existing

    const sessionId = sessionKey === '' ? undefined : sessionKey

    const call = async (url: string, init?: RequestInit): Promise<unknown> => {
      const response = await requestForSession(sessionId, url, { cache: 'no-store', ...init })
      const body = await bodyOf(response)
      if (!response.ok) throw failure(response, body)
      return body
    }

    const postFile = (payload: Record<string, unknown>): Promise<unknown> => call('/agentero/api/notes/file', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })

    const revisions = new Map<string, string>()
    const noteKey = (path: string) => JSON.stringify([sessionId, getSessionCwd(sessionId), path])
    const bound: NotesFace & NotesChat = {
      getWorkspaceCwd: () => getSessionCwd(sessionId),
      subscribeWorkspace: listener => subscribeSessionWorkspace(sessionId, listener),
      async loadNotes() {
        return listingFrom(await call('/agentero/api/notes'))
      },
      async readNote(notePath) {
        const key = noteKey(notePath)
        const body = await call(fileUrl(notePath))
        const file = noteFileFrom(body)
        try {
          const draft = sessionStorage.getItem('agentero-draft:' + key)
          if (draft !== null && draft !== file.text) file.draft = draft
        } catch { /* private browsing */ }
        revisions.set(key, (body as {revision?:string}).revision ?? 'missing')
        return file
      },
      async writeNote(notePath, text) {
        const key = noteKey(notePath)
        const revision = revisions.get(key) ?? 'missing'
        try {
          const saved = await call(fileUrl(notePath), {
            method: 'PUT',
            headers: { 'content-type': 'application/json', 'if-match': revision },
            body: JSON.stringify({ text }),
          })
          const path = pathFrom(saved, notePath)
          try { sessionStorage.removeItem('agentero-draft:' + key) } catch { /* private browsing */ }
          revisions.set(key, (saved as {revision?:string}).revision ?? 'missing')
          return path
        } catch (error) {
          try { sessionStorage.setItem('agentero-draft:' + key, text) } catch { /* editor still holds text */ }
          throw error
        }
      },
      async createNote(notePath, text = '') {
        try {
          return pathFrom(await postFile({ op: 'create', path: notePath, text }), notePath)
        } catch (error) {
          if (!(error instanceof Error) || error.message !== 'unsupported') throw error
          const exists = await bound.readNote(notePath).then(() => true, () => false)
          if (exists) throw new Error('exists')
          return bound.writeNote(notePath, text)
        }
      },
      async createFolder(folderPath) {
        return pathFrom(await postFile({ op: 'mkdir', path: folderPath }), folderPath)
      },
      async renameNote(from, to) {
        const oldKey = noteKey(from)
        const newKey = noteKey(to)
        const result = pathFrom(await postFile({ op: 'rename', from, to }), to)
        const previous = revisions.get(oldKey)
        if (previous) revisions.set(newKey, previous)
        revisions.delete(oldKey)
        return result
      },
      async deleteNote(notePath) {
        try {
          await call(fileUrl(notePath), { method: 'DELETE' })
        } catch (error) {
          if (!(error instanceof Error) || error.message !== 'unsupported') throw error
          await postFile({ op: 'delete', path: notePath })
        }
      },
      async listPaperNotes(paperPath) {
        const paperDir = paperPath.replaceAll('\\', '/').replace(/\/+$/, '')
        try {
          const body = await call(`/agentero/api/notes?${new URLSearchParams({ paper: paperDir }).toString()}`)
          return paperNotesFrom(body, paperDir)
        } catch {
          return undefined
        }
      },
      async searchWikiTargets(query = '') {
        const params = query.trim() === '' ? '' : `?${new URLSearchParams({ q: query.trim() }).toString()}`
        try {
          return wikiTargetsFrom(await call(`/agentero/api/wiki/targets${params}`))
        } catch {
          return []
        }
      },
      async resolveWikiTarget(target) {
        const trimmed = target.trim()
        if (trimmed === '') return { kind: 'missing' }
        try {
          const url = `/agentero/api/wiki/resolve?${new URLSearchParams({ target: trimmed }).toString()}`
          return wikiResolveFrom(await call(url))
        } catch {
          return { kind: 'missing' }
        }
      },
      async uploadNoteAsset(params) {
        const body = await call('/agentero/api/notes/asset', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(params),
        })
        return assetUploadFrom(body)
      },
      async fetchAssetDataUrl(urlOrVaultPath) {
        const trimmed = urlOrVaultPath.trim()
        if (trimmed === '') return null
        if (/^(?:data:|blob:|https?:)/i.test(trimmed)) return trimmed
        const cwd = getSessionCwd(sessionId) ?? ''
        const cacheKey = `${cwd}\u0000${trimmed}`
        const cached = assetCache.get(cacheKey)
        if (cached !== undefined) return cached
        const url = trimmed.startsWith('/agentero/api/')
          ? trimmed
          : `/agentero/api/notes/asset?${new URLSearchParams({ path: trimmed }).toString()}`
        const pending = requestForSession(sessionId, url, { cache: 'no-store' })
          .then(async (response) => {
            if (!response.ok) return null
            const blob = await response.blob()
            if (blob.size === 0) return null
            return blobToDataUrl(blob)
          })
          .catch(() => null)
          .then((result) => {
            if (result === null) assetCache.delete(cacheKey)
            return result
          })
        assetCache.set(cacheKey, pending)
        if (assetCache.size > ASSET_CACHE_LIMIT) {
          const oldest = assetCache.keys().next().value
          if (oldest !== undefined) assetCache.delete(oldest)
        }
        return pending
      },
      async fetchCjkFont() {
        cjkFontPromise ??= requestForSession(sessionId, '/agentero/api/pdf/cjk-font')
          .then(async (response) => {
            if (!response.ok) return null
            const buffer = await response.arrayBuffer()
            return buffer.byteLength > 0 ? new Uint8Array(buffer) : null
          })
          .catch(() => null)
        return cjkFontPromise
      },
      openTarget(kind, id) {
        if (kind === 'note') return openNotePath(id)
        return agentero()?.open?.('paper', id) ?? false
      },
      async sendToChat(text) {
        const body = text.length > CHAT_LIMIT ? `${text.slice(0, CHAT_LIMIT)}\n…` : text
        await call('/agentero/api/context', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: sessionKey, text: body }),
        })
      },
    }

    faceCache.set(sessionKey, bound)
    if (faceCache.size > 32) {
      const oldest = faceCache.keys().next().value
      if (oldest !== undefined) faceCache.delete(oldest)
    }
    return bound
  }

  // Leaving the page or hiding the tab flushes every pending draft.
  ctx.effect(() => {
    const flush = (): void => { void flushAutosaves() }
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', flush)
    }
  })

  // `agentero.open('note', path)`: Vault notes open in the notes page; paper
  // notes open the paper, whose rail switches to that note.
  ctx.effect(() => {
    const client = agentero()
    if (client?.registerOpener === undefined) return () => {}
    return client.registerOpener('note', (notePath) => {
      openNotePath(notePath)
    })
  })

  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB_ID,
    kind: TAB_KIND,
    title: () => t('title'),
    guide: [{
      id: 'notes',
      order: 50,
      title: () => t('title'),
      description: () => t('guideDescription'),
      icon: NotesArtwork,
    }],
  }))
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: TAB_ID,
    locale: NS,
    inject: sessionId => faceFor(sessionId),
  }, NotesPanel)))
  ctx.effect(() => ctx.slots.inject('agentero.pdf.notes', () => ctx.slots.register({
    name: 'agentero.pdf.notes',
    locale: NS,
    inject: sessionId => faceFor(sessionId),
  }, PaperNotes)))
}
