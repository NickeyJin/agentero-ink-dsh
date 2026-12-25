import { readFile, stat } from 'node:fs/promises'
import * as path from 'node:path'

function isStandaloneSfnt(buf: Uint8Array): boolean {
  if (buf.byteLength < 12) return false
  const b0 = buf[0]
  const b1 = buf[1]
  const b2 = buf[2]
  const b3 = buf[3]
  if (b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) return true
  const tag = String.fromCharCode(b0!, b1!, b2!, b3!)
  return tag === 'OTTO' || tag === 'true' || tag === 'typ1'
}

function isTtcHeader(buf: Uint8Array): boolean {
  return buf.byteLength >= 16
    && buf[0] === 0x74 // 't'
    && buf[1] === 0x74 // 't'
    && buf[2] === 0x63 // 'c'
    && buf[3] === 0x66 // 'f'
}

/**
 * Unpack one SFNT face (`faceIndex`, default `0`) from a TrueType Collection (`ttcf` `.ttc`/`.otc`)
 * into a standalone `.ttf`/`.otf` `Buffer` embeddable by `pdf-lib` and `@pdf-lib/fontkit`.
 * If `input` is already a standalone `.ttf`/`.otf` SFNT buffer, returns it unchanged.
 */
export function ttcToTtf(input: Buffer | Uint8Array, faceIndex = 0): Buffer {
  const src = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (isStandaloneSfnt(src)) return src
  if (!isTtcHeader(src)) {
    throw new Error('Invalid TrueType Collection header (expected ttcf)')
  }
  const numFonts = src.readUInt32BE(8)
  if (!Number.isInteger(faceIndex) || faceIndex < 0 || faceIndex >= numFonts) {
    throw new Error(`TTC face index ${faceIndex} out of range (numFonts=${numFonts})`)
  }
  if (12 + numFonts * 4 > src.length) {
    throw new Error('Truncated TTC offset table')
  }
  const faceOffset = src.readUInt32BE(12 + faceIndex * 4)
  if (faceOffset + 12 > src.length) {
    throw new Error('Truncated TTC face header')
  }
  const numTables = src.readUInt16BE(faceOffset + 4)
  const dirEnd = faceOffset + 12 + numTables * 16
  if (numTables === 0 || dirEnd > src.length) {
    throw new Error('Invalid TTC face table directory')
  }

  interface TableEntry {
    tag: string
    recOffset: number
    checkSum: number
    srcOffset: number
    length: number
    paddedLength: number
  }

  const tables: TableEntry[] = []
  let dataBytes = 0
  for (let i = 0; i < numTables; i += 1) {
    const recOffset = faceOffset + 12 + i * 16
    const tag = src.toString('ascii', recOffset, recOffset + 4)
    const checkSum = src.readUInt32BE(recOffset + 4)
    const srcOffset = src.readUInt32BE(recOffset + 8)
    const length = src.readUInt32BE(recOffset + 12)
    if (srcOffset + length > src.length) {
      throw new Error(`TTC table '${tag}' exceeds buffer bounds`)
    }
    const paddedLength = (length + 3) & ~3
    tables.push({ tag, recOffset, checkSum, srcOffset, length, paddedLength })
    dataBytes += paddedLength
  }

  const headerAndDirBytes = 12 + numTables * 16
  const out = Buffer.alloc(headerAndDirBytes + dataBytes)
  src.copy(out, 0, faceOffset, faceOffset + 12)

  let dstOffset = headerAndDirBytes
  let headDstOffset = -1
  let headLength = 0
  for (let i = 0; i < numTables; i += 1) {
    const entry = tables[i]!
    const outRec = 12 + i * 16
    src.copy(out, outRec, entry.recOffset, entry.recOffset + 4) // tag
    out.writeUInt32BE(entry.checkSum, outRec + 4)
    out.writeUInt32BE(dstOffset, outRec + 8)
    out.writeUInt32BE(entry.length, outRec + 12)
    if (entry.length > 0) {
      src.copy(out, dstOffset, entry.srcOffset, entry.srcOffset + entry.length)
    }
    if (entry.tag === 'head') {
      headDstOffset = dstOffset
      headLength = entry.length
    }
    dstOffset += entry.paddedLength
  }

  // Recompute `head.checkSumAdjustment` so strict SFNT parsers validate whole-font checksum.
  if (headDstOffset >= 0 && headLength >= 12) {
    out.writeUInt32BE(0, headDstOffset + 8)
    let sum = 0
    for (let pos = 0; pos < out.length; pos += 4) {
      sum = (sum + out.readUInt32BE(pos)) >>> 0
    }
    const adjustment = (0xb1b0afba - sum) >>> 0
    out.writeUInt32BE(adjustment, headDstOffset + 8)
  }

  return out
}

export function defaultCjkFontCandidates(): string[] {
  if (process.platform === 'darwin') {
    return [
      '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
      '/Library/Fonts/Arial Unicode.ttf',
      '/System/Library/Fonts/Supplemental/Songti.ttc',
      '/System/Library/Fonts/STHeiti Light.ttc',
      '/System/Library/Fonts/STHeiti Medium.ttc',
      '/System/Library/Fonts/PingFang.ttc',
      '/System/Library/Fonts/Hiragino Sans GB.ttc',
    ]
  }
  if (process.platform === 'win32') {
    const windir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows'
    const fonts = path.join(windir, 'Fonts')
    return [
      path.join(fonts, 'msyh.ttf'),
      path.join(fonts, 'simhei.ttf'),
      path.join(fonts, 'arialuni.ttf'),
      path.join(fonts, 'NotoSansSC-Regular.otf'),
      path.join(fonts, 'msyh.ttc'),
      path.join(fonts, 'simsun.ttc'),
    ]
  }
  return [
    '/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf',
    '/usr/share/fonts/truetype/noto/NotoSansSC-Regular.otf',
    '/usr/share/fonts/opentype/noto/NotoSansSC-Regular.otf',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.otf',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc',
    '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
    '/usr/share/fonts/truetype/arphic/uming.ttc',
    '/usr/share/fonts/truetype/arphic/ukai.ttc',
  ]
}

let cachedSystemFont: Promise<{ path: string, bytes: Buffer } | null> | undefined

async function resolveFromCandidates(candidates: readonly string[]): Promise<{ path: string, bytes: Buffer } | null> {
  const ordered = [...candidates].sort((a, b) => {
    const extRank = (p: string): number => {
      const ext = path.extname(p).toLowerCase()
      return ext === '.ttf' || ext === '.otf' ? 0 : ext === '.ttc' || ext === '.otc' ? 1 : 2
    }
    return extRank(a) - extRank(b)
  })

  for (const candidate of ordered) {
    try {
      const st = await stat(candidate)
      if (!st.isFile() || st.size < 1024) continue
      const raw = await readFile(candidate)
      if (isStandaloneSfnt(raw)) {
        return { path: candidate, bytes: raw }
      }
      if (isTtcHeader(raw)) {
        const unpacked = ttcToTtf(raw, 0)
        if (isStandaloneSfnt(unpacked)) {
          return { path: candidate, bytes: unpacked }
        }
      }
    } catch {
      // Try next candidate.
    }
  }
  return null
}

/**
 * Locate and load a valid system CJK `.ttf`/`.otf` font (unpacking `.ttc` face 0 when needed).
 * Default system lookup is cached in memory across requests.
 */
export function loadSystemCjkFont(
  explicitCandidates?: readonly string[],
): Promise<{ path: string, bytes: Buffer } | null> {
  if (explicitCandidates !== undefined) {
    return resolveFromCandidates(explicitCandidates)
  }
  cachedSystemFont ??= resolveFromCandidates(defaultCjkFontCandidates()).catch(() => {
    cachedSystemFont = undefined
    return null
  })
  return cachedSystemFont
}
