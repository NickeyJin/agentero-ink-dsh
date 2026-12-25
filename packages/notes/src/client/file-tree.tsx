import {
  ChevronRightIcon,
  FileIcon,
  FilePlus2,
  FolderIcon,
  FolderOpenIcon,
  Pencil,
  Trash2,
} from 'lucide-react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { cn } from './cn'
import { baseName, noteStem } from './messages'
import type { NoteListItem } from './types'

interface FileTreeContextType {
  selectedPath?: string
  onSelect?: (path: string) => void
}

const FileTreeContext = createContext<FileTreeContextType>({})

export type FileTreeProps = Omit<HTMLAttributes<HTMLDivElement>, 'onSelect'> & {
  selectedPath?: string
  onSelect?: (path: string) => void
}

/** Tree shell. Row chrome matches `ai-elements/file-tree`. */
export function FileTree({
  selectedPath,
  onSelect,
  className,
  children,
  ...props
}: FileTreeProps) {
  const value = useMemo(() => ({ selectedPath, onSelect }), [selectedPath, onSelect])
  return (
    <FileTreeContext.Provider value={value}>
      <div className={cn('text-sm', className)} role="tree" {...props}>
        {children}
      </div>
    </FileTreeContext.Provider>
  )
}

export type FileTreeIconProps = HTMLAttributes<HTMLSpanElement>

export function FileTreeIcon({ className, children, ...props }: FileTreeIconProps) {
  return (
    <span className={cn('shrink-0', className)} {...props}>
      {children}
    </span>
  )
}

export type FileTreeNameProps = HTMLAttributes<HTMLSpanElement>

export function FileTreeName({ className, children, ...props }: FileTreeNameProps) {
  return (
    <span className={cn('truncate', className)} {...props}>
      {children}
    </span>
  )
}

export function FileTreeDisclosureIcon({
  isExpanded,
  icon,
}: {
  isExpanded: boolean
  icon: ReactNode
}) {
  return (
    <span className="relative flex size-4 shrink-0 items-center justify-center">
      <span className="transition-opacity duration-100 group-hover:opacity-0 group-focus-visible:opacity-0">
        {icon}
      </span>
      <ChevronRightIcon
        className={cn(
          'pointer-events-none absolute size-4 text-muted-foreground opacity-0 transition-[opacity,transform] duration-100 group-hover:opacity-100 group-focus-visible:opacity-100',
          isExpanded && 'rotate-90',
        )}
        aria-hidden
      />
    </span>
  )
}

/** Row interaction states shared by the reading tree and the writing sidebar. */
export const FILE_TREE_ROW_STATE =
  'transition-colors duration-75 hover:bg-sidebar-accent/80 active:not-has-[[data-tex-compile]:active]:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand/80'
export const FILE_TREE_ROW_SELECTED_STATE =
  'bg-sidebar-primary/75 text-sidebar-primary-foreground hover:bg-sidebar-primary/85 active:not-has-[[data-tex-compile]:active]:bg-sidebar-primary/90 [&_svg]:text-sidebar-primary-foreground/90'

export type FileTreeFileProps = HTMLAttributes<HTMLDivElement> & {
  path: string
  name: string
  icon?: ReactNode
  depth?: number
  actions?: ReactNode
}

export function FileTreeFile({
  path,
  name,
  icon,
  depth = 0,
  actions,
  className,
  children,
  ...props
}: FileTreeFileProps) {
  const { selectedPath, onSelect } = useContext(FileTreeContext)
  const isSelected = selectedPath === path

  const select = useCallback(() => {
    onSelect?.(path)
  }, [onSelect, path])

  const handleClick = useCallback((event: MouseEvent<HTMLDivElement>) => {
    event.currentTarget.focus()
    select()
  }, [select])

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    select()
  }, [select])

  return (
    <div
      data-path={path}
      style={{ paddingInlineStart: `${12 + depth * 12}px` }}
      className={cn(
        'group flex h-7 min-h-7 cursor-pointer items-center gap-1.5 rounded pe-2',
        FILE_TREE_ROW_STATE,
        isSelected && FILE_TREE_ROW_SELECTED_STATE,
        className,
      )}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      role="treeitem"
      aria-selected={isSelected}
      tabIndex={0}
      {...props}
    >
      {children ?? (
        <>
          <FileTreeIcon>
            {icon ?? <FileIcon className="size-3.5 text-muted-foreground" />}
          </FileTreeIcon>
          <FileTreeName className="min-w-0 flex-1">{name}</FileTreeName>
          {actions !== undefined ? (
            <span className="hidden shrink-0 items-center gap-0.5 group-hover:inline-flex group-focus-within:inline-flex">
              {actions}
            </span>
          ) : null}
        </>
      )}
    </div>
  )
}

export interface TreeFolderNode {
  kind: 'folder'
  path: string
  name: string
  children: TreeNode[]
}

export interface TreeFileNode {
  kind: 'file'
  path: string
  name: string
  title: string
}

export type TreeNode = TreeFolderNode | TreeFileNode

/** Build a sorted folder/file hierarchy rooted under `notes/`. */
export function buildNotesTree(notes: readonly NoteListItem[], folders: readonly string[], query: string): TreeNode[] {
  const needle = query.trim().toLowerCase()
  const filtered = needle === ''
    ? notes
    : notes.filter(note =>
        note.title.toLowerCase().includes(needle)
        || note.path.toLowerCase().includes(needle))
  const filteredFolders = needle === ''
    ? folders
    : folders.filter(folder => folder.toLowerCase().includes(needle))

  const dirMap = new Map<string, TreeFolderNode>()
  const root: TreeNode[] = []

  const ensureFolder = (folderPath: string): TreeFolderNode | undefined => {
    const clean = folderPath.replace(/^\/+|\/+$/g, '')
    if (clean === '' || clean === 'notes') return undefined
    const hit = dirMap.get(clean)
    if (hit !== undefined) return hit
    const segments = clean.split('/')
    const node: TreeFolderNode = {
      kind: 'folder',
      path: clean,
      name: segments[segments.length - 1] ?? clean,
      children: [],
    }
    dirMap.set(clean, node)
    const parentPath = segments.slice(0, -1).join('/')
    const parent = ensureFolder(parentPath)
    if (parent !== undefined) parent.children.push(node)
    else root.push(node)
    return node
  }

  for (const folder of filteredFolders) ensureFolder(folder)

  for (const note of filtered) {
    const segments = note.path.split('/')
    const parentPath = segments.slice(0, -1).join('/')
    const file: TreeFileNode = {
      kind: 'file',
      path: note.path,
      name: noteStem(note.path) || baseName(note.path),
      title: note.title || noteStem(note.path),
    }
    const parent = ensureFolder(parentPath)
    if (parent !== undefined) parent.children.push(file)
    else root.push(file)
  }

  const sortNodes = (list: TreeNode[]): void => {
    list.sort((left, right) => {
      if (left.kind !== right.kind) return left.kind === 'folder' ? -1 : 1
      return left.name.localeCompare(right.name)
    })
    for (const item of list) {
      if (item.kind === 'folder') sortNodes(item.children)
    }
  }
  sortNodes(root)
  return root
}

export function InlineNameInput({
  initialValue,
  placeholder,
  depth = 0,
  onCommit,
  onCancel,
}: {
  initialValue: string
  placeholder?: string
  depth?: number
  onCommit: (value: string) => void
  onCancel: () => void
}): ReactNode {
  const [value, setValue] = useState(initialValue)
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)

  useEffect(() => {
    const input = ref.current
    if (input === null) return
    input.focus()
    input.select()
  }, [])

  const finish = (commit: boolean): void => {
    if (done.current) return
    done.current = true
    if (commit && value.trim() !== '') onCommit(value.trim())
    else onCancel()
  }

  return (
    <div style={{ paddingInlineStart: `${12 + depth * 12}px` }} className="flex h-7 items-center pe-2">
      <input
        ref={ref}
        value={value}
        placeholder={placeholder}
        aria-label={placeholder ?? 'Name'}
        className="h-6 w-full rounded border border-ring bg-background px-1.5 text-foreground text-xs outline-none"
        onChange={(event) => { setValue(event.target.value) }}
        onBlur={() => { finish(true) }}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Enter') {
            event.preventDefault()
            finish(true)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            finish(false)
          }
        }}
      />
    </div>
  )
}

export function NotesTreeBranch({
  nodes,
  depth = 0,
  expanded,
  renamingPath,
  creatingIn,
  labels,
  onToggleFolder,
  onStartCreateIn,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onCommitCreate,
  onCancelCreate,
  onDelete,
}: {
  nodes: readonly TreeNode[]
  depth?: number
  expanded: ReadonlySet<string>
  renamingPath?: string
  creatingIn?: { folder: string, kind: 'note' | 'folder' }
  labels: {
    newNoteIn: string
    rename: string
    delete: string
    namePlaceholder: string
    folderPlaceholder: string
  }
  onToggleFolder: (folder: string) => void
  onStartCreateIn: (folder: string) => void
  onStartRename: (path: string) => void
  onCommitRename: (path: string, nextName: string) => void
  onCancelRename: () => void
  onCommitCreate: (folder: string, kind: 'note' | 'folder', name: string) => void
  onCancelCreate: () => void
  onDelete: (path: string) => void
}): ReactNode {
  return (
    <>
      {nodes.map((node) => {
        if (node.kind === 'folder') {
          const isOpen = expanded.has(node.path)
          return (
            <div key={node.path}>
              <div
                role="treeitem"
                aria-expanded={isOpen}
                tabIndex={0}
                style={{ paddingInlineStart: `${12 + depth * 12}px` }}
                className={cn('group flex h-7 min-h-7 cursor-pointer items-center gap-1.5 rounded pe-2', FILE_TREE_ROW_STATE)}
                onClick={() => { onToggleFolder(node.path) }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onToggleFolder(node.path)
                  }
                }}
              >
                <FileTreeDisclosureIcon
                  isExpanded={isOpen}
                  icon={isOpen
                    ? <FolderOpenIcon className="size-3.5 text-muted-foreground" />
                    : <FolderIcon className="size-3.5 text-muted-foreground" />}
                />
                <FileTreeName className="min-w-0 flex-1 font-medium">{node.name}</FileTreeName>
                <span className="hidden shrink-0 items-center group-hover:inline-flex">
                  <RowIconButton
                    label={labels.newNoteIn}
                    onClick={(event) => {
                      event.stopPropagation()
                      onStartCreateIn(node.path)
                    }}
                  >
                    <FilePlus2 className="size-3" />
                  </RowIconButton>
                </span>
              </div>
              {isOpen ? (
                <div>
                  {creatingIn?.folder === node.path ? (
                    <InlineNameInput
                      initialValue=""
                      placeholder={creatingIn.kind === 'folder' ? labels.folderPlaceholder : labels.namePlaceholder}
                      depth={depth + 1}
                      onCommit={(name) => { onCommitCreate(node.path, creatingIn.kind, name) }}
                      onCancel={onCancelCreate}
                    />
                  ) : null}
                  <NotesTreeBranch
                    nodes={node.children}
                    depth={depth + 1}
                    expanded={expanded}
                    renamingPath={renamingPath}
                    creatingIn={creatingIn}
                    labels={labels}
                    onToggleFolder={onToggleFolder}
                    onStartCreateIn={onStartCreateIn}
                    onStartRename={onStartRename}
                    onCommitRename={onCommitRename}
                    onCancelRename={onCancelRename}
                    onCommitCreate={onCommitCreate}
                    onCancelCreate={onCancelCreate}
                    onDelete={onDelete}
                  />
                </div>
              ) : null}
            </div>
          )
        }
        if (renamingPath === node.path) {
          return (
            <InlineNameInput
              key={node.path}
              initialValue={node.name}
              placeholder={labels.namePlaceholder}
              depth={depth}
              onCommit={(nextName) => { onCommitRename(node.path, nextName) }}
              onCancel={onCancelRename}
            />
          )
        }
        return (
          <FileTreeFile
            key={node.path}
            path={node.path}
            name={node.title || node.name}
            title={node.path}
            depth={depth}
            onDoubleClick={(event) => {
              event.stopPropagation()
              onStartRename(node.path)
            }}
            actions={(
              <>
                <RowIconButton
                  label={labels.rename}
                  onClick={(event) => {
                    event.stopPropagation()
                    onStartRename(node.path)
                  }}
                >
                  <Pencil className="size-3" />
                </RowIconButton>
                <RowIconButton
                  label={labels.delete}
                  onClick={(event) => {
                    event.stopPropagation()
                    onDelete(node.path)
                  }}
                >
                  <Trash2 className="size-3" />
                </RowIconButton>
              </>
            )}
          />
        )
      })}
    </>
  )
}

function RowIconButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
  children: ReactNode
}): ReactNode {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-background/40 hover:text-foreground"
      onClick={onClick}
    >
      {children}
    </button>
  )
}
