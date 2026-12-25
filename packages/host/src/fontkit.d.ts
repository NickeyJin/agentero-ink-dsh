declare module '@pdf-lib/fontkit' {
  const fontkit: {
    create(buffer: Uint8Array | Buffer, postscriptName?: string): unknown
    openSync?(filename: string, postscriptName?: string): unknown
  } & Record<string, unknown>
  export default fontkit
}
