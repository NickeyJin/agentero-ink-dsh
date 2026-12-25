export const PDF_ZOOM_MIN = 0.5;
/**
 * 500% cap. Shared by the zoom plugin registration (engine clamp), the zoom
 * slider, the percentage input and every gesture preview so they cannot drift.
 */
export const PDF_ZOOM_MAX = 5;

/** Parse a user-entered percentage and clamp it to the viewer's zoom range. */
export function parsePdfZoomPercentage(value: string): number | null {
	const normalized = value.trim().replace(/%$/, "").trim();
	if (!normalized) return null;

	const percentage = Number(normalized);
	if (!Number.isFinite(percentage)) return null;

	return (
		Math.min(PDF_ZOOM_MAX * 100, Math.max(PDF_ZOOM_MIN * 100, percentage)) / 100
	);
}

/**
 * Preview scale for a zoom gesture (magnification relative to the zoom it
 * started from), kept inside the viewer range so the preview matches the zoom
 * that gets committed on release.
 */
export function clampZoomPreviewScale(scale: number, baseZoom: number): number {
	return Math.min(
		Math.max(scale, PDF_ZOOM_MIN / baseZoom),
		PDF_ZOOM_MAX / baseZoom,
	);
}

/**
 * Translate that keeps a point of the transformed element under the pointer.
 * Used with `transform-origin: 0 0` so a pinch scales around the fingers
 * instead of the viewport center; `localX` / `localY` are the pointer position
 * in the element's coordinate space before the transform is applied.
 */
export function zoomPreviewTranslate(
	localX: number,
	localY: number,
	scale: number,
): { x: number; y: number } {
	return { x: (1 - scale) * localX, y: (1 - scale) * localY };
}

/**
 * Follow the reader's centered-page geometry while the document is narrower
 * than its reading area, then blend to the gesture point as it overflows.
 */
export function zoomPreviewTranslateForViewport(
	localX: number,
	localY: number,
	scale: number,
	elementWidth: number,
	viewportWidth: number,
): { x: number; y: number } {
	const pointer = zoomPreviewTranslate(localX, localY, scale);
	if (!(elementWidth > 0) || !(viewportWidth > 0)) return pointer;

	const centeredX = (1 - scale) * (elementWidth / 2);
	const overflow = Math.max(0, elementWidth * scale - viewportWidth);
	const blend = Math.min(1, overflow / (viewportWidth * 0.3));
	return {
		x: centeredX + (pointer.x - centeredX) * blend,
		y: pointer.y,
	};
}

/** Step the viewer zoom by 10 percentage points, staying inside the range. */
export function stepPdfZoom(zoom: number, direction: -1 | 1): number {
	const next = Math.round((zoom + direction * 0.1) * 100) / 100;
	return Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, next));
}

/**
 * Keyboard-wheel zoom is proportional rather than a fixed preset jump. One
 * standard mouse notch (deltaY ±100 px) changes the zoom by ×1.1 / ÷1.1;
 * trackpads contribute many smaller deltas, so their motion stays continuous.
 */
const WHEEL_ZOOM_NOTCH_PX = 100;
const WHEEL_ZOOM_FACTOR_PER_NOTCH = 1.1;
const WHEEL_ZOOM_RATE =
	Math.log(WHEEL_ZOOM_FACTOR_PER_NOTCH) / WHEEL_ZOOM_NOTCH_PX;
/** A mouse wheel line mode reports three lines per notch; a page delta is one screenful. */
const WHEEL_ZOOM_LINE_PX = WHEEL_ZOOM_NOTCH_PX / 3;
const WHEEL_ZOOM_PAGE_PX = WHEEL_ZOOM_NOTCH_PX * 8;
/** Bound a single event's change so a coarse/high-resolution wheel cannot leap across the document. */
const WHEEL_ZOOM_MIN_FACTOR = 0.75;
const WHEEL_ZOOM_MAX_FACTOR = 1.3;

/**
 * Next absolute zoom for one Ctrl/Cmd + wheel event. A negative deltaY (wheel
 * up) zooms in; the result is clamped to the viewer range and rounded to the
 * 0.1% precision the zoom plugin actually applies.
 */
export function nextPdfWheelZoom(
	zoom: number,
	deltaY: number,
	deltaMode = 0,
): number {
	if (!Number.isFinite(zoom) || !Number.isFinite(deltaY) || deltaY === 0) {
		return zoom;
	}
	const pixels =
		deltaMode === 1
			? deltaY * WHEEL_ZOOM_LINE_PX
			: deltaMode === 2
				? deltaY * WHEEL_ZOOM_PAGE_PX
				: deltaY;
	if (!Number.isFinite(pixels) || pixels === 0) return zoom;

	const rawFactor = Math.exp(-pixels * WHEEL_ZOOM_RATE);
	const factor = Math.min(
		WHEEL_ZOOM_MAX_FACTOR,
		Math.max(WHEEL_ZOOM_MIN_FACTOR, rawFactor),
	);
	const next = Math.min(
		PDF_ZOOM_MAX,
		Math.max(PDF_ZOOM_MIN, zoom * factor),
	);
	return Math.round(next * 1000) / 1000;
}

/** Keep one decimal place when needed without showing a trailing `.0`. */
export function formatPdfZoomPercentage(zoom: number): string {
	const percentage = Math.round(zoom * 1000) / 10;
	return Number.isInteger(percentage)
		? String(percentage)
		: percentage.toFixed(1);
}
