import type { ScrollToPageOptions } from '@embedpdf/plugin-scroll'

interface ScrollToPage {
  scrollToPage(options: ScrollToPageOptions): void
}

/**
 * Jump to an unrotated PDF point (motif dbd06afd4). `scrollToPage` applies the
 * current scale and rotation to `pageCoordinates`, so the point lands at the
 * same viewport spot at any zoom; without it the viewport stops at the page's
 * top-left corner and a match on a zoomed-in page stays below the fold.
 */
export function scrollToPdfPoint(
  scroll: ScrollToPage | null | undefined,
  pageIndex: number,
  point?: { x: number, y: number },
): void {
  if (scroll === null || scroll === undefined) return
  scroll.scrollToPage({
    pageNumber: pageIndex + 1,
    behavior: 'instant',
    ...(point === undefined ? {} : { pageCoordinates: point, alignX: 0, alignY: 18 }),
  })
}
