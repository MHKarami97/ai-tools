import { modelManager } from '@/lib/models/manager'

export interface SpellIssue {
  readonly word: string
  readonly suggestions: readonly string[]
}

export interface SpellReport {
  readonly totalWords: number
  readonly uniqueWords: number
  readonly issues: readonly SpellIssue[]
}

interface Dictionary {
  readonly words: ReadonlySet<string>
  dispose(): void
}

const ZWNJ = '\u200c'

const SUFFIXES = [
  'هایی',
  'هایم',
  'هایت',
  'هایش',
  'هایمان',
  'هایتان',
  'هایشان',
  'هاست',
  'های',
  'ها',
  'ترین',
  'تر',
  'مان',
  'تان',
  'شان',
  'ام',
  'ات',
  'اش',
  'ای',
  'ایم',
  'اید',
  'اند',
  'یم',
  'ید',
  'ند',
  'ی',
]

const PREFIXES = ['می', 'نمی', 'بی', 'هم', 'به', 'از', 'با']

function normalizeWord(raw: string): string {
  return raw
    .replace(/\u064a|\u0649/g, 'ی')
    .replace(/\u0643/g, 'ک')
    .replace(/\u0629|\u06c0/g, 'ه')
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/\u200c+/g, ZWNJ)
    .trim()
}

function isPersianWord(token: string): boolean {
  return /^[\u0621-\u064a\u0671-\u06d3\u200c]+$/.test(token)
}

async function loadDictionary(): Promise<Dictionary> {
  const loaded = await modelManager.load<Dictionary>('lilak', async (context) => {
    const text = await context.text('/models/lilak/lexicon.txt')
    const words = new Set<string>()
    for (const line of text.split('\n')) {
      const word = normalizeWord(line)
      if (word) words.add(word)
    }
    return {
      value: {
        words,
        dispose() {
          words.clear()
        },
      },
      backend: 'wasm',
    }
  })
  return loaded.value
}

function isKnown(word: string, words: ReadonlySet<string>): boolean {
  if (words.has(word)) return true
  if (word.includes(ZWNJ)) {
    const parts = word.split(ZWNJ).filter(Boolean)
    if (parts.length > 1 && parts.every((part) => isKnown(part, words))) return true
  }
  for (const suffix of SUFFIXES) {
    if (word.length > suffix.length + 1 && word.endsWith(suffix)) {
      const stem = word.slice(0, -suffix.length)
      if (words.has(stem) || words.has(stem + ZWNJ)) return true
      if (stem.endsWith(ZWNJ) && words.has(stem.slice(0, -1))) return true
    }
  }
  for (const prefix of PREFIXES) {
    if (word.length > prefix.length + 1 && word.startsWith(prefix)) {
      const rest = word.slice(prefix.length)
      if (words.has(rest) || words.has(rest.replace(/^‌/, ''))) return true
    }
  }
  return false
}

const ALPHABET = 'اآبپتثجچحخدذرزژسشصضطظعغفقکگلمنوهیئءأإؤة'

function edits1(word: string): Set<string> {
  const result = new Set<string>()
  const chars = [...word]
  for (let i = 0; i < chars.length; i++) {
    result.add(chars.slice(0, i).join('') + chars.slice(i + 1).join(''))
    if (i + 1 < chars.length) {
      const swapped = [...chars]
      ;[swapped[i], swapped[i + 1]] = [swapped[i + 1], swapped[i]]
      result.add(swapped.join(''))
    }
    for (const ch of ALPHABET) {
      if (ch === chars[i]) continue
      result.add(chars.slice(0, i).join('') + ch + chars.slice(i + 1).join(''))
      result.add(chars.slice(0, i).join('') + ch + chars.slice(i).join(''))
    }
  }
  result.add(chars.join('') + ZWNJ)
  result.delete(word)
  return result
}

function suggest(word: string, words: ReadonlySet<string>): string[] {
  const found: string[] = []
  const seen = new Set<string>()
  for (const candidate of edits1(word)) {
    if (candidate.length < 2 || seen.has(candidate)) continue
    if (isKnown(candidate, words)) {
      seen.add(candidate)
      found.push(candidate)
      if (found.length >= 8) break
    }
  }
  return found.sort((a, b) => a.length - b.length)
}

export function tokenizePersian(text: string): string[] {
  return text.match(/[\u0621-\u064a\u0671-\u06d3\u200c]+/g) ?? []
}

export async function checkSpelling(text: string): Promise<SpellReport> {
  const dictionary = await loadDictionary()
  const tokens = tokenizePersian(text).map(normalizeWord).filter((token) => token.length > 0)
  const unique = new Set(tokens)
  const issues: SpellIssue[] = []
  for (const word of unique) {
    if (isPersianWord(word) && word.length > 1 && !isKnown(word, dictionary.words)) {
      issues.push({ word, suggestions: suggest(word, dictionary.words) })
    }
  }
  issues.sort((a, b) => a.word.localeCompare(b.word, 'fa'))
  return { totalWords: tokens.length, uniqueWords: unique.size, issues }
}

export function buildSpellReportText(report: SpellReport): string {
  const lines = [
    'گزارش غلط‌یابی املایی',
    `تعداد کل واژه‌ها: ${report.totalWords}`,
    `تعداد واژه‌های یکتا: ${report.uniqueWords}`,
    `تعداد واژه‌های مشکوک: ${report.issues.length}`,
    '',
  ]
  for (const issue of report.issues) {
    lines.push(`${issue.word}${issue.suggestions.length ? ` ← ${issue.suggestions.join('، ')}` : ''}`)
  }
  return lines.join('\n')
}
