import type { PDFDocument } from 'pdf-lib'

declare module '@pdf-lib/fontkit' {
  type Fontkit = Parameters<PDFDocument['registerFontkit']>[0]
  const fontkit: Fontkit
  export default fontkit
}
