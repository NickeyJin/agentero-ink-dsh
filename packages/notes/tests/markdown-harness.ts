/** Node-side harness: bundles the pure Markdown modules with the base Plate plugins. */
import { BaseHighlightPlugin } from '@platejs/basic-nodes'
import { BaseListPlugin } from '@platejs/list'
import { BaseEquationPlugin, BaseInlineEquationPlugin } from '@platejs/math'
import { BaseTablePlugin } from '@platejs/table'
import { createSlateEditor, type Value } from 'platejs'
import { BaseCalloutPlugin } from '../src/client/callout'
import { BaseColumnGroupPlugin, BaseColumnPlugin } from '../src/client/columns'
import {
  convertPropertyKind,
  createEmptyProperty,
  frontmatterInterior,
  joinNoteFrontmatter,
  parseFrontmatterProperties,
  serializeFrontmatterProperties,
  splitNoteFrontmatter,
  wrapFrontmatter,
} from '../src/client/frontmatter'
import { splitHighlightText } from '../src/client/highlight'
import { BaseImagePlugin, parseImageAltAndWidth, resolveNoteAssetCandidates } from '../src/client/image'
import { deserializeNoteMarkdown, noteMarkdownPlugin, serializeNoteMarkdown } from '../src/client/markdown-kit'
import { mathHtml } from '../src/client/math'
import { plateDocumentText, textStats } from '../src/client/stats'
import {
  computeBlockMoveIndex,
  extractTocHeadings,
  filterSlashItems,
  findSlashTriggerInText,
  findWikiTriggerInText,
} from '../src/client/editor-helpers'
import { BaseWikiLinkPlugin, parseWikiLinkMarkdown, splitWikiLinkTarget, wikiLinkFullTarget, wikiLinkToMarkdown } from '../src/client/wikilink-model'

export function createTestEditor() {
  return createSlateEditor({
    plugins: [
      BaseHighlightPlugin,
      BaseEquationPlugin,
      BaseInlineEquationPlugin,
      BaseListPlugin,
      BaseTablePlugin,
      BaseWikiLinkPlugin,
      BaseCalloutPlugin,
      BaseColumnGroupPlugin,
      BaseColumnPlugin,
      BaseImagePlugin,
      noteMarkdownPlugin,
    ],
  })
}

export function read(markdown: string): Value {
  return deserializeNoteMarkdown(createTestEditor(), markdown)
}

export function save(markdown: string): string {
  const instance = createTestEditor()
  return serializeNoteMarkdown(instance, deserializeNoteMarkdown(instance, markdown))
}

/** A full note with frontmatter, the way PlateNote saves it. */
export function saveNote(markdown: string): string {
  const split = splitNoteFrontmatter(markdown)
  return joinNoteFrontmatter(split.raw, save(split.body))
}

export function equations(markdown: string): [string, string][] {
  const out: [string, string][] = []
  const walk = (nodes: readonly unknown[]): void => {
    for (const node of nodes) {
      if (node === null || typeof node !== 'object') continue
      const record = node as { type?: string, texExpression?: string, children?: unknown[] }
      if (typeof record.texExpression === 'string' && typeof record.type === 'string') out.push([record.type, record.texExpression])
      if (Array.isArray(record.children)) walk(record.children)
    }
  }
  walk(read(markdown))
  return out
}

export {
  computeBlockMoveIndex,
  convertPropertyKind,
  createEmptyProperty,
  extractTocHeadings,
  filterSlashItems,
  findSlashTriggerInText,
  findWikiTriggerInText,
  frontmatterInterior,
  joinNoteFrontmatter,
  mathHtml,
  parseFrontmatterProperties,
  parseImageAltAndWidth,
  parseWikiLinkMarkdown,
  plateDocumentText,
  resolveNoteAssetCandidates,
  serializeFrontmatterProperties,
  splitHighlightText,
  splitNoteFrontmatter,
  splitWikiLinkTarget,
  textStats,
  wikiLinkFullTarget,
  wikiLinkToMarkdown,
  wrapFrontmatter,
}
