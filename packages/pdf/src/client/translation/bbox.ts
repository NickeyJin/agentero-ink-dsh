// Ported from motif (Copyright (c) 2026 poco-ai, MIT). See MOTIF-LICENSE.txt.
// Source: motif src/lib/pdf/layout/merge-captions.ts `bboxCoveredBy`.
import type { Box } from "./types";

/** Fraction of `box` area covered by `other` (normalized or point boxes alike). */
export function bboxCoveredBy(box: Box, other: Box): number {
	const ax2 = box.x + box.w;
	const ay2 = box.y + box.h;
	const bx2 = other.x + other.w;
	const by2 = other.y + other.h;
	const ix1 = Math.max(box.x, other.x);
	const iy1 = Math.max(box.y, other.y);
	const ix2 = Math.min(ax2, bx2);
	const iy2 = Math.min(ay2, by2);
	const iw = Math.max(0, ix2 - ix1);
	const ih = Math.max(0, iy2 - iy1);
	const inter = iw * ih;
	const area = box.w * box.h;
	return area > 0 ? inter / area : 0;
}
