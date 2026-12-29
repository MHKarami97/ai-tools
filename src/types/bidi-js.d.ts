declare module 'bidi-js' {
  /**
   * bidi-js (MIT) has no bundled types. The factory returns an object that
   * carries getEmbeddingLevels/getReorderedIndices/getMirroredCharactersMap.
   * This app only forwards the value to the vendored Khatkhan reader, so the
   * surface stays opaque on purpose.
   */
  export default function bidiFactory(): unknown
}
