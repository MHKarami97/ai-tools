/**
 * Rule-based detectors for Iranian personal identifiers plus shared Persian text
 * normalization helpers. These run entirely on the client and are independent of
 * the machine-learning NER model, so their results are always marked as
 * validated (checksum/regex backed) rather than model estimates.
 */

export type RuleKind =
  | 'mobile'
  | 'national-id'
  | 'card'
  | 'iban'
  | 'email'

export interface RuleMatch {
  kind: RuleKind
  /** Character offsets in the original (unnormalized) text. */
  start: number
  end: number
  /** Exact substring as it appeared in the input. */
  raw: string
  /** Digit/letter folded form used for validation. */
  normalized: string
}

export interface RuleOptions {
  mobile: boolean
  nationalId: boolean
  card: boolean
  iban: boolean
  email: boolean
}

export const RULE_LABELS: Readonly<Record<RuleKind, string>> = {
  mobile: 'شماره موبایل',
  'national-id': 'کد ملی',
  card: 'شماره کارت بانکی',
  iban: 'شماره شبا',
  email: 'ایمیل',
}

export const RULE_COLORS: Readonly<Record<RuleKind, string>> = {
  mobile: '#0ea5e9',
  'national-id': '#10b981',
  card: '#f59e0b',
  iban: '#8b5cf6',
  email: '#ec4899',
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'

/** Converts Persian/Arabic digits to ASCII digits and folds Arabic letters. */
export function normalizeText(text: string): string {
  let output = ''
  for (const char of text) {
    const persian = PERSIAN_DIGITS.indexOf(char)
    if (persian >= 0) {
      output += String(persian)
      continue
    }
    const arabic = ARABIC_DIGITS.indexOf(char)
    if (arabic >= 0) {
      output += String(arabic)
      continue
    }
    switch (char) {
      case 'ي':
      case 'ى':
        output += 'ی'
        break
      case 'ك':
        output += 'ک'
        break
      case 'ۀ':
      case 'ة':
        output += 'ه'
        break
      case 'ؤ':
        output += 'و'
        break
      case 'إ':
      case 'أ':
      case 'آ':
        output += 'ا'
        break
      default:
        output += char
    }
  }
  return output
}

/** Returns true when every character of the digit string is identical. */
function isRepeatedDigits(digits: string): boolean {
  return digits.length > 0 && [...digits].every((digit) => digit === digits[0])
}

/**
 * Validates an Iranian national ID (کد ملی) using the official 10-digit
 * weighted checksum and rejecting obviously fake repeated-digit numbers.
 */
export function isValidNationalId(digits: string): boolean {
  if (!/^\d{10}$/.test(digits)) return false
  if (isRepeatedDigits(digits)) return false
  let sum = 0
  for (let index = 0; index < 9; index++) {
    sum += Number(digits[index]) * (10 - index)
  }
  const remainder = sum % 11
  const check = Number(digits[9])
  return remainder < 2 ? check === remainder : check === 11 - remainder
}

/** Luhn checksum used by Iranian bank cards. */
export function isValidCardNumber(digits: string): boolean {
  if (!/^\d{16}$/.test(digits)) return false
  if (isRepeatedDigits(digits)) return false
  let sum = 0
  for (let index = 0; index < digits.length; index++) {
    let value = Number(digits[digits.length - 1 - index])
    if (index % 2 === 1) {
      value *= 2
      if (value > 9) value -= 9
    }
    sum += value
  }
  return sum % 10 === 0
}

/** Validates an Iranian IBAN (شبا): IR followed by 24 digits, mod 97 == 1. */
export function isValidIban(value: string): boolean {
  const compact = value.replace(/\s+/g, '').toUpperCase()
  if (!/^IR\d{24}$/.test(compact)) return false
  const rearranged = compact.slice(4) + compact.slice(0, 4)
  let remainder = 0
  for (const char of rearranged) {
    const digit = char >= '0' && char <= '9' ? char : String(char.charCodeAt(0) - 55)
    for (const part of digit) {
      remainder = (remainder * 10 + Number(part)) % 97
    }
  }
  return remainder === 1
}

export function isValidIranianMobile(digits: string): boolean {
  if (!/^09\d{9}$/.test(digits)) return false
  return !isRepeatedDigits(digits.slice(2))
}

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

interface DigitCandidate {
  start: number
  end: number
  digits: string
  raw: string
}

/**
 * Collects digit runs (normalized) while keeping their offsets in the original
 * text. Separators that are common inside identifiers (spaces, dashes, dots,
 * parentheses, non-breaking space, ZWNJ) are allowed between digits.
 */
function collectDigitRuns(text: string): DigitCandidate[] {
  const normalized = normalizeText(text)
  const separators = ' -‌.()\t'
  const candidates: DigitCandidate[] = []
  let index = 0
  while (index < normalized.length) {
    if (normalized[index] < '0' || normalized[index] > '9') {
      index++
      continue
    }
    let end = index
    let digits = ''
    while (end < normalized.length) {
      const char = normalized[end]
      if (char >= '0' && char <= '9') {
        digits += char
        end++
        continue
      }
      if (separators.includes(char) && end + 1 < normalized.length) {
        const next = normalized[end + 1]
        if (next >= '0' && next <= '9') {
          end++
          continue
        }
      }
      break
    }
    candidates.push({
      start: index,
      end,
      digits,
      raw: text.slice(index, end),
    })
    index = end === index ? index + 1 : end
  }
  return candidates
}

/** Folds the common +98 / 0098 country-code prefixes to the local 09 form. */
function stripPrefix(digits: string): string {
  if (digits.startsWith('00989')) return '09' + digits.slice(5)
  if (digits.startsWith('989')) return '09' + digits.slice(3)
  if (digits.startsWith('98') && digits.length === 12) return '09' + digits.slice(2)
  return digits
}

/**
 * Finds `IR`-prefixed IBAN candidates. Separators such as spaces and dashes are
 * tolerated between the digits, and the offsets always point at the original
 * text (normalization is a one-to-one character mapping).
 */
function collectIbanRuns(text: string, normalized: string): DigitCandidate[] {
  const separatorSet = ' -‌.\t'
  const candidates: DigitCandidate[] = []
  let index = 0
  while (index < normalized.length - 1) {
    const first = normalized[index]
    const second = normalized[index + 1]
    const isIbanStart = (first === 'I' || first === 'i') && (second === 'R' || second === 'r')
    if (!isIbanStart) {
      index++
      continue
    }
    let end = index + 2
    let digits = ''
    while (end < normalized.length && digits.length < 24) {
      const char = normalized[end]
      if (char >= '0' && char <= '9') {
        digits += char
        end++
        continue
      }
      if (
        separatorSet.includes(char) &&
        end + 1 < normalized.length &&
        normalized[end + 1] >= '0' &&
        normalized[end + 1] <= '9'
      ) {
        end++
        continue
      }
      break
    }
    if (digits.length === 24) {
      candidates.push({
        start: index,
        end,
        digits,
        raw: text.slice(index, end),
      })
    }
    index += 2
  }
  return candidates
}

/** Runs every enabled rule detector over the given text. */
export function detectRules(text: string, options: RuleOptions): RuleMatch[] {
  const matches: RuleMatch[] = []
  const candidates = collectDigitRuns(text)

  for (const candidate of candidates) {
    if (options.mobile) {
      const digits = stripPrefix(candidate.digits)
      if (isValidIranianMobile(digits)) {
        matches.push({
          kind: 'mobile',
          start: candidate.start,
          end: candidate.end,
          raw: candidate.raw,
          normalized: digits,
        })
        continue
      }
    }
    if (options.card && isValidCardNumber(candidate.digits)) {
      matches.push({
        kind: 'card',
        start: candidate.start,
        end: candidate.end,
        raw: candidate.raw,
        normalized: candidate.digits,
      })
      continue
    }
    if (options.nationalId && isValidNationalId(candidate.digits)) {
      matches.push({
        kind: 'national-id',
        start: candidate.start,
        end: candidate.end,
        raw: candidate.raw,
        normalized: candidate.digits,
      })
    }
  }

  if (options.iban) {
    for (const candidate of collectIbanRuns(text, normalizeText(text))) {
      if (isValidIban(`IR${candidate.digits}`)) {
        matches.push({
          kind: 'iban',
          start: candidate.start,
          end: candidate.end,
          raw: candidate.raw,
          normalized: `IR${candidate.digits}`,
        })
      }
    }
  }

  if (options.email) {
    EMAIL_PATTERN.lastIndex = 0
    let result = EMAIL_PATTERN.exec(text)
    while (result) {
      matches.push({
        kind: 'email',
        start: result.index,
        end: result.index + result[0].length,
        raw: result[0],
        normalized: result[0].toLowerCase(),
      })
      result = EMAIL_PATTERN.exec(text)
    }
  }

  matches.sort((a, b) => a.start - b.start || a.end - b.end)
  return matches
}
