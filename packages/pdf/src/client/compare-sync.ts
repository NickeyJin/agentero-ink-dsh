/**
 * Keeps the 对照 panes on the same spot. Only the pane the reader is driving
 * (last pointer, wheel or key input) publishes, so a follower's own scroll
 * events never echo back and fight the driver (motif `scroll-sync.ts`).
 */

export type ComparePaneId = 'source' | 'translation'

export interface CompareScroll {
  /** Vertical position as a share of the scrollable range, 0–1. */
  y: number
  /** Horizontal position as a share of the scrollable range, 0–1. */
  x: number
}

export interface CompareSyncEvent {
  from: ComparePaneId
  scroll?: CompareScroll
  zoom?: number
  page?: number
}

export interface CompareSync {
  drive(pane: ComparePaneId): void
  driver(): ComparePaneId
  publish(event: CompareSyncEvent): void
  subscribe(pane: ComparePaneId, listener: (event: CompareSyncEvent) => void): () => void
  /** Last published state, so a pane mounting later starts aligned. */
  last(): { scroll?: CompareScroll, zoom?: number }
}

export function createCompareSync(): CompareSync {
  let driving: ComparePaneId = 'source'
  const listeners = new Map<ComparePaneId, Set<(event: CompareSyncEvent) => void>>()
  const state: { scroll?: CompareScroll, zoom?: number } = {}
  return {
    drive(pane) { driving = pane },
    driver: () => driving,
    publish(event) {
      // A follower's echo (programmatic scroll, fit-width zoom) is ignored.
      if (event.from !== driving) return
      if (event.scroll !== undefined) state.scroll = event.scroll
      if (event.zoom !== undefined) state.zoom = event.zoom
      for (const [pane, set] of listeners) {
        if (pane === event.from) continue
        for (const listener of set) listener(event)
      }
    },
    subscribe(pane, listener) {
      let set = listeners.get(pane)
      if (set === undefined) {
        set = new Set()
        listeners.set(pane, set)
      }
      set.add(listener)
      return () => { set.delete(listener) }
    },
    last: () => ({ ...state }),
  }
}

/** Scroll share for a viewport's metrics; a page that cannot scroll reads as 0. */
export function scrollShare(metrics: { scrollTop: number, scrollLeft: number, scrollHeight: number, scrollWidth: number, clientHeight: number, clientWidth: number }): CompareScroll {
  const rangeY = metrics.scrollHeight - metrics.clientHeight
  const rangeX = metrics.scrollWidth - metrics.clientWidth
  return {
    y: rangeY > 0 ? Math.min(1, Math.max(0, metrics.scrollTop / rangeY)) : 0,
    x: rangeX > 0 ? Math.min(1, Math.max(0, metrics.scrollLeft / rangeX)) : 0,
  }
}

/** Pixel target for a follower with its own metrics. */
export function scrollTarget(share: CompareScroll, metrics: { scrollHeight: number, scrollWidth: number, clientHeight: number, clientWidth: number }): { x: number, y: number } {
  return {
    x: Math.max(0, metrics.scrollWidth - metrics.clientWidth) * share.x,
    y: Math.max(0, metrics.scrollHeight - metrics.clientHeight) * share.y,
  }
}
