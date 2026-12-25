// Ported from motif (Copyright (c) 2026 poco-ai, MIT). See MOTIF-LICENSE.txt.
// Source: motif src/lib/pdf/layout/translatable.ts `listTranslatableLayoutRegions`
// and src/lib/pdf/reflow/service.ts preserved-item filter. DSH extracts text
// from glyphs, so regions do not need stored `text` to qualify.
import { bboxCoveredBy } from "./bbox";
import type { LayoutTranslateItem, PdfLayoutRegion } from "./regions";
import {
	isInsidePreservedRegion,
	preservedLayoutRegions,
} from "./translation-exclusions";

const LAYOUT_SIDEBAR_MIN_SCORE = 0.5;

/** Body text, abstract, section headers, figure/table captions. */
export const TRANSLATABLE_LAYOUT_KINDS: readonly string[] = [
	"text",
	"abstract",
	"header",
	"figure_title",
];

/** "Algorithm 1" / "Alg. 2" style titles keep their original text. */
export function isAlgorithmTitleText(text: string): boolean {
	return /^(algorithm|alg\.?)\s*\d/i.test(text.trim());
}

/**
 * Reading-order list of translatable regions. Skips preserved regions
 * (bibliography, paper title, front-matter metadata, running headers,
 * footnotes, page numbers), algorithms and side-margin text.
 *
 * Pass every document region: running-header and front-matter detection
 * compare pages, so a single page's regions under-detect them.
 */
export function listTranslatableLayoutRegions(
	regions: readonly PdfLayoutRegion[],
	minScore: number = LAYOUT_SIDEBAR_MIN_SCORE,
): LayoutTranslateItem[] {
	const algorithms = regions.filter(
		(r) => r.kind === "algorithm" && r.score >= minScore,
	);
	const preserved = preservedLayoutRegions(regions, minScore);
	return regions
		.filter((r) => {
			if (preserved.has(r.id)) return false;
			if (r.kind === "algorithm") return false;
			if (r.label.trim().toLowerCase() === "aside_text") return false;
			if (!TRANSLATABLE_LAYOUT_KINDS.includes(r.kind)) return false;
			if (!(r.score >= minScore)) return false;
			if (!(r.bbox.w > 0 && r.bbox.h > 0)) return false;
			if (
				algorithms.some(
					(a) =>
						a.pageIndex === r.pageIndex && bboxCoveredBy(r.bbox, a.bbox) >= 0.45,
				)
			)
				return false;
			const text = (r.text ?? r.title ?? "").trim();
			return !(text && isAlgorithmTitleText(text));
		})
		.sort(
			(a, b) =>
				a.pageIndex - b.pageIndex ||
				a.readingOrder - b.readingOrder ||
				a.bbox.y - b.bbox.y ||
				a.bbox.x - b.bbox.x,
		)
		.map(({ id, pageIndex, kind, bbox }) => ({ id, pageIndex, kind, bbox }));
}

/** Drop IR paragraphs or cached items that revisit a preserved region. */
export function withoutPreservedItems<
	T extends Pick<PdfLayoutRegion, "id" | "pageIndex" | "bbox">,
>(items: readonly T[], regions: readonly PdfLayoutRegion[]): T[] {
	const preserved = preservedLayoutRegions(regions);
	return items.filter(
		(item) => !isInsidePreservedRegion(item, regions, preserved),
	);
}
