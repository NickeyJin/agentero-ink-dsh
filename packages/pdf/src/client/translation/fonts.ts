import type { ReflowFontResolver, ReflowFonts } from './layout'
import type { FontKey, Paragraph } from './types'

/**
 * DSH shim for motif `src/lib/pdf/reflow/fonts.ts`. Motif downloads verified
 * Noto Serif (Latin roles) and Source Han Serif (CJK roles) for pdf-lib; the
 * plugin measures and paints with the browser's installed faces instead, so
 * layout metrics and the overlay always use the same family.
 */
export type FontFace = 'serif' | 'sans'

const latinStacks: Record<FontFace, string> = {
  serif: '"Noto Serif", "Times New Roman", Times, "Liberation Serif", "Nimbus Roman", Georgia',
  sans: '"Noto Sans", "Helvetica Neue", Helvetica, Arial, "Liberation Sans", "Segoe UI"',
}
// macOS / Windows / Linux faces for the CJK roles (regular and bold weights).
const cjkStacks: Record<FontFace, string> = {
  serif: '"Source Han Serif SC", "Noto Serif CJK SC", "Noto Serif SC", "Songti SC", STSong, SimSun, NSimSun',
  sans: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Source Han Sans SC", "Noto Sans CJK SC", "Noto Sans SC"',
}

const sansSource = /sans|helvet|arial|calibri|verdana|tahoma|segoe|roboto|gothic|grotesk|futura|frutiger|myriad|\blato|\binter\b|pingfang|yahei|heiti|simhei|cmss|lmss|nimbussan/i

/** Classify a PDF font name (subset prefix allowed). Motif's verified fonts are serif, so unknown faces stay serif. */
export function sourceFontFace(fontName: string | undefined): FontFace {
  const name = (fontName ?? '').replace(/^[A-Z]{6}\+/u, '')
  return sansSource.test(name) ? 'sans' : 'serif'
}

const isCjkRole = (key: FontKey): boolean => key === 'cjk' || key === 'cjkBold'
const isBoldRole = (key: FontKey): boolean => key === 'bold' || key === 'boldItalic' || key === 'cjkBold'
const isItalicRole = (key: FontKey): boolean => key === 'italic' || key === 'boldItalic'

/** CSS family used to measure and paint one role. `sourceFont` is the paragraph's PDF font name. */
export function fontFamilyFor(key: FontKey, sourceFont?: string): string {
  return familyFor(key, sourceFontFace(sourceFont))
}

function familyFor(key: FontKey, face: FontFace): string {
  const generic = face === 'sans' ? 'sans-serif' : 'serif'
  return isCjkRole(key) ? `${cjkStacks[face]}, ${generic}` : `${latinStacks[face]}, ${cjkStacks[face]}, ${generic}`
}

/** Legacy single family (serif roles). Prefer {@link fontFamilyFor}. */
export const fontFamily = fontFamilyFor('regular')

export function fontWeightFor(key: FontKey): 400 | 700 {
  return isBoldRole(key) ? 700 : 400
}

export function fontStyleFor(key: FontKey): 'italic' | 'normal' {
  return isItalicRole(key) ? 'italic' : 'normal'
}

export function fontCss(key: FontKey, size: number, sourceFont?: string): string {
  return cssFor(key, size, sourceFontFace(sourceFont))
}

function cssFor(key: FontKey, size: number, face: FontFace): string {
  return `${isItalicRole(key) ? 'italic ' : ''}${fontWeightFor(key)} ${size}px ${familyFor(key, face)}`
}

const ROLES = ['regular', 'bold', 'italic', 'boldItalic', 'cjk', 'cjkBold'] as const satisfies readonly FontKey[]
const REFERENCE_SIZE = 100
const cache = new Map<FontFace, ReflowFonts>()

/** Canvas metrics scale linearly; measure once at a reference size per role and text. */
function measureFonts(face: FontFace): ReflowFonts {
  const context = document.createElement('canvas').getContext('2d')
  if (!context) throw new Error('Canvas text measurement is unavailable')
  return Object.fromEntries(ROLES.map(key => {
    const css = cssFor(key, REFERENCE_SIZE, face)
    const widths = new Map<string, number>()
    let vertical: { ascent: number, descent: number } | undefined
    const metrics = (): { ascent: number, descent: number } => {
      if (vertical) return vertical
      context.font = css
      const m = context.measureText('Mg国')
      // pdf-lib heightAtSize uses the font's ascent/descent; fontBoundingBox is the browser equivalent.
      const ascent = Number.isFinite(m.fontBoundingBoxAscent) && m.fontBoundingBoxAscent > 0 ? m.fontBoundingBoxAscent : Math.max(REFERENCE_SIZE * 0.8, m.actualBoundingBoxAscent)
      const descent = Number.isFinite(m.fontBoundingBoxDescent) && m.fontBoundingBoxDescent > 0 ? m.fontBoundingBoxDescent : Math.max(REFERENCE_SIZE * 0.2, m.actualBoundingBoxDescent)
      vertical = { ascent: ascent / REFERENCE_SIZE, descent: descent / REFERENCE_SIZE }
      return vertical
    }
    return [key, {
      encodeText: (text: string) => text,
      widthOfTextAtSize(text: string, size: number) {
        let width = widths.get(text)
        if (width === undefined) {
          context.font = css
          width = context.measureText(text).width / REFERENCE_SIZE
          if (widths.size > 4096) widths.clear()
          widths.set(text, width)
        }
        return width * size
      },
      heightAtSize(size: number, options?: { descender: boolean }) {
        const { ascent, descent } = metrics()
        return (ascent + (options?.descender === false ? 0 : descent)) * size
      },
    }]
  })) as ReflowFonts
}

/** Measure the same browser font that paints the page overlay. No font download required. */
export function browserReflowFonts(sourceFont?: string): ReflowFonts {
  const face = sourceFontFace(sourceFont)
  let fonts = cache.get(face)
  if (!fonts) { fonts = measureFonts(face); cache.set(face, fonts) }
  return fonts
}

/** Per-paragraph metrics for `layoutReflowDocument`: serif vs sans follows the source font. */
export function browserReflowFontResolver(): ReflowFontResolver {
  return (paragraph: Paragraph) => browserReflowFonts(paragraph.style.font)
}

/** Drop cached measurements, e.g. after `document.fonts` finishes loading a face. */
export function resetBrowserReflowFonts(): void {
  cache.clear()
}
