/**
 * Keyboard planning for handwriting undo / redo and pen side-button shortcuts.
 *
 * The planner is deliberately pure (no DOM, no React) so the decision table
 * can be unit-tested under plain Node. The panel does the DOM-side gating
 * (focus inside its own reader, editable fields, visible root) before calling
 * it, and only calls `preventDefault()` when the planner returns an action.
 */

export type InkShortcutAction = 'undo' | 'redo' | 'toggle-tool' | 'toggle-ink'

export interface InkShortcutEvent {
  /** `KeyboardEvent.key`; may be '' / 'Unidentified' on some layouts. */
  key: string
  /** `KeyboardEvent.code`; used only as a layout fallback. */
  code?: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  isComposing?: boolean
  defaultPrevented?: boolean
  /** OS auto-repeat while a pen button is held: never toggle twice. */
  repeat?: boolean
}

export interface InkShortcutContext {
  /**
   * Handwriting is active. Undo/redo and the pen/eraser toggle only apply while
   * drawing; the ink-mode toggle (H) also works while merely reading.
   */
  inkMode: boolean
  canUndo: boolean
  canRedo: boolean
  /**
   * Focus / event target is an input, textarea, select, contenteditable or a
   * region that opted out (notes, comments, translation) — never hijack it.
   */
  ignored?: boolean
}

/**
 * Decide which handwriting action a keydown should trigger.
 * Returns `null` whenever the event must be left untouched for the browser,
 * an editable field, or another shortcut owner.
 *
 * Bindings:
 *  - Ctrl+Z / Meta+Z                    → undo (ink mode)
 *  - Ctrl+Shift+Z / Meta+Shift+Z        → redo (ink mode)
 *  - Ctrl+Y (without Shift)             → redo (ink mode)
 *  - Ctrl+Alt+Shift+E (no Meta)         → toggle pen / eraser (ink mode)
 *  - Ctrl+Alt+Shift+H (no Meta)         → toggle ink mode (also while reading)
 * E and H follow `event.code` when available so the pen's virtual chord is
 * independent of keyboard layout and IME composition. Other Alt combinations
 * stay untouched.
 * Shift+Z / Shift+Y without a primary modifier and Alt combinations never match.
 */
export function planInkShortcut(
  event: InkShortcutEvent,
  context: InkShortcutContext,
): InkShortcutAction | null {
  if (context.ignored === true) return null
  if (event.defaultPrevented === true || event.isComposing === true) return null

  const ctrl = event.ctrlKey === true
  const meta = event.metaKey === true
  const alt = event.altKey === true
  const shift = event.shiftKey === true
  const key = (event.key ?? '').toLowerCase()
  const code = event.code ?? ''
  const unidentified = key === '' || key === 'unidentified'

  // Pen side-button chords: all three modifiers at once, no Meta/Win. The
  // physical code wins when present; `key` is only a fallback for synthetic
  // events (or environments that do not expose `code`).
  if (ctrl && alt && shift && !meta) {
    if (event.repeat === true) return null
    const chord = code !== ''
      ? (code === 'KeyE' ? 'e' : code === 'KeyH' ? 'h' : '')
      : (unidentified ? '' : key)
    if (chord === 'e') return context.inkMode === true ? 'toggle-tool' : null
    if (chord === 'h') return 'toggle-ink'
    return null
  }
  if (alt) return null
  if (context.inkMode !== true) return null
  if (!ctrl && !meta) return null

  const isZ = key === 'z' || (unidentified && code === 'KeyZ')
  const isY = key === 'y' || (unidentified && code === 'KeyY')

  if (isZ) {
    if (shift) return context.canRedo === true ? 'redo' : null
    return context.canUndo === true ? 'undo' : null
  }
  if (isY) {
    if (shift) return null
    return context.canRedo === true ? 'redo' : null
  }
  return null
}

/** Elements that natively accept text or represent a combobox/search field. */
const EDITABLE_SELECTOR = [
  'input',
  'textarea',
  'select',
  '[role="textbox"]',
  '[role="searchbox"]',
  '[role="combobox"]',
  '[data-lexical-editor="true"]',
  '[data-slate-editor="true"]',
  '.ProseMirror',
  '.cm-editor',
  '.cm-content',
].join(', ')

/**
 * Regions that belong to another editing surface even though their wrapper is
 * not itself editable (for example the notes drawer hosting a rich editor, or
 * translation / comment surfaces). Mark such a wrapper with the attribute.
 */
export const INK_SHORTCUT_IGNORE_ATTR = 'data-ink-shortcut-ignore'

/** Walk editable attributes so nested spans inside an editor are protected. */
function hasEditableAttribute(target: Element): boolean {
  let node: Element | null = target
  while (node !== null) {
    const attr = node.getAttribute('contenteditable')
    if (attr !== null) {
      const value = attr.toLowerCase()
      if (value === 'false') return false
      if (value === '' || value === 'true' || value === 'plaintext-only') return true
    }
    if (node instanceof HTMLElement && node.isContentEditable) return true
    node = node.parentElement
  }
  return false
}

/**
 * True when the event target is an editable control or lives inside one.
 * `target` is intentionally loose so tests and callers can pass `EventTarget`.
 */
export function isEditableInkShortcutTarget(target: EventTarget | null): boolean {
  if (target === null || typeof Element === 'undefined' || !(target instanceof Element)) return false
  if (target.closest(EDITABLE_SELECTOR) !== null) return true
  return hasEditableAttribute(target)
}

/** True when the target sits inside an explicitly opted-out region. */
export function isIgnoredInkShortcutRegion(target: EventTarget | null): boolean {
  if (target === null || typeof Element === 'undefined' || !(target instanceof Element)) return false
  return target.closest(`[${INK_SHORTCUT_IGNORE_ATTR}]`) !== null
}

/**
 * Single DOM-side predicate used for both `event.target` and the focused
 * element: editable controls, contenteditable descendants, and opted-out
 * regions (notes / comments / translation) all suppress the shortcut.
 */
export function isInkShortcutBlockedTarget(target: EventTarget | null): boolean {
  return isEditableInkShortcutTarget(target) || isIgnoredInkShortcutRegion(target)
}

/**
 * Interactive controls outside the reader that keep their own keyboard
 * shortcuts (buttons, links, menus, tabs, checkboxes, sliders, …).
 *
 * Deliberately excludes generic focusable shells such as a
 * `<section tabindex="-1">` tab host: DSH's dock keeps focus on that outer
 * shell while the pointer draws on the (non-focusable) ink canvas. Those
 * non-editable containers are neutral and are governed by the panel's pointer
 * ownership instead.
 */
const OUTSIDE_CONTROL_SELECTOR = [
  'button',
  'a[href]',
  'area[href]',
  'summary',
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="option"]',
  '[role="slider"]',
  '[role="spinbutton"]',
].join(', ')

/** True when the target is an interactive control that owns its own keys. */
export function isInkShortcutInteractiveControl(target: EventTarget | null): boolean {
  if (target === null || typeof Element === 'undefined' || !(target instanceof Element)) return false
  return target.closest(OUTSIDE_CONTROL_SELECTOR) !== null
}
