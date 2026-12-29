/**
 * Type declarations for the vendored Khatkhan reader (`khatkhan.js`).
 * Upstream: https://github.com/RezaRoustaei/khatkhan (Apache-2.0, `browser/khatkhan.js`).
 * Only the surface this app uses is declared.
 */

export interface KhatkhanSession {
  release(): Promise<void>
}

export interface KhatkhanDetOptions {
  thresh: number
  boxThresh: number
  unclipRatio: number
}

/** RGB bytes, row by row (`w * h * 3`). */
export interface KhatkhanImage {
  w: number
  h: number
  data: Uint8Array
}

export interface KhatkhanSourceLine {
  box: [number, number, number, number]
  text: string
  conf: number
  weakestDigit: number | null
  /** Spans of `text` the reader is unsure about. */
  unsure: Array<[number, number]>
  nastaliq: boolean
  /** Raised footnote numbers: `[place in text, number, doubtful]`; not part of `text`. */
  raised: Array<[number, number, boolean]>
}

export interface KhatkhanReaderOptions {
  ort: unknown
  bidi: unknown
  det: Uint8Array
  rec: Uint8Array
  /** Contents of `rec.dict.txt`. */
  dict: string
  /** Contents of the gunzipped `lexicon.txt.gz`. */
  lexicon?: string | null
  /** Contents of the gunzipped `words.tsv.gz`. */
  words?: string | null
  detPP: KhatkhanDetOptions
  numbers?: Uint8Array | null
  finder?: Uint8Array | null
  sessionOptions?: Record<string, unknown>
}

export class Reader {
  static create(options: KhatkhanReaderOptions): Promise<Reader>
  readonly det: KhatkhanSession
  readonly rec: KhatkhanSession
  readonly numbers: KhatkhanSession | null
  readonly finder: KhatkhanSession | null
  readonly table: string[]
  detect(image: KhatkhanImage): Promise<unknown>
  readPage(image: KhatkhanImage, progress?: (...args: unknown[]) => void): Promise<KhatkhanSourceLine[]>
}

/** Spans of the line the reader flagged as uncertain ("does not guess"). */
export function flagged(line: KhatkhanSourceLine): Array<[number, number]>
