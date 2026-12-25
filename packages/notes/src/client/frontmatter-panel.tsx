import {
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Code2,
  List,
  Plus,
  Trash2,
  Type,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { cn } from './cn'
import {
  convertPropertyKind,
  countFrontmatterProperties,
  createEmptyProperty,
  frontmatterInterior,
  parseFrontmatterProperties,
  serializeFrontmatterProperties,
  wrapFrontmatter,
  type FrontmatterProperty,
  type FrontmatterPropertyKind,
} from './frontmatter'
import type { NotesT } from './note-doc-context'

type PropertyRow = FrontmatterProperty & { id: string }

let nextRowId = 1
function makeRowId(): string {
  nextRowId += 1
  return `fm-row-${nextRowId}`
}

function toRows(properties: readonly FrontmatterProperty[]): PropertyRow[] {
  return properties.map(prop => ({ ...prop, id: makeRowId() }))
}

function stripIds(rows: readonly PropertyRow[]): FrontmatterProperty[] {
  return rows.map(({ id: _id, ...rest }) => rest)
}

const LIST_DEFAULT_KEYS = new Set(['tags', 'aliases', 'cssclasses'])

const TYPE_OPTIONS: readonly {
  kind: FrontmatterPropertyKind
  icon: typeof Type
  labelKey: 'propertyTypeText' | 'propertyTypeList' | 'propertyTypeCheckbox' | 'propertyTypeDate'
}[] = [
  { kind: 'scalar', icon: Type, labelKey: 'propertyTypeText' },
  { kind: 'list', icon: List, labelKey: 'propertyTypeList' },
  { kind: 'checkbox', icon: CheckSquare, labelKey: 'propertyTypeCheckbox' },
  { kind: 'date', icon: Calendar, labelKey: 'propertyTypeDate' },
]

export function FrontmatterPanel({
  raw,
  expanded,
  t,
  onExpandedChange,
  onFrontmatterChange,
}: {
  raw: string
  expanded: boolean
  t: NotesT
  onExpandedChange: (open: boolean) => void
  onFrontmatterChange: (nextRaw: string) => void
}): ReactNode {
  const interior = useMemo(() => frontmatterInterior(raw), [raw])
  const parsed = useMemo(() => parseFrontmatterProperties(interior), [interior])
  const count = useMemo(() => countFrontmatterProperties(interior, parsed), [interior, parsed])

  const [yamlMode, setYamlMode] = useState<boolean>(() => !parsed.ok)
  const [rows, setRows] = useState<PropertyRow[]>(() => (parsed.ok ? toRows(parsed.properties) : []))
  const [yamlDraft, setYamlDraft] = useState(interior)

  useEffect(() => {
    if (!parsed.ok) {
      setYamlMode(true)
      setYamlDraft(interior)
      return
    }
    setYamlDraft(interior)
    setRows((prev) => {
      if (prev.some(row => row.key.trim() === '')) return prev
      const currentSerialized = serializeFrontmatterProperties(stripIds(prev))
      if (currentSerialized === interior) return prev
      return toRows(parsed.properties)
    })
  }, [interior, parsed])

  if (raw === '' && !expanded) return null

  const commitRows = (nextRows: PropertyRow[]): void => {
    setRows(nextRows)
    const valid = stripIds(nextRows).filter(prop => prop.key.trim() !== '')
    onFrontmatterChange(wrapFrontmatter(serializeFrontmatterProperties(valid)))
  }

  const handleAddProperty = (): void => {
    onExpandedChange(true)
    const existingKeys = new Set(rows.map(r => r.key.trim().toLowerCase()))
    const defaultKey = !existingKeys.has('tags') && rows.length === 0 ? 'tags' : ''
    const nextRow: PropertyRow = {
      ...createEmptyProperty(defaultKey),
      id: makeRowId(),
    }
    commitRows([...rows, nextRow])
  }

  const showRawYaml = yamlMode || !parsed.ok

  return (
    <div
      data-frontmatter-panel
      className="shrink-0 border-b border-border/70 bg-muted/20 px-3 py-1.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          className="inline-flex items-center gap-1 font-medium text-muted-foreground hover:text-foreground"
          onClick={() => { onExpandedChange(!expanded) }}
        >
          {expanded ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
          <span>{t('properties')}</span>
          {count > 0 ? (
            <span className="rounded bg-muted px-1.5 py-0.2 text-[11px] tabular-nums">{count}</span>
          ) : null}
        </button>

        <div className="flex items-center gap-1.5">
          {expanded && !showRawYaml ? (
            <button
              type="button"
              className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={handleAddProperty}
            >
              <Plus className="size-3" aria-hidden />
              <span>{t('addProperty')}</span>
            </button>
          ) : null}
          {expanded && parsed.ok ? (
            <button
              type="button"
              title={showRawYaml ? t('propertyFormMode') : t('propertyYamlMode')}
              className={cn(
                'inline-flex h-5 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground',
                showRawYaml && 'bg-muted text-foreground',
              )}
              onClick={() => {
                if (showRawYaml) {
                  const reparsed = parseFrontmatterProperties(yamlDraft)
                  if (reparsed.ok) {
                    setRows(toRows(reparsed.properties))
                    setYamlMode(false)
                  }
                } else {
                  setYamlDraft(interior)
                  setYamlMode(true)
                }
              }}
            >
              <Code2 className="size-3" aria-hidden />
              <span>{showRawYaml ? t('propertyFormMode') : t('propertyYamlMode')}</span>
            </button>
          ) : null}
        </div>
      </div>

      {expanded ? (
        showRawYaml ? (
          <div className="mt-1.5 flex flex-col gap-1">
            {!parsed.ok && interior.trim() !== '' ? (
              <p className="m-0 text-[11px] text-muted-foreground">{t('propertyComplexFallback')}</p>
            ) : null}
            <textarea
              value={yamlDraft}
              spellCheck={false}
              aria-label={t('propertyYamlMode')}
              rows={Math.min(10, Math.max(3, yamlDraft.split('\n').length + 1))}
              className="w-full resize-y rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-foreground text-xs leading-relaxed outline-none focus-visible:ring-1 focus-visible:ring-ring"
              onChange={(event) => {
                const nextYaml = event.target.value
                setYamlDraft(nextYaml)
                onFrontmatterChange(wrapFrontmatter(nextYaml))
              }}
            />
          </div>
        ) : (
          <div className="mt-1.5 flex flex-col gap-1">
            {rows.map((row, idx) => (
              <FrontmatterRowEditor
                key={row.id}
                property={row}
                t={t}
                onChange={(next) => {
                  commitRows(rows.map((item, i) => (i === idx ? { ...next, id: row.id } : item)))
                }}
                onRemove={() => {
                  commitRows(rows.filter((_item, i) => i !== idx))
                }}
              />
            ))}
            <div className="pt-0.5">
              <button
                type="button"
                className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-muted-foreground text-xs hover:bg-muted hover:text-foreground"
                onClick={handleAddProperty}
              >
                <Plus className="size-3" aria-hidden />
                <span>{t('addProperty')}</span>
              </button>
            </div>
          </div>
        )
      ) : null}
    </div>
  )
}

function FrontmatterRowEditor({
  property,
  t,
  onChange,
  onRemove,
}: {
  property: FrontmatterProperty
  t: NotesT
  onChange: (next: FrontmatterProperty) => void
  onRemove: () => void
}): ReactNode {
  const [typeMenuOpen, setTypeMenuOpen] = useState(false)
  const [chipDraft, setChipDraft] = useState('')
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!typeMenuOpen) return
    const onDown = (event: MouseEvent): void => {
      if (menuRef.current !== null && !menuRef.current.contains(event.target as Node)) {
        setTypeMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => { document.removeEventListener('mousedown', onDown) }
  }, [typeMenuOpen])

  const TypeIcon = TYPE_OPTIONS.find(opt => opt.kind === property.kind)?.icon ?? Type

  const commitChip = (): void => {
    const cleaned = chipDraft.trim()
    if (cleaned === '') return
    if (!property.items.includes(cleaned)) {
      onChange({
        ...property,
        kind: 'list',
        items: [...property.items, cleaned],
      })
    }
    setChipDraft('')
  }

  return (
    <div className="group/prop flex items-start gap-1.5">
      <div ref={menuRef} className="relative shrink-0 pt-0.5">
        <button
          type="button"
          title={t('propertyType')}
          aria-label={t('propertyType')}
          aria-expanded={typeMenuOpen}
          className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => { setTypeMenuOpen(open => !open) }}
        >
          <TypeIcon className="size-3.5" aria-hidden />
        </button>
        {typeMenuOpen ? (
          <div
            role="menu"
            className="absolute top-full left-0 z-50 mt-1 w-36 overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
          >
            {TYPE_OPTIONS.map((opt) => {
              const OptIcon = opt.icon
              const active = opt.kind === property.kind
              return (
                <button
                  key={opt.kind}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={cn(
                    'flex h-6 w-full items-center gap-2 rounded px-2 text-left text-xs hover:bg-accent hover:text-accent-foreground',
                    active && 'bg-accent/60 font-medium',
                  )}
                  onClick={() => {
                    setTypeMenuOpen(false)
                    onChange(convertPropertyKind(property, opt.kind))
                  }}
                >
                  <OptIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="flex-1 truncate">{t(opt.labelKey)}</span>
                  {active ? <Check className="size-3 shrink-0" aria-hidden /> : null}
                </button>
              )
            })}
          </div>
        ) : null}
      </div>

      <input
        type="text"
        value={property.key}
        spellCheck={false}
        placeholder={t('propertyKeyPlaceholder')}
        aria-label={t('propertyKeyPlaceholder')}
        className="h-7 w-24 shrink-0 rounded border border-transparent bg-transparent px-1.5 font-mono text-muted-foreground text-xs outline-none hover:border-border focus-visible:border-ring focus-visible:bg-background focus-visible:text-foreground"
        onChange={(event) => {
          const nextKey = event.target.value
          const autoList = property.key === ''
            && property.value === ''
            && property.items.length === 0
            && LIST_DEFAULT_KEYS.has(nextKey.trim().toLowerCase())
          onChange({
            ...property,
            key: nextKey,
            ...(autoList ? { kind: 'list' } : {}),
          })
        }}
      />

      <div className="min-w-0 flex-1">
        {property.kind === 'list' ? (
          <div className="flex min-h-7 flex-wrap items-center gap-1 rounded border border-transparent px-1.5 py-0.5 hover:border-border focus-within:border-ring focus-within:bg-background">
            {property.items.map(item => (
              <span
                key={item}
                className="inline-flex max-w-full items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-foreground text-xs"
              >
                <span className="truncate">{item}</span>
                <button
                  type="button"
                  aria-label={`${t('delete')} ${item}`}
                  className="inline-flex size-3.5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    onChange({
                      ...property,
                      items: property.items.filter(entry => entry !== item),
                    })
                  }}
                >
                  <X className="size-2.5" aria-hidden />
                </button>
              </span>
            ))}
            <input
              type="text"
              value={chipDraft}
              spellCheck={false}
              placeholder={t('propertyItemPlaceholder')}
              aria-label={t('propertyItemPlaceholder')}
              className="h-5 min-w-24 flex-1 bg-transparent text-foreground text-xs outline-none placeholder:text-muted-foreground/60"
              onChange={(event) => { setChipDraft(event.target.value) }}
              onBlur={commitChip}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ',') {
                  event.preventDefault()
                  commitChip()
                } else if (event.key === 'Backspace' && chipDraft === '' && property.items.length > 0) {
                  onChange({
                    ...property,
                    items: property.items.slice(0, -1),
                  })
                }
              }}
            />
          </div>
        ) : property.kind === 'checkbox' ? (
          <label className="inline-flex h-7 cursor-pointer items-center px-1.5">
            <input
              type="checkbox"
              checked={property.value === 'true'}
              aria-label={t('propertyTypeCheckbox')}
              className="size-3.5 accent-primary"
              onChange={(event) => {
                onChange({
                  ...property,
                  kind: 'checkbox',
                  value: event.target.checked ? 'true' : 'false',
                  items: [],
                })
              }}
            />
          </label>
        ) : property.kind === 'date' ? (
          <input
            type="date"
            value={property.value}
            aria-label={t('propertyTypeDate')}
            className="h-7 w-full rounded border border-transparent bg-transparent px-1.5 text-foreground text-xs outline-none hover:border-border focus-visible:border-ring focus-visible:bg-background"
            onChange={(event) => {
              onChange({
                ...property,
                kind: 'date',
                value: event.target.value,
                items: [],
              })
            }}
          />
        ) : (
          <input
            type="text"
            value={property.value}
            spellCheck={false}
            placeholder={t('propertyValuePlaceholder')}
            aria-label={t('propertyValuePlaceholder')}
            className="h-7 w-full rounded border border-transparent bg-transparent px-1.5 text-foreground text-xs outline-none hover:border-border focus-visible:border-ring focus-visible:bg-background"
            onChange={(event) => {
              onChange({ ...property, value: event.target.value })
            }}
          />
        )}
      </div>

      <button
        type="button"
        title={t('removeProperty')}
        aria-label={t('removeProperty')}
        className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-destructive focus-visible:opacity-100 group-hover/prop:opacity-100"
        onClick={onRemove}
      >
        <Trash2 className="size-3.5" aria-hidden />
      </button>
    </div>
  )
}
