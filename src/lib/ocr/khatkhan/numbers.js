// The small number reader: khatkhan/numbers.py for the browser, step for step. A second, separately trained
// reading of a line's numbers. It sees the line in a slightly taller cut, so numbers raised over the words are whole, and writes
// only numbers, raised digits as signs of their own, and one T for whatever ink stands between two. It never changes a digit of
// the first reader's text: it lifts or raises the doubt about the line's numbers, and gives the footnote numbers (Line.raised).
// khatkhan.js runs the nets; here is what is done with their answers.

const TEXT = 'T'
export const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹'
const SEPS = '.,/-:٫٬'
const TOKENS = ['', TEXT, ...'0123456789', ...RAISED, ...SEPS, ' ']      // 0 is CTC's blank
const TALL = [0.35, 0.05]      // more than the reader's cut, in heights of it, at the top and at the bottom
export const HIGH = 64, BLANK = 16
const SEP = '[.,/\\-:٫٬]'
const RUN = new RegExp(`[0-9]+(?:${SEP}[0-9]+)*|[${RAISED}]+`, 'g')
const DIG = /\p{Nd}/u
export const LIFT = 0.95, DOUBT = 0.5, MARK = 0.93, BOTH = 0.3, NEAR = 0.04, HIGH_UP = 0.3
const HAMZA = 'ءٔأإؤئ'

const value = (c) => { const u = c.codePointAt(0); return u >= 0x6f0 && u <= 0x6f9 ? u - 0x6f0 : u >= 0x660 && u <= 0x669 ? u - 0x660 : Number(c) }
export const latin = (s) => [...s].map((c) => (DIG.test(c) ? String(value(c)) : c)).join('')
export const raiseDigits = (s) => latin(s).replace(/[0-9]/g, (c) => RAISED[c])
export const lower = (s) => s.replace(/[⁰¹²³⁴-⁹]/g, (c) => RAISED.indexOf(c))
const split = (t) => t.match(RUN) || []
const space = (c) => /^\s$/u.test(c)
const rtl = (s) => /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(s) && [...s].some((c) => /\p{L}/u.test(c) && /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(c))

function tokens(visual) {
  // a visual-order text as the number reader writes it
  const s = latin(visual)
  let out = '', k = 0
  for (const m of s.matchAll(RUN)) {
    const gap = s.slice(k, m.index)
    if (gap.trim()) out += TEXT
    else if (gap && out) out += ' '
    out += m[0]; k = m.index + m[0].length
  }
  return s.slice(k).trim() ? out + TEXT : out
}

export function taller(q) {
  const v = [q[3][0] - q[0][0], q[3][1] - q[0][1]], w = [q[2][0] - q[1][0], q[2][1] - q[1][1]], [up, down] = TALL, f = Math.fround
  return [[f(q[0][0] - v[0] * up), f(q[0][1] - v[1] * up)], [f(q[1][0] - w[0] * up), f(q[1][1] - w[1] * up)],
          [f(q[2][0] + w[0] * down), f(q[2][1] + w[1] * down)], [f(q[3][0] + v[0] * down), f(q[3][1] + v[1] * down)]]
}

export function decode(p, T, C) {
  // [token string, lowest score of its digits and separators or null, [[raised digits, place 0-1 from the left, lowest score]]]
  const em = []
  let prev = 0
  for (let t = 0; t < T; t++) {
    let i = 0, v = -Infinity
    for (let c = 0; c < C; c++) if (p[t * C + c] > v) { v = p[t * C + c]; i = c }
    if (i && i !== prev) em.push([TOKENS[i], v, t])
    else if (i) em[em.length - 1][1] = Math.max(em[em.length - 1][1], v)
    prev = i
  }
  const low = em.filter(([c]) => c !== TEXT && c !== ' ').map((e) => e[1]), notes = []
  let run = []
  for (const e of [...em, ['', 0, 0]]) {
    if (e[0] && RAISED.includes(e[0])) run.push(e)
    else if (run.length) {
      notes.push([run.map((x) => x[0]).join(''), (run[0][2] + run[run.length - 1][2] + 1) / 2 / T, Math.min(...run.map((x) => x[1]))]); run = []
    }
  }
  return [em.map((e) => e[0]).join(''), low.length ? Math.min(...low) : null, notes]
}

export function same(first, second) {
  // do the first reader's visual text and the number reader's tokens hold the same numbers? null: no number in either
  const a = split(tokens(first)), b = split(second)
  if (!a.length && !b.length) return null
  let k = 0
  for (const x of b) {
    if (k < a.length && lower(a[k]) === lower(x)) k++
    else if (!RAISED.includes(x[0])) return false
  }
  return k === a.length
}

export function weigh(first, weakest, second, low, sure, checked) {
  // the line's weakest digit after the second reading; a doubt of our own number checks (`checked`) is never lifted
  if (weakest === null) return null
  const ok = same(first, second)
  if (ok && low !== null && low >= LIFT && weakest > checked) return Math.max(weakest, sure)
  if (ok === false && (low === null || low >= DOUBT)) return Math.min(weakest, checked)
  return weakest
}

export function lost(text, second, low) {
  // the words to mark when the first reader wrote no number and the second is sure of one
  const parts = split(second)
  if (low === null || low < LIFT || !text.trim() || !parts.some((p) => !RAISED.includes(p[0]))) return []
  const words = [...text.matchAll(/\S+/g)].map((m) => [m.index, m.index + m[0].length])
  const at0 = second[0] !== TEXT, at1 = second[second.length - 1] !== TEXT
  if (parts.length !== 1 || at0 === at1) return [[words[0][0], words[words.length - 1][1]]]
  return [at0 === rtl(text) ? words[words.length - 1] : words[0]]
}

export function repeated(lines) {
  // a footnote number that stands twice on a page is marked as doubtful in both places
  const n = new Map()
  for (const l of lines) for (const [, d] of l.raised) n.set(d, (n.get(d) || 0) + 1)
  for (const l of lines) l.raised = l.raised.map(([at, d, bad]) => [at, d, bad || n.get(d) > 1])
}

const lettersRight = (emitted, x) => emitted.filter(([c, p]) => p > x && !space(c)).length

function indexOf(text, k) {
  let n = 0
  for (let i = 0; i < text.length; i++) {
    if (n >= k) return i
    if (!space(text[i]) && text[i] !== '‌') n++
  }
  return text.length
}

function place(text, k) {
  // the edge of a word at most one letter from the place k letters into the text; null inside a word
  const stop = '.،؛:؟!»)]…'
  let n = 0, best = null
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (space(c) || c === '‌') continue
    n++
    const after = text[i + 1]
    if (after === undefined || space(after) || stop.includes(after) || stop.includes(c)) {
      const d = Math.abs(n - k)
      if (!best || d < best[0]) best = [d, i + 1]
    }
  }
  return best && best[0] <= 1 ? best[1] : null
}

export function glued(text, emitted) {
  // [[span, digits, place]] of the numbers of one to three digits the first reader hung on the end of a word
  let at = []
  for (let k = 0; k < emitted.length;) {
    let j = k
    while (j < emitted.length && DIG.test(emitted[j][0])) j++
    if (j > k) at.push([latin(emitted.slice(k, j).map((e) => e[0]).join('')), (emitted[k][1] + emitted[j - 1][1]) / 2])
    k = Math.max(j, k + 1)
  }
  const found = [...text.matchAll(/\p{Nd}+/gu)]
  if (rtl(text)) at = at.reverse()
  if (found.length !== at.length || found.some((m, i) => latin(m[0]) !== at[i][0])) return []
  const out = []
  found.forEach((m, i) => {
    let a = m.index, b = a + m[0].length
    if (text[a - 1] === '(' && text[b] === ')') { a--; b++ }
    const before = a ? text[a - 1] : '', after = text[b] || ''
    if (at[i][0].length <= 3 && before && !space(before) && !'(/-–.,:؛،٫٬«[ـ'.includes(before) && (!after || space(after) || '.،؛:؟!»)]…('.includes(after)))
      out.push([[a, b], ...at[i]])
  })
  return out
}

const goneBefore = (cuts, i) => cuts.reduce((n, [a, b]) => (a < i ? n + Math.min(b, i) - a : n), 0)

export function marks(notes, emitted, text, height = null) {
  // [the text without the raised numbers the first reader wrote into it as plain digits, [[place in it, number, doubtful]],
  // the spans taken out]. The place is the first reader's and the digits these, where both saw one (numbers.py says why)
  const found = []
  let hung = glued(text, emitted)
  for (const [raw, x, s] of notes) {
    if (s < BOTH) continue
    const d = lower(raw), k = lettersRight(emitted, x), near = indexOf(text, k)
    let here = null
    for (const g of hung) if (Math.abs(g[2] - x) < NEAR && (!here || Math.abs(g[2] - x) < Math.abs(here[2] - x))) here = g
    if (here) {
      hung = hung.filter((g) => g !== here)
      found.push([here[0][0], d, here[0], here[1] !== d && s < MARK])
      continue
    }
    let m = null
    const far = (q) => Math.abs((2 * q.index + q[0].length) / 2 - near)
    for (const q of text.matchAll(/\(\p{Nd}{1,3}\)|(?<!\p{Nd})\p{Nd}{1,3}(?!\p{Nd})/gu))
      if (latin(q[0]).replace(/[()]/g, '') === d && q.index - 4 <= near && near <= q.index + q[0].length + 4 && q.index && !space(text[q.index - 1]) &&
          (!m || far(q) < far(m))) m = q
    if (m) {
      const span = [m.index, m.index + m[0].length]
      hung = hung.filter((g) => g[0][0] !== span[0] || g[0][1] !== span[1])
      found.push([m.index, d, span, false])
    } else if (s >= MARK) {
      const at = place(text, k)
      if (at !== null && ![...text.slice(Math.max(0, at - 1), at + 1)].some((c) => HAMZA.includes(c))) found.push([at, d, null, false])
    }
  }
  for (const [span, d, x] of hung) {
    const h = height ? height(x) : null
    if (h !== null && h >= HIGH_UP && found.every((f) => !f[2] || f[2][0] !== span[0] || f[2][1] !== span[1])) found.push([span[0], d, span, true])
  }
  const cuts = [...new Map(found.filter((f) => f[2]).map((f) => [f[2].join(), f[2]])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let out = '', k = 0
  for (const [a, b] of cuts) { out += text.slice(k, a); k = b }
  const raised = found.map(([at, d, , bad]) => [at - goneBefore(cuts, at), d, bad])
    .sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) || a[2] - b[2])
  return [out + text.slice(k), raised, cuts]
}

export function shifted(spans, cuts) {
  // spans of the old text in the new one; what is left of none is dropped
  return spans.map(([a, b]) => [a - goneBefore(cuts, a), b - goneBefore(cuts, b)]).filter(([a, b]) => b > a)
}

export function raisedIn(text, raised, spans = []) {
  // the text with its footnote numbers in it as raised signs («پاپانین⁴»), and the spans moved with it
  spans = spans.map(([a, b]) => [a, b])
  for (const [at, d, doubtful] of [...(raised || [])].sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0) || b[2] - a[2])) {
    const up = raiseDigits(d), n = up.length
    text = text.slice(0, at) + up + text.slice(at)
    spans = spans.map(([a, b]) => [a + (a >= at ? n : 0), b + (b > at ? n : 0)])
    if (doubtful) spans.push([at, at + n])
  }
  return [text, spans]
}

// How a raised number is drawn: the face's own digits, Persian ones unless it follows Latin letters or digits
export const UP = /[⁰¹²³⁴-⁹]+/g
export const drawnDigits = (up, persian) => [...lower(up)].map((c) => String.fromCharCode((persian ? 0x6f0 : 0x30) + Number(c))).join('')

