import { ArrowDown, ArrowUp, CheckSquare, Columns3, Hash, Link2, ListFilter, Loader2, Pencil, Plus, RotateCcw, Trash2, Type, X } from 'lucide-react'
import { Dialog, Popover } from 'radix-ui'
import { useEffect, useState, type ReactNode } from 'react'
import { Button } from './button'
import { Input } from './input'
import { controlButtonClass } from './library-columns'
import { LibraryPopoverContent } from './library-controls'
import {
  createPropertyId,
  CUSTOM_PROPERTY_TYPES,
  parseOptionsInput,
  type CustomPropertyDef,
  type CustomPropertyType,
  type LibraryT,
  type VenueMetricKey,
  type VenueMetricPrefs,
} from './papers'
import { cn, controlReset } from './utils'

export type PropertyDialogDraft =
  | { mode: 'create' }
  | { mode: 'edit', property: CustomPropertyDef }

const TYPE_ICONS: Record<CustomPropertyType, typeof Type> = {
  text: Type,
  number: Hash,
  select: ListFilter,
  checkbox: CheckSquare,
  url: Link2,
}

const TYPE_LABEL_KEYS: Record<CustomPropertyType, 'propTypeText' | 'propTypeNumber' | 'propTypeSelect' | 'propTypeCheckbox' | 'propTypeUrl'> = {
  text: 'propTypeText',
  number: 'propTypeNumber',
  select: 'propTypeSelect',
  checkbox: 'propTypeCheckbox',
  url: 'propTypeUrl',
}

const METRIC_LABELS: Record<VenueMetricKey, 'metricCcf' | 'metricJcr' | 'metricCas' | 'metricIf'> = {
  ccf: 'metricCcf',
  jcr: 'metricJcr',
  cas: 'metricCas',
  if: 'metricIf',
}

export function CustomPropertyDialog({
  t,
  draft,
  existingProperties,
  onClose,
  onSave,
}: {
  t: LibraryT
  draft: PropertyDialogDraft | null
  existingProperties: readonly CustomPropertyDef[]
  onClose: () => void
  onSave: (nextList: CustomPropertyDef[]) => Promise<boolean>
}): ReactNode {
  const open = draft !== null
  const [name, setName] = useState('')
  const [type, setType] = useState<CustomPropertyType>('text')
  const [optionsText, setOptionsText] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (draft === null) return
    if (draft.mode === 'edit') {
      setName(draft.property.name)
      setType(draft.property.type)
      setOptionsText((draft.property.options ?? []).join(', '))
    } else {
      setName('')
      setType('select')
      setOptionsText('')
    }
    setSaving(false)
  }, [draft])

  const submit = async (): Promise<void> => {
    if (draft === null || saving || name.trim() === '') return
    setSaving(true)
    const options = type === 'select' ? parseOptionsInput(optionsText) : undefined
    let nextList: CustomPropertyDef[]
    if (draft.mode === 'edit') {
      nextList = existingProperties.map(item =>
        item.id === draft.property.id
          ? { id: item.id, name: name.trim(), type, ...(options && options.length > 0 ? { options } : {}) }
          : item,
      )
    } else {
      const id = createPropertyId(name.trim(), existingProperties.map(p => p.id))
      nextList = [
        ...existingProperties,
        { id, name: name.trim(), type, ...(options && options.length > 0 ? { options } : {}) },
      ]
    }
    try {
      const ok = await onSave(nextList)
      if (ok) onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next && !saving) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className='agentero-library fixed inset-0 z-50 bg-black/30 backdrop-blur-[1px]' />
        <Dialog.Content
          data-library-custom-property-dialog
          aria-describedby={undefined}
          className='agentero-library agentero-surface fixed top-1/2 left-1/2 z-50 flex w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl outline-none'
          style={{ height: 'auto' }}
          onClick={(event) => { event.stopPropagation() }}
          onKeyDown={(event) => { event.stopPropagation() }}
        >
          <div className='flex items-center justify-between gap-2'>
            <Dialog.Title className='m-0 text-sm font-medium'>
              {t(draft?.mode === 'edit' ? 'editPropertyColumn' : 'addPropertyColumn')}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type='button'
                disabled={saving}
                className={cn(controlReset, 'flex size-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-muted/60 hover:text-foreground')}
                aria-label={t('close')}
              >
                <X className='size-3.5' aria-hidden />
              </button>
            </Dialog.Close>
          </div>

          <form
            className='flex flex-col gap-3'
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            <label className='flex flex-col gap-1 text-xs'>
              <span className='text-muted-foreground'>{t('propertyName')}</span>
              <Input
                autoFocus
                value={name}
                disabled={saving}
                placeholder={t('propertyNamePlaceholder')}
                onChange={(e) => { setName(e.target.value) }}
                className='h-7 text-xs'
              />
            </label>

            <div className='flex flex-col gap-1 text-xs'>
              <span className='text-muted-foreground'>{t('propertyType')}</span>
              <div className='grid grid-cols-5 gap-1 rounded-md bg-muted/60 p-0.5'>
                {CUSTOM_PROPERTY_TYPES.map((choice) => {
                  const Icon = TYPE_ICONS[choice]
                  const active = type === choice
                  return (
                    <button
                      key={choice}
                      type='button'
                      aria-pressed={active}
                      disabled={saving}
                      onClick={() => { setType(choice) }}
                      className={cn(
                        controlReset,
                        'flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded px-1.5 py-1 text-[11px]',
                        active ? 'bg-background font-medium text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <Icon className='size-3.5' aria-hidden />
                      <span className='truncate'>{t(TYPE_LABEL_KEYS[choice])}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {type === 'select' ? (
              <label className='flex flex-col gap-1 text-xs'>
                <span className='text-muted-foreground'>{t('propertyOptions')}</span>
                <Input
                  value={optionsText}
                  disabled={saving}
                  placeholder={t('propertyOptionsPlaceholder')}
                  onChange={(e) => { setOptionsText(e.target.value) }}
                  className='h-7 text-xs'
                />
              </label>
            ) : null}

            <div className='flex items-center justify-end gap-2 pt-1'>
              <Button type='button' variant='outline' size='sm' disabled={saving} onClick={onClose}>
                {t('cancel')}
              </Button>
              <Button type='submit' size='sm' disabled={saving || name.trim() === ''}>
                {saving ? <Loader2 className='size-3.5 animate-spin' aria-hidden /> : null}
                {t(draft?.mode === 'edit' ? 'saveChanges' : 'create')}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function LibraryColumnSettingsPopover({
  t,
  busy,
  customProperties,
  onOpenCreateProperty,
  onOpenEditProperty,
  onDeleteProperty,
  venueMetricPrefs,
  onChangeVenueMetricPrefs,
  hasCustomWidths,
  onResetColumnWidths,
}: {
  t: LibraryT
  busy: boolean
  customProperties: readonly CustomPropertyDef[]
  onOpenCreateProperty: () => void
  onOpenEditProperty: (prop: CustomPropertyDef) => void
  onDeleteProperty: (prop: CustomPropertyDef) => void
  venueMetricPrefs: VenueMetricPrefs
  onChangeVenueMetricPrefs: (next: VenueMetricPrefs) => void
  hasCustomWidths: boolean
  onResetColumnWidths: () => void
}): ReactNode {
  const [open, setOpen] = useState(false)
  const hiddenSet = new Set(venueMetricPrefs.hidden)

  const toggleMetric = (key: VenueMetricKey): void => {
    const nextHidden = hiddenSet.has(key)
      ? venueMetricPrefs.hidden.filter(item => item !== key)
      : [...venueMetricPrefs.hidden, key]
    onChangeVenueMetricPrefs({ ...venueMetricPrefs, hidden: nextHidden })
  }

  const moveMetric = (index: number, delta: -1 | 1): void => {
    const target = index + delta
    if (target < 0 || target >= venueMetricPrefs.order.length) return
    const nextOrder = [...venueMetricPrefs.order]
    const [moved] = nextOrder.splice(index, 1)
    nextOrder.splice(target, 0, moved)
    onChangeVenueMetricPrefs({ ...venueMetricPrefs, order: nextOrder })
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type='button'
          data-library-column-settings
          className={controlButtonClass()}
          aria-label={t('columnSettings')}
          title={t('columnSettings')}
        >
          <Columns3 className='size-3.5' aria-hidden />
        </button>
      </Popover.Trigger>
      <LibraryPopoverContent align='end' className='w-68 p-2.5' aria-label={t('columnSettings')}>
        <div className='flex flex-col gap-2.5 text-xs'>
          <div className='flex items-center justify-between gap-2'>
            <span className='font-medium text-foreground'>{t('customColumnsTitle')}</span>
            <button
              type='button'
              disabled={busy}
              onClick={() => {
                setOpen(false)
                onOpenCreateProperty()
              }}
              className={cn(controlReset, 'inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-50')}
            >
              <Plus className='size-3' aria-hidden />
              <span>{t('addPropertyColumn')}</span>
            </button>
          </div>

          {customProperties.length === 0 ? (
            <p className='m-0 text-caption text-muted-foreground'>{t('noCustomColumns')}</p>
          ) : (
            <div className='flex flex-col gap-1'>
              {customProperties.map((prop) => {
                const Icon = TYPE_ICONS[prop.type]
                return (
                  <div key={prop.id} className='flex items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-muted/60'>
                    <Icon className='size-3.5 shrink-0 text-muted-foreground' aria-hidden />
                    <span className='min-w-0 flex-1 truncate'>{prop.name}</span>
                    <button
                      type='button'
                      disabled={busy}
                      className={controlButtonClass('size-5')}
                      aria-label={`${t('editPropertyColumn')}: ${prop.name}`}
                      title={t('editPropertyColumn')}
                      onClick={() => {
                        setOpen(false)
                        onOpenEditProperty(prop)
                      }}
                    >
                      <Pencil className='size-3' aria-hidden />
                    </button>
                    <button
                      type='button'
                      disabled={busy}
                      className={controlButtonClass('size-5 hover:text-destructive')}
                      aria-label={`${t('deletePropertyColumn')}: ${prop.name}`}
                      title={t('deletePropertyColumn')}
                      onClick={() => { onDeleteProperty(prop) }}
                    >
                      <Trash2 className='size-3' aria-hidden />
                    </button>
                  </div>
                )
              })}
            </div>
          )}

          <div className='h-px bg-border/70' aria-hidden />

          <div className='flex flex-col gap-1'>
            <span className='font-medium text-foreground'>{t('venueMetricsTitle')}</span>
            {venueMetricPrefs.order.map((key, index) => {
              const visible = !hiddenSet.has(key)
              return (
                <div key={key} className='flex items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-muted/50'>
                  <label className='flex min-w-0 flex-1 cursor-pointer items-center gap-1.5'>
                    <input
                      type='checkbox'
                      className='size-3.5 accent-primary'
                      checked={visible}
                      onChange={() => { toggleMetric(key) }}
                    />
                    <span className='truncate'>{t(METRIC_LABELS[key])}</span>
                  </label>
                  <button
                    type='button'
                    disabled={index === 0}
                    className={controlButtonClass('size-5')}
                    aria-label={t('moveUp')}
                    title={t('moveUp')}
                    onClick={() => { moveMetric(index, -1) }}
                  >
                    <ArrowUp className='size-3' aria-hidden />
                  </button>
                  <button
                    type='button'
                    disabled={index === venueMetricPrefs.order.length - 1}
                    className={controlButtonClass('size-5')}
                    aria-label={t('moveDown')}
                    title={t('moveDown')}
                    onClick={() => { moveMetric(index, 1) }}
                  >
                    <ArrowDown className='size-3' aria-hidden />
                  </button>
                </div>
              )
            })}
          </div>

          {hasCustomWidths ? (
            <>
              <div className='h-px bg-border/70' aria-hidden />
              <button
                type='button'
                onClick={onResetColumnWidths}
                className={cn(controlReset, 'flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground')}
              >
                <RotateCcw className='size-3.5' aria-hidden />
                <span>{t('resetColumnWidths')}</span>
              </button>
            </>
          ) : null}
        </div>
      </LibraryPopoverContent>
    </Popover.Root>
  )
}
