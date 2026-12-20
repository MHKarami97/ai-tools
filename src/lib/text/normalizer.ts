export interface NormalizerOptions {
  readonly removeDiacritics: boolean
  readonly normalizeDigits: 'none' | 'persian' | 'latin'
  readonly fixZwnj: boolean
  readonly normalizePunctuation: boolean
  readonly removeKashida: boolean
  readonly collapseSpaces: boolean
}

export const DEFAULT_NORMALIZER_OPTIONS: NormalizerOptions = {
  removeDiacritics: true,
  normalizeDigits: 'persian',
  fixZwnj: true,
  normalizePunctuation: true,
  removeKashida: true,
  collapseSpaces: true,
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'
const LATIN_DIGITS = '0123456789'

const CHAR_REPLACEMENTS: Readonly<Record<string, string>> = {
  '\u064a': 'ی',
  '\u0649': 'ی',
  '\u0643': 'ک',
  '\u0629': 'ه',
  '\u06c0': 'ه',
  '\u0623': 'ا',
  '\u0625': 'ا',
  '\u0671': 'ا',
  '\u0624': 'و',
  '\u0626': 'ی',
  '\u200b': '',
  '\ufeff': '',
  '\u00a0': ' ',
}

const DIACRITICS = /[\u064b-\u065f\u0670\u06d6-\u06ed]/g
const KASHIDA = /\u0640/g

function convertDigits(text: string, target: 'none' | 'persian' | 'latin'): string {
  if (target === 'none') return text
  const from = target === 'persian' ? ARABIC_DIGITS + LATIN_DIGITS : PERSIAN_DIGITS + ARABIC_DIGITS
  const to = target === 'persian' ? PERSIAN_DIGITS + PERSIAN_DIGITS : LATIN_DIGITS + LATIN_DIGITS
  let out = ''
  for (const ch of text) {
    const index = from.indexOf(ch)
    out += index >= 0 ? to[index] : ch
  }
  return out
}

function fixHalfSpaces(text: string): string {
  return text
    .replace(/\s*\u200c\s*/g, '\u200c')
    .replace(/\u200c+/g, '\u200c')
    // Spaces around ZWNJ that join a prefix/suffix must not remain as plain spaces.
    .replace(/(^|\s)\u200c|\u200c(\s|$)/g, '$1$2')
    .replace(/\s+([،؛؟!:.,;?])/g, '$1')
    .replace(/([،؛؟!:.,;?])(?=[^\s\d])/g, '$1 ')
    .replace(/\(/g, '(')
    .replace(/\)/g, ')')
    .replace(/ {2,}/g, ' ')
}

export function normalizePersianText(input: string, options: NormalizerOptions = DEFAULT_NORMALIZER_OPTIONS): string {
  let text = input.normalize('NFC')
  let out = ''
  for (const ch of text) out += CHAR_REPLACEMENTS[ch] ?? ch
  text = out

  if (options.removeKashida) text = text.replace(KASHIDA, '')
  if (options.removeDiacritics) text = text.replace(DIACRITICS, '')
  text = convertDigits(text, options.normalizeDigits)

  if (options.normalizePunctuation) {
    text = text
      .replace(/[»“”]/g, '"')
      .replace(/[«]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/\.{3,}/g, '…')
      .replace(/--+/g, '—')
      .replace(/\s*([،,;؛])\s*/g, (_match, mark: string) => (mark === ',' ? '، ' : mark === ';' ? '؛ ' : `${mark} `))
      .replace(/\s*([؟?])\s*/g, '؟ ')
      .replace(/\s*([!])\s*/g, '! ')
      .replace(/\s*\.\s*/g, '. ')
  }

  if (options.fixZwnj) text = fixHalfSpaces(text)
  if (options.collapseSpaces) {
    text = text
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }
  return text
}

export interface DiffPart {
  readonly type: 'equal' | 'added' | 'removed'
  readonly value: string
}

/**
 * Word-level LCS diff. Whitespace is kept inside tokens so the original text can
 * be reconstructed from `equal` + `removed` and the normalized text from
 * `equal` + `added`.
 */
export function diffWords(before: string, after: string): DiffPart[] {
  const tokenize = (value: string): string[] => value.match(/\s+|[^\s]+/g) ?? []
  const a = tokenize(before)
  const b = tokenize(after)
  const n = a.length
  const m = b.length
  if (n * m > 4_000_000) {
    return before === after ? [{ type: 'equal', value: before }] : [{ type: 'removed', value: before }, { type: 'added', value: after }]
  }
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const parts: DiffPart[] = []
  const push = (type: DiffPart['type'], value: string): void => {
    const last = parts[parts.length - 1]
    if (last && last.type === type) parts[parts.length - 1] = { type, value: last.value + value }
    else parts.push({ type, value })
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push('equal', a[i])
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      push('removed', a[i])
      i++
    } else {
      push('added', b[j])
      j++
    }
  }
  while (i < n) push('removed', a[i++])
  while (j < m) push('added', b[j++])
  return parts
}
