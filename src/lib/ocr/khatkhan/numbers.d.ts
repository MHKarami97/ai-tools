/**
 * Type declarations for the vendored Khatkhan number reader (`numbers.js`).
 * Upstream: https://github.com/RezaRoustaei/khatkhan (Apache-2.0, `browser/numbers.js`).
 */

/**
 * Writes the raised footnote numbers back into `text` as superscript digits and
 * returns the updated text together with the adjusted uncertain spans.
 * `raised` entries are `[place in text, number, doubtful]`.
 */
export function raisedIn(
  text: string,
  raised: ReadonlyArray<[number, number, boolean]>,
  spans?: Array<[number, number]>,
): [string, Array<[number, number]>]
