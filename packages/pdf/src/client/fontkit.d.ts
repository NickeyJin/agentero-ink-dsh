declare module '@pdf-lib/fontkit' {
  import type { PDFDocument } from 'pdf-lib'

  type Fontkit = Parameters<PDFDocument['registerFontkit']>[0]
  const fontkit: Fontkit
  export default fontkit
}
