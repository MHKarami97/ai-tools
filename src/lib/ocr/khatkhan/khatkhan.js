// Khatkhan's reader in JavaScript: the same steps as khatkhan/reader.py, so a page read in the browser comes out as the
// Python reader reads it. Nothing here touches the page or the network: the caller hands in the ONNX runtime
// (onnxruntime-web in the browser, onnxruntime-node in the tests), bidi-js, the model bytes and the word lists.
//
//   const r = await Reader.create({ ort, bidi, det, rec, dict, lexicon, words, detPP, finder, recMeta,
//                                   sessionOptions, ...options })
//   const lines = await r.readPage({ w, h, data })      // data: RGB bytes, row by row; lines in reading order
//   const line = await r.readLine({ w, h, data })       // one line picture (reader.read_line)
//
// A line (reader.Line), in the picture's own pixels:
//   box: [x0, y0, x1, y1]; quad: its four corners [[x, y] x 4] (top left, top right, bottom right, bottom left)
//   text (logical order), conf (mean score), weakestDigit (lowest digit score or null; NUM_DOUBT, 0.5, where a number
//     check doubts a number: a percentage a left-out decimal point makes, or on readLine a number running into the edge)
//   unsure: [[start, end], ...] of text: words not in the word list, lone letters but «و», odd numbers, �, and the
//     words the word model put in or joined; fixed: [[start, end], ...] of those last ones alone (Line.fixed)
//   nastaliq: true for a line in Nastaliq (khatkhan/script.py): unsure as a whole, its conf capped at NASTALIQ_CONF (0.5),
//     and kept as a picture in a document unless the Nastaliq reader read it
//   nread: the Nastaliq reader's own score for a Nastaliq line it read (reader.Line.nread), else null; capped at
//     NASTALIQ_CONF on a page whose Nastaliq readings are mostly non-words (GIBBERISH)
//   spots: [[character, its middle as a share of the line's width], ...], left to right, as first read (readPage only)
//   bent: true for a line cut along its curve (cropCurved), not as a straight box
//   edition, proposed: with kafgaf on, the line with گ put where the print seems to have set it without its stroke and
//     the [start, end] spans of the words changed (also in unsure); '' and [] when nothing is proposed
//   raised: [[place in text, number, doubtful], ...]: raised footnote numbers, not in text (numbers.js raisedIn puts them in)
// After readPage the Reader holds, as reader.Reader does:
//   turn: null, or for a page turned by at least MIN_TURN degrees { degrees, matrix, back, size }: matrix (2 x 3,
//     [[a, b, c], [d, e, f]]) takes a point of the picture to the page put straight (size [w, h]), back the other way;
//     the order was found on the straight page, the boxes are given back in the picture's pixels
//   tables: [{ box, quad, nRows, nCols, ruled, cells: [{ row, col, rowSpan, colSpan, box, quad }] }] (khatkhan/tables.py;
//     column 0 is the rightmost), only with the option tables: true; cellOf: for each line returned, [table, cell] or
//     null (Reader.cell_of)
//   edges: [left, right], the x beyond which a strip of the facing page was left out, or null (Reader.edges)
// Options, as reader.Reader's keyword arguments:
//   detTrim (true), columns (true), level (true), splitRules (null: dense pages only), tables (false),
//   nastaliq (null: on when the finder is given), edge (true), curved (true), kafgaf (true; off without words), checks
//   (true: the number checks), ruled (true: printed rules used by the layout). Words split at a non-joining letter are joined (Words.join, true). recMeta is
//   the model folder's rec.json, if it has one (a reader trained on widened lines: each line is widened by its stretch)
//
// The Nastaliq reader (reader.py's nastaliq_model) is a second reader file, loaded only when asked for:
//   await r.addNastaliq({ rec, dict, recMeta })    // its rec.onnx, rec.dict.txt (the main reader's letters), rec.json
//   r.useNastaliq(false)                            // and back on with true: the lines the finder marks stay pictures
//
// Where the port cannot be exact it says so. OpenCV's resizing and warping work in fixed point and these work in
// floating point, so a pixel can differ by one level; browser/test/compare.mjs measures what that does to the reading.

import * as N from './numbers.js'
import * as FL from './flat.js'
import * as PN from './pagenum.js'

export const DET_LIMIT_SIDE = 2048
const DET_MIN_SIDE = 3
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]
const REC_H = 48
const REC_MAX_W = 1600
const REC_BATCH = 6
const LONG_SOFT = 30.0, LONG_HARD = 42.0, LONG_OK = 0.9
const UNK = '�'
const UNK_CONF = 0.5
const UNK_SEEN = 0.2
const NUM_SEPS = new Set('.,:/-٫٬،')
const FOLD = { 'ي': 'ی', 'ى': 'ی', 'ك': 'ک' }
// The number checks (reader.NUM_DOUBT, PERCENT): a number they doubt makes its line's weakest digit
// NUM_DOUBT, under any digit gate; the text is never changed. A percentage over 100 or starting with 0, read before
// «درصد» or beside a percent sign, is most often a decimal point left out or read as ۰. Python's \d takes every
// decimal digit, so \p{Nd} here.
export const NUM_DOUBT = 0.5
const PERCENT = /(?<![\p{Nd}.,/:٫٬-])(\p{Nd}{2,})(?![\p{Nd}.,/:٫٬])\s*(?:درصد|در صد(?!\s?هزار)|٪|%)|(?:٪|%)\s*(\p{Nd}{2,})(?![\p{Nd}.,/:٫٬])/gu
// reader.SPLIT: one number read in pieces: a thousands sign with a space after it, the same with the pieces swapped (in
// a Persian sentence), and a long number with a space in it
const SPLIT = /(?<![\p{Nd}.,/:٫٬])\p{Nd}{1,3}(?:[,٬]\p{Nd}{3})*[,٬] \p{Nd}{3}(?![\p{Nd}/:])|(?<![\p{Nd}.,/:٫٬])\p{Nd}{3} \p{Nd}{1,3}(?:[,٬]\p{Nd}{3})*[,٬](?!\p{Nd})|(?<![\p{Nd}.,/:٫٬-])(?:\p{Nd}{5,} \p{Nd}{3,}|\p{Nd}{3,} \p{Nd}{5,})(?![\p{Nd}.,/:٫٬-])/u
// reader.DEGREE: «°» with exactly three digits behind it is a thousands sign drawn high
const DEGREE = /(?<=\p{Nd})°(?=\p{Nd}{3}(?!\p{Nd}))/gu
export const LINE_CONF = 0.90     // as khatkhan/__main__.py: a line under this is shown as unsure
export const DIGIT_CONF = 0.993   // a number with a digit under this is shown as unsure

// words.py
const MIN_P = 0.005, BEAM = 24, LAMBDA = 0.6, MARGIN = 0.01, GAPS = true
// A word split at a non-joining letter (words.JOIN_*): display and old type set wide letter gaps after
// ا د ذ ر ز ژ و and the reader writes a space there as surely as between words. After the word model two neighbouring
// words are joined when the joined letters make a word and the pieces do not stand as two words (words.join_split);
// three or four pieces into a common word (join_more). Every joined word is flagged.
const NONJOIN = new Set('اآأإدذرزژوؤ'), JOIN_PMI = 10.0, JOIN_PMI_NARROW = 6.0, JOIN_SHARE = 0.6, JOIN_RARE = 100
// The picture's say on a space against a half-space (words.SPACE_*, KEEP_SPACE, KEEP_HALF, HALF_SURE): a
// space as wide as the line's other spaces is not made a half-space by the word list, and a half-space the reader saw
// at a prefix or suffix, or is sure of, is not made a space while its gap is narrow; the word model's letters are
// taken either way. The why and the numbers are in khatkhan/words.py.
const SPACE_WIDE = 0.7, SPACE_MIN = 0.4, SPACE_ALONE = 0.45, HALF_SURE = 0.98, ZWNJ = '\u200c'
const PREFIX = new Set(['می', 'نمی', 'همی', 'بی'])
const SUFFIX = new Set(['ها', 'های', 'هایی', 'هائی', 'ای', 'ام', 'ات', 'اش', 'اند', 'ایم', 'اید', 'تر', 'ترین', 'تری'])
const halves = (s) => s.split(ZWNJ).length - 1
const J_LEFT = /^([^ء-يٮ-ۓەۺ-ۿ‌0-9۰-۹٠-٩A-Za-z]*)([ء-يٮ-ۓەۺ-ۿ‌]+)$/u     // a visual word, signs after it
const J_RIGHT = /^([ء-يٮ-ۓەۺ-ۿ‌]+)([^ء-يٮ-ۓەۺ-ۿ‌0-9۰-۹٠-٩A-Za-z]*)$/u    // ... and signs before it

const PY_WS = ' \t\n\r\v\f\u001c\u001d\u001e\u001f\u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000'
const pyLstrip = (s) => { let i = 0; while (i < s.length && PY_WS.includes(s[i])) i++; return s.slice(i) }
const pyRstrip = (s) => { let i = s.length; while (i > 0 && PY_WS.includes(s[i - 1])) i--; return s.slice(0, i) }
const pyStrip = (s) => pyLstrip(pyRstrip(s))        // str.strip(): JavaScript's trim() also takes U+FEFF
const bounds = (q) => [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))]
const isDecimal = (c) => /^\p{Nd}$/u.test(c)
const pyRound = (x) => {               // Python's round(): halves to even
  const f = Math.floor(x), d = x - f
  if (d > 0.5) return f + 1
  if (d < 0.5) return f
  return f % 2 === 0 ? f : f + 1
}

// ------------------------------------------------------------------------------------------------------------
// Pixels. An image is { w, h, c, data: Uint8Array } with c channels (3: RGB, 1: grey), row by row.

export function resizeLinear(img, tw, th) {
  // cv2.resize INTER_LINEAR: pixel centres aligned, no smoothing when shrinking.
  // Each source row is mixed along x once and kept (as the very doubles it gave before) for the two target rows that
  // use it; at the detector's and the recogniser's scales, near 1, that halves the work.
  const { w, h, c, data } = img, out = new Uint8Array(tw * th * c)
  const sx = w / tw, sy = h / th, n = tw * c
  const xs0 = new Int32Array(tw), xs1 = new Int32Array(tw), xa = new Float64Array(tw), xb = new Float64Array(tw)
  const f32 = new Float32Array(1)
  for (let x = 0; x < tw; x++) {
    let f = (x + 0.5) * sx - 0.5, i = Math.floor(f); f -= i
    if (i < 0) { i = 0; f = 0 }
    if (i >= w - 1) { i = w - 1; f = 0 }
    f32[0] = f                                    // the weight in single precision, as it always was
    xs0[x] = i * c; xs1[x] = Math.min(i + 1, w - 1) * c; xa[x] = f32[0]; xb[x] = 1 - f32[0]
  }
  let top = new Float64Array(n), bot = new Float64Array(n), jt = -1, jb = -1      // the mixed rows and whose they are
  const mix = (j, row) => {
    const r = j * w * c
    if (c === 3) {
      for (let x = 0, q = 0; x < tw; x++, q += 3) {
        const a = xa[x], na = xb[x], p0 = r + xs0[x], p1 = r + xs1[x]
        row[q] = data[p0] * na + data[p1] * a; row[q + 1] = data[p0 + 1] * na + data[p1 + 1] * a; row[q + 2] = data[p0 + 2] * na + data[p1 + 2] * a
      }
    } else {
      for (let x = 0, q = 0; x < tw; x++) {
        const a = xa[x], na = xb[x], p0 = r + xs0[x], p1 = r + xs1[x]
        for (let k = 0; k < c; k++, q++) row[q] = data[p0 + k] * na + data[p1 + k] * a
      }
    }
  }
  for (let y = 0, o = 0; y < th; y++) {
    let f = (y + 0.5) * sy - 0.5, j = Math.floor(f); f -= j
    if (j < 0) { j = 0; f = 0 }
    if (j >= h - 1) { j = h - 1; f = 0 }
    const j1 = Math.min(j + 1, h - 1), nf = 1 - f
    if (jt !== j) {
      if (jb === j) { const t = top; top = bot; bot = t; jb = jt; jt = j } else { mix(j, top); jt = j }
    }
    if (jb !== j1) { mix(j1, bot); jb = j1 }
    for (let q = 0; q < n; q++, o++) out[o] = Math.round(top[q] * nf + bot[q] * f)
  }
  return { w: tw, h: th, c, data: out }
}

export function grey(img) {
  // cv2 BGR2GRAY in its own fixed point
  if (img.c === 1) return img
  const n = img.w * img.h, out = new Uint8Array(n), d = img.data
  for (let i = 0; i < n; i++) out[i] = (d[3 * i] * 4899 + d[3 * i + 1] * 9617 + d[3 * i + 2] * 1868 + 8192) >> 14
  return { w: img.w, h: img.h, c: 1, data: out }
}

export function otsu(g) {
  // cv2.threshold's THRESH_OTSU on a grey image: the level that best splits its histogram in two
  const hist = new Float64Array(256), n = g.data.length
  for (let i = 0; i < n; i++) hist[g.data[i]]++
  let mu = 0
  for (let i = 0; i < 256; i++) mu += i * hist[i] / n
  let mu1 = 0, q1 = 0, best = 0, maxVal = 0
  for (let i = 0; i < 256; i++) {              // step for step as OpenCV's getThreshVal_Otsu_8u
    const p = hist[i] / n
    mu1 *= q1; q1 += p
    const q2 = 1 - q1
    if (Math.min(q1, q2) < 1.19209290e-7 || Math.max(q1, q2) > 1 - 1.19209290e-7) continue
    mu1 = (mu1 + i * p) / q1
    const mu2 = (mu - q1 * mu1) / q2, s = q1 * q2 * (mu1 - mu2) * (mu1 - mu2)
    if (s > maxVal) { maxVal = s; best = i }
  }
  return best
}

export function inkRuns(mask, w, h) {
  // The mask's runs of ink (anything but 0) along its rows, joined into 8-connected pieces: { n, y, s, e, of, count }
  // with run k on row y[k] from s[k] to e[k] (exclusive) in piece of[k]; pieces are numbered from 0 in the raster order
  // of their first pixel. Paper is skipped four pixels at a time where the bytes allow it.
  let cap = 1024, ry = new Int32Array(cap), rs = new Int32Array(cap), re = new Int32Array(cap), up = new Int32Array(cap), n = 0
  const N = w * h, al = mask.BYTES_PER_ELEMENT === 1 ? (4 - mask.byteOffset % 4) % 4 : 0
  const words = mask.BYTES_PER_ELEMENT === 1 && N - al >= 8 ? new Uint32Array(mask.buffer, mask.byteOffset + al, (N - al) >> 2) : null
  const find = (r) => { while (up[r] !== r) { up[r] = up[up[r]]; r = up[r] } return r }
  let prev0 = 0, prev1 = 0, prevY = -2, row0 = 0, rowY = -1       // the runs of the row above, and of this row so far
  for (let i = 0; i < N;) {
    if (!mask[i]) {                               // on to the next ink
      i++
      if (words && i >= al && (i - al) % 4 === 0) { let q = (i - al) >> 2; while (q < words.length && !words[q]) q++; i = al + 4 * q }
      continue
    }
    const y = (i / w) | 0, o = y * w, end = o + w
    let j = i + 1
    while (j < end && mask[j]) j++
    if (y !== rowY) { if (rowY === y - 1) { prev0 = row0; prev1 = n; prevY = rowY } else prevY = -2; row0 = n; rowY = y }
    if (n === cap) {
      cap *= 2
      const g = (a) => { const t = new Int32Array(cap); t.set(a); return t }
      ry = g(ry); rs = g(rs); re = g(re); up = g(up)
    }
    const s0 = i - o, e0 = j - o
    ry[n] = y; rs[n] = s0; re[n] = e0; up[n] = n
    if (prevY === y - 1) {
      while (prev0 < prev1 && re[prev0] < s0) prev0++             // wholly to the left of this run and of all after it
      for (let k = prev0; k < prev1 && rs[k] <= e0; k++) {
        const a = find(k), c = find(n)
        if (a < c) up[c] = a; else if (c < a) up[a] = c          // the earlier run is the piece's root
      }
    }
    n++; i = j
  }
  const of = new Int32Array(n)
  let count = 0
  for (let k = 0; k < n; k++) of[k] = up[k] === k ? count++ : of[find(k)]
  return { n, y: ry, s: rs, e: re, of, count }
}

export function components(mask, w, h, keep = () => true, pixels = false) {
  // cv2.connectedComponentsWithStats, 8-connected: [{ x0, y0, x1, y1 (inclusive), area }] in raster order of first
  // pixel; with `pixels` also the centroid (cx, cy) and the pixels' indices (px, row by row).
  // From the rows' runs of ink (inkRuns), not pixel by pixel through a stack.
  const R = inkRuns(mask, w, h), C = new Array(R.count)
  for (let k = 0; k < R.n; k++) {
    const y = R.y[k], s = R.s[k], e = R.e[k]
    let c = C[R.of[k]]
    if (!c) c = C[R.of[k]] = pixels ? { x0: s, y0: y, x1: e - 1, y1: y, area: 0, cx: 0, cy: 0, px: [] } : { x0: s, y0: y, x1: e - 1, y1: y, area: 0 }
    if (s < c.x0) c.x0 = s; if (e - 1 > c.x1) c.x1 = e - 1; if (y > c.y1) c.y1 = y
    c.area += e - s
    if (pixels) {
      c.cx += (s + e - 1) * (e - s) / 2; c.cy += y * (e - s)      // whole numbers: sums of the pixels' places
      for (let x = s, o = y * w; x < e; x++) c.px.push(o + x)
    }
  }
  const out = []
  for (const c of C) {
    if (pixels) { c.cx /= c.area; c.cy /= c.area }
    if (keep(c)) out.push(c)
  }
  return out
}

export function crop(img, x0, y0, x1, y1) {   // img[y0:y1, x0:x1], numpy's clamping
  x0 = Math.max(0, Math.min(img.w, x0)); x1 = Math.max(x0, Math.min(img.w, x1))
  y0 = Math.max(0, Math.min(img.h, y0)); y1 = Math.max(y0, Math.min(img.h, y1))
  const w = x1 - x0, h = y1 - y0, { c } = img, out = new Uint8Array(w * h * c)
  for (let y = 0; y < h; y++) out.set(img.data.subarray(((y + y0) * img.w + x0) * c, ((y + y0) * img.w + x1) * c), y * w * c)
  return { w, h, c, data: out }
}

export function inkCrop(img) {
  // reader.ink_crop: a line image cut to its ink with a quarter line height of margin (Otsu, a 2 x 2 opening, pieces
  // of at least 4 pixels)
  const g = grey(img), { w, h } = g, t = otsu(g)
  const m = new Uint8Array(w * h), e = new Uint8Array(w * h), o = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) m[i] = g.data[i] > t ? 0 : 1
  // OpenCV's 2 x 2 kernel is anchored at (1, 1): erosion and dilation both look at x-1..x, y-1..y; outside is no limit
  const at = (a, x, y, out) => (x < 0 || y < 0 ? out : a[y * w + x])
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    e[y * w + x] = at(m, x - 1, y - 1, 1) & at(m, x, y - 1, 1) & at(m, x - 1, y, 1) & m[y * w + x]
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    o[y * w + x] = at(e, x - 1, y - 1, 0) | at(e, x, y - 1, 0) | at(e, x - 1, y, 0) | e[y * w + x]
  const keep = components(o, w, h, (c) => c.area >= 4)
  if (!keep.length) return img
  const x0 = Math.min(...keep.map((c) => c.x0)), y0 = Math.min(...keep.map((c) => c.y0))
  const x1 = Math.max(...keep.map((c) => c.x1 + 1)), y1 = Math.max(...keep.map((c) => c.y1 + 1))
  const pad = Math.max(2, Math.floor((y1 - y0) / 4))
  return crop(img, Math.max(0, x0 - pad), Math.max(0, y0 - pad), x1 + pad, y1 + pad)
}

function cols(img, x0, x1) {           // crop[:, x0:x1]
  const w = x1 - x0, { h, c } = img, out = new Uint8Array(w * h * c)
  for (let y = 0; y < h; y++) out.set(img.data.subarray((y * img.w + x0) * c, (y * img.w + x1) * c), y * w * c)
  return { w, h, c, data: out }
}

function cubicW(t) {                   // OpenCV's cubic kernel, A = -0.75
  const A = -0.75, x = t
  const w0 = ((A * (x + 1) - 5 * A) * (x + 1) + 8 * A) * (x + 1) - 4 * A
  const w1 = ((A + 2) * x - (A + 3)) * x * x + 1
  const w2 = ((A + 2) * (1 - x) - (A + 3)) * (1 - x) * (1 - x) + 1
  return [w0, w1, w2, 1 - w0 - w1 - w2]
}

function solve8(a, b) {                // Gaussian elimination for the 8 homography unknowns
  const n = 8, m = a.map((r, i) => [...r, b[i]])
  for (let i = 0; i < n; i++) {
    let p = i
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r][i]) > Math.abs(m[p][i])) p = r
    ;[m[i], m[p]] = [m[p], m[i]]
    for (let r = 0; r < n; r++) {
      if (r === i) continue
      const f = m[r][i] / m[i][i]
      for (let k = i; k <= n; k++) m[r][k] -= f * m[i][k]
    }
  }
  return m.map((r, i) => r[n] / r[i])
}

function homography(src, dst) {        // maps src points to dst points
  const a = [], b = []
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i]
    a.push([x, y, 1, 0, 0, 0, -x * u, -y * u]); b.push(u)
    a.push([0, 0, 0, x, y, 1, -x * v, -y * v]); b.push(v)
  }
  return [...solve8(a, b), 1]
}

export function cropQuad(img, q) {
  const dist = (p, r) => Math.hypot(p[0] - r[0], p[1] - r[1])
  const w = Math.max(Math.trunc(Math.max(dist(q[0], q[1]), dist(q[2], q[3]))), 1)
  const h = Math.max(Math.trunc(Math.max(dist(q[0], q[3]), dist(q[1], q[2]))), 1)
  const M = homography([[0, 0], [w, 0], [w, h], [0, h]], q)    // output pixel -> page
  // Bicubic, OpenCV's kernel (A = -0.75), the border repeated. The weights and the 16 pixels are taken straight (the
  // sums in the order they always had): with a weight array and a clamping call for each of the 16 x 3 taps this was
  // 13 % of the reader's own time.
  const { c } = img, out = new Uint8Array(w * h * c), W = img.w, H = img.h, d = img.data, A = -0.75
  const m0 = M[0], m1 = M[1], m2 = M[2], m3 = M[3], m4 = M[4], m5 = M[5], m6 = M[6], m7 = M[7], m8 = M[8]
  if (m1 === 0 && m3 === 0 && m6 === 0 && m7 === 0 && w >= 4) cropLevel(img, M, w, h, out)
  else for (let y = 0, o = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const z = m6 * x + m7 * y + m8
      const sx = (m0 * x + m1 * y + m2) / z, sy = (m3 * x + m4 * y + m5) / z
      const ix = Math.floor(sx), iy = Math.floor(sy), tx = sx - ix, ty = sy - iy
      const a0 = ((A * (tx + 1) - 5 * A) * (tx + 1) + 8 * A) * (tx + 1) - 4 * A, a1 = ((A + 2) * tx - (A + 3)) * tx * tx + 1
      const a2 = ((A + 2) * (1 - tx) - (A + 3)) * (1 - tx) * (1 - tx) + 1, a3 = 1 - a0 - a1 - a2
      const b0 = ((A * (ty + 1) - 5 * A) * (ty + 1) + 8 * A) * (ty + 1) - 4 * A, b1 = ((A + 2) * ty - (A + 3)) * ty * ty + 1
      const b2 = ((A + 2) * (1 - ty) - (A + 3)) * (1 - ty) * (1 - ty) + 1, b3 = 1 - b0 - b1 - b2
      let x0, x1, x2, x3, r0, r1, r2, r3            // the four columns' and rows' places in the data
      if (ix >= 1 && ix + 2 < W) { x0 = (ix - 1) * c; x1 = x0 + c; x2 = x1 + c; x3 = x2 + c } else {
        x0 = (ix - 1 < 0 ? 0 : ix - 1 > W - 1 ? W - 1 : ix - 1) * c; x1 = (ix < 0 ? 0 : ix > W - 1 ? W - 1 : ix) * c
        x2 = (ix + 1 < 0 ? 0 : ix + 1 > W - 1 ? W - 1 : ix + 1) * c; x3 = (ix + 2 < 0 ? 0 : ix + 2 > W - 1 ? W - 1 : ix + 2) * c
      }
      if (iy >= 1 && iy + 2 < H) { r0 = (iy - 1) * W * c; r1 = r0 + W * c; r2 = r1 + W * c; r3 = r2 + W * c } else {
        r0 = (iy - 1 < 0 ? 0 : iy - 1 > H - 1 ? H - 1 : iy - 1) * W * c; r1 = (iy < 0 ? 0 : iy > H - 1 ? H - 1 : iy) * W * c
        r2 = (iy + 1 < 0 ? 0 : iy + 1 > H - 1 ? H - 1 : iy + 1) * W * c; r3 = (iy + 2 < 0 ? 0 : iy + 2 > H - 1 ? H - 1 : iy + 2) * W * c
      }
      for (let k = 0; k < c; k++, o++) {
        const s = b0 * (a0 * d[r0 + x0 + k] + a1 * d[r0 + x1 + k] + a2 * d[r0 + x2 + k] + a3 * d[r0 + x3 + k])
          + b1 * (a0 * d[r1 + x0 + k] + a1 * d[r1 + x1 + k] + a2 * d[r1 + x2 + k] + a3 * d[r1 + x3 + k])
          + b2 * (a0 * d[r2 + x0 + k] + a1 * d[r2 + x1 + k] + a2 * d[r2 + x2 + k] + a3 * d[r2 + x3 + k])
          + b3 * (a0 * d[r3 + x0 + k] + a1 * d[r3 + x1 + k] + a2 * d[r3 + x2 + k] + a3 * d[r3 + x3 + k])
        out[o] = Math.min(255, Math.max(0, Math.round(s)))
      }
    }
  }
  let crop = { w, h, c, data: out }
  if (h / w >= 1.5) crop = rot90(crop)      // a tall strip is nearly always a line boxed sideways
  return crop
}

function cropLevel(img, M, w, h, out) {
  // cropQuad's pixels for a level box, which is most lines of a scan: the place in the page then depends on the column
  // alone across and on the row alone down, so each column's four weights and pixels are worked out once, and each
  // page row is mixed along x once and kept for the four crop rows that use it. The same sums in the same order, so the
  // same pixels.
  const { c } = img, W = img.w, H = img.h, d = img.data, A = -0.75, n = w * c
  const xo = new Int32Array(4 * w), xw = new Float64Array(4 * w)
  for (let x = 0; x < w; x++) {
    const z = M[6] * x + M[7] * 0 + M[8], sx = (M[0] * x + M[1] * 0 + M[2]) / z, ix = Math.floor(sx), tx = sx - ix
    const a0 = ((A * (tx + 1) - 5 * A) * (tx + 1) + 8 * A) * (tx + 1) - 4 * A, a1 = ((A + 2) * tx - (A + 3)) * tx * tx + 1
    const a2 = ((A + 2) * (1 - tx) - (A + 3)) * (1 - tx) * (1 - tx) + 1
    xw[4 * x] = a0; xw[4 * x + 1] = a1; xw[4 * x + 2] = a2; xw[4 * x + 3] = 1 - a0 - a1 - a2
    for (let i = 0; i < 4; i++) { const v = ix - 1 + i; xo[4 * x + i] = (v < 0 ? 0 : v > W - 1 ? W - 1 : v) * c }
  }
  const rows = [0, 1, 2, 3].map(() => new Float64Array(n)), held = [-1, -1, -1, -1], use = [0, 0, 0, 0]
  for (let y = 0, o = 0; y < h; y++) {
    const z = M[6] * 0 + M[7] * y + M[8], sy = (M[3] * 0 + M[4] * y + M[5]) / z, iy = Math.floor(sy), ty = sy - iy
    const b0 = ((A * (ty + 1) - 5 * A) * (ty + 1) + 8 * A) * (ty + 1) - 4 * A, b1 = ((A + 2) * ty - (A + 3)) * ty * ty + 1
    const b2 = ((A + 2) * (1 - ty) - (A + 3)) * (1 - ty) * (1 - ty) + 1, b3 = 1 - b0 - b1 - b2
    for (let j = 0; j < 4; j++) { const v = iy - 1 + j; use[j] = v < 0 ? 0 : v > H - 1 ? H - 1 : v }
    for (let j = 0; j < 4; j++) {                 // the four page rows, mixed along x: held from the last crop row or made
      const r = use[j]
      if (held.indexOf(r) >= 0) continue
      let slot = 0
      while (use.indexOf(held[slot]) >= 0) slot++       // a row this crop row does not use: there is one, as r is not held
      held[slot] = r
      const buf = rows[slot], ro = r * W * c
      for (let x = 0, q = 0; x < w; x++) {
        const a0 = xw[4 * x], a1 = xw[4 * x + 1], a2 = xw[4 * x + 2], a3 = xw[4 * x + 3]
        const p0 = ro + xo[4 * x], p1 = ro + xo[4 * x + 1], p2 = ro + xo[4 * x + 2], p3 = ro + xo[4 * x + 3]
        for (let k = 0; k < c; k++, q++) buf[q] = a0 * d[p0 + k] + a1 * d[p1 + k] + a2 * d[p2 + k] + a3 * d[p3 + k]
      }
    }
    const r0 = rows[held.indexOf(use[0])], r1 = rows[held.indexOf(use[1])], r2 = rows[held.indexOf(use[2])], r3 = rows[held.indexOf(use[3])]
    for (let q = 0; q < n; q++, o++) out[o] = Math.min(255, Math.max(0, Math.round(b0 * r0[q] + b1 * r1[q] + b2 * r2[q] + b3 * r3[q])))
  }
}

// Bent lines cut along their curve (reader.curve_of, line_curve, crop_curved). A line whose middle, seen in
// the detector's own text map, leaves a straight line by BEND core heights and bends smoothly is resampled along the
// curve's normal into a level strip; every other line is cropQuad's very pixels.
const BEND = 0.5, BEND_MIN_PX = 2.0, SMOOTH = 0.25
const rint = (x) => {                  // cvRound / saturate_cast<int>: halves to even
  const f = Math.floor(x), d = x - f
  return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1)
}

export function curveOf(core, w, h) {
  // [the middle of the line, y at each x of its crop (Float64Array w); how far it leaves a straight line, px; how far
  // its bins leave a smooth cubic, px; the core's height, px], or null. core: w x h, non-zero inside the text map
  const lab = new Int32Array(w * h), st = []
  let best = 0, bestArea = 0, bestW = 0, n = 0
  for (let s = 0; s < w * h; s++) {              // 8-connected pieces; the largest (the first of equals) is the line
    if (!core[s] || lab[s]) continue
    n++; lab[s] = n; st.push(s)
    let area = 0, x0 = w, x1 = -1
    while (st.length) {
      const p = st.pop(), x = p % w, y = (p - x) / w
      area++; if (x < x0) x0 = x; if (x > x1) x1 = x
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const q = ny * w + nx
        if (core[q] && !lab[q]) { lab[q] = n; st.push(q) }
      }
    }
    if (area > bestArea) { bestArea = area; best = n; bestW = x1 - x0 + 1 }
  }
  if (!n || bestW < 0.6 * w) return null         // not this line's own region: the line stays as it was cut
  const cs = [], mid = [], hs = []
  for (let x = 0; x < w; x++) {
    let top = -1, bot = -1
    for (let y = 0; y < h; y++) if (lab[y * w + x] === best) { if (top < 0) top = y; bot = y }
    if (top < 0) continue
    cs.push(x); mid.push((top + bot) / 2); hs.push(bot - top + 1)
  }
  const t = median(hs)                           // the core's height: about the letters' middle band
  // the middle in bins of about 1.5 core heights, a median each, so one tall letter or a gap moves nothing
  const b = Math.max(4, pyRound(1.5 * t))
  let bx = [], by = []
  for (let i = 0, j = 0; i < Math.ceil(w / b); i++) {
    const m = []
    while (j < cs.length && cs[j] < (i + 1) * b) { if (cs[j] >= i * b) m.push(mid[j]); j++ }
    if (m.length >= Math.max(2, Math.floor(b / 3))) { bx.push(i * b + (b - 1) / 2); by.push(median(m)) }
  }
  if (bx.length < 4) return null
  by = by.map((v, i) => (i === 0 || i === by.length - 1 ? v : (by[i - 1] + 2 * v + by[i + 1]) / 4))     // [1 2 1], ends kept
  const one = bx.map(() => 1), [a, c0] = weightedFit(bx, by, one, 1)
  const dev = Math.max(...by.map((v, i) => Math.abs(v - (a * bx[i] + c0))))
  // a cubic through the bins: a page bends smoothly, while a middle that jumps is two lines in one box
  const mx = mean(bx), span = Math.max(ptp(bx), 1), u = bx.map((v) => (v - mx) / span)
  const p = weightedFit(u, by, one, 3)
  const rough = Math.max(...by.map((v, i) => Math.abs(v - polyval(p, u[i]))))
  const c = new Float64Array(w)
  for (let x = 0; x < w; x++) c[x] = polyval(p, clip((x - mx) / span, u[0], u[u.length - 1]))
  return [c, dev, rough, t]
}

export function lineCurve(core, w, h) {
  // the middle of a bent line (curveOf), or null when the line does not bend, or not smoothly
  const r = curveOf(core, w, h)
  if (!r) return null
  const [c, dev, rough, t] = r
  return dev < Math.max(BEND * t, BEND_MIN_PX) || rough > SMOOTH * t ? null : c
}

export function remapCubic(img, mx, my, W, H) {
  // cv2.remap(img, mx, my, INTER_CUBIC, BORDER_REPLICATE) for 8-bit pictures. OpenCV 5.1 takes the positions as they
  // are (OpenCV 4 cut them to 1/32 of a pixel and weighed in fixed point: so 64 % of the levels of a noise picture
  // came out apart, against 7 % this way), weighs in floating point and rounds; one level apart on the rest
  const { c, w, h, data } = img, out = new Uint8Array(W * H * c)
  for (let p = 0; p < W * H; p++) {
    const x = mx[p], y = my[p], ix = Math.floor(x), iy = Math.floor(y), wx = cubicW(x - ix), wy = cubicW(y - iy)
    for (let k = 0; k < c; k++) {
      let s = 0
      for (let i = 0; i < 4; i++) {
        const row = Math.min(Math.max(iy - 1 + i, 0), h - 1) * w
        let r = 0
        for (let j = 0; j < 4; j++) r += wx[j] * data[(row + Math.min(Math.max(ix - 1 + j, 0), w - 1)) * c + k]
        s += wy[i] * r
      }
      out[p * c + k] = Math.min(255, Math.max(0, rint(s)))
    }
  }
  return { w: W, h: H, c, data: out }
}

export function cropCurved(img, q, core) {
  // reader.crop_curved: [crop, whether it was cut along a curve]. core: { data, w, h, sx, sy }, the detector's text map
  // (prob > thresh) at its own size and the scale from it to the picture
  const f = Math.fround, F = q.map(([x, y]) => [f(x), f(y)])
  const dist = (p, r) => f(Math.hypot(p[0] - r[0], p[1] - r[1]))
  const w = Math.max(Math.trunc(Math.max(dist(F[0], F[1]), dist(F[2], F[3]))), 1)
  const h = Math.max(Math.trunc(Math.max(dist(F[0], F[3]), dist(F[1], F[2]))), 1)
  if (h / w >= 1.5 || w < 8 || h < 4) return [cropQuad(img, q), false]
  const dst = [[0, 0], [w, 0], [w, h], [0, h]]
  // the text map seen in the crop: cv2.warpPerspective INTER_NEAREST, outside 0
  const qc = F.map(([x, y]) => [f(x / f(core.sx)), f(y / f(core.sy))])
  const M = homography(dst, qc), seen = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const z = M[6] * x + M[7] * y + M[8], zi = z ? 1 / z : 0
    const sx = rint((M[0] * x + M[1] * y + M[2]) * zi), sy = rint((M[3] * x + M[4] * y + M[5]) * zi)
    if (sx >= 0 && sy >= 0 && sx < core.w && sy < core.h) seen[y * w + x] = core.data[sy * core.w + sx]
  }
  const c = lineCurve(seen, w, h)
  if (!c) return [cropQuad(img, q), false]
  let top = Infinity, bot = -Infinity
  for (const v of c) { if (v < top) top = v; if (v > bot) bot = v }
  const H = Math.max(pyRound(h - (bot - top)), 4)       // the margins a straight line's box would have had
  const d = new Float64Array(w)                          // np.gradient
  d[0] = c[1] - c[0]; d[w - 1] = c[w - 1] - c[w - 2]
  for (let x = 1; x < w - 1; x++) d[x] = (c[x + 1] - c[x - 1]) / 2
  const B = homography(dst, F), mx = new Float32Array(H * w), my = new Float32Array(H * w)      // crop -> picture
  for (let x = 0; x < w; x++) {
    const L = Math.sqrt(1 + d[x] * d[x])
    for (let yy = 0; yy < H; yy++) {
      const y = yy - top, px = x - y * d[x] / L, py = c[x] + y / L           // along the normal (-c', 1) / |.|
      const z = B[6] * px + B[7] * py + B[8]
      mx[yy * w + x] = (B[0] * px + B[1] * py + B[2]) / z; my[yy * w + x] = (B[3] * px + B[4] * py + B[5]) / z
    }
  }
  return [remapCubic(img, mx, my, w, H), true]
}

function rot90(img) {                  // np.rot90: a quarter turn anticlockwise
  const { w, h, c, data } = img, out = new Uint8Array(w * h * c)
  for (let y = 0; y < w; y++) for (let x = 0; x < h; x++) {
    const s = (x * w + (w - 1 - y)) * c, o = (y * h + x) * c
    for (let k = 0; k < c; k++) out[o + k] = data[s + k]
  }
  return { w: h, h: w, c, data: out }
}

// ------------------------------------------------------------------------------------------------------------
// Geometry

function hull(pts) {                   // monotone chain; pts: [[x, y]]
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (p.length < 3) return p
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lo = [], up = []
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q) }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]
    while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop()
    up.push(q)
  }
  lo.pop(); up.pop()
  return lo.concat(up)
}

function minAreaRect(pts) {
  // {center, u (unit axis), hw, hh (half sizes along u and its normal)}, as cv2.minAreaRect
  const hp = hull(pts)
  if (hp.length === 1) return { center: hp[0], u: [1, 0], hw: 0, hh: 0 }
  let best = null
  for (let i = 0; i < hp.length; i++) {
    const a = hp[i], b = hp[(i + 1) % hp.length]
    const L = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (L === 0) continue
    const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], v = [-u[1], u[0]]
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
    for (const p of hp) {
      const pu = p[0] * u[0] + p[1] * u[1], pv = p[0] * v[0] + p[1] * v[1]
      u0 = Math.min(u0, pu); u1 = Math.max(u1, pu); v0 = Math.min(v0, pv); v1 = Math.max(v1, pv)
    }
    const area = (u1 - u0) * (v1 - v0)
    if (!best || area < best.area - 1e-9) {
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2
      best = { area, u, center: [cu * u[0] + cv * v[0], cu * u[1] + cv * v[1]], hw: (u1 - u0) / 2, hh: (v1 - v0) / 2 }
    }
  }
  return best
}

function rectPoints(r) {
  const { center: [cx, cy], u, hw, hh } = r, v = [-u[1], u[0]]
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) =>
    [cx + a * hw * u[0] + b * hh * v[0], cy + a * hw * u[1] + b * hh * v[1]])
}

function orderQuad(r) {
  // reader._quad: corners from the left pair (top, bottom) and the right pair, and the short side
  const pts = rectPoints(r).sort((a, b) => a[0] - b[0])
  const left = pts.slice(0, 2).sort((a, b) => a[1] - b[1]), right = pts.slice(2).sort((a, b) => a[1] - b[1])
  return [[left[0], right[0], right[1], left[1]], 2 * Math.min(r.hw, r.hh)]
}

function unclip(q, ratio) {
  // pyclipper's offset of the box (truncated to whole pixels) by area * ratio / perimeter with round corners
  // (Clipper 6 ClipperOffset, arc tolerance 0.25), then the smallest box round the result
  let area = 0, len = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4]
    area += a[0] * b[1] - b[0] * a[1]; len += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  area = Math.abs(area) / 2
  if (len === 0) return null
  const delta = area * ratio / len
  let src = []
  for (const [x, y] of q.map(([x, y]) => [Math.trunc(x), Math.trunc(y)]))
    if (!src.length || src[src.length - 1][0] !== x || src[src.length - 1][1] !== y) src.push([x, y])
  while (src.length > 1 && src[0][0] === src[src.length - 1][0] && src[0][1] === src[src.length - 1][1]) src.pop()
  if (src.length < 3) return null
  let sa = 0
  for (let i = 0; i < src.length; i++) { const a = src[i], b = src[(i + 1) % src.length]; sa += a[0] * b[1] - b[0] * a[1] }
  if (sa === 0) return null
  if (sa < 0) src.reverse()                  // Clipper grows a positive outline outwards
  const round = (v) => (v < 0 ? Math.ceil(v - 0.5) : Math.floor(v + 0.5))
  const tol = 0.25 > delta * 0.25 ? delta * 0.25 : 0.25
  const steps = Math.PI / Math.acos(1 - tol / delta), sin = Math.sin(2 * Math.PI / steps), cos = Math.cos(2 * Math.PI / steps)
  const perRad = steps / (2 * Math.PI), n = src.length
  const normal = (p, r) => { let dx = r[0] - p[0], dy = r[1] - p[1]; const f = 1 / Math.hypot(dx, dy); dx *= f; dy *= f; return [dy, -dx] }
  const N = src.map((p, j) => normal(p, src[(j + 1) % n]))
  const out = []
  let k = n - 1
  for (let j = 0; j < n; j++) {
    const p = src[j]
    let sinA = N[k][0] * N[j][1] - N[j][0] * N[k][1]
    const cosA = N[k][0] * N[j][0] + N[j][1] * N[k][1]
    if (Math.abs(sinA * delta) < 1.0 && cosA > 0) { out.push([round(p[0] + N[k][0] * delta), round(p[1] + N[k][1] * delta)]); k = j; continue }
    sinA = Math.max(-1, Math.min(1, sinA))
    if (sinA * delta < 0) {
      out.push([round(p[0] + N[k][0] * delta), round(p[1] + N[k][1] * delta)], p, [round(p[0] + N[j][0] * delta), round(p[1] + N[j][1] * delta)])
    } else {
      const ang = Math.atan2(sinA, N[k][0] * N[j][0] + N[k][1] * N[j][1])
      const st = Math.max(round(perRad * Math.abs(ang)), 1)
      let X = N[k][0], Y = N[k][1]
      for (let i = 0; i < st; i++) {
        out.push([round(p[0] + X * delta), round(p[1] + Y * delta)])
        const X2 = X; X = X * cos - sin * Y; Y = X2 * sin + Y * cos
      }
      out.push([round(p[0] + N[j][0] * delta), round(p[1] + N[j][1] * delta)])
    }
    k = j
  }
  return minAreaRect(out)
}

// ------------------------------------------------------------------------------------------------------------
// Detection

export function detPreprocess(img, limit = DET_LIMIT_SIDE, input = true) {
  // input false: only the resized page s (detection in strips builds each strip's input from it)
  const { w, h } = img, r = Math.min(limit / Math.max(h, w), 1.0)     // shrink to the limit, never enlarge
  const rh = Math.max(pyRound(h * r / 32) * 32, 32), rw = Math.max(pyRound(w * r / 32) * 32, 32)
  const s = resizeLinear(img, rw, rh)
  return { x: input ? detInput(s, 0, rh) : null, s, rw, rh, sx: w / rw, sy: h / rh }
}

let DET_LEVELS = null
function detInput(s, a, b, x = null) {
  // the detector's input of rows a..b of the resized page s, normalised, channels first
  const n = s.w * (b - a), o = 3 * s.w * a
  x = x || new Float32Array(3 * n)
  // each grey level's value once (as single precision, what the input holds): the division a pixel was 2 % of the time
  if (!DET_LEVELS) DET_LEVELS = [0, 1, 2].map((k) => Float32Array.from({ length: 256 }, (_, v) => (v / 255 - MEAN[k]) / STD[k]))
  const [l0, l1, l2] = DET_LEVELS, d = s.data
  for (let i = 0, p = o; i < n; i++, p += 3) { x[i] = l0[d[p]]; x[n + i] = l1[d[p + 1]]; x[2 * n + i] = l2[d[p + 2]] }
  return x
}

// The page's own setting, and Reader.create's default, so that browser/worker.js and the Node tests find lines the same
// way: strips of about 512 rows of the detector's input, each run with 128 rows more above and below.
// The whole page at once grew onnxruntime's WebAssembly memory to 565 MB, which it never gives back; in
// strips the tab's peak on the 10-page PDF fell from 1.50-1.68 to 1.18-1.23 GB, the time a
// page the same within the machine's noise. khatkhan/reader.py's DET_STRIP is the same pair.
export const DET_STRIP = [512, 128]

export function stripBounds(rh, strip, over) {
  // reader.strip_bounds: [a, b, y0, y1] for each strip of an input rh rows high, run on rows a..b, rows
  // y0..y1 kept; n = ceil(rh / strip) strips of equal height rounded to the detector's step of 32, `over` rows more
  // above and below
  const n = Math.ceil(rh / strip), step = Math.ceil(Math.ceil(rh / n) / 32) * 32, out = []
  for (let y0 = 0; y0 < rh; y0 += step) {
    const y1 = Math.min(rh, y0 + step)
    out.push([Math.max(0, y0 - over), Math.min(rh, y1 + over), y0, y1])
  }
  return out
}

const sameRow = (a, b, share) => {    // reader._same_row: two boxes on one text row
  const h = Math.min(a[3] - a[1], b[3] - b[1])
  return h > 0 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) >= share * h
}

export function trimRowOverlaps(quads, cb) {
  // reader.trim_row_overlaps: a padded box that reaches into its row neighbour's ink stops at the middle of
  // the gap between them. cb: the bounds of what the detector saw of each line, before the pad. In place.
  for (let i = 0; i < quads.length; i++) for (let j = 0; j < quads.length; j++) {
    if (i === j || !sameRow(cb[i], cb[j], 0.5) || cb[i][2] > cb[j][0]) continue
    const mid = (cb[i][2] + cb[j][0]) / 2, qi = quads[i], qj = quads[j]
    if (Math.max(qi[1][0], qi[2][0]) > cb[j][0]) { qi[1][0] = Math.min(qi[1][0], mid); qi[2][0] = Math.min(qi[2][0], mid) }
    if (Math.min(qj[0][0], qj[3][0]) < cb[i][2]) { qj[0][0] = Math.max(qj[0][0], mid); qj[3][0] = Math.max(qj[3][0], mid) }
  }
}

export function dbPostprocess(prob, pw, ph, sx, sy, W, H, { thresh, boxThresh, unclipRatio }, trim = true) {
  // regions of the probability map over thresh (8-connected, as cv2.findContours), each scored by its mean
  const lab = new Int32Array(pw * ph).fill(-1), quads = [], cores = []
  const stack = []
  let found = 0
  for (let s = 0; s < pw * ph; s++) {             // every region, as khatkhan/reader.py (no cap since 2026-12-19)
    if (lab[s] !== -1 || !(prob[s] > thresh)) continue
    found++
    // pts: the region's pixels with paper to their left or right, which is all its hull can be made of (every pixel
    // was listed and sorted before: 6 % of the reader's own time)
    const pts = []; let sum = 0, count = 0, bx0 = Infinity, by0 = Infinity, bx1 = -1, by1 = -1
    stack.push(s); lab[s] = found
    while (stack.length) {
      const p = stack.pop(), x = p % pw, y = (p - x) / pw
      if (x === 0 || x === pw - 1 || !(prob[p - 1] > thresh) || !(prob[p + 1] > thresh)) pts.push([x, y])
      count++; sum += prob[p]
      if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= pw || ny >= ph) continue
        const np = ny * pw + nx
        if (lab[np] === -1 && prob[np] > thresh) { lab[np] = found; stack.push(np) }
      }
    }
    const r0 = minAreaRect(pts)
    const [q0, short0] = orderQuad(r0)
    if (short0 < DET_MIN_SIDE || sum / count < boxThresh) continue
    const g = unclip(q0, unclipRatio)
    if (!g) continue
    const [q, short] = orderQuad(g)
    if (short < DET_MIN_SIDE + 2) continue
    quads.push(q.map((p) => [...p])); cores.push([bx0, by0, bx1, by1])
  }
  if (trim) trimRowOverlaps(quads, cores)
  return quads.map((q) => q.map(([x, y]) => [Math.min(Math.max(x * sx, 0), W - 1), Math.min(Math.max(y * sy, 0), H - 1)]))
}

// ------------------------------------------------------------------------------------------------------------
// Recognition

function recPreprocess(crop, width, out, off, stretch = 1.0) {
  // the crop at height 48, `stretch` times as wide as its aspect says (a reader trained on widened lines, rec.json)
  const tw = Math.min(Math.max(Math.ceil(REC_H * stretch * crop.w / Math.max(crop.h, 1)), 1), width)
  const s = resizeLinear(crop, tw, REC_H), plane = REC_H * width
  for (let y = 0; y < REC_H; y++) for (let x = 0; x < tw; x++) {
    const i = (y * tw + x) * 3
    for (let k = 0; k < 3; k++) out[off + k * plane + y * width + x] = (s.data[i + k] / 255 - 0.5) / 0.5
  }
}

export function ctcDecode(probs, T, C, table) {
  // greedy CTC: [visual text, mean score of the emitted characters, weakest digit or null]
  const unk = table.indexOf(UNK)
  const chars = [], scores = []
  let prev = -1, unkMax = 0
  for (let t = 0; t < T; t++) {
    let bi = 0, bv = -Infinity
    for (let k = 0; k < C; k++) { const v = probs[t * C + k]; if (v > bv) { bv = v; bi = k } }
    if (unk >= 0) unkMax = Math.max(unkMax, probs[t * C + unk])
    if (bi !== prev && bi !== 0) { chars.push(table[bi]); scores.push(bv) }
    prev = bi
  }
  const digits = []
  chars.forEach((c, k) => {
    if (isDecimal(c) || (NUM_SEPS.has(c) && k > 0 && k < chars.length - 1 && isDecimal(chars[k - 1]) && isDecimal(chars[k + 1])))
      digits.push(scores[k])
  })
  let mean = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0
  if (chars.includes(UNK) || (unk >= 0 && unkMax >= UNK_SEEN)) mean = Math.min(mean, UNK_CONF)
  return [chars.join(''), mean, digits.length ? Math.min(...digits) : null]
}

// Where each character was read, for marking a word on the scan: [[character, its middle as a share of
// the line's width]], left to right, of the raw reading: before the word model, the number checks and the footnote numbers
function spotsOf(p, T, C, table, px) {
  const out = []
  let prev = 0
  for (let t = 0; t < T; t++) {
    let bi = 0, bv = -Infinity
    for (let k = 0; k < C; k++) { const v = p[t * C + k]; if (v > bv) { bv = v; bi = k } }
    if (bi && bi !== prev) out.push([table[bi], (t + 0.5) * px])
    prev = bi
  }
  return out
}

export function spaceGaps(crop, text, frames, px, width) {
  // reader.space_gaps: for each space or half-space of a greedy visual reading (its index in text), the widest run of
  // blank columns between the letters on either side, in core heights (the height of the rows holding most ink), measured on the line
  // as the reader saw it (height REC_H, `width` px wide, `px` px a frame). The reader writes a space with 0.99 both
  // between words and in a letter gap after a non-joining letter; the gap tells them apart
  const g = grey(resizeLinear(crop, width, REC_H)), t = otsu(g), m = new Uint8Array(width * REC_H)
  for (let i = 0; i < m.length; i++) m[i] = g.data[i] <= t ? 1 : 0
  let top = 0
  const rows = new Array(REC_H).fill(0)
  for (let y = 0; y < REC_H; y++) { for (let x = 0; x < width; x++) rows[y] += m[y * width + x]; top = Math.max(top, rows[y]) }
  const core = Math.max(1, rows.filter((r) => r >= 0.25 * Math.max(1, top)).length)
  const blank = new Uint8Array(width).fill(1)
  for (let y = 0; y < REC_H; y++) for (let x = 0; x < width; x++) if (m[y * width + x]) blank[x] = 0
  const out = new Map()
  for (let k = 1; k < text.length - 1; k++) {
    if ((text[k] !== ' ' && text[k] !== ZWNJ) || text[k - 1] === ' ' || text[k + 1] === ' ') continue
    const a = Math.trunc((frames[k - 1] + 0.5) * px), b = Math.trunc((frames[k + 1] + 0.5) * px)
    let run = 0, best = 0
    for (let x = Math.max(0, a); x < Math.min(width, b); x++) { run = blank[x] ? run + 1 : 0; best = Math.max(best, run) }
    out.set(k, best / core)
  }
  return out
}

const SIGNS = '±٪', SIGN_INK = 0.04
export function dropBareSigns(p, T, C, crop, table, width, px) {
  // reader.drop_bare_signs: a sign read where nothing is printed is taken out of the scores p, in place;
  // true when one was, and the caller doubts the line's digits
  let dropped = false
  const best = new Int32Array(T)
  for (let t = 0; t < T; t++) { let bv = -Infinity; for (let c = 0; c < C; c++) if (p[t * C + c] > bv) { bv = p[t * C + c]; best[t] = c } }
  for (const s of SIGNS) {
    const i = table.indexOf(s)
    if (i <= 0 || !best.includes(i)) continue
    const g = grey(resizeLinear(crop, width, REC_H)), th = otsu(g), ink = new Int32Array(width), rows = new Int32Array(REC_H)
    for (let y = 0; y < REC_H; y++) for (let x = 0; x < width; x++) if (g.data[y * width + x] <= th) { rows[y]++; ink[x]++ }
    const top = Math.max(1, ...rows), core = Math.max(1, rows.filter((r) => r >= 0.25 * top).length)
    for (let a = 0; a < T; a++) {
      if (best[a] !== i) continue
      let b = a
      while (b + 1 < T && best[b + 1] === i) b++
      const c = ((a + b) / 2 + 0.5) * px
      let sum = 0
      for (let x = Math.max(0, Math.trunc(c - 0.3 * core)); x < Math.min(width, Math.trunc(c + 0.3 * core) + 1); x++) sum += ink[x]
      if (sum < SIGN_INK * core * core) { dropped = true; for (let t = a; t <= b; t++) p[t * C + i] = 0 }
      a = b
    }
  }
  return dropped
}

const digitValue = (c) => {              // the value of a decimal digit of any script, as Python's int() reads it
  // Unicode's digits stand in runs of ten from 0, some runs back to back: the steps back to the first of them, mod 10
  const cp = c.codePointAt(0)
  let k = 0
  while (isDecimal(String.fromCodePoint(cp - k - 1))) k++
  return k % 10
}

export function oddPercent(number) {
  // reader.odd_percent: a percentage as a decimal point left out makes it, over 100 or starting with 0 («۰.۶» read «۰۰۶»)
  const d = [...number].map(digitValue)
  return d[0] === 0 || d.reduce((v, x) => v * 10 + x, 0) > 100
}

export function cutNumber(crop, visual) {
  // reader.cut_number: the reading starts or ends with a digit (in visual order) while ink runs into that edge of the
  // line image: the number may go on beyond the picture. Only for a line handed in alone (readLine)
  const v = pyStrip(visual), cs = [...v]
  const left = cs.length > 0 && isDecimal(cs[0]), right = cs.length > 0 && isDecimal(cs[cs.length - 1])
  if (!left && !right) return false
  const g = grey(crop), { w, h } = g, t = otsu(g)
  const rim = Math.min(Math.max(1, Math.floor(h / 24)), w)       // 2 px on a 48 px line
  const inkAt = (x0, x1) => { let s = 0; for (let y = 0; y < h; y++) for (let x = x0; x < x1; x++) s += g.data[y * w + x] <= t ? 1 : 0; return s }
  return (left && inkAt(0, rim) >= 2) || (right && inkAt(w - rim, w) >= 2)
}

function wordGap(crop) {
  const g = grey(crop), { w, h } = g, d = g.data
  const sorted = Uint8Array.from(d).sort(), n = sorted.length
  const med = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2
  const blank = new Uint8Array(w).fill(1)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[y * w + x] < med - 40) blank[x] = 0
  let first = -1, last = -1
  for (let x = 0; x < w; x++) if (!blank[x]) { if (first < 0) first = x; last = x }
  if (first < 0) return null
  let best = null, x = Math.floor(w / 4)
  const hi = Math.floor(3 * w / 4)
  while (x < hi) {
    if (!blank[x]) { x++; continue }
    let y = x
    while (y < hi && blank[y]) y++
    if (y - x >= Math.max(3, Math.floor(h / 5)) && x > first && y <= last) {
      const mid = Math.floor((x + y) / 2)
      if (best === null || Math.abs(mid - Math.floor(w / 2)) < Math.abs(best - Math.floor(w / 2))) best = mid
    }
    x = y
  }
  return best
}

// ------------------------------------------------------------------------------------------------------------
// Word lists (khatkhan/lexicon.py, khatkhan/words.py)

const WORD = /[؀-ۿ‌]+/g
const DIGIT = /[٠-٩۰-۹]/
const MARKS = /[\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g     // as lexicon._MARKS (written out: a range typed in Arabic letters
                                                      // came out 064B-0670 and took the Arabic-Indic digits too)
const RTL_WORD = /^[ء-يٮ-ۓەۺ-ۿ‌]+$/
const RTL_LETTER = /[ء-يٮ-ۓەۮۯۺ-ۿ]/
const LONE_OK = new Set(['و'])
const FAMILY = {}
for (const c of '0123456789') FAMILY[c] = 'latin'
for (const c of '۰۱۲۳۴۵۶۷۸۹') FAMILY[c] = 'persian'
for (const c of '٠١٢٣٤٥٦٧٨٩') FAMILY[c] = 'arabic'

export function norm(w) {
  let s = ''
  for (const c of w) { if (c === '‌') continue; s += FOLD[c] || c }
  return s.replace(MARKS, '')
}
const rev = (s) => [...s].reverse().join('')

export function numberUnsure(word) {
  const cs = [...word]
  const fams = new Set(cs.filter((c) => c in FAMILY).map((c) => FAMILY[c]))
  if (!fams.size) return false
  if (fams.size > 1) return true
  if (cs.filter((c) => c === '%' || c === '٪').length >= 2 || new Set(cs.filter((c) => ':,٬٫،'.includes(c))).size >= 2) return true
  for (let i = 0; i < cs.length - 1; i++) {
    const a = cs[i], b = cs[i + 1]
    if ((a in FAMILY && RTL_LETTER.test(b)) || (RTL_LETTER.test(a) && b in FAMILY)) return true
    if (a in FAMILY && '.)'.includes(b) && i + 2 < cs.length && RTL_LETTER.test(cs[i + 2])) return true
  }
  return false
}

export class Lexicon {
  constructor(text) { this.words = new Set(text.split(/\s+/).filter(Boolean)) }
  unsure(text) {
    const out = new Map()
    for (const m of text.matchAll(WORD)) {
      const w = norm(m[0])
      const n = [...w].length
      // a lone letter is unsure, except «و» (lexicon.LONE_OK): 16 wrong ones sat silent on sure lines of PersianML
      if ((n >= 2 && !DIGIT.test(m[0]) && !this.words.has(w)) || (n === 1 && !LONE_OK.has(w)))
        out.set(`${m.index},${m.index + m[0].length}`, [m.index, m.index + m[0].length])
    }
    for (const m of text.matchAll(/\S+/g)) if (numberUnsure(m[0])) out.set(`${m.index},${m.index + m[0].length}`, [m.index, m.index + m[0].length])
    return [...out.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  }
}

function spansOf(parts, which) {      // words.spans_of: where the parts `which` stand once joined with spaces
  const w = new Set(which), out = []
  let k = 0
  parts.forEach((p, i) => { if (w.has(i)) out.push([k, k + p.length]); k += p.length + 1 })
  return out
}

// reader.words_put_in / spans_put_in: the words a visual reading had put in, found again in the logical text by how
// many times the same word stood to the right before them
export function wordsPutIn(visual, spans) {
  const out = new Set(), seen = new Map()
  for (const m of [...visual.matchAll(WORD)].reverse()) {
    const w = norm(rev(m[0])), n = seen.get(w) || 0
    seen.set(w, n + 1)
    const a = m.index, b = m.index + m[0].length
    if (spans.some(([s, e]) => s < b && a < e)) out.add(`${w}\u0000${n}`)
  }
  return out
}

export function spansPutIn(text, put, visual = false) {
  const out = [], seen = new Map(), ms = [...text.matchAll(WORD)]
  for (const m of visual ? ms.reverse() : ms) {
    const w = norm(visual ? rev(m[0]) : m[0]), n = seen.get(w) || 0
    seen.set(w, n + 1)
    if (put.has(`${w}\u0000${n}`)) out.push([m.index, m.index + m[0].length])
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1])
}

export class Words {
  constructor(tsv, table) {
    this.count = new Map()
    let total = 0, top = 0
    for (const line of tsv.split('\n')) {
      if (!line) continue
      const t = line.indexOf('\t'), n = +line.slice(t + 1)
      this.count.set(line.slice(0, t), n); total += n; top = Math.max(top, n)
    }
    this.total = total
    if (!this.count.has('و')) this.count.set('و', top)
    this.table = table
    this.join = true            // join words split at a non-joining letter (joinSplit), as words.JOIN
    this.keepSpace = true       // a wide space is not made a half-space, as words.KEEP_SPACE
    this.keepHalf = true        // a narrow half-space of the reader's is not made a space, as words.KEEP_HALF
    this.zw = Math.max(0, table.indexOf(ZWNJ))
    this.ok = table.map((c) => [...c].length === 1 && RTL_WORD.test(c))
    this.ok[0] = true
    this.okGap = this.ok.slice()
    this.okGap[table.indexOf(' ')] = true
  }

  lm(s) {
    const parts = s.split(' ').filter(Boolean)
    if (!parts.length) return null
    let total = 0
    for (const p of parts) {
      const n = this.count.get(norm(rev(p)))
      if (n === undefined || ([...p].length < 2 && p !== 'و')) return null
      total += Math.log(n / this.total)
    }
    return LAMBDA * total
  }

  spellings(p, T, C, gaps) {
    // CTC prefix beam search over T frames: [[visual string, probability]], best first
    const ok = gaps ? this.okGap : this.ok
    let beams = new Map([['', { pre: [], pb: 1, pn: 0 }]])
    for (let t = 0; t < T; t++) {
      const row = p.subarray(t * C, (t + 1) * C)
      const cand = []
      for (let c = 0; c < C; c++) if (row[c] >= MIN_P && ok[c]) cand.push(c)
      if (!cand.includes(0)) cand.push(0)
      const nxt = new Map()
      const get = (pre) => {
        const k = pre.join(',')
        let e = nxt.get(k)
        if (!e) { e = { pre, pb: 0, pn: 0 }; nxt.set(k, e) }
        return e
      }
      for (const { pre, pb, pn } of beams.values()) {
        for (const c of cand) {
          const q = row[c]
          if (c === 0) get(pre).pb += (pb + pn) * q
          else if (pre.length && pre[pre.length - 1] === c) { get([...pre, c]).pn += pb * q; get(pre).pn += pn * q }
          else get([...pre, c]).pn += (pb + pn) * q
        }
      }
      const top = [...nxt.entries()].sort((a, b) => (b[1].pb + b[1].pn) - (a[1].pb + a[1].pn)).slice(0, BEAM)
      const s = top.reduce((a, [, e]) => a + e.pb + e.pn, 0) || 1
      beams = new Map(top.map(([k, e]) => [k, { pre: e.pre, pb: e.pb / s, pn: e.pn / s }]))
    }
    const res = new Map()
    for (const { pre, pb, pn } of beams.values()) {
      const s = pre.map((i) => this.table[i]).join('').split(' ').filter(Boolean).join(' ')
      res.set(s, (res.get(s) || 0) + pb + pn)
    }
    return [...res.entries()].sort((a, b) => b[1] - a[1])
  }

  known(w, than = 0) {
    // words.known: a word on its own: two letters or more (or «و»), and if short, seen JOIN_RARE times or more than `than`
    const n = this.count.get(w) || 0, len = [...w].length
    return (len >= 2 || w === 'و') && n > 0 && (len > 3 || n >= Math.min(JOIN_RARE, than + 1))
  }

  joinSplit(left, right, gap = null) {
    // words.join_split: two neighbouring words of a visual reading, the right one read first: one word split at a
    // non-joining letter? gap: null, or a function giving [this gap, median of the line's other gaps or null]
    const ml = J_LEFT.exec(left), mr = J_RIGHT.exec(right)
    if (!ml || !mr || !NONJOIN.has([...mr[1]][0])) return false
    const a = norm(rev(mr[1])), b = norm(rev(ml[2]))
    const j = this.count.get(a + b)
    if (!j || (a === 'و' && [...b].length === 1)) return false      // «و ج», «و ش»: lists and initials
    if (!this.known(a, j) || !this.known(b, j)) return true
    const pmi = Math.log(j * this.total / (this.count.get(a) * this.count.get(b)))
    if (pmi > JOIN_PMI) return true
    if (pmi <= JOIN_PMI_NARROW || gap === null) return false
    const [g, med] = gap()
    return g !== null && g !== undefined && med !== null && g <= JOIN_SHARE * med
  }

  joinMore(ws) {
    // words.join_more: three or four neighbouring visual words, one word in pieces at its non-joining letters?
    const ml = J_LEFT.exec(ws[0]), mr = J_RIGHT.exec(ws[ws.length - 1])
    if (!ml || !mr || ws.slice(1, -1).some((w) => !RTL_WORD.test(w))) return false
    const cores = [ml[2], ...ws.slice(1, -1), mr[1]]
    if (cores.slice(1).some((c) => !NONJOIN.has([...c][0]))) return false
    const parts = cores.slice().reverse().map((c) => norm(rev(c)))
    const j = this.count.get(parts.join('')) || 0
    return j >= JOIN_RARE && !parts.every((x) => this.known(x, j))
  }

  fix(probs, T, C, text, frames, gaps = null) {
    // [new visual text, [start, end] spans in it of the words put in]. gaps: null, or a function giving each space's
    // blank width in core heights (spaceGaps), as a Map from its index in text, for joinSplit
    const words = text.split(' '), starts = []
    let k = 0
    for (const w of words) { starts.push(k); k += w.length + 1 }
    const window = (i, j) => {
      const a = starts[i], b = starts[j] + words[j].length
      const t0 = a > 0 ? frames[a - 1] + 1 : 0, t1 = b < frames.length ? frames[b] : T
      return [probs.subarray(t0 * C, t1 * C), t1 - t0]
    }
    const bestOf = (sp, own) => {
      let ownP = sp.find(([s]) => s === own)?.[1]
      if (ownP === undefined) ownP = Math.min(...sp.map(([, p]) => p))
      const ownLm = this.lm(own)
      let best = null, score = ownP > 0 && ownLm !== null ? Math.log(ownP) + ownLm : -Infinity
      for (const [s, pr] of sp) {
        if (s === own || pr <= 0 || pr < MARGIN * ownP) continue
        const lm = this.lm(s)
        if (lm !== null && Math.log(pr) + lm > score) { best = s; score = Math.log(pr) + lm }
      }
      return best
    }
    let widths = null                  // measured once a line, only when a join needs them
    const gapAt = (k) => (gaps === null ? null : () => {
      if (widths === null) widths = gaps()
      const others = [...widths.entries()].filter(([j]) => j !== k && text[j] === ' ').map(([, v]) => v).sort((a, b) => a - b)
      return [widths.has(k) ? widths.get(k) : null, others.length ? others[others.length >> 1] : null]
    })
    const isWide = (k) => {            // is the gap at text[k] a word gap? null when not measured
      if (gaps === null) return null
      const [g, med] = gapAt(k)()
      return g === null ? null : g >= Math.max(SPACE_MIN, med !== null ? SPACE_WIDE * med : SPACE_ALONE)
    }
    const out = [], changed = [], src = []      // changed: indices into out; src: the greedy word each entry begins at
    let i = 0
    while (i < words.length) {
      const w = words[i]
      src.push(i)
      if (GAPS && i + 1 < words.length && RTL_WORD.test(w) && RTL_WORD.test(words[i + 1]) && this.count.has(norm(rev(w + words[i + 1])))) {
        const pair = w + ' ' + words[i + 1]
        const [p, n] = window(i, i + 1)
        let best = bestOf(this.spellings(p, n, C, true), pair)
        if (best !== null && this.keepSpace && !best.includes(' ') && halves(best) === halves(pair) + 1 && isWide(starts[i + 1] - 1)) {
          // the word model's spelling has a half-space for the reader's wide space: its letters are taken, the space stays
          const parts = best.split(ZWNJ), a = halves(w) + 1
          best = parts.slice(0, a).join(ZWNJ) + ' ' + parts.slice(a).join(ZWNJ)
          if (best === pair) best = null
        }
        if (best !== null) {
          changed.push(out.length); out.push(best)
          i += 2; continue
        }
      }
      if ([...w].length < 2 || !RTL_WORD.test(w) || this.count.has(norm(rev(w)))) { out.push(w); i++; continue }
      const [p, n] = window(i, i)
      let best = bestOf(this.spellings(p, n, C, GAPS), w)
      if (best !== null && this.keepHalf && w.includes(ZWNJ) && !best.includes(ZWNJ) && best.split(' ').length - 1 === halves(w)) {
        // the word model's spelling has a space for each half-space of the reader's: its letters are taken, the
        // half-spaces stay
        const pieces = rev(w).split(ZWNJ).map(norm), at = []           // in reading order
        for (let k = w.length - 1; k >= 0; k--) if (w[k] === ZWNJ) at.push(starts[i] + k)
        const meant = at.every((k, n) => PREFIX.has(pieces[n]) || SUFFIX.has(pieces[n + 1]) || probs[frames[k] * C + this.zw] >= HALF_SURE)
        if (meant && at.every((k) => isWide(k) === false)) {
          best = best.replaceAll(' ', ZWNJ)
          if (best === w) best = null
        }
      }
      if (best === null) out.push(w)
      else { changed.push(out.length); out.push(best) }
      i++
    }
    if (this.join) {
      // the spaces between entries are the reader's own, so their widths are known; spaces the word model put inside
      // an entry have none
      const ch = new Set(changed), toks = []
      out.forEach((e, n) => e.split(' ').forEach((t, k) => toks.push([t, ch.has(n), k === 0 && src[n] > 0 ? gapAt(starts[src[n]] - 1) : null])))
      return this.rejoin(toks)
    }
    return [out.join(' '), spansOf(out, changed)]
  }

  rejoin(toks) {
    // words.rejoin: after the word model, words split at a non-joining letter joined. toks: [visual word, changed,
    // gap before it or null], left to right
    const out = [], changed = [], words = toks.map((t) => t[0])
    let i = 0
    while (i < toks.length) {
      const [w, was] = toks[i]
      if (i + 1 < toks.length) {
        const k = [4, 3].find((k) => i + k <= toks.length && this.joinMore(words.slice(i, i + k))) || 0
        if (k) { changed.push(out.length); out.push(words.slice(i, i + k).join('')); i += k; continue }
        if (this.joinSplit(w, words[i + 1], toks[i + 1][2])) { changed.push(out.length); out.push(w + words[i + 1]); i += 2; continue }
      }
      if (was) changed.push(out.length)
      out.push(w); i++
    }
    return [out.join(' '), spansOf(out, changed)]
  }
}

// ------------------------------------------------------------------------------------------------------------
// Logical order (khatkhan/bidi.py, which runs GNU FriBidi; bidi-js runs the same Unicode algorithm)

// The ک/گ chooser (khatkhan/kafgaf.py): proposes گ where old print set it without its stroke, beside the
// printed text, never in it. For a word with one to three ک, a spelling with some of them turned to گ is proposed when
// the word list has it at least MIN_COUNT times and RATIO times as often as the printed one («جنک» 8, «جنگ» 39,976).
// Virastar's trigram veto is not ported: no released model carries its counts (ngrams.npz).
const KAF = 'ک', GAF = 'گ', KG_MAX_K = 3, KG_MIN_COUNT = 20, KG_RATIO = 20.0
// «که» joined to the next word («کاو» is «که او», never «گاو»): kept as printed, as khatkhan/kafgaf.py KEEP
const KG_KEEP = new Set(['کاو', 'کاین', 'کان', 'کز', 'کین', 'کایشان', 'کامد', 'کافتاد'])
const KG_TOKEN = /[ء-يً-ٰٟٮ-ۓە-ۿ‌]+/g      // letters, marks, half-space

export function kafForms(w) {
  // every spelling of w with one or more of its ک turned to گ, in kafgaf.forms' order
  const s = [...w], at = s.flatMap((c, i) => (c === KAF || c === 'ك' ? [i] : []))
  if (!at.length || at.length > KG_MAX_K) return []
  const out = []
  const pick = (n, from, chosen) => {           // itertools.combinations(at, n)
    if (chosen.length === n) { const t = s.slice(); for (const i of chosen) t[i] = GAF; out.push(t.join('')); return }
    for (let k = from; k < at.length; k++) pick(n, k + 1, [...chosen, at[k]])
  }
  for (let n = 1; n <= at.length; n++) pick(n, 0, [])
  return out
}

export class KafGaf {
  constructor(count) { this.count = count }           // a Map, word -> count (Words.count)
  uni(w) { return Math.log((this.count.get(w) || 0) + 1) }
  propose(text) {
    // [the text with the proposed گ forms put in, the [start, end] spans of the words changed]
    const out = [...text], spans = []           // the letters of this script are one UTF-16 unit each
    if (out.length !== text.length) return [text, []]
    for (const m of text.matchAll(KG_TOKEN)) {
      const w = norm(m[0])
      if (KG_KEEP.has(w)) continue
      const cands = kafForms(w).filter((f) => (this.count.get(f) || 0) >= KG_MIN_COUNT)
      if (!cands.length) continue
      let best = cands[0]
      for (const f of cands) if (this.uni(f) > this.uni(best)) best = f
      if (this.uni(best) - this.uni(w) < Math.log(KG_RATIO)) continue
      // put گ where the chosen form has it; the printed word may carry a half-space or marks that norm() dropped
      const a = m.index, e = a + m[0].length
      let k = 0
      for (let p = a; p < e; p++) {
        const c = text[p]
        if ((c === KAF || c === 'ك') && best[k] === GAF) out[p] = GAF
        if (norm(c)) k++
      }
      spans.push([a, e])
    }
    return [out.join(''), spans]
  }
}

export function makeReading(bidi) {
  const isRtl = (c) => { const t = bidi.getBidiCharTypeName(c); return t === 'R' || t === 'AL' }
  return function reading(visual) {
    if (![...visual].some(isRtl)) return visual        // no right-to-left letter: keep the order the crop shows
    const levels = bidi.getEmbeddingLevels(visual, 'rtl')
    const chars = visual.split('')
    for (const [i, m] of bidi.getMirroredCharactersMap(visual, levels.levels)) chars[i] = m
    // FriBidi's REORDER_NSM: a mark after its letter stays after it when a right-to-left run is turned round
    const L = levels.levels, type = (i) => bidi.getBidiCharTypeName(visual[i])
    for (let i = chars.length - 1; i >= 0; i--) {
      if (!(L[i] & 1) || type(i) !== 'NSM') continue
      const end = i, lv = L[i]
      for (i--; i >= 0 && ['NSM', 'BN', 'LRE', 'RLE', 'LRO', 'RLO', 'PDF'].includes(type(i)) && L[i] === lv; i--);
      if (i < 0 || L[i] !== lv) i++
      const seg = chars.slice(i, end + 1).reverse()
      chars.splice(i, seg.length, ...seg)
    }
    return bidi.getReorderedIndices(visual, levels).map((i) => chars[i]).join('')
  }
}

// ------------------------------------------------------------------------------------------------------------
// Masks: { w, h, data: Uint8Array of 0 and 1 }, ink 1. OpenCV's rectangle kernels are anchored at their middle
// (k >> 1); erosion and dilation look at the same window (not mirrored), and outside the picture limits nothing.

export function adaptiveInk(g, block, C) {
  // cv2.adaptiveThreshold(ADAPTIVE_THRESH_MEAN_C, THRESH_BINARY_INV): ink where the pixel is at least C under the
  // mean of the block round it (the edge repeated, the mean rounded to a whole level as OpenCV's box filter does).
  // The block sums slide down the page a row at a time (one row of column sums), not from a whole-page integral
  // image: that table was 40 MB of float64 a call on a 2600-pixel page, and one page called it two or three times.
  // The sums are whole numbers either way, so every pixel comes out the same.
  // No division either: for an odd block, round(s / n) >= d + c exactly when 2 s >= n (2 (d + c) - 1),
  // all whole numbers (s / n is never half-way between two levels when n is odd), so each grey level has its bar.
  const { w: W, h: H, data: d } = g, R = block >> 1, pw = W + 2 * R, n = block * block
  const col = new Int32Array(pw)                  // sums of the block's rows, column by column, the edge repeated
  const add = (y) => {
    const o = Math.min(Math.max(y, 0), H - 1) * W, a = d[o], b = d[o + W - 1]
    for (let x = 0; x < R; x++) { col[x] += a; col[R + W + x] += b }
    for (let x = 0; x < W; x++) col[R + x] += d[o + x]
  }
  const move = (out, in_) => {                    // one row leaves the block, one comes in
    const p = Math.min(Math.max(out, 0), H - 1) * W, o = Math.min(Math.max(in_, 0), H - 1) * W
    if (p === o) return
    const a = d[o] - d[p], b = d[o + W - 1] - d[p + W - 1]
    for (let x = 0; x < R; x++) { col[x] += a; col[R + W + x] += b }
    for (let x = 0; x < W; x++) col[R + x] += d[o + x] - d[p + x]
  }
  for (let yp = 0; yp < block; yp++) add(yp - R)
  const ink = new Uint8Array(W * H), c = Math.floor(C), odd = block % 2 === 1
  const bar = new Float64Array(256)
  for (let v = 0; v < 256; v++) bar[v] = n * (2 * (v + c) - 1)
  for (let y = 0; y < H; y++) {
    if (y) move(y - 1 - R, y + block - 1 - R)
    let s = 0
    for (let x = 0; x < block; x++) s += col[x]
    const o = y * W
    if (odd) {
      ink[o] = 2 * s >= bar[d[o]] ? 1 : 0
      for (let x = 1; x < W; x++) { s += col[x + block - 1] - col[x - 1]; ink[o + x] = 2 * s >= bar[d[o + x]] ? 1 : 0 }
    } else {
      for (let x = 0; x < W; x++) {
        if (x) s += col[x + block - 1] - col[x - 1]
        ink[o + x] = d[o + x] - Math.round(s / n) <= -c ? 1 : 0
      }
    }
  }
  return { w: W, h: H, data: ink }
}

export const pageInk = (img) => adaptiveInk(grey(img), 31, 15)     // reader.page_ink

export function morph1d(m, k, along, dilate) {
  // erosion or dilation along x (along = 0) or y (1) by a run k long, anchored at k >> 1 (masks of 0 and 1): a pixel's
  // window is the a = k >> 1 pixels before it, itself and the k - 1 - a after it, cut at the picture's border.
  // One pass over the picture: along a row it goes by the runs of ink; down the page each column keeps the
  // last row it held ink or paper. Rows without any ink are found with the typed array's own search and cost nothing
  // more: before, every pixel was counted into running sums three times a pass, and this was 18 % of the reader's own
  // time (the same masks to the bit; document.js uses it too).
  const { w, h, data } = m, out = new Uint8Array(w * h), a = k >> 1, b = k - 1 - a
  if (k <= 1) { out.set(data); return { w, h, data: out } }
  if (!along) {
    // run by run of ink, with the typed array's own search and fill: a pixel survives erosion when its window lies
    // inside one run, and dilation sets every pixel whose window touches one
    for (let s = data.indexOf(1); s >= 0;) {
      const o = s - s % w, end = o + w
      let e = data.indexOf(0, s)
      if (e < 0 || e > end) e = end
      if (dilate) out.fill(1, Math.max(o, s - b), Math.min(end, e + a))
      else {
        const lo = s === o ? o : s + a, hi = e === end ? end : e - b
        if (hi > lo) out.fill(1, lo, hi)
      }
      s = e < w * h ? data.indexOf(1, e) : -1
    }
    return { w, h, data: out }
  }
  let next = data.indexOf(1)
  if (next < 0) return { w, h, data: out }
  // how many rows hold ink at all: a mask with few of them (rules, a page after an opening) goes row by row below,
  // where bare rows cost nothing; a page of text goes four pixels at a time (downWords)
  let rows = 0
  for (let p = next; p >= 0 && rows * 4 < h; rows++) { const o = p - p % w + w; p = o < w * h ? data.indexOf(1, o) : -1 }
  if (rows * 4 >= h && w >= 16) return { w, h, data: downWords(data, w, h, k, dilate, out) }
  // last[x]: the last row, down to the window's bottom row c, where column x held ink (dilation) or paper (erosion);
  // rows wholly without ink are not walked: `bare` is the last such row, `inked` the last row with any ink
  const last = new Int32Array(w).fill(-1)
  let bare = -1, inked = -1
  for (let c = 0; c < h + b; c++) {
    const y = c - b, oc = c * w, has = c < h && next >= 0 && next < oc + w
    if (c < h) {
      if (has) { inked = c; next = c + 1 < h ? data.indexOf(1, oc + w) : -1 } else bare = c
    }
    if (y < 0) {
      if (has) {
        if (dilate) { for (let x = 0; x < w; x++) if (data[oc + x]) last[x] = c } else for (let x = 0; x < w; x++) if (!data[oc + x]) last[x] = c
      }
      continue
    }
    if (y >= h) break
    const y0 = y - a < 0 ? 0 : y - a, oy = y * w
    if (dilate) {
      if (has) for (let x = 0; x < w; x++) { if (data[oc + x]) last[x] = c; out[oy + x] = last[x] >= y0 ? 1 : 0 }
      else if (inked >= y0) for (let x = 0; x < w; x++) out[oy + x] = last[x] >= y0 ? 1 : 0
    } else if (has) {
      if (bare >= y0) { for (let x = 0; x < w; x++) if (!data[oc + x]) last[x] = c } else for (let x = 0; x < w; x++) { if (!data[oc + x]) last[x] = c; out[oy + x] = last[x] < y0 ? 1 : 0 }
    } else if (c >= h && bare < y0) for (let x = 0; x < w; x++) out[oy + x] = last[x] < y0 ? 1 : 0
  }
  return { w, h, data: out }
}

function downWords(data, w, h, k, dilate, out) {
  // morph1d down the page, four pixels to a 32-bit word: the rows of each window joined with | (dilation) or &
  // (erosion). The rows are taken in blocks of k (van Herk, Gil and Werman): `suf` holds, for each row of a block, all
  // rows from it to the block's end joined; `pre` the next block's rows joined so far; a window is one of each.
  // Rows are counted from v = row + a, so that the window of row y is v = y .. y + k - 1; rows outside the picture
  // join nothing.
  const a = k >> 1, ws = (w + 3) >> 2, nb = Math.min(k, h + a)
  const suf = new Uint32Array(nb * ws), suf8 = new Uint8Array(suf.buffer), sufSet = new Uint8Array(nb)
  const pre = new Uint32Array(ws), pre8 = new Uint8Array(pre.buffer), row = new Uint32Array(ws), row8 = new Uint8Array(row.buffer)
  const res = new Uint32Array(ws), res8 = new Uint8Array(res.buffer)
  const real = (v) => v >= a && v < a + h
  for (let B = 0; B * k < h; B++) {
    const v0 = B * k, n = Math.min(k, h + a - v0)       // this block's rows: v0 .. v0 + n - 1 (none real beyond)
    for (let i = n - 1; i >= 0; i--) {
      const v = v0 + i, o = i * ws, below = i + 1 < n && sufSet[i + 1] === 1
      if (!real(v)) { sufSet[i] = below ? 1 : 0; if (below) suf.copyWithin(o, o + ws, o + 2 * ws); continue }
      suf8.set(data.subarray((v - a) * w, (v - a + 1) * w), 4 * o)
      sufSet[i] = 1
      if (below) { if (dilate) { for (let j = 0; j < ws; j++) suf[o + j] |= suf[o + ws + j] } else for (let j = 0; j < ws; j++) suf[o + j] &= suf[o + ws + j] }
    }
    let preSet = false
    for (let i = 0; i < n && v0 + i < h; i++) {
      const y = v0 + i, e = y + k - 1, o = i * ws
      if (i > 0 && real(e)) {
        if (!preSet) { pre8.set(data.subarray((e - a) * w, (e - a + 1) * w)); preSet = true } else {
          row8.set(data.subarray((e - a) * w, (e - a + 1) * w))
          if (dilate) { for (let j = 0; j < ws; j++) pre[j] |= row[j] } else for (let j = 0; j < ws; j++) pre[j] &= row[j]
        }
      }
      if (sufSet[i] && preSet) {
        if (dilate) { for (let j = 0; j < ws; j++) res[j] = suf[o + j] | pre[j] } else for (let j = 0; j < ws; j++) res[j] = suf[o + j] & pre[j]
        out.set(res8.subarray(0, w), y * w)
      } else if (sufSet[i]) out.set(suf8.subarray(4 * o, 4 * o + w), y * w)
      else out.set(pre8.subarray(0, w), y * w)
    }
  }
  return out
}

// a run of 1 changes nothing and is not walked (the caller still gets a mask of its own)
const rect = (m, kw, kh, dil) => {
  const r = kw > 1 ? morph1d(m, kw, 0, dil) : m
  return kh > 1 || r === m ? morph1d(r, kh, 1, dil) : r
}
export const erode = (m, kw, kh) => rect(m, kw, kh, false)
export const dilate = (m, kw, kh) => rect(m, kw, kh, true)
export const opening = (m, kw, kh) => dilate(erode(m, kw, kh), kw, kh)
export const closing = (m, kw, kh) => erode(dilate(m, kw, kh), kw, kh)

// ------------------------------------------------------------------------------------------------------------
// Turned pages (reader.page_angle, turn_matrix, move): the boxes and the ink are turned level, the lines are still
// cut from the picture as given

export const MIN_TURN = 0.5

// The facing page's edge (reader.edge_cuts): a strip of the next page at the left or right border is told by
// its lines, at least EDGE_TOUCH clipped at the border, down EDGE_SPAN of the height, beginning within EDGE_STRIP of the
// width, with the paper darkening between strip and page over EDGE_SHADOW line heights; the cut goes EDGE_GAP line
// heights inside the strip's margin
const EDGE_TOUCH = 5, EDGE_SPAN = 0.3, EDGE_STRIP = 0.15, EDGE_GAP = 0.5, EDGE_SHADOW = 0.3
// a bound volume photographed flat has no shadow at the fold (a magazine of 1952): EDGE_MANY clipped boxes pass without it when
// EDGE_FREE line heights of bare paper lie between the strip's margin and the page's own lines (reader.py)
const EDGE_MANY = 20, EDGE_FREE = 3.0

function pct(v, q) {
  // np.percentile with linear interpolation
  const a = [...v].sort((p, r) => p - r), k = (a.length - 1) * q / 100, i = Math.floor(k)
  return i + 1 < a.length ? a[i] + (k - i) * (a[i + 1] - a[i]) : a[i]
}
function freePaper(B, isTouch, top, bottom, m, sign) {
  // reader._free: bare paper from the strip's margin m to the page's own lines beside the strip (5 % may be junk)
  const beside = B.filter((b) => !isTouch(b) && b[3] > top && b[1] < bottom)
  if (sign < 0) { const s = beside.map((b) => b[0]).filter((x) => x > m); return s.length ? pct(s, 5) - m : 0 }
  const e = beside.map((b) => b[2]).filter((x) => x < m); return e.length ? m - pct(e, 95) : 0
}

export function edgeCuts(quads, img) {
  // [left, right]: the x beyond which a strip of another page lies, at each side of the picture, or null
  const { w, h } = img
  if (quads.length < EDGE_TOUCH) return [null, null]
  const f = Math.fround, B = quads.map((q) => bounds(q.map(([x, y]) => [f(x), f(y)])))
  const mh = Math.max(4.0, median(B.map((b) => b[3] - b[1]))), tol = Math.max(2.0, 0.002 * w)
  const out = []
  for (const [touch, inner, sign] of [[(b) => b[0] <= tol, 2, -1], [(b) => b[2] >= w - 1 - tol, 0, 1]]) {
    let cut = null
    const T = B.filter(touch)
    if (T.length >= EDGE_TOUCH) {
      const top = Math.trunc(Math.min(...T.map((b) => b[1]))), bottom = Math.trunc(Math.max(...T.map((b) => b[3]))) + 1
      if (bottom - top >= EDGE_SPAN * h) {
        const m = median(T.map((b) => b[inner]))           // where the strip's lines begin: the facing page's margin
        if ((sign > 0 ? w - 1 - m : m) <= EDGE_STRIP * w) {
          // the shadow is looked for from 5 line heights inside the page up to the strip's margin
          const [a, b] = [Math.trunc(m - sign * 5 * mh), Math.trunc(m)].sort((p, q) => p - q)
          if (shadow(img, Math.max(a, 0), Math.min(b, w), top, bottom) >= EDGE_SHADOW * mh ||
              (T.length >= EDGE_MANY && freePaper(B, touch, top, bottom, m, sign) >= EDGE_FREE * mh)) cut = m - sign * EDGE_GAP * mh
        }
      }
    }
    out.push(cut)
  }
  return out
}

function shadow(img, a, b, top, bottom) {
  // the widest run of columns between x a and b whose median over rows top-bottom (every second row) is under 0.9 of
  // the paper (the 90th percentile of the band)
  const c = img.c || 3, W = img.w, d = img.data
  bottom = Math.min(bottom, img.h)
  const rows = [], n = b - a
  for (let y = top; y < bottom; y += 2) rows.push(y)
  if (n <= 0 || !rows.length) return 0
  const band = new Float64Array(rows.length * n)
  rows.forEach((y, r) => {
    for (let x = 0; x < n; x++) {
      const o = (y * W + a + x) * c
      band[r * n + x] = c === 1 ? d[o] : (d[o] + d[o + 1] + d[o + 2]) / 3
    }
  })
  const all = band.slice().sort(), k = (all.length - 1) * 0.9, i = Math.floor(k)
  const paper = i + 1 < all.length ? all[i] + (k - i) * (all[i + 1] - all[i]) : all[i]
  let best = 0, run = 0
  const col = new Float64Array(rows.length)
  for (let x = 0; x < n; x++) {
    for (let r = 0; r < rows.length; r++) col[r] = band[r * n + x]
    col.sort()
    const R = rows.length, med = R % 2 ? col[(R - 1) / 2] : (col[R / 2 - 1] + col[R / 2]) / 2
    run = med <= 0.9 * paper ? run + 1 : 0
    best = Math.max(best, run)
  }
  return best
}

export function pageAngle(quads) {
  const a = [], w = []
  for (const q of quads) {
    const dx = (q[1][0] - q[0][0] + q[2][0] - q[3][0]) / 2, dy = (q[1][1] - q[0][1] + q[2][1] - q[3][1]) / 2
    const long = Math.hypot(dx, dy)
    const high = (Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]) + Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1])) / 2
    if (long >= 5 * high && Math.abs(dx) > Math.abs(dy)) { a.push(Math.atan2(dy, dx) * 180 / Math.PI); w.push(long) }
  }
  if (a.length < 3) return 0
  const o = [...a.keys()].sort((i, j) => a[i] - a[j]), half = w.reduce((s, v) => s + v, 0) / 2
  let c = 0, mid = a[o[o.length - 1]]
  for (const i of o) { c += w[i]; if (c >= half) { mid = a[i]; break } }
  const near = a.reduce((s, v, i) => s + (Math.abs(v - mid) <= 3 ? w[i] : 0), 0)
  return near >= half ? mid : 0
}

const KEYSTONE = 0.25, KEY_BEND = 0.02, center = (q) => [(q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4]
export function keystone(quads, mh) {
  // reader.py's keystone: (x, y) => how far that place stands too low because the lines do not run parallel (a photo
  // taken at an angle), fitted to the long lines' own slopes; null when no line moves by KEYSTONE line heights
  const C = quads.map(center), use = []
  quads.forEach((q, i) => { if (q[1][0] - q[0][0] >= 4 * mh) use.push(i) })
  if (use.length < 6) return null
  const s = use.map((i) => { const q = quads[i]; return ((q[1][1] - q[0][1]) + (q[2][1] - q[3][1])) / 2 / Math.max(q[1][0] - q[0][0], 1e-6) })
  const w = use.map((i) => quads[i][1][0] - quads[i][0][0]), W = w.reduce((a, v) => a + v, 0)
  const cx = use.map((i) => C[i][0]), cy = use.map((i) => C[i][1]), mean = (v) => v.reduce((a, b) => a + b, 0) / v.length
  const mx = mean(cx), my = mean(cy), size = Math.max(Math.max(...cx) - Math.min(...cx), Math.max(...cy) - Math.min(...cy), 1)
  const A = use.map((_, k) => [1, (cy[k] - my) / size, (cx[k] - mx) / size])
  let keep = A.map(() => true), p = null
  for (let t = 0; t < 4; t++) {
    // weighted least squares, three unknowns, by Gauss with pivoting
    const M = [0, 1, 2].map((r) => [0, 1, 2, 3].map((c) => A.reduce((a, row, k) => a + (keep[k] ? w[k] * row[r] * (c < 3 ? row[c] : s[k]) : 0), r === c ? (r === 2 ? KEY_BEND : 1e-9) * W : 0)))
    for (let c = 0; c < 3; c++) {
      let b = c
      for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[b][c])) b = r
      ;[M[c], M[b]] = [M[b], M[c]]
      for (let r = 0; r < 3; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k] }
    }
    p = M.map((row, k) => row[3] / row[k])
    const off = A.map((row, k) => Math.abs(s[k] - row[0] * p[0] - row[1] * p[1] - row[2] * p[2]))
    const lim = Math.max(3 * median(off.filter((_, k) => keep[k])), 0.004)
    keep = off.map((v) => v <= lim)
    if (keep.filter(Boolean).length < 6) return null
  }
  const low = (x, y) => (p[0] + p[1] * (y - my) / size) * (x - mx) + p[2] * (x - mx) ** 2 / 2 / size
  return Math.max(...C.map(([x, y]) => Math.abs(low(x, y)))) >= KEYSTONE * mh ? low : null
}

export function flatBox(q, low) {
  // a line's upright box on the page put flat by keystone: as high as the line, not as its slope makes it
  const [x, y0] = center(q), xs = q.map((v) => v[0]), y = y0 - low(x, y0)
  const h = (Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]) + Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1])) / 2
  return [Math.min(...xs), y - h / 2, Math.max(...xs), y + h / 2]
}

export function flattenedRules(rl, low) {
  const up = (x, y) => y - low(x, y)
  return { v: rl.v.map((r) => [up(r[2], r[0]), up(r[3], r[1]), r[2], r[3]]), h: rl.h.map((r) => [r[0], r[1], up(r[0], r[2]), up(r[1], r[3])]),
           boxes: rl.boxes.map((b) => [b[0], up((b[0] + b[2]) / 2, b[1]), b[2], up((b[0] + b[2]) / 2, b[3])]) }
}

export function turnMatrix(w, h, degrees) {
  // [2 x 3 matrix as [[a, b, c], [d, e, f]], [width, height]]: cv2.getRotationMatrix2D on a sheet that holds it all
  const t = degrees * Math.PI / 180, al = Math.cos(t), be = Math.sin(t), cx = w / 2, cy = h / 2
  const m = [[al, be, (1 - al) * cx - be * cy], [-be, al, be * cx + (1 - al) * cy]]
  const W = Math.ceil(w * Math.abs(al) + h * Math.abs(be)), H = Math.ceil(w * Math.abs(be) + h * Math.abs(al))
  m[0][2] += (W - w) / 2; m[1][2] += (H - h) / 2
  return [m, [W, H]]
}

export function invertAffine(m) {
  const [[a, b, c], [d, e, f]] = m, D = a * e - b * d
  const ia = e / D, ib = -b / D, id = -d / D, ie = a / D
  return [[ia, ib, -(ia * c + ib * f)], [id, ie, -(id * c + ie * f)]]
}

export const move = (q, m) => q.map(([x, y]) => [m[0][0] * x + m[0][1] * y + m[0][2], m[1][0] * x + m[1][1] * y + m[1][2]])

export function warpMask(m, M, W, H) {
  // cv2.warpAffine(mask, M, (W, H), INTER_NEAREST), outside 0
  const inv = invertAffine(M), out = new Uint8Array(W * H), { w, h, data } = m
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sx = Math.floor(inv[0][0] * x + inv[0][1] * y + inv[0][2] + 0.5), sy = Math.floor(inv[1][0] * x + inv[1][1] * y + inv[1][2] + 0.5)
    if (sx >= 0 && sy >= 0 && sx < w && sy < h) out[y * W + x] = data[sy * w + sx]
  }
  return { w: W, h: H, data: out }
}

// ------------------------------------------------------------------------------------------------------------
// Lines the detector joined across a column gutter (reader.cut_joined_columns, and on dense pages split_at_rules)

const COLUMN_WIDTH = 5, GUTTER_ROWS = 4
const median = (v) => { const s = [...v].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2 }
const lowMid = (v) => [...v].sort((a, b) => a - b)[v.length >> 1]           // sorted(v)[len(v) // 2]
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1])
const cmpKey = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0 }
const sortBy = (arr, key) => arr.map((v) => [key(v), v]).sort((a, b) => cmpKey(a[0], b[0])).map((e) => e[1])
const runsOf = (flags) => {                // [start, end) of the runs of true
  const out = []
  for (let k = 0; k < flags.length;) { if (!flags[k]) { k++; continue } let e = k; while (e < flags.length && flags[e]) e++; out.push([k, e]); k = e }
  return out
}

function lineWhite(ink, q) {
  // is each step along the line white (the middle of its box only)? null for a box too small to tell
  const w = Math.trunc(dist(q[1], q[0])), h = Math.trunc(dist(q[3], q[0]))
  if (w < 2 || h < 4) return null
  const y0 = Math.trunc(0.2 * h), y1 = Math.trunc(0.8 * h), white = new Array(w)
  const ux = (q[1][0] - q[0][0]) / w, uy = (q[1][1] - q[0][1]) / w, vx = (q[3][0] - q[0][0]) / h, vy = (q[3][1] - q[0][1]) / h
  for (let x = 0; x < w; x++) {
    let s = 0
    for (let y = y0; y < y1; y++) {
      const sx = Math.floor(q[0][0] + x * ux + y * vx + 0.5), sy = Math.floor(q[0][1] + x * uy + y * vy + 0.5)
      if (sx >= 0 && sy >= 0 && sx < ink.w && sy < ink.h) s += ink.data[sy * ink.w + sx]
    }
    white[x] = s <= 0.05 * h
  }
  return white
}

function lineGaps(ink, q, mh, weak = false) {
  // reader._line_gaps: white gaps at least half a line height wide inside a line, as shares of its length
  const white = lineWhite(ink, q)
  if (!white) return []
  const w = white.length
  const side = COLUMN_WIDTH * mh, gaps = runsOf(white).filter(([a, z]) => a > 0 && z < w)
  const alike = (g) => gaps.filter(([a, z]) => z - a >= 0.8 * (g[1] - g[0])).length
  // more than six gaps alike is a table's row and is left alone; `weak` gives such a gap too, marked false
  const wide = gaps.filter(([a, z]) => z - a >= 0.5 * mh && a > side && z < w - side)
  if (weak) return wide.map(([a, z]) => [a / w, z / w, alike([a, z]) <= 6])
  return wide.filter((g) => alike(g) <= 6).map(([a, z]) => [a / w, z / w])
}

export function cutJoinedColumns(ink, quads, weak = false) {
  // weak: a line whose word gaps are as wide as the gutter is cut too where the lines round it show the gutter; such
  // a gap does not count towards GUTTER_ROWS (reader.cut_joined_columns)
  if (!quads.length) return []
  const B = quads.map(bounds)
  const hs = quads.map((q) => Math.min(dist(q[3], q[0]), dist(q[1], q[0])))
  const mh = Math.max(4, lowMid(hs))
  const body = [...hs.keys()].filter((i) => hs[i] <= 1.6 * mh)
  let gaps = []                                          // [y, x0, x1, line it is inside of or null]
  for (const i of body) {
    const b = B[i]
    if (b[2] - b[0] >= 2 * COLUMN_WIDTH * mh) {
      const q = quads[i]
      for (const [t0, t1, sure] of lineGaps(ink, q, mh, true)) {
        if (!sure && !weak) continue
        const [a, z] = [t0, t1].map((t) => [0, 1].map((k) => (1 - t) * (q[0][k] + q[3][k]) / 2 + t * (q[1][k] + q[2][k]) / 2))
        gaps.push([(a[1] + z[1]) / 2, a[0], z[0], i, sure])
      }
    }
  }
  if (!gaps.length) return quads
  for (const i of body) {
    const right = body.filter((j) => j !== i && B[j][0] > B[i][2] - 0.5 * mh && sameRow(B[i], B[j], 0.5)).map((j) => B[j][0])
    if (right.length && Math.min(...right) - B[i][2] <= 3 * mh) {
      const a = B[i][2] - 0.15 * mh, z = Math.min(...right) + 0.15 * mh
      if (z > a) gaps.push([(B[i][1] + B[i][3]) / 2, a, z, null, true])
    }
  }
  gaps = sortBy(gaps, (g) => [g[0], g[1], g[2], g[3] === null ? -1 : g[3]])      // None sorts first in Python? see below
  const group = gaps.map((_, k) => k)
  const root = (k) => { while (group[k] !== k) k = group[k]; return k }
  for (let k = 0; k < gaps.length; k++) {
    const [y, a, z] = gaps[k]
    for (let m = k + 1; m < gaps.length; m++) {
      const [y2, a2, z2] = gaps[m]
      if (y2 - y > 2.2 * mh) break
      if (y2 - y > 0.4 * mh && Math.min(z, z2) - Math.max(a, a2) >= 0.5 * Math.min(z - a, z2 - a2)) group[root(m)] = root(k)
    }
  }
  const cuts = new Map()
  for (const r of new Set(gaps.map((_, k) => root(k)))) {
    const g = gaps.filter((_, k) => root(k) === r)
    const ys = []
    for (const v of g) if (v[4] && (!ys.length || v[0] - ys[ys.length - 1] > 0.4 * mh)) ys.push(v[0])
    if (ys.length < GUTTER_ROWS) continue
    // a straight line through the gaps' middles: the gutter. A chain of word gaps wanders.
    const Y = g.map((v) => v[0]), X = g.map((v) => (v[1] + v[2]) / 2)
    const ym = Y.reduce((s, v) => s + v, 0) / Y.length, xm = X.reduce((s, v) => s + v, 0) / X.length
    let sxy = 0, syy = 0
    for (let k = 0; k < Y.length; k++) { sxy += (Y[k] - ym) * (X[k] - xm); syy += (Y[k] - ym) ** 2 }
    const slope = sxy / Math.max(syy, 1e-6), at = (y) => xm + slope * (y - ym)
    if (Math.abs(slope) > 0.15) continue
    const own = new Set(g.map((v) => v[3]))
    const over = body.filter((i) => !own.has(i) && ys[0] <= (B[i][1] + B[i][3]) / 2 && (B[i][1] + B[i][3]) / 2 <= ys[ys.length - 1] &&
      B[i][0] + mh < at((B[i][1] + B[i][3]) / 2) && at((B[i][1] + B[i][3]) / 2) < B[i][2] - mh)
    const on = g.filter((v) => v[1] - 0.3 * mh <= at(v[0]) && at(v[0]) <= v[2] + 0.3 * mh)
    if (over.length > 0.2 * ys.length || on.length < 0.8 * g.length) continue
    for (const v of on) {
      if (v[3] !== null && B[v[3]][0] + COLUMN_WIDTH * mh < at(v[0]) && at(v[0]) < B[v[3]][2] - COLUMN_WIDTH * mh) {
        if (!cuts.has(v[3])) cuts.set(v[3], [])
        cuts.get(v[3]).push([v[1], v[2]])
      }
    }
  }
  const out = []
  quads.forEach((q, i) => {
    if (!cuts.has(i)) { out.push(q); return }
    const x0 = (q[0][0] + q[3][0]) / 2, x1 = (q[1][0] + q[2][0]) / 2
    const lerp = (p, r, t) => [p[0] + t * (r[0] - p[0]), p[1] + t * (r[1] - p[1])]
    const at = (x) => { const t = (x - x0) / (x1 - x0); return [lerp(q[0], q[1], t), lerp(q[3], q[2], t)] }
    let left = [q[0], q[3]]
    for (const [a, z] of sortBy(cuts.get(i), (c) => c)) {
      const m = Math.min(0.15 * mh, (z - a) / 3)              // a little white at the cut, as the detector leaves
      const [t, b] = at(a + m)
      out.push([left[0], t, b, left[1]]); left = at(z - m)
    }
    out.push([left[0], q[1], q[2], left[1]])
  })
  return out
}

// ------------------------------------------------------------------------------------------------------------
// Columns of running text set close together with no rule between them (khatkhan/columns.py): the gutters that the
// edges of the ink show on many rows together, the lines still joined over them cut, and the lines read column by
// column. What each number was measured on stands there.

const CC = { GAP: 0.25, EDGE: 1.5, OVER: 3, ROWS: 8, ROWS_NARROW: 12, NARROW: 0.5, SPREAD: 0.3, WIDTH: 5, FILL: 0.8, FILL_SHARE: 0.55,
             FLUSH: 0.5, FLUSH_AT: 0.5, BEYOND: 6, BEYOND_SHARE: 0.2, BROKEN: 0.5, APART: 1.2, AS_WIDE: 0.6, CLEAR: 0.8, LEAN: 0.06 }
const CC_LEANS = [0, ...Array.from({ length: 12 }, (_, k) => [(k + 1) / 200, -(k + 1) / 200]).flat()]
const quadHeight = (q) => Math.min(dist(q[3], q[0]), dist(q[1], q[0]))
const gutterAt = (g, y) => g.x + g.lean * (y - g.y)

function inkPieces(ink, quads, mh) {
  // columns.pieces: [y, x0, x1] of each stretch of ink in the body lines, parted at whites of GAP line heights
  const out = []
  for (const q of quads) {
    if (quadHeight(q) > 1.6 * mh) continue
    const white = lineWhite(ink, q)
    if (!white) continue
    const w = white.length, l = [0, 1].map((k) => (q[0][k] + q[3][k]) / 2), r = [0, 1].map((k) => (q[1][k] + q[2][k]) / 2)
    const at = (t, k) => l[k] + (r[k] - l[k]) * (t / w), put = (a, b) => out.push([(at(a, 1) + at(b, 1)) / 2, at(a, 0), at(b, 0)])
    let a = null, end = null
    for (const [x0, x1] of runsOf(white.map((v) => !v))) {
      if (a !== null && x0 - end >= CC.GAP * mh) { put(a, end); a = null }
      if (a === null) a = x0
      end = x1
    }
    if (a !== null) put(a, end)
  }
  return out.sort(cmpKey)
}

function gutterEnds(y, mh) {
  // columns._ends: a row or two at either end that stand apart from the others (a caption, a heading) are not the columns'
  const r = [y[0]]
  for (const v of y) if (v - r[r.length - 1] > 0.4 * mh) r.push(v)
  const d = r.slice(1).map((v, k) => v - r[k])
  if (d.length < 4) return [r[0], r[r.length - 1]]
  const far = 1.7 * median(d)
  let a = 0, z = r.length - 1
  for (const k of [0, 1]) { if (d[k] > far) a = Math.max(a, k + 1); if (d[d.length - 1 - k] > far) z = Math.min(z, r.length - 2 - k) }
  return [r[a], r[z]]
}

function findGutters(ink, quads, mh) {
  // columns.find: the gutters that many rows together show, before the test of their columns
  const P = inkPieces(ink, quads, mh)
  if (P.length < 2 * CC.ROWS) return []
  const ym = (P[0][0] + P[P.length - 1][0]) / 2, step = 0.2 * mh, m = 0.1 * mh, edge = CC.EDGE * mh
  let x0 = Infinity, x1 = -Infinity
  for (const p of P) { x0 = Math.min(x0, p[1]); x1 = Math.max(x1, p[2]) }
  x0 += CC.WIDTH * mh; x1 -= CC.WIDTH * mh
  const n = x1 > x0 ? Math.trunc((x1 - x0) / step) + 1 : 0
  if (n < 1) return []
  const X = Array.from({ length: n }, (_, k) => x0 + step * k), cands = []
  const sum = new Float64Array(n), from = new Int32Array(n), best = new Float64Array(n), first = new Int32Array(n), last = new Int32Array(n)
  for (const s of CC_LEANS) {
    // for each x the stretch of rows with the highest sum; a piece counts only for the x near it
    sum.fill(0); best.fill(0)
    for (let i = 0; i < P.length; i++) {
      const d = s * (P[i][0] - ym), a = P[i][1] - d, b = P[i][2] - d
      const k1 = Math.min(n - 1, Math.ceil((b + edge - x0) / step) + 1)
      for (let k = Math.max(0, Math.floor((a - edge - x0) / step) - 1); k <= k1; k++) {
        const x = X[k]
        const v = (b <= x + m && b >= x - edge ? 0.5 : 0) + (a >= x - m && a <= x + edge ? 0.5 : 0) - (a + m < x && x < b - m ? CC.OVER : 0)
        if (v === 0) continue
        if (sum[k] === 0) from[k] = i
        sum[k] = Math.max(0, sum[k] + v)
        if (sum[k] > best[k]) { best[k] = sum[k]; first[k] = from[k]; last[k] = i }
      }
    }
    for (let k = 0; k < n; k++) if (best[k] >= CC.ROWS) cands.push([best[k], s, X[k], first[k], last[k]])
  }
  const out = []
  for (const [rows, lean, x, i, j] of sortBy(cands, (c) => [-c[0], Math.abs(c[1]), c[2]])) {
    const g = { x, y: ym, lean, top: P[i][0], bottom: P[j][0], rows }
    if (out.some((o) => Math.min(g.bottom, o.bottom) > Math.max(g.top, o.top) &&
      Math.abs(gutterAt(g, (o.top + o.bottom) / 2) - gutterAt(o, (o.top + o.bottom) / 2)) < 0.8 * CC.WIDTH * mh)) continue
    if (fitGutter(g, P.slice(i, j + 1), mh)) out.push(g)
  }
  return sortBy(out, (g) => [g.x])
}

function fitGutter(g, P, mh) {
  // columns._fitted: the gutter moved and leaned to the edges of the pieces that stand at it; false when it is none
  const s = g.lean, x = g.x, m = 0.1 * mh, edge = CC.EDGE * mh
  let L = [], R = []                                     // [y, x] of the ends left of it and the beginnings right of it
  for (const p of P) {
    const y = p[0] - g.y, l = p[2] - s * y, r = p[1] - s * y
    if (l <= x + m && l >= x - edge) L.push([y, l])
    if (r >= x - m && r <= x + edge) R.push([y, r])
  }
  if (Math.min(L.length, R.length) < 0.5 * Math.max(CC.ROWS, g.rows)) return false
  let gl = median(L.map((v) => v[1])), gr = median(R.map((v) => v[1]))
  const T = [...L.filter((v) => Math.abs(v[1] - gl) <= 0.5 * mh).map((v) => [v[0], v[1] - gl]),
    ...R.filter((v) => Math.abs(v[1] - gr) <= 0.5 * mh).map((v) => [v[0], v[1] - gr])]
  let tm = 0, um = 0, stu = 0, stt = 0
  for (const [t, u] of T) { tm += t / T.length; um += u / T.length }
  for (const [t, u] of T) { stu += (t - tm) * (u - um); stt += (t - tm) ** 2 }
  const fit = T.length ? stu / Math.max(stt, 1e-6) : 0
  if (Math.abs(fit) * (g.bottom - g.top) > mh || Math.abs(s + fit) > CC.LEAN) return false
  L = L.map(([y, v]) => [y, v - fit * y]); R = R.map(([y, v]) => [y, v - fit * y])
  gl = median(L.map((v) => v[1])); gr = median(R.map((v) => v[1]))
  g.x = (gl + gr) / 2; g.lean = s + fit; g.wide = gr - gl
  if (gr - gl < (g.rows < CC.ROWS_NARROW ? CC.NARROW : CC.GAP) * mh) return false
  if (median(L.map((v) => Math.abs(v[1] - gl))) + median(R.map((v) => Math.abs(v[1] - gr))) > CC.SPREAD * mh) return false
  ;[g.top, g.bottom] = gutterEnds([...L, ...R].map((v) => v[0]).sort((a, b) => a - b).map((y) => y + g.y), mh)
  return true
}

function cutAtGutters(W, quads, gutters, mh) {
  // columns.cut_at, all pieces in one list: each line cut at every gutter it crosses, at the white nearest to it; at a
  // white much narrower than the gutter only where the rows right above and below respect it
  const cuts = quads.map(() => new Map())
  const ends = quads.map((q) => [[0, 1].map((k) => (q[0][k] + q[3][k]) / 2), [0, 1].map((k) => (q[1][k] + q[2][k]) / 2)])
  for (const g of gutters) {
    const rows = [], narrow = []
    ends.forEach(([l, r], n) => {
      const y = (l[1] + r[1]) / 2, x = gutterAt(g, y)
      if (!(g.top - 0.6 * mh <= y && y <= g.bottom + 0.6 * mh)) return
      if (!(l[0] + 0.8 * mh < x && x < r[0] - 0.8 * mh)) {
        if (Math.min(Math.abs(l[0] - x), Math.abs(r[0] - x)) <= CC.EDGE * mh) rows.push([y, true])
        return
      }
      let near = [], px = 1
      if (W[n]) {
        px = W[n].w / Math.max(r[0] - l[0], 1)
        const t = (x - l[0]) * px
        near = W[n].runs.map(([a, b]) => [Math.max(0, a - t, t - b), a, b]).filter((c) => c[0] <= 0.5 * mh).sort(cmpKey)
      }
      const full = near.filter((c) => c[2] - c[1] >= CC.AS_WIDE * g.wide * px)
      rows.push([y, full.length > 0])
      if (full.length) cuts[n].set(full[0][1], full[0].slice(1))
      else if (near.length) narrow.push([n, y, near[0].slice(1)])
    })
    for (const [n, y, c] of narrow) {
      const ok = rows.filter((v) => v[1]).length >= CC.CLEAR * rows.length && [-1, 1].every((side) => {
        const d = rows.map(([v, k]) => [(v - y) * side, k]).filter(([v]) => 0.5 * mh < v && v <= 3 * mh)
        const first = Math.min(...d.map((v) => v[0]))
        return d.length > 0 && d.every(([v, k]) => k || v > first + 0.5 * mh)
      })
      if (ok) cuts[n].set(c[0], c)
    }
  }
  const out = []
  quads.forEach((q, n) => {
    const w = W[n] ? W[n].w : 1
    const at = (t) => [[0, 1], [3, 2]].map(([p, s]) => [0, 1].map((k) => q[p][k] + (q[s][k] - q[p][k]) * (t / w)))
    let left = [q[0], q[3]]
    for (const [a, b] of [...cuts[n].values()].sort(cmpKey)) {
      const m = Math.min(0.15 * mh, (b - a) / 3), [t, u] = at(a + m)
      out.push([left[0], t, u, left[1]]); left = at(b - m)
    }
    out.push([left[0], q[1], q[2], left[1]])
  })
  return out
}

function gutterEnded(g, quads, mh) {
  // columns._ended: columns end where their gutter ends; a chain of word gaps only stops because the text closes it
  const far = Math.max(CC.BEYOND * mh, 5 * (g.bottom - g.top) / Math.max(g.rows - 1, 1))
  let beyond = 0, begin = 0, end = 0
  for (const q of quads) {
    if (quadHeight(q) > 1.6 * mh) continue
    const a = (q[0][0] + q[3][0]) / 2, b = (q[1][0] + q[2][0]) / 2, y = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4, x = gutterAt(g, y)
    const inside = g.top - 0.6 * mh <= y && y <= g.bottom + 0.6 * mh
    if (a + 0.8 * mh < x && x < b - 0.8 * mh) beyond += !inside && g.top - far < y && y < g.bottom + far
    else if (inside) { begin += Math.abs(a - x) < CC.EDGE * mh; end += Math.abs(b - x) < CC.EDGE * mh }
  }
  return beyond <= Math.max(2, CC.BEYOND_SHARE * g.rows) || (g.rows >= CC.ROWS_NARROW && Math.min(begin, end) >= CC.BROKEN * g.rows)
}

function columnRows(C, mh) {
  // columns._rows: [x0, x1, y] of each row of a column's boxes; pieces further than APART apart stay by themselves
  const out = []
  for (const b of sortBy(C, (b) => [b[1] + b[3]])) {
    const y = (b[1] + b[3]) / 2, o = out[out.length - 1]
    if (o && y - o[2] <= 0.5 * mh && Math.max(b[0], o[0]) - Math.min(b[2], o[1]) <= CC.APART * mh) out[out.length - 1] = [Math.min(o[0], b[0]), Math.max(o[1], b[2]), y]
    else out.push([b[0], b[2], y])
  }
  return out
}

function columnFills(g, side, gs, C, mh) {
  // is the column on this side of the gutter running text: rows that fill it from edge to edge?
  const far = gs.filter((o) => Math.min(o.bottom, g.bottom) > Math.max(o.top, g.top) && (o.x - g.x) * side > 0)
  const o = far.length ? sortBy(far, (o) => [Math.abs(o.x - g.x)])[0] : null
  const rows = columnRows(C.filter((b) => {
    const x = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2
    return g.top <= y && y <= g.bottom && (x - gutterAt(g, y)) * side > 0 && (!o || (gutterAt(o, y) - x) * side > 0)
  }), mh)
  const w = rows.map((r) => r[1] - r[0]).sort((a, b) => a - b)
  if (w.length < CC.ROWS / 2) return false
  // most of them at the gutter: beside the hanging names of a play the next text may be the facing page
  const reach = CC.EDGE * mh + g.wide / 2
  if (rows.filter((r) => Math.abs(r[side > 0 ? 0 : 1] - gutterAt(g, r[2])) <= reach).length < 0.5 * w.length) return false
  const mid = (g.top + g.bottom) / 2
  let full = w[Math.trunc(0.9 * (w.length - 1))]
  if (o) {
    const d = Math.abs(gutterAt(o, mid) - gutterAt(g, mid))
    if (full < 0.7 * d) return false
    full = Math.min(full, d)
  }
  if (full < CC.WIDTH * mh || w.filter((v) => v >= CC.FILL * full).length < CC.FILL_SHARE * w.length) return false
  const left = rows.map((r) => r[0] - g.lean * (r[2] - g.y)).sort((a, b) => a - b)
  return Math.max(...left.map((v) => left.filter((u) => u >= v && u <= v + CC.FLUSH_AT * mh).length)) >= CC.FLUSH * w.length
}

export function splitCloseColumns(ink, quads) {
  // columns.split: [the lines, cut where they run over a gutter; the gutters between columns of running text]
  if (quads.length < CC.ROWS) return [quads, []]
  const mh = Math.max(4, lowMid(quads.map(quadHeight)))
  let gs = findGutters(ink, quads, mh).filter((g) => gutterEnded(g, quads, mh))
  if (!gs.length) return [quads, []]
  const W = quads.map((q) => {
    const white = quadHeight(q) <= 1.6 * mh ? lineWhite(ink, q) : null
    return white && { w: white.length, runs: runsOf(white).filter(([a, b]) => b - a >= 0.1 * mh) }
  })
  while (gs.length) {
    const cut = cutAtGutters(W, quads, gs, mh), C = cut.map(bounds)
    const bad = gs.filter((g) => !columnFills(g, -1, gs, C, mh) || !columnFills(g, 1, gs, C, mh))
    if (!bad.length) return [cut, gs]
    const worst = sortBy(bad, (g) => [g.rows])[0]        // the weakest first: it may be what spoils its neighbours' columns
    gs = gs.filter((g) => g !== worst)
  }
  return [quads, []]
}

function columnRegions(ix, B, mh, gutters, isCouplets, orderOf) {
  // columns.regions: [[frame, its lines in order]] for each part of the page set in such columns
  const out = [], yc = (i) => (B[i][1] + B[i][3]) / 2, xc = (i) => (B[i][0] + B[i][2]) / 2
  let left = [...ix], gs = sortBy(gutters, (g) => [g.top])
  while (gs.length) {
    const part = [gs.shift()]
    let t, b
    for (;;) {
      t = Math.min(...part.map((g) => g.top)); b = Math.max(...part.map((g) => g.bottom))
      const more = gs.filter((g) => Math.min(b, g.bottom) - Math.max(t, g.top) > 0.5 * Math.min(b - t, g.bottom - g.top))
      if (!more.length) break
      part.push(...more); gs = gs.filter((g) => !more.includes(g))
    }
    part.sort((g, h) => h.x - g.x)
    const crosses = (i, g) => { const x = gutterAt(g, yc(i)); return B[i][0] + 0.8 * mh < x && x < B[i][2] - 0.8 * mh }
    const inside = new Set(left.filter((i) => t - 0.6 * mh <= yc(i) && yc(i) <= b + 0.6 * mh))
    // and on past the gutters' ends, where only one column goes on, up to a line over a gutter or a white band
    for (const sign of [1, -1]) {
      let edge = sign > 0 ? b : t
      for (const i of stableSort(left.filter((i) => !inside.has(i) && (yc(i) - edge) * sign > 0), (i) => yc(i) * sign)) {
        if ((yc(i) - edge) * sign > 2.5 * mh || B[i][3] - B[i][1] > 1.6 * mh || part.some((g) => crosses(i, g))) break
        inside.add(i); edge = yc(i)
      }
    }
    const cols = Array.from({ length: part.length + 1 }, () => []), stops = []
    for (const i of stableSort([...inside].sort((p, q) => p - q), yc)) {
      if (part.every((g) => crosses(i, g))) { stops.push(i); continue }
      // a heading over some of the columns goes with the rightmost of them
      const x = part.some((g) => crosses(i, g)) ? B[i][2] - 0.8 * mh : xc(i)
      cols[part.filter((g) => x < gutterAt(g, yc(i))).length].push(i)
    }
    if (cols.filter((c) => c.length >= CC.ROWS / 2).length < 2 || cols.slice(1).some((l, k) => isCouplets(cols[k], l))) continue
    const seq = []
    let lo = -Infinity
    for (const s of [...stops, null]) {
      const hi = s === null ? Infinity : yc(s)
      for (const col of cols) { const c = col.filter((i) => lo <= yc(i) && yc(i) < hi); if (c.length) seq.push(...orderOf(c)) }
      if (s !== null) seq.push(s)
      lo = hi
    }
    if (seq.length < 2) continue
    out.push([[Math.min(...seq.map((i) => B[i][0])), Math.min(...seq.map((i) => B[i][1])), Math.max(...seq.map((i) => B[i][2])), Math.max(...seq.map((i) => B[i][3]))], seq])
    left = left.filter((i) => !inside.has(i))
  }
  return out
}

export function rulePieces(ink, mh) {
  // reader.rule_pieces: [x, y0, y1] of thin vertical strokes at least 4 line heights tall
  const tall = opening(ink, 1, Math.max(10, Math.trunc(4 * mh)))
  return components(tall.data, tall.w, tall.h).filter((c) => c.area / (c.y1 - c.y0 + 1) <= 0.5 * mh)
    .map((c) => [c.x0 + (c.x1 - c.x0 + 1) / 2, c.y0, c.y1 + 1])
}

function whiteRuns(ink, q, mh) {
  const x0 = Math.trunc(Math.max(0, Math.min(...q.map((p) => p[0])))), x1 = Math.trunc(Math.min(ink.w, Math.max(...q.map((p) => p[0]))))
  const y0 = Math.trunc(Math.max(0, Math.min(...q.map((p) => p[1])))), y1 = Math.trunc(Math.min(ink.h, Math.max(...q.map((p) => p[1]))))
  if (x1 - x0 < 6 * mh || y1 <= y0) return []
  const white = []
  for (let x = x0; x < x1; x++) {
    let s = 0
    for (let y = y0; y < y1; y++) s += ink.data[y * ink.w + x]
    white.push(s <= Math.max(1, 0.06 * (y1 - y0)))          // a speck of dust is not ink
  }
  const n = white.length
  return runsOf(white).filter(([k, e]) => e - k >= 0.5 * mh && k > mh && e < n - mh).map(([k, e]) => [x0 + k, x0 + e])
}

function gutterCuts(ink, quads, mh) {
  const ys = quads.map((q) => [Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[1]))])
  const runs = quads.map((q, i) => (ys[i][1] - ys[i][0] > 1.5 * mh ? [] : whiteRuns(ink, q, mh)))
  return runs.map((ri, i) => {
    const c = []
    for (const [a, b] of ri) {
      for (let j = 0; j < runs.length; j++) {
        const rj = runs[j]
        if (j === i || !rj.length) continue
        if (Math.max(ys[j][0] - ys[i][1], ys[i][0] - ys[j][1]) > 0.8 * mh) continue      // only the next line up or down
        if (rj.some(([c0, d]) => Math.min(b, d) - Math.max(a, c0) >= 0.5 * Math.min(b - a, d - c0))) { c.push((a + b) / 2); break }
      }
    }
    return c
  })
}

export function splitAtRules(quads, pieces, mh, ink = null) {
  if (!pieces.length && !ink) return quads
  const gc = ink ? gutterCuts(ink, quads, mh) : null, out = []
  quads.forEach((q, qi) => {
    const xl = Math.min(q[0][0], q[3][0]), xr = Math.max(q[1][0], q[2][0])
    const yt = Math.min(...q.map((p) => p[1])), yb = Math.max(...q.map((p) => p[1]))
    let cuts = new Set(pieces.filter(([x, y0, y1]) => xl + mh < x && x < xr - mh && Math.min(y1, yb) - Math.max(y0, yt) >= 0.6 * (yb - yt)).map(([x]) => pyRound(x)))
    if (gc) for (const x of gc[qi]) cuts.add(pyRound(x))
    out.push(...cutQuad(q, [...cuts], mh))
  })
  return out
}

function cutQuad(q, cuts, mh) {
  // reader._cut_quad: a detected line cut at the given x into pieces, a piece narrower than a line height dropped
  if (!cuts.length) return [q]
  const xl = Math.min(q[0][0], q[3][0]), xr = Math.max(q[1][0], q[2][0])
  const at = (x) => [[q[0], q[1]], [q[3], q[2]]].map(([a, b]) => { const t = (x - a[0]) / Math.max(1e-3, b[0] - a[0]); return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] })
  const xs = [xl, ...cuts.slice().sort((a, b) => a - b), xr], out = []
  for (let k = 0; k + 1 < xs.length; k++) {
    const x0 = xs[k], x1 = xs[k + 1]
    if (x1 - x0 < mh) continue
    let [t0, b0] = at(x0 !== xl ? x0 + 0.15 * mh : x0), [t1, b1] = at(x1 !== xr ? x1 - 0.15 * mh : x1)
    if (x0 === xl) { t0 = q[0]; b0 = q[3] }
    if (x1 === xr) { t1 = q[1]; b1 = q[2] }
    out.push([t0, t1, b1, b0])
  }
  return out
}

const NEIGHBOUR_GAP = 1.0, NEIGHBOUR_ROWS = 3, OWN_TYPE = 1.15

export function cutAtNeighbours(ink, quads, mh) {
  // reader.cut_at_neighbours: cut a long line of a dense page where the column gutter its neighbours show runs through
  // it (gutters 0.2-0.4 line heights wide, too narrow for gutterCuts): within NEIGHBOUR_ROWS line heights above and
  // below, lines end at about the same x and others begin at most NEIGHBOUR_GAP line heights to its right, on both
  // sides of it (or one side, for a line in the columns' own type). Cut at the white column of its ink nearest the
  // gutter's middle; no white column, no cut
  if (quads.length < 4) return quads
  const B = quads.map(bounds), yc = B.map((b) => (b[1] + b[3]) / 2)
  const body = [...B.keys()].filter((i) => B[i][3] - B[i][1] <= 1.6 * mh)
  const { w: W, h: H } = ink, out = []
  quads.forEach((q, i) => {
    const b = B[i]
    if (b[3] - b[1] > 1.6 * mh || b[2] - b[0] < 2 * COLUMN_WIDTH * mh) { out.push(q); return }
    const near = body.filter((j) => j !== i && 0.5 * mh < Math.abs(yc[j] - yc[i]) && Math.abs(yc[j] - yc[i]) <= NEIGHBOUR_ROWS * mh)
    // [x, above or below] of the neighbours' ends and beginnings
    const ends = sortBy(near.filter((j) => b[0] + 2 * mh < B[j][2] && B[j][2] < b[2] - 2 * mh).map((j) => [B[j][2], yc[j] < yc[i] ? 1 : 0]), (e) => e)
    const begins = near.map((j) => [B[j][0], yc[j] < yc[i] ? 1 : 0])
    // a line of the columns' own type may stand at a column's top or foot, with the gutter on one side only
    const own = near.length > 0 && b[3] - b[1] <= OWN_TYPE * median(near.map((j) => B[j][3] - B[j][1]))
    const cands = []
    let grp = []
    for (const [x, up] of [...ends, [Infinity, null]]) {
      if (grp.length && x - grp[grp.length - 1][0] > 0.5 * mh) {
        const e = median(grp.map((v) => v[0]))
        const nb = begins.filter(([v]) => e - 0.1 * mh <= v && v <= e + NEIGHBOUR_GAP * mh)
        // the gutter above the line and below it, unless it is set in the columns' type (a headline over the columns
        // has them below only)
        if (grp.length >= 2 && nb.length >= 2 && (own || (new Set(grp.map((v) => v[1])).size === 2 && new Set(nb.map((v) => v[1])).size === 2)))
          cands.push((e + median(nb.map((v) => v[0]))) / 2)
        grp = []
      }
      grp.push([x, up])
    }
    const cuts = []
    const y0 = Math.trunc(Math.max(0, b[1] + 0.2 * (b[3] - b[1]))), y1 = Math.trunc(Math.min(H, b[3] - 0.2 * (b[3] - b[1])))
    for (const x of cands) {
      const a0 = Math.trunc(Math.max(0, x - 0.5 * mh)), a1 = Math.trunc(Math.min(W, x + 0.5 * mh))
      if (a1 <= a0 || y1 <= y0) continue
      const lim = Math.max(1, 0.05 * (y1 - y0))
      let best = null
      for (let c = a0; c < a1; c++) {
        let n = 0
        for (let y = y0; y < y1; y++) n += ink.data[y * W + c]
        if (n <= lim && (best === null || Math.abs(c - x) < Math.abs(best - x))) best = c
      }
      if (best !== null) cuts.push(best)
    }
    if (cuts.length) out.push(...cutQuad(q, cuts, mh)); else out.push(q)
  })
  return out
}

// ------------------------------------------------------------------------------------------------------------
// Reading order (reader.vertical_rules, reader.reading_order)

export function verticalRules(ink, lines) {
  // x of the printed vertical rules between columns, in the page's ink (pageInk)
  if (lines.length < 6) return []
  const mh = Math.max(4.0, lowMid(lines.map((l) => l.box[3] - l.box[1])))
  const H = ink.h
  // pieces at least H/40 high, added up by x: a worn rule comes in pieces. Thin by its ink, not its box: a rule
  // printed slightly aslant is 8 px thick in a 30 px box
  const tall = opening(ink, 1, Math.max(10, Math.trunc(H / 40)))
  const pieces = components(tall.data, tall.w, tall.h).filter((c) => c.area / (c.y1 - c.y0 + 1) <= 0.5 * mh)
    .map((c) => [c.x0 + (c.x1 - c.x0 + 1) / 2, c.y1 - c.y0 + 1]).sort((p, q) => p[0] - q[0] || p[1] - q[1])
  const rules = []
  let cx = null, tot = 0, m = 0
  for (const [x, h] of [...pieces, [Infinity, 0]]) {
    if (cx !== null && x - cx > 0.5 * mh) {
      if (tot >= H / 4) rules.push(cx)
      cx = null; tot = 0; m = 0
    }
    cx = cx === null ? x : (cx * m + x) / (m + 1)
    tot += h; m += 1
  }
  return rules
}

const stableSort = (arr, key) => arr.map((v, i) => [key(v), i, v]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((e) => e[2])
const DENSE_LINES = 150, RHYME = 0.35, ONE_LETTER = 0.7, ONE_LETTER_ROWS = 8, HALF_LINE = 32
const LEANS = []
for (let k = 1; k <= 8; k++) for (const s of [1, -1]) LEANS.push(s * k / 200)
const isAlpha = (c) => /\p{L}/u.test(c)

const CLOSE_SHARE = 0.9        // of a dense page's lines, before it is read as one set of close columns

export function newspaperLike(B, mh) {
  if (B.length < DENSE_LINES) return false
  const w = B.map((b) => (b[2] - b[0]) / mh).sort((a, b) => a - b)
  return w[w.length >> 1] >= 6 && w.filter((x) => x >= 6).length >= 0.5 * w.length
}

export function readingOrder(lines, rules = [], { width = null, text = null, narrow = true, box = (l) => l.box, ruled = null, shades = null, close = null } = {}) {
  // reader.reading_order: text columns whole, right to left, rows top to bottom inside a column. narrow: false reads as
  // before 2026-12-17 (Reader columns: false). ruled (findRules, in the boxes' coordinates): the lines inside a ruled
  // box are one block, placed by the box's frame and read on their own; rules end sections of columns (ruleCuts)
  if (!lines.length) return []
  let B = lines.map(box)
  const mh = lowMid(B.map((b) => Math.max(1.0, b[3] - b[1])))
  if (newspaperLike(B, mh)) {
    if (close && close.length) {       // only a page that is nearly all one set of close columns: with no headline in it: elsewhere the blocks know more
      const all = [...lines.keys()], got = columnRegions(all, B, mh, close, () => false, (c) => order(c, B, mh, 1, rules || [], null, narrow))
      if (got.length === 1 && got[0][1].length >= CLOSE_SHARE * all.length && got[0][1].every((i) => B[i][3] - B[i][1] <= 1.6 * mh)) {
        const k = B.length, own = new Set(got[0][1]); B = [...B, got[0][0]]
        return rowsOf([...all.filter((i) => !own.has(i)), k], B, mh).flatMap((i) => (i === k ? got[0][1] : [i])).map((i) => lines[i])
      }
    }
    return denseOrder([...lines.keys()], B, mh).map((i) => lines[i])
  }
  let ix = [...lines.keys()], scraps = []
  if (narrow) {
    const edge = (b) => b[2] - b[0] < 3 * mh && (b[0] < 0.5 * mh || (width !== null && b[2] > width - 0.5 * mh))
    const page = B.filter((b) => !edge(b))
    scraps = ix.filter((i) => edge(B[i]) && !page.some((b) => Math.min(b[2], B[i][2]) > Math.max(b[0], B[i][0])))
    const ss = new Set(scraps)
    ix = ix.filter((i) => !ss.has(i))
  }
  let T = text ? lines.map(text) : null
  // the fold is looked for among the lines themselves, before a frame stands in for its lines (two framed facing pages)
  let fold = narrow ? facingPages(ix, B, mh, T) : null
  // where the lines alone do not show two facing pages, a dark line or shade down the picture's middle may (foldShades)
  if (fold === null && narrow && shades && shades.length) fold = shadedFold(ix, B, mh, shades)
  const held = new Map(), rl = ruled && (ruled.v.length || ruled.h.length || ruled.boxes.length) ? ruled : null
  if (rl && rl.boxes.length) {
    const ss = new Set(scraps), by = new Map()
    boxOf(rl, B).forEach((k, i) => { if (k !== null && !ss.has(i)) { if (!by.has(k)) by.set(k, []); by.get(k).push(i) } })
    const inside = new Set([...by.values()].flat())
    ix = ix.filter((i) => !inside.has(i))
    B = B.slice()
    if (T && T.length) T = T.slice()
    for (const k of [...by.keys()].sort((a, b) => a - b)) {     // the box stands in for its lines: one more "line"
      ix.push(B.length); held.set(B.length, by.get(k))
      B.push(rl.boxes[k].slice())
      if (T && T.length) T.push('')
    }
  }
  const done = new Map()          // stand-in line -> the lines of a strip along a rule, in order already
  if (rl && narrow) for (const [frame, seq] of ruledBands(ix, B, mh, rl)) {
    const ss = new Set(seq)
    ix = [...ix.filter((i) => !ss.has(i)), B.length]; done.set(B.length, seq)
    B = [...B, frame]; if (T && T.length) T = [...T, '']
  }
  const right = (i) => (B[i][0] + B[i][2]) / 2 > fold
  const parts = fold === null ? [ix] : [ix.filter(right), ix.filter((i) => !right(i))]
  const seq = [...parts.flatMap((p) => order(p, B, mh, 0, rules || [], T, narrow, 0, false, rl, false, close)), ...rowsOf(scraps, B, mh)], out = []
  for (const i of seq) for (const j of done.get(i) || [i])      // (a box may stand inside a strip)
    out.push(...(held.has(j) ? order(held.get(j), B, mh, 1, rules || [], T, narrow, 0, true) : [j]))
  return out.map((i) => lines[i])
}

function blocksOf(ix, B, mh) {
  const blocks = [], tail = new Map()
  for (const i of stableSort(ix, (i) => B[i][1])) {
    let best = null, bd = null
    for (const [k, j] of tail) {
      const d = B[i][1] - B[j][3]
      const lOk = Math.abs(B[i][0] - B[j][0]) <= 0.6 * mh, rOk = Math.abs(B[i][2] - B[j][2]) <= 0.6 * mh
      const ov = Math.min(B[i][2], B[j][2]) - Math.max(B[i][0], B[j][0])
      const inside = ov >= Math.min(B[i][2] - B[i][0], B[j][2] - B[j][0]) - 0.6 * mh
      if (-0.5 * mh <= d && d <= 0.9 * mh && ((lOk && rOk) || ((lOk || rOk) && inside))) if (bd === null || d < bd) { best = k; bd = d }
    }
    if (best === null) { blocks.push([i]); tail.set(blocks.length - 1, i) } else { blocks[best].push(i); tail.set(best, i) }
  }
  return blocks
}

const MERGE_X = 0.6, MERGE_Y = 0.5

function sideBySide(a, b, B, mh) {
  // reader._side_by_side: a line of one block level with a line of the other, beside it: two columns, not one split
  const yc = (i) => (B[i][1] + B[i][3]) / 2
  return a.some((i) => b.some((j) => Math.abs(yc(i) - yc(j)) <= 0.5 * mh && Math.min(B[i][2], B[j][2]) - Math.max(B[i][0], B[j][0]) <= 0))
}

function mergeInterleaved(bl, B, mh) {
  // reader._merge_interleaved: blocks that stand in the same place are one column whose lines split into two chains,
  // every other line in each (a curled line's tall box, a ragged column of smaller type); joined and read by the lines'
  // middles when their boxes overlap across MERGE_X of the narrower's width and MERGE_Y of the shorter's height
  const rect = (b) => [Math.min(...b.map((i) => B[i][0])), Math.min(...b.map((i) => B[i][1])), Math.max(...b.map((i) => B[i][2])), Math.max(...b.map((i) => B[i][3]))]
  bl = bl.map((b) => [...b])
  let changed = true
  while (changed) {
    changed = false
    const R = bl.map(rect)
    outer: for (let a = 0; a < bl.length; a++) for (let b = a + 1; b < bl.length; b++) {
      const ra = R[a], rb = R[b]
      const ox = Math.min(ra[2], rb[2]) - Math.max(ra[0], rb[0]), oy = Math.min(ra[3], rb[3]) - Math.max(ra[1], rb[1])
      if (ox >= MERGE_X * Math.min(ra[2] - ra[0], rb[2] - rb[0]) && oy >= MERGE_Y * Math.min(ra[3] - ra[1], rb[3] - rb[1]) &&
          oy > 0.5 * mh && !sideBySide(bl[a], bl[b], B, mh)) {
        bl[a] = stableSort([...bl[a], ...bl[b]], (i) => B[i][1] + B[i][3])
        bl.splice(b, 1)
        changed = true
        break outer
      }
    }
  }
  return bl
}

function denseOrder(ix, B, mh) {
  const bl = mergeInterleaved(blocksOf(ix, B, mh), B, mh)
  const R = bl.map((b) => [Math.min(...b.map((i) => B[i][0])), Math.min(...b.map((i) => B[i][1])), Math.max(...b.map((i) => B[i][2])), Math.max(...b.map((i) => B[i][3]))])
  const n = bl.length, xo = (a, b) => Math.min(R[a][2], R[b][2]) - Math.max(R[a][0], R[b][0]) > 0.2 * mh
  const before = bl.map(() => new Set())
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
    if (a === b) continue
    if (xo(a, b)) { if ((R[a][1] + R[a][3]) / 2 < (R[b][1] + R[b][3]) / 2) before[b].add(a) }
    else if (R[a][0] >= R[b][2] - 0.2 * mh) {
      const lo = Math.min(R[a][1], R[b][1]), hi = Math.max(R[a][3], R[b][3])
      let third = false
      for (let c = 0; c < n && !third; c++) third = c !== a && c !== b && xo(c, a) && xo(c, b) && lo < (R[c][1] + R[c][3]) / 2 && (R[c][1] + R[c][3]) / 2 < hi
      if (!third) before[b].add(a)
    }
  }
  const done = new Set(), out = []
  while (done.size < n) {
    let free = [...bl.keys()].filter((b) => !done.has(b) && [...before[b]].every((a) => done.has(a)))
    if (!free.length) free = [...bl.keys()].filter((b) => !done.has(b))
    let b = free[0]
    for (const c of free) if (cmpKey([Math.floor(R[c][1] / (2 * mh)), -R[c][2]], [Math.floor(R[b][1] / (2 * mh)), -R[b][2]]) < 0) b = c
    done.add(b); out.push(...bl[b])
  }
  return out
}

function rowsOf(ix, B, mh) {
  const out = []
  let cur = []
  for (const i of stableSort(ix, (i) => (B[i][1] + B[i][3]) / 2)) {
    const yc = (B[i][1] + B[i][3]) / 2
    if (cur.length && Math.abs(yc - cur[cur.length - 1][0]) > 0.5 * mh) { out.push(cur); cur = [] }
    cur.push([yc, i])
  }
  if (cur.length) out.push(cur)
  return out.flatMap((row) => stableSort(row, (p) => -(B[p[1]][0] + B[p[1]][2])).map((p) => p[1]))
}

function levelPairs(right, left, B, mh) {
  const yc = (i) => (B[i][1] + B[i][3]) / 2
  if (!left.length) return []
  return stableSort(right, yc).map((i) => {
    let j = left[0]
    for (const k of left) if (Math.abs(yc(k) - yc(i)) < Math.abs(yc(j) - yc(i))) j = k
    return [i, j]
  }).filter(([i, j]) => Math.abs(yc(j) - yc(i)) <= 0.4 * mh)
}

const level = (right, left, B, mh) => levelPairs(right, left, B, mh).length >= 0.6 * Math.min(right.length, left.length)

function couplets(right, left, B, mh, T) {
  if (!right.length || !left.length || !level(right, left, B, mh)) return false
  if (T === null) return true
  const pairs = levelPairs(right, left, B, mh)
  const size = pairs.flatMap((p) => p.map((i) => [...T[i]].filter(isAlpha).length)).sort((a, b) => a - b)
  if (size[size.length >> 1] > HALF_LINE) return false
  const end = (i) => [...T[i]].filter(isAlpha).slice(-2).join('')
  const r = pairs.map(([i]) => end(i)), l = pairs.map(([, j]) => end(j))
  let n = 0
  for (let k = 0; k < pairs.length; k++) {
    const near = [...l.slice(Math.max(0, k - 1), k), ...l.slice(k + 1, k + 2)]
    if (l[k] && (l[k] === r[k] || near.includes(l[k]))) n++
  }
  if (n >= RHYME * pairs.length) return true
  const last = l.filter(Boolean).map((t) => [...t].pop())            // a qasida may rhyme on one letter only
  return pairs.length >= ONE_LETTER_ROWS && Math.max(0, ...last.map((c) => last.filter((d) => d === c).length)) >= ONE_LETTER * pairs.length
}

const FULL_LINES = 4, FULL_WIDTH = 8.0, FULL_SHARE = 0.55
export function ruledBands(ix, B, mh, rl) {
  // reader.ruled_bands: [frame, its lines in order] for each strip along a printed rule that holds three blocks side by
  // side, the middle one justified (Sur-e Esrafil's address, notice and prices)
  if (ix.length < 9 || !rl.h.length) return []
  const mins = (is, k) => Math.min(...is.map((i) => B[i][k])), maxs = (is, k) => Math.max(...is.map((i) => B[i][k]))
  const x0 = mins(ix, 0), x1 = maxs(ix, 2), yc = (i) => (B[i][1] + B[i][3]) / 2, xc = (i) => (B[i][0] + B[i][2]) / 2
  let ends = rl.h.filter((r) => Math.min(r[1], x1) - Math.max(r[0], x0) >= RULE_ACROSS * (x1 - x0)).map((r) => [(r[2] + r[3]) / 2, 1]), bottom = null
  for (const i of stableSort(ix, (i) => B[i][1])) {
    if (bottom === null || B[i][1] - bottom >= YCUT * mh) ends.push([bottom === null ? B[i][1] : (bottom + B[i][1]) / 2, 0])
    bottom = bottom === null ? B[i][3] : Math.max(bottom, B[i][3])
  }
  ends.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const out = []
  ends.forEach(([top, a], n) => {
    const [end, b] = ends[n + 1] || [bottom, 0], band = ix.filter((i) => top < yc(i) && yc(i) < end)
    if (band.length < 9 || !(a || b)) return
    const wide = band.filter((i) => B[i][2] - B[i][0] >= FULL_WIDTH * mh)
    let full = []
    for (const i of wide) {
      const g = wide.filter((j) => Math.abs(B[i][0] - B[j][0]) < 0.5 * mh && Math.abs(B[i][2] - B[j][2]) < 0.5 * mh)
      if (g.length > full.length) full = g
    }
    if (full.length < FULL_LINES) return
    const l = mins(full, 0), r = maxs(full, 2)
    if (band.some((i) => B[i][0] < l - mh && B[i][2] > r + mh)) return                  // a line across all of them
    const blocks = [band.filter((i) => xc(i) > r), band.filter((i) => l <= xc(i) && xc(i) <= r), band.filter((i) => xc(i) < l)]
    if (full.length < FULL_SHARE * blocks[1].length) return
    if (Math.min(...blocks.map((g) => g.length)) < 3 || wide.some((i) => B[i][2] - B[i][0] > 0.7 * (r - l) && (l > B[i][2] || B[i][0] > r))) return
    out.push([[0, 1, 2, 3].map((k) => (k < 2 ? mins(band, k) : maxs(band, k))), blocks.flatMap((g) => rowsOf(g, B, mh))])
  })
  return out
}

const FACING = 1.1, FOLD_GAP = 2.5, FILLS = 0.7, UNPAIRED = 0.3, UNPAIRED_GAP = 2.5
export function facingPages(ix, B, mh, T = null) {
  // reader.facing_pages: where the fold of an open book lies, or null; two facing pages are read one after the other,
  // the right one first
  if (ix.length < 10) return null
  const least = (f) => ix.reduce((m, i) => Math.min(m, f(B[i])), Infinity), most = (f) => ix.reduce((m, i) => Math.max(m, f(B[i])), -Infinity)
  const x0 = least((b) => b[0]), x1 = most((b) => b[2]), y0 = least((b) => b[1]), y1 = most((b) => b[3])
  if (x1 - x0 < FACING * (y1 - y0)) return null
  const few = 0.03 * ix.length, strips = []
  let n = 0, a = null
  for (const [x, d] of [...ix.map((i) => [B[i][0], 1]), ...ix.map((i) => [B[i][2], -1])].sort((p, q) => p[0] - q[0] || p[1] - q[1])) {
    n += d
    if (n <= few && a === null) a = x
    else if (n > few && a !== null) { strips.push([a, x]); a = null }
  }
  let best = null
  for (const s of strips) if (s[0] > x0 && s[1] - s[0] >= FOLD_GAP * mh && (!best || s[1] - s[0] > best[1] - best[0])) best = s
  if (!best) return null
  const fold = (best[0] + best[1]) / 2, at = (fold - x0) / (x1 - x0)
  if (!(at >= 0.35 && at <= 0.65)) return null
  const side = [ix.filter((i) => (B[i][0] + B[i][2]) / 2 > fold), ix.filter((i) => (B[i][0] + B[i][2]) / 2 <= fold)]
  if (!side[0].length || !side[1].length) return null
  const single = side.every((s) => rowWidths(s, B, mh, null, true).length >= 0.7 * s.length)
  // do the rows of one side go on into the other (a form, a table, couplets)? Of two pages one is often shorter
  const unpaired = best[1] - best[0] >= UNPAIRED_GAP * mh && levelPairs(side[0], side[1], B, mh).length < UNPAIRED * Math.max(side[0].length, side[1].length)
  if (single && !unpaired && couplets(side[0], side[1], B, mh, T)) return null
  for (const s of side) {
    const w = Math.max(...s.map((i) => B[i][2])) - Math.min(...s.map((i) => B[i][0])), rows = rowWidths(s, B, mh, T, !single)
    if (rows.length >= 8 && w >= 8 * mh && rows[rows.length >> 1] >= FILLS * w) return fold
  }
  return unpaired ? fold : null
}

const FOLD_BANDS = 32, FOLD_ROWS = 24, FOLD_FLANK = 0.03, FOLD_LEAN = 0.004, FOLD_DEPTH = 0.05, FOLD_LONG = 0.5, FOLD_PAST = 1.0
export function paperProfile(g, x0, x1) {
  // reader.paper_profile: the paper's brightness along x in FOLD_BANDS strips down the grey picture, columns x0-x1: a
  // column's value in a strip is the third quartile of at most FOLD_ROWS of its pixels, so the text's ink drops out
  const n = x1 - x0, P = []
  for (let k = 0; k < FOLD_BANDS; k++) {
    const a = Math.floor(g.h * k / FOLD_BANDS), b = Math.floor(g.h * (k + 1) / FOLD_BANDS), step = Math.max(1, Math.ceil((b - a) / FOLD_ROWS))
    const rows = []
    for (let y = a; y < b; y += step) rows.push(y)
    const row = new Float64Array(n), col = new Uint8Array(rows.length), q = Math.floor(3 * (rows.length - 1) / 4)
    for (let x = 0; x < n; x++) {
      for (let r = 0; r < rows.length; r++) col[r] = g.data[rows[r] * g.w + x0 + x]
      col.sort()
      row[x] = col[q]
    }
    P.push(row)
  }
  return P
}

export function foldShades(g) {
  // reader.fold_shades: [x, top, bottom] of each dark line or shade that runs down the middle part of the grey picture
  // as the fold of an open book does; shadedFold asks that it runs on past the text
  const H = g.h, W = g.w
  if (W < 300 || H < 2 * FOLD_BANDS) return []
  const r = Math.max(6, pyRound(FOLD_FLANK * W)), lean = Math.max(1, pyRound(FOLD_LEAN * W))
  const a = Math.floor(0.3 * W), b = Math.floor(0.7 * W) + 1, n = b - a, off = a - 2 * r
  const P = paperProfile(g, off, b + 2 * r), K = P.length
  const raw = [], dip = P.map((p) => {
    const S = new Float64Array(p.length + 1)
    for (let i = 0; i < p.length; i++) S[i + 1] = S[i] + p[i] + 1
    const d = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      const x = i + 2 * r
      d[i] = 1 - (p[x] + 1) / (Math.min(S[x - r + 1] - S[x - 2 * r + 1], S[x + 2 * r] - S[x + r]) / r)
    }
    raw.push(d)
    const o = new Float64Array(n)                 // the fold may lean a little
    for (let i = 0; i < n; i++) {
      let v = d[i]
      for (let j = Math.max(0, i - lean); j <= Math.min(n - 1, i + lean); j++) if (d[j] > v) v = d[j]
      o[i] = v
    }
    return o
  })
  // the longest run of strips, one missing strip allowed inside it
  const best = new Int32Array(n), top = new Int32Array(n)
  for (let x = 0; x < n; x++) {
    let run = 0, start = 0, gap = 0
    for (let k = 0; k < K; k++) {
      const d = dip[k][x] >= FOLD_DEPTH, ok = d || (gap === 0 && run > 0)
      gap = d ? 0 : gap + 1
      if (ok && run === 0) start = k
      run = ok ? run + 1 : 0
      if (d && run > best[x]) { best[x] = run; top[x] = start }
    }
  }
  const out = []
  for (let k = 0; k < n; k++) {
    if (best[k] < FOLD_LONG * FOLD_BANDS) continue
    let e = k
    while (e + 1 < n && best[e + 1] >= FOLD_LONG * FOLD_BANDS) e++
    let m = k, depth = -Infinity         // one place for the stretch of columns: the longest run, of those the darkest column
    for (let c = k; c <= e; c++) {
      let sum = 0
      for (let j = top[c]; j < top[c] + best[c]; j++) sum += raw[j][c]
      if (best[c] > best[m] || (best[c] === best[m] && sum > depth)) { m = c; depth = sum }
    }
    out.push([a + m, H * top[m] / FOLD_BANDS, H * (top[m] + best[m]) / FOLD_BANDS])
    k = e
  }
  return out
}

export function shadedFold(ix, B, mh, shades) {
  // reader.shaded_fold: where the fold lies by the picture, or null: a shade near the middle of the text, crossed by
  // next to no line, lines on both sides, running on at least FOLD_PAST line heights past the text above and below
  if (ix.length < 2) return null
  const least = (f) => ix.reduce((m, i) => Math.min(m, f(B[i])), Infinity), most = (f) => ix.reduce((m, i) => Math.max(m, f(B[i])), -Infinity)
  const x0 = least((b) => b[0]), x1 = most((b) => b[2]), y0 = least((b) => b[1]), y1 = most((b) => b[3])
  const near = shades.map((s, i) => [Math.abs(s[0] - (x0 + x1) / 2), i]).sort((p, q) => p[0] - q[0] || p[1] - q[1])
  for (const [, k] of near) {
    const [x, top, bottom] = shades[k], at = (x - x0) / Math.max(x1 - x0, 1.0)
    if (!(at >= 0.35 && at <= 0.65) || top > y0 - FOLD_PAST * mh || bottom < y1 + FOLD_PAST * mh) continue
    if (ix.filter((i) => B[i][0] + 0.5 * mh < x && x < B[i][2] - 0.5 * mh).length > 0.03 * ix.length) continue
    const right = ix.filter((i) => (B[i][0] + B[i][2]) / 2 > x).length
    if (right && right < ix.length) return x
  }
  return null
}

function rowWidths(ix, B, mh, T, whole) {
  const rows = []
  let cur = []
  for (const i of stableSort(ix, (i) => B[i][1] + B[i][3])) {
    if (cur.length && B[i][1] + B[i][3] - B[cur[0]][1] - B[cur[0]][3] > mh) { rows.push(cur); cur = [] }
    cur.push(i)
  }
  const rs = [...rows, cur].filter((r) => r.length).map((r) => stableSort(r, (i) => -B[i][0]))
  const two = rs.filter((r) => r.length === 2)
  whole = whole || (two.length >= 3 && couplets(two.map((r) => r[0]), two.map((r) => r[1]), B, mh, T))
  return rs.flatMap((r) => { const w = r.map((i) => B[i][2] - B[i][0]); return whole && r.length === 2 ? [w[0] + w[1]] : w }).sort((a, b) => a - b)
}

// The white-band cut (reader._ycut, BANDS): on by default, as in reader.py (decided 2026-12-19); setBands(false) turns
// it off as khatkhan.reader.BANDS = False does.
// A part's columns must be running text: YCUT_LINES lines each at least, COLUMN_WIDTH line heights long at the median
let BANDS = true
export const setBands = (on) => { BANDS = !!on }
const YCUT = 1.5, YCUT_LINES = 6, HEAD_LINES = 12

const RULE_END = 0.25, RULE_ROW = 1.5, RULE_GONE = 4.0, RULE_ACROSS = 0.6

const SECTION = 0.35, SECTION_ROWS = 3
function whiteCuts(columns, B, mh) {
  // reader._white_cuts: y where a section of columns ends with no rule and little white: every column has
  // a taller white between two of its rows at the same height, and no column has one anywhere else
  const tall = []
  for (const m of columns) {
    const rows = []
    for (const i of stableSort(m, (i) => B[i][1] + B[i][3])) {
      const y = (B[i][1] + B[i][3]) / 2, last = rows[rows.length - 1]
      if (last && y - last[0] <= 0.5 * mh) last[2] = Math.max(last[2], B[i][3])
      else rows.push([y, B[i][1], B[i][3]])
    }
    if (rows.length < 2 * SECTION_ROWS) return []
    const step = rows.slice(1).map((b, k) => b[0] - rows[k][0]), usual = lowMid(step), t = []
    for (let k = 0; k + 1 < rows.length; k++) {
      if (!(step[k] >= usual + SECTION * mh)) continue
      // a taller white among a column's first or last rows (a heading, a signature) is no section's end
      if (!(SECTION_ROWS <= k + 1 && k + 1 <= rows.length - SECTION_ROWS)) return []
      t.push([rows[k][2], rows[k + 1][1]])
    }
    tall.push(t)
  }
  if (!tall.length || !tall[0].length) return []
  const out = []
  for (const [a, b] of tall[0]) {
    let lo = a, hi = b
    for (const t of tall.slice(1)) {
      const near = t.filter((w) => Math.min(w[1], hi) - Math.max(w[0], lo) > -0.25 * mh)
      if (near.length !== 1) return []
      lo = Math.max(lo, near[0][0]); hi = Math.min(hi, near[0][1])
    }
    out.push((lo + hi) / 2)
  }
  return tall.some((t) => t.length !== out.length) ? [] : out
}

function ruleCuts(ix, B, mh, gutters, rl) {
  // reader._rule_cuts: y where printed rules end a section of columns: a horizontal rule across a gutter, and the end
  // of a column rule at a white band taller than the usual one between the rows
  const yc = ix.map((i) => (B[i][1] + B[i][3]) / 2), lo = Math.min(...yc), hi = Math.max(...yc), out = []
  for (const r of rl.h) {
    const y = (r[2] + r[3]) / 2
    if (gutters.some(([gl, gr]) => r[0] < gl - mh && r[1] > gr + mh) && lo < y && y < hi) out.push(y)
  }
  const s = stableSort(ix, (i) => B[i][1]), bands = []
  let bottom = B[s[0]][3]
  for (const i of s.slice(1)) {
    if (B[i][1] > bottom) bands.push([bottom, B[i][1]])
    bottom = Math.max(bottom, B[i][3])
  }
  const mid = (r) => (r[2] + r[3]) / 2
  for (const [gl, gr] of gutters) {
    const own = rl.v.filter((r) => gl - 0.5 * mh <= mid(r) && mid(r) <= gr + 0.5 * mh)
    if (!own.length) continue
    // the usual white between two rows inside the columns right and left of this gutter, each up to the next gutter
    const lo = Math.max(-Infinity, ...gutters.filter((g) => g[1] <= gl).map((g) => g[1]))
    const hi = Math.min(Infinity, ...gutters.filter((g) => g[0] >= gr).map((g) => g[0]))
    const xc = (i) => (B[i][0] + B[i][2]) / 2, hs = []
    for (const side of [s.filter((i) => lo < xc(i) && xc(i) < gl), s.filter((i) => gr < xc(i) && xc(i) < hi)])
      for (let k = 0; k + 1 < side.length; k++) hs.push(Math.max(0.0, B[side[k + 1]][1] - B[side[k]][3]))
    if (hs.length < 3) continue
    const usual = lowMid(hs)
    for (const [a, b] of bands) {
      if (b - a < usual + RULE_END * mh) continue
      // the rule stops in this band, or at most a text row before it, and starts again in it or at most a row after:
      // a rule missing beside more rows is worn, not ended (reader._rule_cuts)
      if (own.some((r) => own.some((q) => q !== r && a - RULE_ROW * mh <= r[1] && r[1] <= b + 0.5 * mh &&
                                          a - 0.5 * mh <= q[0] && q[0] <= b + RULE_ROW * mh && q[0] > r[1]))) { out.push((a + b) / 2); continue }
      // or it stops here and the text goes on without it for long: RULE_GONE line heights and half of what the rule
      // had run so far (columns-0); four rows left bare under fourteen ruled ones are a worn rule
      const two = s.filter((i) => lo < xc(i) && xc(i) < hi)
      for (const r of own) {
        let on, ran
        if (a - RULE_ROW * mh <= r[1] && r[1] <= b + 0.5 * mh) {
          const below = two.filter((i) => B[i][1] >= b).map((i) => B[i][3])
          on = Math.min(...own.filter((q) => q[0] > r[1]).map((q) => q[0]), below.length ? Math.max(...below) : b)
          ran = own.filter((q) => q[1] <= r[1]).reduce((t, q) => t + q[1] - q[0], 0)
        } else if (a - 0.5 * mh <= r[0] && r[0] <= b + RULE_ROW * mh) {
          const above = two.filter((i) => B[i][3] <= a).map((i) => B[i][1])
          on = Math.max(...own.filter((q) => q[1] < r[0]).map((q) => q[1]), above.length ? Math.min(...above) : a)
          ran = own.filter((q) => q[0] >= r[0]).reduce((t, q) => t + q[1] - q[0], 0)
        } else continue
        if (Math.abs(on - (a + b) / 2) - (b - a) / 2 >= Math.max(RULE_GONE * mh, 0.5 * ran)) { out.push((a + b) / 2); break }
      }
    }
  }
  return out
}

function closeOrRows(ix, B, mh, rules, T, narrow, rl, close) {
  // reader._close_or_rows: rows; but the lines beside the gutters of `close` column by column, in their place among the rows
  if (close && close.length && narrow) {
    const x0 = Math.min(...ix.map((i) => B[i][0])), x1 = Math.max(...ix.map((i) => B[i][2]))
    const got = columnRegions(ix, B, mh, close.filter((g) => x0 < g.x && g.x < x1), (r, l) => couplets(r, l, B, mh, T), (c) => order(c, B, mh, 1, rules, T, narrow, 0, false, rl))
    if (got.length) {
      const own = new Set(got.flatMap((g) => g[1])), k = B.length
      B = [...B, ...got.map((g) => g[0])]
      return rowsOf([...ix.filter((i) => !own.has(i)), ...got.map((_, n) => k + n)], B, mh).flatMap((i) => (i >= k ? got[i - k][1] : [i]))
    }
  }
  return rowsOf(ix, B, mh)
}

function ycut(ix, B, mh, depth, rules, T, narrow, rl = null, head = false, close = null) {
  // rows, unless a white band across the page (YCUT line heights at least) parts it: then each part is ordered alone
  const s = stableSort(ix, (i) => B[i][1])
  let best = 0, at = null, bottom = B[s[0]][3]
  for (let k = 1; k < s.length; k++) {
    const g = B[s[k]][1] - bottom
    if (g > best) { best = g; at = k }
    bottom = Math.max(bottom, B[s[k]][3])
  }
  if (at === null || best < YCUT * mh) {
    // no white band, but a printed rule across most of the width: a masthead above it, the columns below
    if (rl && rl.h.length) {
      const x0 = Math.min(...ix.map((i) => B[i][0])), x1 = Math.max(...ix.map((i) => B[i][2])), yc = (i) => (B[i][1] + B[i][3]) / 2
      for (const r of stableSort(rl.h, (r) => r[2] + r[3])) {
        const y = (r[2] + r[3]) / 2, up = s.filter((i) => yc(i) < y), down = s.filter((i) => yc(i) >= y)
        if (up.length && down.length && Math.min(r[1], x1) - Math.max(r[0], x0) >= RULE_ACROSS * (x1 - x0))
          return [...order(up, B, mh, depth + 1, rules, T, narrow, 0, true, rl, false, close), ...order(down, B, mh, depth + 1, rules, T, narrow, 0, true, rl, false, close)]
      }
    }
    // nor a rule: a masthead's lines may still stand over the gutter of the columns right under it. The page is tried
    // without its top rows, one more at a time, until what is left shows columns. head: only where no gutter was seen
    // at all; lines taken for couplets, a form or a table stay rows
    if (head && narrow && depth === 0 && s.length >= 2 * YCUT_LINES + 1) {
      const yc = (i) => (B[i][1] + B[i][3]) / 2, t = stableSort(s, yc)
      for (let k = 1; k < t.length - 2 * YCUT_LINES + 1; k++) {
        if (yc(t[k]) - yc(t[k - 1]) <= 0.5 * mh) continue           // inside a row
        if (k > HEAD_LINES) break
        const o = order(t.slice(k), B, mh, depth + 1, rules, T, narrow, 0, true, rl, true)
        if (o !== null) return [...rowsOf(t.slice(0, k), B, mh), ...o]
      }
    }
    return closeOrRows(ix, B, mh, rules, T, narrow, rl, close)
  }
  return [...order(s.slice(0, at), B, mh, depth + 1, rules, T, narrow, 0, true, rl, false, close), ...order(s.slice(at), B, mh, depth + 1, rules, T, narrow, 0, true, rl, false, close)]
}

function order(ix, B, mh, depth, rules, T = null, narrow = false, lean = 0, part = false, rl = null, probe = false, close = null) {
  // lean: boxes were moved sideways by that much per pixel of height, to stand a leaning gutter upright; then null is
  // the answer when the page shows no columns. part: a part of the page below or above a white band (BANDS).
  // probe: null too when these lines show no columns as they stand
  const rows = (head = false) => (lean || probe ? null : BANDS ? ycut(ix, B, mh, depth, rules, T, narrow, rl, head, close) : rowsOf(ix, B, mh))
  if (ix.length < 6 || depth > 3) return lean || probe ? null : rowsOf(ix, B, mh)
  const x0 = Math.min(...ix.map((i) => B[i][0])), x1 = Math.max(...ix.map((i) => B[i][2])), W = x1 - x0
  const short = ix.filter((i) => B[i][2] - B[i][0] < 0.6 * W)
  if (short.length < 6) return rows()
  const step = Math.max(1.0, mh / (narrow ? 10 : 5)), nb = Math.trunc(W / step) + 1
  const pad = narrow ? 0.25 * mh : 0.0          // the detector's margin around a line, which hides a narrow gutter
  const cnt = new Array(nb + 1).fill(0)
  for (const i of short) {
    const k0 = Math.trunc((B[i][0] + pad - x0) / step), k1 = Math.min(nb, Math.trunc((B[i][2] - pad - x0) / step) + 1)
    if (k1 > k0) { cnt[k0] += 1; cnt[k1] -= 1 }
  }
  for (let k = 1; k <= nb; k++) cnt[k] += cnt[k - 1]
  cnt.length = nb
  const low = 0.1 * Math.max(...cnt)
  let runs = [], gaps = [], a = null, k = 0
  while (k < nb) {
    if (cnt[k] > low) { if (a === null) a = k; k++; continue }
    let e = k
    while (e < nb && cnt[e] <= low) e++
    if (a !== null && e < nb && (e - k) * step >= (narrow ? 0.2 : 0.3) * mh) {
      const gl = x0 + k * step, gr = x0 + e * step
      runs.push([x0 + a * step, gl]); a = null
      gaps.push((e - k) * step >= 3 * mh || rules.some((x) => gl - 0.5 * mh <= x && x <= gr + 0.5 * mh))
    }
    k = e
  }
  if (a !== null) runs.push([x0 + a * step, x1])
  if (narrow && !lean && depth === 0 && runs.length < 2) {
    const mid = (Math.min(...B.map((b) => b[1])) + Math.max(...B.map((b) => b[3]))) / 2
    for (const v of LEANS) {
      const o = order(ix, B.map((b) => { const d = v * ((b[1] + b[3]) / 2 - mid); return [b[0] + d, b[1], b[2] + d, b[3]] }), mh, 0, rules, T, true, v)
      if (o !== null) return o
    }
  }
  // a printed rule in the middle splits the page even when no gap shows (Sur-e Esrafil's front pages)
  const mids = rules.filter((r) => x0 + 0.25 * W < r && r < x1 - 0.25 * W)
  const ruled = mids.length > 0 && !lean && !(narrow && runs.length === 2) && !(runs.length >= 3 || (runs.length === 2 && gaps.length && gaps[0]))
  if (ruled) { runs = [[x0, mids[0] - 0.25 * mh], [mids[0] + 0.25 * mh, x1]]; gaps = [true] }
  const cols = runs.length >= 3 ? runs : (gaps.length && (gaps[0] || narrow) ? runs : [])
  const unsure = narrow && cols.length === 2 && !gaps[0]          // two columns, or the halves of couplets
  if (cols.length < 2) return rows(runs.length < 2)
  const gutters = cols.slice(0, -1).map((c, k) => [c[1], cols[k + 1][0]])
  const span = ix.filter((i) => gutters.some(([gl, gr]) => B[i][0] < gl - 0.5 * mh && B[i][2] > gr + 0.5 * mh))
  const sset = new Set(span), member = cols.map(() => [])
  for (const i of ix) {
    if (sset.has(i)) continue
    const c = (B[i][0] + B[i][2]) / 2
    let best = 0, bv = Infinity
    cols.forEach(([ca, cb], k) => {
      const v = ca <= c && c <= cb ? 0 : Math.min(Math.abs(c - ca), Math.abs(c - cb))
      if (v < bv) { bv = v; best = k }
    })
    member[best].push(i)
  }
  const pieces = narrow && !unsure && cols.length === 2          // rows may come in pieces: an exam's answers, couplets
  const apart = pieces && !level(member[1], member[0], B, mh)    // a table's rows run level through both columns
  for (let k = 0; k < cols.length; k++) {
    const w = cols[k][1] - cols[k][0]
    const ws = pieces ? rowWidths(member[k], B, mh, T, apart) : member[k].map((i) => B[i][2] - B[i][0]).sort((p, q) => p - q)
    if (w < 0.2 * W || ws.length < 3 || ws[ws.length >> 1] < (ruled ? 0.4 : 0.6) * w) return rows()
    if (part && (ws.length < YCUT_LINES || ws[ws.length >> 1] < COLUMN_WIDTH * mh)) return rows()
    if (unsure && (ws.length < 4 || w < COLUMN_WIDTH * mh || ws[ws.length >> 1] < 0.75 * w)) return rows()
  }
  const fills = (k) => member[k].length > 0 && median(member[k].map((i) => B[i][2] - B[i][0])) >= 0.6 * (cols[k][1] - cols[k][0])
  // and in a part, whatever the gap (a screen page of the Shahnameh, PersianML image_069, under a picture and a title)
  if (unsure || (narrow && T && T.length && cols.length === 2 && fills(0) && fills(1)))
    if (couplets(member[1], member[0], B, mh, T)) return rows()
  if (span.length > 0.5 * ix.length) return rows()
  const yc = (i) => (B[i][1] + B[i][3]) / 2
  const groups = []
  let cur = []
  for (const i of stableSort(span, yc)) {
    if (cur.length && yc(i) - yc(cur[cur.length - 1]) > 0.5 * mh) { groups.push(cur); cur = [] }
    cur.push(i)
  }
  if (cur.length) groups.push(cur)
  // a white band across the whole width (YCUT line heights, as ycut) ends the columns above it, as a crossing row
  // does: two sections of two columns one under the other were read down the right column through both
  const cuts = []
  if (BANDS) {
    const s = stableSort(ix, (i) => B[i][1])
    let bottom = B[s[0]][3]
    for (const i of s.slice(1)) {
      if (B[i][1] - bottom >= YCUT * mh) cuts.push((bottom + B[i][1]) / 2)
      bottom = Math.max(bottom, B[i][3])
    }
  }
  if (rl) cuts.push(...ruleCuts(ix, B, mh, gutters, rl))
  let stops = stableSort([...groups.map((g) => [Math.min(...g.map(yc)), g]), ...cuts.map((y) => [y, null])], (e) => e[0])
  if (narrow && !(rl && rl.v.some((r) => gutters.some(([gl, gr]) => gl - 0.5 * mh <= (r[2] + r[3]) / 2 && (r[2] + r[3]) / 2 <= gr + 0.5 * mh)))) {
    // between two such stops the columns may still be two sections, one close under the other (whiteCuts). Not beside
    // a printed column rule: there the rule says where a section ends (ruleCuts)
    const more = []
    let lo = -Infinity
    for (const [at, g] of [...stops, [Infinity, null]]) {
      const hi = g ? at - 0.5 * mh : at
      more.push(...whiteCuts(member.map((m) => m.filter((i) => lo <= yc(i) && yc(i) < hi)), B, mh))
      lo = g ? Math.max(...g.map(yc)) + 0.5 * mh : hi
    }
    stops = stableSort([...stops, ...more.map((y) => [y, null])], (e) => e[0])
  }
  const out = [], used = new Set(), byRight = stableSort([...cols.keys()], (k) => -cols[k][1])
  let lo = -Infinity
  for (const [at, g] of [...stops, [Infinity, null]]) {
    const hi = g ? at - 0.5 * mh : at
    for (const k of byRight) {
      const band = member[k].filter((i) => lo <= yc(i) && yc(i) < hi && !used.has(i))
      band.forEach((i) => used.add(i))
      out.push(...order(band, B, mh, depth + 1, rules, T, narrow, 0, false, rl, false, close))
    }
    if (g) {
      const top = Math.max(...g.map(yc)) + 0.5 * mh
      const row = [...g]
      for (const m of member) for (const i of m) if (hi <= yc(i) && yc(i) < top && !used.has(i)) row.push(i)
      row.forEach((i) => used.add(i))
      out.push(...stableSort(row, (i) => -(B[i][0] + B[i][2])))
      lo = top
    } else lo = hi
  }
  return out
}

// ------------------------------------------------------------------------------------------------------------
// Tables without a model (khatkhan/tables.py): ruled ones from their printed lines, unruled ones from the gaps between
// the line boxes. Column 0 is the rightmost. A table is { box, nRows, nCols, cells, ruled, quad }, a cell
// { row, col, rowSpan, colSpan, box, quad }. Where OpenCV is called there, this does the same in plain JavaScript.

const LABEL = /(^|\D)\s*:(\s|$)|:\s*$/u           // a colon after a label, not the one in 10:30

const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length
const ptp = (v) => Math.max(...v) - Math.min(...v)
const clip = (v, a, b) => Math.min(Math.max(v, a), b)
const npRound = pyRound
function percentile(v, p) {                // numpy's default, linear between the two nearest
  const s = [...v].sort((a, b) => a - b), r = (s.length - 1) * p / 100, i = Math.floor(r)
  return i + 1 < s.length ? s[i] + (r - i) * (s[i + 1] - s[i]) : s[i]
}
const searchsorted = (a, x) => { let i = 0; while (i < a.length && a[i] < x) i++; return i }      // side='left'
function interp(x, xp, fp) {
  if (x <= xp[0]) return fp[0]
  if (x >= xp[xp.length - 1]) return fp[fp.length - 1]
  let i = 1
  while (xp[i] < x) i++
  return fp[i - 1] + (x - xp[i - 1]) * (fp[i] - fp[i - 1]) / (xp[i] - xp[i - 1])
}
export function solve(A, b) {                     // small dense system, partial pivoting
  const n = b.length, m = A.map((r, i) => [...r, b[i]])
  for (let i = 0; i < n; i++) {
    let p = i
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r][i]) > Math.abs(m[p][i])) p = r
    ;[m[i], m[p]] = [m[p], m[i]]
    if (m[i][i] === 0) continue
    for (let r = 0; r < n; r++) { if (r === i) continue; const f = m[r][i] / m[i][i]; for (let k = i; k <= n; k++) m[r][k] -= f * m[i][k] }
  }
  return m.map((r, i) => (r[i] === 0 ? 0 : r[n] / r[i]))
}
function weightedFit(x, y, w, deg) {       // np.polyfit(x, y, deg, w=w): highest power first
  const A = Array.from({ length: deg + 1 }, () => new Array(deg + 1).fill(0)), b = new Array(deg + 1).fill(0)
  for (let i = 0; i < x.length; i++) {
    const row = []
    for (let p = deg; p >= 0; p--) row.push(x[i] ** p)
    const ww = w[i] * w[i]
    for (let r = 0; r <= deg; r++) { b[r] += ww * row[r] * y[i]; for (let c = 0; c <= deg; c++) A[r][c] += ww * row[r] * row[c] }
  }
  return solve(A, b)
}
const polyval = (c, x) => c.reduce((s, v) => s * x + v, 0)
const average = (v, w) => { let s = 0, t = 0; for (let i = 0; i < v.length; i++) { s += v[i] * w[i]; t += w[i] } return s / t }

export function perspective(src, dst) {           // cv2.getPerspectiveTransform as a 3 x 3 matrix, row by row
  const h = homography(src, dst)
  return [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], h[8]]]
}
export function inv3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, D = a * A + b * B + c * C
  return [[A / D, -(b * i - c * h) / D, (b * f - c * e) / D], [B / D, (a * i - c * g) / D, -(a * f - c * d) / D], [C / D, -(a * h - b * g) / D, (a * e - b * d) / D]]
}
const warpPts = (M, pts) => pts.map(([x, y]) => { const z = M[2][0] * x + M[2][1] * y + M[2][2]; return [(M[0][0] * x + M[0][1] * y + M[0][2]) / z, (M[1][0] * x + M[1][1] * y + M[1][2]) / z] })

function warpGrey(g, M, W, H, nearest = false, replicate = true) {
  // cv2.warpPerspective / warpAffine of a grey image or mask by M (source -> destination), bilinear unless nearest
  const inv = inv3(M), out = new Uint8Array(W * H), { w, h, data } = g
  const affine = inv[2][0] === 0 && inv[2][1] === 0
  const i00 = inv[0][0], i01 = inv[0][1], i02 = inv[0][2], i10 = inv[1][0], i11 = inv[1][1], i12 = inv[1][2], i20 = inv[2][0], i21 = inv[2][1], i22 = inv[2][2]
  const px = (xx, yy) => (replicate ? data[clip(yy, 0, h - 1) * w + clip(xx, 0, w - 1)] : (xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : data[yy * w + xx]))
  for (let y = 0, q = 0; y < H; y++) for (let x = 0; x < W; x++, q++) {
    const z = affine ? i22 : i20 * x + i21 * y + i22
    const sx = (i00 * x + i01 * y + i02) / z, sy = (i10 * x + i11 * y + i12) / z
    if (nearest) {
      const ix = Math.floor(sx + 0.5), iy = Math.floor(sy + 0.5)
      if (ix >= 0 && iy >= 0 && ix < w && iy < h) out[q] = data[iy * w + ix]
      else if (replicate) out[q] = data[clip(iy, 0, h - 1) * w + clip(ix, 0, w - 1)]
      continue
    }
    const ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy
    let p00, p01, p10, p11
    if (ix >= 0 && iy >= 0 && ix + 1 < w && iy + 1 < h) {
      const o = iy * w + ix
      p00 = data[o]; p01 = data[o + 1]; p10 = data[o + w]; p11 = data[o + w + 1]
    } else { p00 = px(ix, iy); p01 = px(ix + 1, iy); p10 = px(ix, iy + 1); p11 = px(ix + 1, iy + 1) }
    out[q] = Math.round((p00 * (1 - fx) + p01 * fx) * (1 - fy) + (p10 * (1 - fx) + p11 * fx) * fy)
  }
  return { w: W, h: H, c: 1, data: out }        // c: grey() must not take it for a colour picture
}

function fillPoly(m, pts, v) {
  // cv2.fillConvexPoly with whole-pixel corners: every pixel the polygon covers, its edges included
  const ys = pts.map((p) => p[1]), y0 = Math.max(0, Math.min(...ys)), y1 = Math.min(m.h - 1, Math.max(...ys))
  for (let y = y0; y <= y1; y++) {
    let lo = Infinity, hi = -Infinity
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k], b = pts[(k + 1) % pts.length]
      if ((a[1] - y) * (b[1] - y) > 0) continue
      if (a[1] === b[1]) { lo = Math.min(lo, a[0], b[0]); hi = Math.max(hi, a[0], b[0]); continue }
      const x = a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1])
      lo = Math.min(lo, x); hi = Math.max(hi, x)
    }
    if (lo > hi) continue
    for (let x = Math.max(0, Math.round(lo)); x <= Math.min(m.w - 1, Math.round(hi)); x++) m.data[y * m.w + x] = v
  }
}

function insidePoly(q, p) {                // cv2.pointPolygonTest(q, p, False) >= 0: inside or on an edge
  let c = false
  for (let k = 0, j = q.length - 1; k < q.length; j = k++) {
    const a = q[k], b = q[j]
    const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
    if (Math.abs(cross) < 1e-9 && Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1])) return true
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c
  }
  return c
}
const qmean = (q) => [mean(q.map((p) => p[0])), mean(q.map((p) => p[1]))]
const subMask = (m, x0, y0, x1, y1) => {
  const w = x1 - x0, h = y1 - y0, out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) out.set(m.data.subarray((y + y0) * m.w + x0, (y + y0) * m.w + x1), y * w)
  return { w, h, data: out }
}
const orMask = (a, b) => { const n = a.data.length, x = a.data, y = b.data, d = new Uint8Array(n); for (let i = 0; i < n; i++) d[i] = x[i] | y[i]; return { w: a.w, h: a.h, data: d } }
const transposed = (m) => { const out = new Uint8Array(m.w * m.h); for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) out[x * m.h + y] = m.data[y * m.w + x]; return { w: m.h, h: m.w, data: out } }

function labelled(m) {
  // components with their pixels: [{ x0, y0, x1, y1, area, cx, cy, px: [index] }], raster order of first pixel
  const out = []
  components(m.data, m.w, m.h, (c) => { out.push(c); return false }, true)
  return out
}

export function findTables(img, lines, grey0 = null) {
  // grey0: the page in grey, when the caller has it already
  const quads = lines.map((l) => (Array.isArray(l) ? l : l.quad || [[l.box[0], l.box[1]], [l.box[2], l.box[1]], [l.box[2], l.box[3]], [l.box[0], l.box[3]]]))
  if (quads.length < 4) return []
  const texts = lines.map((l) => (Array.isArray(l) ? '' : l.text || ''))
  const top = quads.map((q) => [q[1][0] - q[0][0], q[1][1] - q[0][1]]), side = quads.map((q) => [q[3][0] - q[0][0], q[3][1] - q[0][1]])
  const w = top.map((t) => Math.hypot(...t)), h = side.map((s) => Math.hypot(...s))
  const mh = Math.max(6.0, median(w.map((v, i) => Math.min(v, h[i]))))
  const long = [...w.keys()].filter((i) => w[i] > 3 * h[i])
  const ang = long.length >= 3 ? median(long.map((i) => Math.atan2(top[i][1], top[i][0]))) : 0.0
  if (Math.abs(ang) > 0.35) return []       // a page lying on its side is turned before it is read, not here
  const g = grey0 || grey(img), W = g.w, H = g.h
  const c = Math.cos(ang), s = Math.sin(ang)
  let R = [[c, s, 0], [-s, c, 0], [0, 0, 1]], flat = g
  const b = bounds(warpPts(R, [[0, 0], [W, 0], [W, H], [0, H]]))
  R[0][2] = -b[0]; R[1][2] = -b[1]
  if (Math.abs(ang) < 0.004) R = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  else flat = warpGrey(g, R, Math.trunc(b[2] - b[0]) + 1, Math.trunc(b[3] - b[1]) + 1)
  const [hm, vm] = strokes(flat, mh, 2.2, 1.2)
  const FQ = quads.map((q) => warpPts(R, q))
  for (const q of FQ) {       // a line's long letters make strokes too: they would tie a table to the text round it
    const e = [(q[3][0] - q[0][0] + q[2][0] - q[1][0]) / 2, (q[3][1] - q[0][1] + q[2][1] - q[1][1]) / 2]
    if (Math.abs(e[1]) < 1.8 * mh) {
      const p = [[q[0], 0.15], [q[1], 0.15], [q[2], -0.15], [q[3], -0.15]].map(([v, k]) => [npRound(v[0] + k * e[0]), npRound(v[1] + k * e[1])])
      fillPoly(hm, p, 0)
    }
  }
  let out = ruledTables(flat, hm, vm, FQ, mh)
  const rest = [...FQ.keys()].filter((i) => !out.some((t) => insidePoly(t.quad, qmean(FQ[i]))))
  const ban = { w: flat.w, h: flat.h, data: new Uint8Array(flat.w * flat.h) }
  for (const p of FQ) fillPoly(ban, p.map((v) => v.map(npRound)), 1)
  for (const t of out) fillPoly(ban, t.quad.map((v) => v.map(npRound)), 1)
  out = [...out, ...unruled(flat, ban, rest.map((i) => FQ[i]), rest.map((i) => texts[i]), hm, mh)]
  const back = inv3(R)
  for (const t of out) for (const x of [t, ...t.cells]) {
    x.quad = warpPts(back, x.quad).map(([px, py]) => [clip(px, 0, W - 1), clip(py, 0, H - 1)]); x.box = bounds(x.quad)
  }
  return stableSort(out, (t) => t.box[1])
}

function strokes(g, mh, across, down) {
  // masks of the straight horizontal and vertical strokes at least `across` and `down` line heights long
  const ink = adaptiveInk(g, 2 * Math.trunc(0.5 * mh) + 5, 9), out = []
  for (const [n0, flat] of [[across, true], [down, false]]) {
    const n = Math.max(8, Math.trunc(n0 * mh)), gap = Math.max(3, Math.trunc((flat ? 0.35 : 0.2) * mh))
    const m = flat ? dilate(ink, 1, 3) : dilate(ink, 3, 1)
    out.push(flat ? opening(closing(m, gap, 1), n, 1) : opening(closing(m, 1, gap), 1, n))
  }
  return out
}

function piecesOf(m, flat, mh) {
  // (start, end, place at the start, place at the end, mean place) of each thin stroke along its own direction
  const out = []
  for (const c of labelled(m)) {
    const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1
    const [u0, lu] = flat ? [c.x0, w] : [c.y0, h]
    if (c.area > lu * (0.35 * mh + 2)) continue          // a bar or a picture, not a rule
    const e = Math.max(1, Math.min(lu, Math.trunc(0.3 * mh)))
    const a = [], z = []
    for (const p of c.px) {
      const x = p % m.w, y = (p - x) / m.w, u = (flat ? x : y) - u0, v = flat ? y : x
      if (u < e) a.push(v)
      if (u >= lu - e) z.push(v)
    }
    out.push([u0, u0 + lu, mean(a), mean(z), flat ? c.cy : c.cx])
  }
  return out
}

function ruledTables(g, hm, vm, quads, mh) {
  const H = g.h, W = g.w, k = Math.max(3, Math.trunc(0.7 * mh)) | 1
  const all = dilate(orMask(hm, vm), k, k), found = []
  for (const c of components(all.data, all.w, all.h)) {
    const x = c.x0, y = c.y0, w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1
    if (w - k < 4 * mh || h - k < 2.2 * mh) continue
    const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(W, x + w), y1 = Math.min(H, y + h)
    const hp = piecesOf(subMask(hm, x0, y0, x1, y1), true, mh), vp = piecesOf(subMask(vm, x0, y0, x1, y1), false, mh)
    if (hp.length < 2 || vp.length < 2) continue
    const t = grid(g, quads, [x0, y0, x1, y1], hp, vp, mh)
    if (t) found.push(t)
  }
  // a drawing inside another: the one with more cells
  const keep = []
  for (const t of stableSort(found, (t) => -t.cells.length))
    if (!keep.some((o) => insidePoly(o.quad, qmean(t.quad)) || insidePoly(t.quad, qmean(o.quad)))) keep.push(t)
  return keep
}

function leanOf(p, mid, size) {
  let a = p.map(([u0, u1, e0, e1, v]) => [v, (e1 - e0) / Math.max(1, u1 - u0), (u1 - u0) ** 2]).filter((r) => Math.abs(r[1]) < 0.2)
  if (!a.length) return () => 0.0
  const rep = []
  for (const r of a) for (let k = 0; k < Math.max(1, Math.trunc(Math.sqrt(r[2]) / 10)); k++) rep.push(r[1])
  const med = median(rep)
  a = a.filter((r) => Math.abs(r[1] - med) < 0.06)
  if (!a.length) return () => med
  const w = a.map((r) => Math.sqrt(r[2])), d = a.map((r) => (r[0] - mid) / size)
  if (a.length < 4 || ptp(d) < 0.3) { const m = average(a.map((r) => r[1]), a.map((r) => r[2])); return () => m }
  const [k, m] = weightedFit(d, a.map((r) => r[1]), w, 1)
  return (v) => m + k * (v - mid) / size
}

function gather(p, tol) {
  const out = []
  for (const s of stableSort(p, (s) => s[4])) {
    if (out.length) {
      const g = out[out.length - 1], L = g.map((q) => q[1] - q[0])
      if (s[4] - g.reduce((t, q, i) => t + q[4] * L[i], 0) / L.reduce((t, l) => t + l, 0) <= tol) { g.push(s); continue }
    }
    out.push([s])
  }
  return out
}

function course(strokesOf, n, mh) {
  const u = strokesOf.flatMap((s) => [s[0], (s[0] + s[1]) / 2, s[1]]), v = strokesOf.flatMap((s) => [s[2], s[4], s[3]])
  const w = strokesOf.flatMap((s) => { const r = Math.sqrt(s[1] - s[0]); return [r, r, r] })
  if (ptp(u) > 0.6 * n) {
    const p = weightedFit(u.map((x) => x / n), v, w, 2), c = Array.from({ length: n }, (_, t) => polyval(p, t / n))
    if (ptp(c) < 0.8 * mh) return c
  }
  return new Array(n).fill(average(v, w))
}

function seen(m, crs, tol) {               // tables._seen: m is read as m[row][column], rows across the line
  const n = crs.length, hit = new Array(n).fill(false)
  for (let t = 0; t < n; t++) {
    const at = npRound(crs[t])
    for (let d = -tol; d <= tol && !hit[t]; d++) hit[t] = m.data[clip(at + d, 0, m.h - 1) * m.w + t] > 0
  }
  return hit
}

function grid(g, quads, box, hp, vp, mh) {
  const [x0, y0, x1, y1] = box, w = x1 - x0, h = y1 - y0
  const sh = leanOf(hp, h / 2, h), sv = leanOf(vp, w / 2, w)
  const src = []
  for (const cy of [0.0, h]) for (const cx of [0.0, w]) {
    let x = cx, y = cy
    for (let k = 0; k < 4; k++) { y = cy + sh(cy) * (x - w / 2); x = cx + sv(cx) * (y - h / 2) }
    src.push([x + x0, y + y0])
  }
  const m = Math.trunc(0.6 * mh), fw = w + 2 * m, fh = h + 2 * m
  const M = perspective([src[0], src[1], src[3], src[2]], [[m, m], [m + w, m], [m + w, m + h], [m, m + h]])
  const f = warpGrey(g, M, fw, fh)
  let [hm, vm] = strokes(f, mh, 1.5, 0.9)
  const q = quads.map((p) => bounds(warpPts(M, p))).filter((b) => (b[0] + b[2]) / 2 > 0 && (b[0] + b[2]) / 2 < fw && (b[1] + b[3]) / 2 > 0 && (b[1] + b[3]) / 2 < fh)
  // no row rule runs through the middle of a text line: what does is the line's own long letters
  for (const [X0, Y0, X1, Y1] of q) {
    if (Y1 - Y0 < 1.8 * mh) {
      const t = 0.15 * (Y1 - Y0)
      for (let y = Math.trunc(Math.max(0, Y0 + t)); y < Math.min(fh, Math.trunc(Math.max(0, Y1 - t))); y++)
        for (let x = Math.trunc(Math.max(0, X0 - 0.3 * mh)); x < Math.min(fw, Math.trunc(X1 + 0.3 * mh)); x++) hm.data[y * fw + x] = 0
    }
  }
  const letter = (a, b, x) => q.some(([X0, Y0, X1, Y1]) => Y0 - 0.2 * mh <= a && b <= Y1 + 0.2 * mh && X0 + 0.1 * mh < x && x < X1 - 0.1 * mh)
  hp = piecesOf(hm, true, mh).filter((s) => s[1] - s[0] >= 1.4 * mh)
  vp = piecesOf(vm, false, mh).filter((s) => !letter(s[0], s[1], s[4]))
  if (!hp.length || !vp.length) return null
  const total = (L) => L.reduce((t, s) => t + s[1] - s[0], 0)
  const rows = gather(hp, 0.4 * mh).filter((L) => total(L) >= 2.5 * mh), cols = gather(vp, 0.4 * mh).filter((L) => total(L) >= 1.3 * mh)
  if (!rows.length || !cols.length) return null
  let ys = rows.map((L) => course(L, fw, mh)), xs = cols.map((L) => course(L, fh, mh))
  const ends = (L) => {
    const a = L.map((S) => Math.min(...S.map((s) => s[0]))).sort((p, r) => p - r), b = L.map((S) => Math.max(...S.map((s) => s[1]))).sort((p, r) => p - r)
    return L.length > 2 ? [a[1], b[b.length - 2]] : [a[0], b[b.length - 1]]
  }
  const [T, B] = ends(cols), [L_, R_] = ends(rows)
  ys = [...(mean(ys[0]) - T > 0.8 * mh ? [new Array(fw).fill(T)] : []), ...ys, ...(B - mean(ys[ys.length - 1]) > 0.8 * mh ? [new Array(fw).fill(B)] : [])]
  xs = [...(mean(xs[0]) - L_ > 0.8 * mh ? [new Array(fh).fill(L_)] : []), ...xs, ...(R_ - mean(xs[xs.length - 1]) > 0.8 * mh ? [new Array(fh).fill(R_)] : [])]
  const tol = Math.max(2, Math.trunc(0.15 * mh)), vmT = transposed(vm)
  let ch, cv, yc, xc
  for (let it = 0; it < 12; it++) {
    if (ys.length < 3 || xs.length < 3) return null
    const hitH = ys.map((c) => seen(hm, c, tol)), hitV = xs.map((c) => seen(vmT, c, tol))
    yc = ys.map((c) => Math.trunc(mean(c))); xc = xs.map((c) => Math.trunc(mean(c)))
    const e = Math.max(1, Math.trunc(0.1 * mh))
    const share = (hit, a, b) => { const s = hit.slice(a + e, Math.max(b - e, a + e + 1)); return s.length ? s.filter(Boolean).length / s.length : NaN }
    ch = hitH.map((v) => xc.slice(0, -1).map((a, j) => share(v, a, xc[j + 1])))
    cv = hitV.map((v) => yc.slice(0, -1).map((a, i) => share(v, a, yc[i + 1])))
    const bare = (i, j) => !q.some(([X0, Y0, X1, Y1]) => Y0 + 0.1 * (Y1 - Y0) < yc[i] && yc[i] < Y1 - 0.1 * (Y1 - Y0) && Y1 - Y0 < 1.8 * mh &&
      Math.min(X1, xc[j + 1]) - Math.max(X0, xc[j]) > 0.5 * (X1 - X0))
    let kr = [...ys.keys()].filter((i) => i === 0 || i === ys.length - 1 || xc.slice(0, -1).some((_, j) => ch[i][j] >= 0.7 && bare(i, j)))
    const clear = (j, i) => !q.some(([X0, Y0, X1, Y1]) => X0 + 0.15 * mh < xc[j] && xc[j] < X1 - 0.15 * mh &&
      Math.min(Y1, yc[i + 1]) - Math.max(Y0, yc[i]) > 0.4 * Math.min(Y1 - Y0, yc[i + 1] - yc[i]))
    let kc = [...xs.keys()].filter((j) => j === 0 || j === xs.length - 1 || yc.slice(0, -1).some((_, i) => cv[j][i] >= 0.7 && clear(j, i)))
    if (kr.length === ys.length && kc.length === xs.length) {
      const inner = (M2) => M2.slice(1, -1)
      const lt = (v) => v < 0.45
      const openR = (i, e2) => !inner(cv).some((r) => r.at(i) >= 0.45) && ch.at(e2).filter(lt).length / ch.at(e2).length + [cv[0].at(i), cv.at(-1).at(i)].filter(lt).length > 0.5
      const openC = (j, e2) => !inner(ch).some((r) => r.at(j) >= 0.45) && cv.at(e2).filter(lt).length / cv.at(e2).length + [ch[0].at(j), ch.at(-1).at(j)].filter(lt).length > 0.5
      const hr = ys.slice(1).map((c, i) => mean(c) - mean(ys[i]))
      const tall = (i) => !inner(cv).some((r) => r.at(i) >= 0.45) && hr.length > 2 && hr.at(i) > 3 * median(hr) && hr.at(i) > 5 * mh
      // such a gap inside the grid: the paper's edge or a frame round two tables, each found on its own
      for (let i = 1; i < hr.length - 1; i++) if (tall(i)) return null
      if (openR(0, 0) || tall(0)) kr = kr.slice(1)
      else if (openR(-1, -1) || tall(-1)) kr = kr.slice(0, -1)
      else if (openC(0, 0)) kc = kc.slice(1)
      else if (openC(-1, -1)) kc = kc.slice(0, -1)
      else break
    }
    ys = kr.map((i) => ys[i]); xs = kc.map((j) => xs[j])
  }
  const nr = ys.length - 1, nc = xs.length - 1
  // most of the inner rules must be there
  const innerShares = [...ch.slice(1, -1).flat(), ...cv.slice(1, -1).flat()]
  if (innerShares.filter((v) => v >= 0.45).length / innerShares.length < 0.5) return null
  const col = (x) => clip(searchsorted(xc, x) - 1, 0, nc - 1), row = (y) => clip(searchsorted(yc, y) - 1, 0, nr - 1)
  const texts = new Map(), key = (r, c) => r * nc + c
  for (const b of q) { const k2 = key(row((b[1] + b[3]) / 2), col((b[0] + b[2]) / 2)); if (!texts.has(k2)) texts.set(k2, []); texts.get(k2).push(b) }
  // a table's lines stop at its rules; a fold or a shadow runs through the lines of a paragraph
  const over = q.filter((b) => { for (let j = 1; j < nc; j++) if (b[0] + 0.5 * mh < xc[j] && xc[j] < b[2] - 0.5 * mh && cv[j][row((b[1] + b[3]) / 2)] >= 0.45) return true; return false }).length
  if (over > 0.2 * q.length) return null
  const par = Array.from({ length: nr * nc }, (_, i) => i)
  const root = (i) => { while (par[i] !== i) i = par[i]; return i }
  const share45 = (v) => v.filter((x) => x >= 0.45).length / v.length
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    if (c + 1 < nc && cv[c + 1][r] < 0.45) {
      const a = texts.get(key(r, c)), b = texts.get(key(r, c + 1)), at = xs[c + 1][Math.min(fh - 1, (yc[r] + yc[r + 1]) >> 1)]
      const worn = share45(cv[c + 1]) >= 0.6 && a && b && ![...a, ...b].some((p) => p[0] + 0.3 * mh < at && at < p[2] - 0.3 * mh)
      if (!worn) par[root(r * nc + c + 1)] = root(r * nc + c)
    }
    if (r + 1 < nr && ch[r + 1][c] < 0.45) {
      const a = texts.get(key(r, c)), b = texts.get(key(r + 1, c))
      const worn = share45(ch[r + 1]) >= 0.6 && a && b && Math.min(...b.map((p) => p[1])) - Math.max(...a.map((p) => p[3])) > 0.4 * mh
      if (!worn) par[root((r + 1) * nc + c)] = root(r * nc + c)
    }
  }
  let bb
  for (;;) {                                // every merged cell is a rectangle: grow to the bounds until nothing overlaps
    bb = new Map()
    for (let i = 0; i < nr * nc; i++) {
      const r = Math.floor(i / nc), c = i % nc, k2 = root(i), z = bb.get(k2) || [r, c, r, c]
      bb.set(k2, [Math.min(z[0], r), Math.min(z[1], c), Math.max(z[2], r), Math.max(z[3], c)])
    }
    let change = false
    for (const [k2, [r0, c0, r1, c1]] of bb) for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++)
      if (root(r * nc + c) !== root(k2)) { par[root(r * nc + c)] = root(k2); change = true }
    if (!change) break
  }
  const Z = [...bb.values()]
  const usedR = [...new Set(Z.map((z) => z[0]))].sort((a, b) => a - b).concat([nr]), usedC = [...new Set(Z.map((z) => z[1]))].sort((a, b) => a - b).concat([nc])
  const NR = usedR.length - 1, NC = usedC.length - 1
  if (NR < 2 || NC < 2 || bb.size < 4 || Math.max(...Z.map((z) => (z[2] - z[0] + 1) * (z[3] - z[1] + 1))) > 0.5 * nr * nc) return null
  // frames round paragraphs, or a page's columns between rules, are no table
  const load = new Map()
  for (const [k2, bs] of texts) { const r = Math.floor(k2 / nc), c = k2 % nc, o = root(r * nc + c); if (!load.has(o)) load.set(o, []); load.get(o).push(...bs) }
  let paras = 0
  for (const [k2, bs] of load) {
    const z = bb.get(k2), width = xc[z[3] + 1] - xc[z[1]]
    paras += (bs.length >= 4 && width > 6 * mh && median(bs.map((b) => b[2] - b[0])) > 0.7 * width) || bs.length >= 8 ? 1 : 0
  }
  if (load.size < 3 || load.size < (bb.size < 8 ? 0.6 : 0.2) * bb.size || paras > 0.2 * load.size) return null
  const back = inv3(M)
  const corner = (r, c) => {
    let x = xc[c], y = yc[r]
    for (let k = 0; k < 2; k++) { y = ys[r][Math.trunc(clip(x, 0, fw - 1))]; x = xs[c][Math.trunc(clip(y, 0, fh - 1))] }
    return [x, y]
  }
  const quad = (r0, c0, r1, c1) => warpPts(back, [corner(r0, c0), corner(r0, c1), corner(r1, c1), corner(r1, c0)])
  let cells = []
  for (const [r0, c0, r1, c1] of Z) {
    const r = usedR.indexOf(r0), r2 = usedR.indexOf(r1 + 1), c = usedC.indexOf(c0), c2 = usedC.indexOf(c1 + 1)
    const p = quad(r0, c0, r1 + 1, c1 + 1)
    cells.push({ row: r, col: NC - c2, rowSpan: r2 - r, colSpan: c2 - c, box: bounds(p), quad: p })
  }
  cells = sortBy(cells, (c) => [c.row, c.col])
  const p = quad(0, 0, nr, nc), a = [0, 1, 2, 3].map((i) => dist(p[i], p[(i + 1) % 4]))
  if (Math.min(a[0], a[2]) < 0.65 * Math.max(a[0], a[2]) || Math.min(a[1], a[3]) < 0.65 * Math.max(a[1], a[3])) return null
  return { box: bounds(p), nRows: NR, nCols: NC, cells, ruled: true, quad: p }
}

// unruled tables

function unruled(g, ban, quads, texts, hm, mh) {
  if (quads.length < 6) return []
  const Q = quads, n = Q.length
  const w = Q.map((q) => q[1][0] - q[0][0])
  const xm = mean(Q.flatMap((q) => q.map((p) => p[0]))), ym = mean(Q.flatMap((q) => q.map((p) => p[1])))
  const sl = Q.map((q, i) => (q[1][1] - q[0][1] + q[2][1] - q[3][1]) / 2 / Math.max(w[i], 1))
  let ok = Q.map((_, i) => w[i] > 4 * mh && Math.abs(sl[i]) < 0.15)
  let k1 = 0.0, k0 = 0.0
  const cy = Q.map((q) => mean(q.map((p) => p[1]))), cx = Q.map((q) => mean(q.map((p) => p[0])))
  const okIx = () => [...ok.keys()].filter((i) => ok[i])
  if (okIx().length >= 5) {
    k0 = median(okIx().map((i) => sl[i])); ok = ok.map((v, i) => v && Math.abs(sl[i] - k0) < 0.05)
    const ix = okIx()
    if (ix.length >= 5 && ptp(ix.map((i) => cy[i])) > 8 * mh) [k1, k0] = weightedFit(ix.map((i) => cy[i] - ym), ix.map((i) => sl[i]), ix.map((i) => Math.sqrt(w[i])), 1)
  }
  const lean = (y) => k0 + k1 * (y - ym)
  const yc = cy.map((y, i) => y - lean(y) * (cx[i] - xm))
  const x0 = Q.map((q) => (q[0][0] + q[3][0]) / 2), x1 = Q.map((q) => (q[1][0] + q[2][0]) / 2)
  const hh = Q.map((q) => (q[3][1] - q[0][1] + q[2][1] - q[1][1]) / 2)
  const out = [], parts = new Map(), used = new Set()
  const split = (i) => { if (!parts.has(i)) parts.set(i, splitBox(g, Q[i], x0[i], x1[i], mh)); return parts.get(i) }
  const ctx = { split, yc, hh, texts, hm, mh, xm, ym, lean, g, ban }
  for (const lines of parallel(hm, mh)) {
    const at = (k, x) => interp(x, lines[k].slice(0, 2), lines[k].slice(2, 4))
    const L = Math.min(...lines.map((l) => l[0])), Rr = Math.max(...lines.map((l) => l[1])), bands = lines.slice(1).map(() => [])
    for (let i = 0; i < n; i++) {
      const k = lines.filter((_, j) => cy[i] > at(j, cx[i])).length
      if (L - 0.3 * mh < cx[i] && cx[i] < Rr + 0.3 * mh && k > 0 && k < lines.length) bands[k - 1].push(i)
    }
    if (!bands.every((b) => b.length)) continue
    const lvl = lines.map((_, k) => at(k, xm))
    const rows = [], edges = [lvl[0]]
    let byText = false
    bands.forEach((bd, k) => {
      const tr = rowsByY(bd, yc, mh), many = tr.filter((r) => r.length >= 2)
      if (many.length >= 2 && many.length >= 0.7 * tr.length) {          // only the heading is ruled off
        for (let j = 0; j + 1 < tr.length; j++) { rows.push(tr[j]); edges.push((mean(tr[j].map((i) => yc[i])) + mean(tr[j + 1].map((i) => yc[i]))) / 2) }
        rows.push(tr[tr.length - 1]); byText = true
      } else rows.push(bd)
      edges.push(lvl[k + 1])
    })
    // a paragraph between two rules is no cell
    if (!byText && bands.filter((bd) => rowsByY(bd, yc, mh).length >= 5).length > 0.2 * bands.length) continue
    const t = columnsOf(rows, [null, null], edges, ctx, !byText)
    if (t) { out.push(t); for (const bd of bands) for (const i of bd) used.add(i) }
  }
  const rows = rowsByY([...Q.keys()].filter((i) => !used.has(i)), yc, mh)
  if (!rows.length) return out
  const page = Math.max(...x1) - Math.min(...x0)
  const multi = rows.map((r) => r.length >= 2 && Math.max(...r.map((i) => x1[i] - x0[i])) < 0.6 * page)
  const at = rows.map((r) => mean(r.map((i) => yc[i])))
  const runs = []
  let cur = []
  for (let k = 0; k < rows.length; k++) {
    const far = cur.length && at[k] - at[cur[cur.length - 1]] > 4 * mh
    if (far || (!multi[k] && (!cur.length || Math.max(...rows[k].map((i) => x1[i] - x0[i])) > 0.4 * page))) { runs.push(cur); cur = [] }
    if (multi[k] || cur.length) cur = [...cur, k]
  }
  for (let run of [...runs, cur]) {
    while (run.length && !multi[run[run.length - 1]]) run = run.slice(0, -1)
    if (run.length < 3) continue
    const near = [[run[0] - 1, run[0]], [run[run.length - 1] + 1, run[run.length - 1]]].map(([k, e]) => (k >= 0 && k < rows.length && Math.abs(at[k] - at[e]) < 2.2 * mh ? rows[k] : null))
    const t = columnsOf(run.map((k) => rows[k]), near, null, ctx, false)
    if (t) out.push(t)
  }
  return out
}

function rowsByY(ids, yc, mh) {             // tables._rows
  const rows = []
  for (const i of stableSort(ids, (i) => yc[i])) {
    if (rows.length && yc[i] - mean(rows[rows.length - 1].map((j) => yc[j])) <= 0.5 * mh) rows[rows.length - 1].push(i)
    else rows.push([i])
  }
  return rows
}

function parallel(hm, mh) {
  // groups of three or more long rules of one length under each other: a table ruled only between its rows
  const p = stableSort(piecesOf(hm, true, mh).filter((s) => s[1] - s[0] >= 8 * mh), (s) => s[4]), out = []
  for (const s of p) {
    let placed = false
    for (const g of out) {
      const t = g[g.length - 1], e = mh + 0.02 * (s[1] - s[0])
      if (Math.abs(s[0] - t[0]) < e && Math.abs(s[1] - t[1]) < e && s[4] - t[4] < 25 * mh) {
        if (s[4] - t[4] > 0.6 * mh) g.push(s)
        placed = true; break
      }
    }
    if (!placed) out.push([s])
  }
  return out.filter((g) => g.length >= 3)
}

function strays(ctx, rows, lo, hi, up) {
  // a column of row numbers the line finder passed over: small ink in half the rows, at one place right of every box
  const { g, ban, yc, mh, xm, lean } = ctx, H = g.h, W = g.w, found = []
  const all = rows.flat()
  const y0 = Math.trunc(Math.max(0, Math.min(...all.map((i) => yc[i])))), y1 = Math.trunc(Math.max(...all.map((i) => yc[i]))) + 1
  const text = []
  for (let y = y0; y < Math.min(y1, H); y++) for (let x = Math.trunc(Math.max(0, lo)); x < Math.min(W, Math.trunc(hi)); x++) if (ban.data[y * W + x] > 0) text.push(g.data[y * W + x])
  const dark = text.length ? Math.max(20, 0.4 * (median(text) - percentile(text, 3))) : 20     // as dark as the table's text
  rows.forEach((r, k) => {
    const y = mean(r.map((i) => yc[i])), a = Math.trunc(Math.max(0, hi - mh)), b = Math.trunc(Math.min(W, hi + 3.5 * mh)), h = Math.trunc(0.5 * mh)
    const ym2 = y + lean(y) * ((a + b) / 2 - xm)
    const t = Math.trunc(Math.max(0, ym2 - h - Math.abs(lean(y)) * (b - a) / 2)), e = Math.trunc(Math.min(H, ym2 + h + Math.abs(lean(y)) * (b - a) / 2))
    if (e - t < 4 || b - a < 4) return
    const roi = { w: b - a, h: e - t, data: new Uint8Array((b - a) * (e - t)) }
    for (let yy = t; yy < e; yy++) roi.data.set(g.data.subarray(yy * W + a, yy * W + b), (yy - t) * (b - a))
    const ink = adaptiveInk(roi, 2 * Math.trunc(0.5 * mh) + 5, dark)
    for (let yy = t; yy < e; yy++) for (let x = a; x < b; x++) if (ban.data[yy * W + x]) ink.data[(yy - t) * (b - a) + x - a] = 0
    for (const c of components(ink.data, ink.w, ink.h)) {
      const cw = c.x1 - c.x0 + 1, chh = c.y1 - c.y0 + 1
      if (0.2 * mh <= chh && chh <= 1.1 * mh && cw <= 1.5 * mh && c.area >= 0.02 * mh * mh) {
        const ccx = a + c.x0 + cw / 2, ccy = t + c.y0 + chh / 2
        if (Math.abs(ccy - lean(y) * (ccx - xm) - y) < 0.4 * mh) found.push([up(ccx, y), k, up(a + c.x0, y), up(a + c.x0 + cw, y)])
      }
    }
  })
  const fs = sortBy(found, (f) => f), groups = []
  for (const f of fs) {
    if (groups.length && f[0] - groups[groups.length - 1].at(-1)[0] < 0.8 * mh) groups[groups.length - 1].push(f)
    else groups.push([f])
  }
  const out = rows.map(() => [])
  for (const c of groups) {
    const ks = new Set(c.map((f) => f[1]))
    if (ks.size >= Math.max(3, 0.5 * rows.length) && c.at(-1)[0] - c[0][0] < 2.5 * mh && mean(c.map((f) => (f[3] - f[2] > 0.22 * mh ? 1 : 0))) >= 0.5 &&
        c[0][0] > hi && c.length <= 1.7 * ks.size && found.filter((f) => f[0] > hi).length <= 1.6 * c.length)
      for (const k of ks) out[k].push([null, Math.min(...c.filter((f) => f[1] === k).map((f) => f[2])), Math.max(...c.filter((f) => f[1] === k).map((f) => f[3]))])
  }
  return out
}

function splitBox(g, q, x0, x1, mh) {       // tables._split: the box as its pieces of text between wide white gaps
  const w = Math.trunc(x1 - x0), h = Math.trunc(dist(q[3], q[0]))
  if (w < 3 * mh || h < 4) return [[x0, x1]]
  const c = warpGrey(g, perspective(q, [[0, 0], [w, 0], [w, h], [0, h]]), w, h, false, false)
  const r0 = Math.trunc(0.1 * h), r1 = Math.max(1, Math.trunc(0.9 * h)), vals = []
  for (let y = r0; y < r1; y++) for (let x = 0; x < w; x++) vals.push(c.data[y * w + x])
  const paper = median(vals), lim = paper - Math.max(12, 0.35 * (paper - percentile(vals, 2)))
  const on = new Array(w).fill(false)
  for (let y = r0; y < r1; y++) for (let x = 0; x < w; x++) if (c.data[y * w + x] < lim) on[x] = true
  const out = []
  let a = x0
  for (const [p, r] of runsOf(on.map((v) => !v))) {
    if (r - p >= 0.55 * mh && p > 0.3 * mh && r < w - 0.3 * mh) { out.push([a, x0 + p]); a = x0 + r }
  }
  return [...out, [a, x1]]
}

function corridors(cnt, allow, narrow) {
  return runsOf(cnt.map((v) => v <= allow)).filter(([p, q]) => q - p >= (narrow ? 2 : 3) && p > 0 && q < cnt.length - 1)
}

function columnsOf(rows, near, edges, ctx, sure = false) {
  const { split, yc, hh, texts, hm, mh, xm, lean } = ctx
  let ids = rows.flat()
  const mid = mean(ids.map((i) => yc[i])), step = mh / 5, n = rows.length, allow = n < 5 ? 0 : Math.max(1, Math.trunc(0.12 * n))
  const P = rows.map((r) => r.flatMap((i) => split(i).map(([a, b]) => [i, a, b])))
  const pa = P.flatMap((r, k) => r.map(([i, a, b]) => [a, b, yc[i] - mid, k]))
  const wide = Math.max(1.0, ptp(pa.flatMap((p) => [p[0], p[1]])))
  const tries = []
  for (let h = -8; h <= 8; h++) for (const f of [-8, -4, 0, 4, 8]) tries.push([Math.abs(h) + Math.abs(f), h / 100, f / 100])
  let best = null
  for (const [, shear, fan] of sortBy(tries, (t) => t)) {      // the lean of the columns, upright first; a photo's also fan out
    const A = pa.map((p) => p[0] - (shear + fan * (p[0] - xm) / wide) * p[2]), Bv = pa.map((p) => p[1] - (shear + fan * (p[1] - xm) / wide) * p[2])
    const lo = Math.min(...A), hi = Math.max(...Bv), nb = Math.trunc((hi - lo) / step) + 2
    const on = Array.from({ length: n }, () => new Int32Array(nb))
    pa.forEach((p, j) => { const k = p[3]; on[k][Math.trunc((A[j] - lo) / step)] += 1; on[k][Math.trunc((Bv[j] - lo) / step) + 1] -= 1 })
    const cnt = new Array(nb).fill(0)
    for (const row of on) { let s = 0; for (let x = 0; x < nb; x++) { s += row[x]; if (s > 0) cnt[x]++ } }
    const gaps = corridors(cnt, allow, sure || n >= 6), score = [gaps.length, gaps.reduce((s, [p, q]) => s + q - p, 0)]
    if (best === null || (score[0] >= best[0][0] && score[1] > (score[0] === best[0][0] ? 1.15 : fan === 0 ? 1.0 : 1.1) * best[0][1])) best = [score, shear, fan, lo, hi, gaps]
  }
  let [, shear, fan, lo, hi, gaps] = best
  const up = (x, y) => x - (shear + fan * (x - xm) / wide) * (y - mid)
  let S = P.map((r) => r.map(([i, a, b]) => [i, up(a, yc[i]), up(b, yc[i])]))
  const least = sure && n >= 3 ? 1 : 2                // two columns only between rules
  if (gaps.length < least) return null
  const more = strays(ctx, rows, lo, hi, up)
  if (more.some((m) => m.length)) {
    S = S.map((r, k) => [...r, ...more[k]])
    lo = Math.min(...S.flatMap((r) => r.map((p) => p[1]))); hi = Math.max(...S.flatMap((r) => r.map((p) => p[2])))
    const cnt = new Array(Math.trunc((hi - lo) / step) + 2).fill(0)
    for (const r of S) {
      const on = new Array(cnt.length).fill(false)
      for (const [, a, b] of r) for (let x = Math.trunc((a - lo) / step); x < Math.min(cnt.length, Math.trunc((b - lo) / step) + 1); x++) on[x] = true
      on.forEach((v, x) => { cnt[x] += v ? 1 : 0 })
    }
    gaps = corridors(cnt, allow, sure || n >= 6)
  }
  if (gaps.length < least) return null
  const cut = [lo - 0.3 * mh, ...gaps.map(([p, q]) => lo + (p + q) / 2 * step), hi + 0.3 * mh]
  let nc = cut.length - 1
  const place = (r) => r.map(([i, a, b]) => {
    let c = []
    for (let k = 0; k < nc; k++) if (Math.min(b, cut[k + 1]) - Math.max(a, cut[k]) > 0.5 * mh) c.push(k)
    if (!c.length) c = [clip(searchsorted(cut, (a + b) / 2) - 1, 0, nc - 1)]
    return [i, a, b, c[0], c[c.length - 1]]
  })
  let put = S.map(place)
  rows = [...rows]
  while (nc > 2) {                           // a strip that hardly any row uses alone belongs to its neighbour
    const use = [...Array(nc).keys()].map((k) => put.filter((g) => g.some((p) => p[3] === k && p[4] === k)).length)
    let k = 0
    for (let j = 1; j < nc; j++) if (use[j] < use[k]) k = j
    if (use[k] >= 2) break
    const side = [k - 1, k + 1].map((j) => (j >= 0 && j < nc ? put.filter((g) => g.some((p) => p[3] <= Math.min(k, j) && p[4] >= Math.max(k, j))).length : -1))
    cut.splice(side[0] >= side[1] ? k : k + 1, 1); nc -= 1
    put = S.map(place)
  }
  near.forEach((r, k) => {                   // a heading whose words stand close comes as one box
    if (!r) return
    const p = place(r.flatMap((i) => split(i).map(([a, b]) => [i, up(a, yc[i]), up(b, yc[i])])))
    if (new Set(p.filter((x) => x[3] === x[4]).map((x) => x[3])).size >= Math.max(2, nc - 1) && p.every((x) => x[3] === x[4]) &&
        Math.min(...p.map((x) => x[1])) > lo - mh && Math.max(...p.map((x) => x[2])) < hi + mh) {
      if (k === 0) { put = [p, ...put]; rows = [r, ...rows] } else { put = [...put, p]; rows = [...rows, r] }
    }
  })
  // a line across most columns at either end is text beside the table
  const across = (g) => Math.max(...g.map((p) => p[4] - p[3])) >= Math.max(1, nc - 2) && g.length < 3
  while (put.length && !edges && across(put[0])) { put = put.slice(1); rows = rows.slice(1) }
  while (put.length && !edges && across(put[put.length - 1])) { put = put.slice(0, -1); rows = rows.slice(0, -1) }
  const N = rows.length
  if (N < 3) return null
  const col = []                             // for each column, its rows' left and right ends
  for (let k = 0; k < nc; k++) {
    const e = put.map((g) => g.filter((p) => p[3] === k && p[4] === k).map((p) => [p[1], p[2]]))
    col.push(e.filter((x) => x.length).map((x) => [Math.min(...x.map((v) => v[0])), Math.max(...x.map((v) => v[1]))]))
  }
  if (Math.min(...col.map((c) => c.length)) < 2 || col.reduce((s, c) => s + c.length, 0) < 0.55 * N * nc) return null
  if (!sure && put.filter((g) => new Set(g.map((p) => p[3])).size >= 3).length < Math.max(3, 0.5 * N)) return null
  // columns of running text: most lines reach both edges of their column
  let full = 0
  for (const c of col) {
    const l = percentile(c.map((v) => v[0]), 20), r = percentile(c.map((v) => v[1]), 80)
    full += r - l > 5 * mh && mean(c.map(([a, b]) => (a < l + 0.5 * mh && b > r - 0.5 * mh ? 1 : 0))) >= 0.5 ? 1 : 0
  }
  // ... or two columns of long lines, whatever their edges: verse, centred text
  const long = col.filter((c) => median(c.map(([a, b]) => b - a)) > 6 * mh).length
  if (full >= 0.5 * nc || (!sure && long >= 2)) return null
  if (rows.filter((r) => r.some((i) => LABEL.test(texts[i]))).length >= 0.4 * N) return null      // "label: value"
  ids = rows.flat()
  const Y = rows.map((r) => mean(r.map((i) => yc[i])))
  const half = Math.max(0.5 * mh, median(ids.map((i) => hh[i])) / 2)
  // rules between the rows say which text lines belong together; without them every text line is a row
  const ext = [Math.trunc(lo), Math.trunc(hi)], H = hm.h, W = hm.w, rule = []
  for (let k = 0; k + 1 < N; k++) {
    const xs = []
    for (let x = Math.max(0, ext[0]); x < Math.min(W, ext[1]); x++) xs.push(x)
    let best2 = 0
    for (let y = Y[k] + 0.4 * half; y < Y[k + 1] - 0.4 * half + 1; y += 1) {
      if (!xs.length) break
      let hit = 0
      for (const x of xs) {
        const yy = npRound(y + lean(y) * (x - xm))
        if (yy >= 1 && yy < H - 1 && hm.data[clip(yy, 0, H - 1) * W + x] > 0) hit++
      }
      best2 = Math.max(best2, hit / xs.length)
    }
    rule.push(best2 > 0.5)
  }
  const group = [0], nRule = rule.filter(Boolean).length
  const byRules = !edges && nRule >= 2 && nRule >= 0.35 * (N - 1)
  for (let k = 0; k + 1 < N; k++) group.push(group[group.length - 1] + (byRules ? (rule[k] ? 1 : 0) : 1))
  const nr = group[group.length - 1] + 1
  if (nr < 3) return null
  const first = [...Array(nr).keys()].map((r) => group.indexOf(r)), last = [...Array(nr).keys()].map((r) => group.lastIndexOf(r))
  let ycut = [Y[0] - 1.3 * half, ...[...Array(nr - 1).keys()].map((r) => (Y[last[r]] + Y[first[r + 1]]) / 2), Y[N - 1] + 1.3 * half]
  if (edges) ycut = [...edges]
  const corner = (x, y) => { x = x + (shear + fan * (x - xm) / wide) * (y - mid); return [x, y + lean(y) * (x - xm)] }
  const quad = (c0, r0, c1, r1) => [corner(cut[c0], ycut[r0]), corner(cut[c1], ycut[r0]), corner(cut[c1], ycut[r1]), corner(cut[c0], ycut[r1])]
  let cells = []
  for (let r = 0; r < nr; r++) {
    const own = [...Array(nc).keys()]          // a heading across columns takes them together
    for (let k = first[r]; k <= last[r]; k++) for (const [, , , c0, c1] of put[k]) for (let c = c0; c <= c1; c++) own[c] = Math.min(own[c0], own[c])
    for (let c = 0; c < nc; c++) {
      if (own[c] !== c) continue
      let c1 = c
      while (c1 + 1 < nc && own[c1 + 1] === c) c1++
      const p = quad(c, r, c1 + 1, r + 1)
      cells.push({ row: r, col: nc - 1 - c1, rowSpan: 1, colSpan: c1 - c + 1, box: bounds(p), quad: p })
    }
  }
  cells = sortBy(cells, (c) => [c.row, c.col])
  const p = quad(0, 0, nc, nr)
  return { box: bounds(p), nRows: nr, nCols: nc, cells, ruled: false, quad: p }
}

// lines and cells

export function cutLines(quads, tables, img = null, grey0 = null) {
  // tables.cut_lines: line quads cut where they cross a cell's border, and for each [table, cell] or null
  if (!tables.length) return [quads.slice(), quads.map(() => null)]
  let ink = img ? adaptiveInk(grey0 || grey(img), 31, 12) : null
  const short = quads.map((q) => Math.min(dist(q[1], q[0]), dist(q[3], q[0])))
  const mh = short.length ? Math.max(6.0, median(short)) : 12.0
  const out = [], owner = []
  for (const q of quads) {
    const c = qmean(q), ti = tables.findIndex((t) => insidePoly(t.quad, c))
    if (ti < 0) { out.push(q); owner.push(null); continue }
    const w = dist(q[1], q[0]), h = dist(q[3], q[0])
    const m = perspective(q, [[0, 0], [w, 0], [w, h], [0, h]]), back = inv3(m)
    const t = tables[ti], cq = t.cells.map((k) => warpPts(m, k.quad)), two = h > 1.6 * mh
    const parts = []
    t.cells.forEach((k, ci) => {
      const p = cq[ci]
      // the table's outer edge is no place to cut: a digit that stands out over it belongs to the cell
      const s0 = k.col + k.colSpan === t.nCols ? 0.0 : Math.max(0.0, (p[0][0] + p[3][0]) / 2)
      const s1 = k.col === 0 ? w : Math.min(w, (p[1][0] + p[2][0]) / 2)
      let t0 = (p[0][1] + p[1][1]) / 2, t1 = (p[2][1] + p[3][1]) / 2
      if (!two) { if (!(t0 <= h / 2 && h / 2 < t1)) return; t0 = 0.0; t1 = h }
      t0 = Math.max(0.0, t0); t1 = Math.min(h, t1)
      if (s1 - s0 > 0 && t1 - t0 > 0) parts.push([(s1 - s0) * (t1 - t0), ci, s0, t0, s1, t1])
    })
    if (!parts.length) {
      let bi = 0, bd = Infinity
      cq.forEach((p, i) => { const [mx, my] = qmean(p), d = Math.hypot(mx - w / 2, my - h / 2); if (d < bd) { bd = d; bi = i } })
      out.push(q); owner.push([ti, bi]); continue
    }
    const top = parts.reduce((a, p) => (cmpKey(p, a) > 0 ? p : a))
    const best = top[1]
    if (parts.length === 1 || top[0] > 0.97 * w * h) { out.push(q); owner.push([ti, best]); continue }
    // between two cells the box is cut in the white beside the border; where ink runs over an unruled border there is
    // no border, and the line stays whole: half a number reads as a sure wrong one
    const white = ink ? whiteAlong(ink, m, w, h) : null
    const n0 = out.length
    for (const rt of [...new Set(parts.map((p) => npRound(p[3] + p[5])))].sort((a, b) => a - b)) {
      const row = stableSort(parts.filter((p) => npRound(p[3] + p[5]) === rt), (p) => p[2]), run = [row[0]]
      for (const p of row.slice(1)) {
        const a = run[run.length - 1], gap = white ? gapAt(white, p[2], mh, t.ruled) : [p[2], p[2]]
        if (gap === null) { if (p[4] - p[2] > a[4] - a[2]) a[1] = p[1]; a[4] = p[4] }      // joined: the larger part names the cell
        else { a[4] = gap[0]; p[2] = gap[1]; run.push(p) }
      }
      for (let [, ci, s0, t0, s1, t1] of run) {
        if (s1 - s0 < 0.2 * mh || t1 - t0 < 0.55 * Math.min(mh, h)) continue
        if (two) { const e = 0.08 * mh; t0 = t0 + e * (t0 > 0 ? 1 : 0); t1 = t1 - e * (t1 < h ? 1 : 0) }
        if (white) {
          const on = []
          for (let x = Math.trunc(s0); x < Math.max(Math.trunc(s0) + 1, Math.ceil(s1)); x++) if (x < white.length && !white[x]) on.push(x - Math.trunc(s0))
          if (on.length < Math.max(2, 0.08 * mh)) continue
          const ns0 = s0 > 0 ? Math.max(s0, s0 + on[0] - 0.25 * mh) : s0
          const ns1 = s1 < w ? Math.min(s1, Math.trunc(s0) + on[on.length - 1] + 1 + 0.25 * mh) : s1
          s0 = ns0; s1 = ns1
        }
        out.push(warpPts(back, [[s0, t0], [s1, t0], [s1, t1], [s0, t1]])); owner.push([ti, ci])
      }
    }
    if (out.length === n0) { out.push(q); owner.push([ti, best]) }
    else if (out.length === n0 + 1) out[out.length - 1] = q          // nothing but margin was cut away
  }
  if (ink) {
    const held = new Set(owner.filter(Boolean).map((o) => `${o[0]},${o[1]}`))
    ink = { ...ink, data: ink.data.slice() }
    for (const q of out) fillPoly(ink, q.map((p) => p.map(npRound)), 0)        // read already
    tables.forEach((t, ti) => t.cells.forEach((c, ci) => {
      if (!held.has(`${ti},${ci}`)) for (const p of missed(ink, c, mh)) { out.push(p); owner.push([ti, ci]) }
    }))
  }
  return [out, owner]
}

function whiteAlong(ink, m, w, h) {          // tables._white: for each step along a line box, no ink there
  const W = Math.ceil(w), H = Math.ceil(h), p = warpGrey(ink, m, W, H, true, false)
  const r0 = Math.trunc(0.15 * h), r1 = Math.max(r0 + 1, Math.trunc(0.88 * h)), out = []
  for (let x = 0; x < W; x++) { let s = 0; for (let y = r0; y < Math.min(r1, H); y++) s += p.data[y * W + x]; out.push(s < 2) }
  return out
}

function gapAt(white, s, mh, ruled) {
  const n = white.length, a = Math.trunc(Math.max(0, s - 0.4 * mh)), b = Math.trunc(Math.min(n, s + 0.4 * mh + 1))
  let runs = runsOf(white.slice(a, b)).map(([i, j]) => [a + i, a + j])
  if (!ruled) {
    runs = runs.filter(([i, j]) => j - i >= 0.3 * mh)
    if (!runs.length) return null
    let r = runs[0]
    for (const x of runs) if (Math.abs((x[0] + x[1]) / 2 - s) < Math.abs((r[0] + r[1]) / 2 - s)) r = x
    return [(r[0] + r[1]) / 2, (r[0] + r[1]) / 2]
  }
  const left = runs.filter((r) => r[0] < s && r[1] - r[0] >= 2), right = runs.filter((r) => r[1] > s && r[1] - r[0] >= 2)
  if (!left.length && !right.length) return null
  return [left.length ? Math.min(s, (left.at(-1)[0] + left.at(-1)[1]) / 2) : s, right.length ? Math.max(s, (right[0][0] + right[0][1]) / 2) : s]
}

function dashIn(st, w, h, mh) {               // tables._dash: the stroke of a cell whose only text is a dash, or null
  const b = st.filter((c) => c.area >= Math.max(6, 0.012 * mh * mh)).map((c) => [c.x0, c.y0, c.x1 + 1, c.y1 + 1])
  const mid = b.filter((k) => { const y = (k[1] + k[3]) / 2, x = (k[0] + k[2]) / 2; return 0.25 * h < y && y < 0.75 * h && 0.1 * mh < x && x < w - 0.1 * mh })
  if (mid.length !== 1) return null
  const [d] = mid, a = d[2] - d[0], c = d[3] - d[1]
  const small = b.every((k) => k === d || (Math.min(k[2] - k[0], k[3] - k[1]) <= 0.25 * mh && Math.min(k[0], k[1], w - k[2], h - k[3]) < 0.25 * mh))
  return small && 0.15 * mh <= a && a <= 1.2 * mh && c <= 0.3 * mh && a >= 1.5 * c ? d : null
}

function missed(ink, cell, mh) {             // tables._missed: line quads for the ink of a cell the line finder left empty
  const quad = cell.quad, w = Math.trunc(dist(quad[1], quad[0])), h = Math.trunc(dist(quad[3], quad[0]))
  if (w < 0.6 * mh || h < 0.6 * mh) return []
  const m = perspective(quad, [[0, 0], [w, 0], [w, h], [0, h]])
  const e = Math.max(2, Math.trunc(0.15 * mh)), p = warpGrey(ink, m, w, h, true, false)
  const st = components(p.data, w, h), dash = dashIn(st, w, h, mh)
  if (dash) {
    const [x0, y0, x1, y1] = dash, yc = (y0 + y1) / 2, l = x0 - 0.4 * mh, r = x1 + 0.4 * mh
    cell.dash = true
    return [warpPts(inv3(m), [[l, yc - mh / 2], [r, yc - mh / 2], [r, yc + mh / 2], [l, yc + mh / 2]])]
  }
  let b = st.filter((c) => {
    const a = c.x1 - c.x0 + 1, cc = c.y1 - c.y0 + 1
    return c.area >= Math.max(6, 0.012 * mh * mh) && c.x0 + a / 2 > e && c.x0 + a / 2 < w - e && c.y0 + cc / 2 > e && c.y0 + cc / 2 < h - e &&
      a < 0.9 * w && cc < 1.5 * mh && cc >= 0.1 * mh
  }).map((c) => [c.x0, c.y0, c.x1 + 1, c.y1 + 1])
  b = stableSort(b, (k) => k[1] + k[3])
  const rows = []
  for (const k of b) {
    if (rows.length && k[1] < rows.at(-1)[3] + 0.15 * mh) { const r = rows.at(-1); rows[rows.length - 1] = [Math.min(r[0], k[0]), Math.min(r[1], k[1]), Math.max(r[2], k[2]), Math.max(r[3], k[3])] }
    else rows.push(k)
  }
  const back = inv3(m), out = []
  for (let [x0, y0, x1, y1] of rows) {
    if (y1 - y0 < 0.3 * mh || y1 - y0 > 2 * mh) continue           // a dash or a speck; a picture
    const v = 0.15 * (y1 - y0) + 0.05 * mh
    ;[x0, y0, x1, y1] = [Math.max(0, x0 - 0.2 * mh), Math.max(0, y0 - v), Math.min(w, x1 + 0.2 * mh), Math.min(h, y1 + v)]
    out.push(warpPts(back, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]))
  }
  return out
}

export function dropForms(tables, lines, owner) {
  // the unruled tables that turn out, once read, to be a form: labels with a colon in two fifths of the rows
  const bad = new Set()
  tables.forEach((t, ti) => {
    const rows = new Set(lines.map((l, k) => [l, owner[k]]).filter(([l, o]) => o && o[0] === ti && LABEL.test(l.text)).map(([, o]) => t.cells[o[1]].row))
    if (!t.ruled && rows.size >= 0.4 * t.nRows) bad.add(ti)
  })
  if (!bad.size) return [tables, owner]
  const keep = [...tables.keys()].filter((i) => !bad.has(i)), now = new Map(keep.map((ti, k) => [ti, k]))
  return [keep.map((i) => tables[i]), owner.map((o) => (o && now.has(o[0]) ? [now.get(o[0]), o[1]] : null))]
}

export function inTableOrder(lines, owner, tables) {
  // each table's lines together, row by row from the right, where its first line stood
  const out = [], own = [], done = new Set()
  lines.forEach((l, k) => {
    const o = owner[k]
    if (o === null) { out.push(l); own.push(null) }
    else if (!done.has(o[0])) {
      done.add(o[0])
      const mine = lines.map((m, i) => [owner[i], m, i]).filter(([kk]) => kk !== null && kk[0] === o[0])
        .map(([kk, m, i]) => [kk[1], (m.box[1] + m.box[3]) / 2, -m.box[2], i])
      for (const [, , , i] of sortBy(mine, (x) => x)) { out.push(lines[i]); own.push(owner[i]) }
    }
  })
  return [out, own]
}

// ------------------------------------------------------------------------------------------------------------
// Printed rules (khatkhan/rules.py): the table finder's strokes, gathered into drawings. A frame
// with nothing ruled inside is a box, a grid is left to the table finder, anything else is a free rule. rules:
// { v: [[y0, y1, x at y0, x at y1]], h: [[x0, x1, y at x0, y at x1]], boxes: [[x0, y0, x1, y1]] }

const R_ACROSS = 3.0, R_DOWN = 1.5, R_SEPARATOR = 4.0, R_JOIN = 2.0, R_SIDE = 0.6, R_WORN = 0.3, R_INNER = 0.5
const R_LETTERS = 0.7
const R_BOX_W = 3.0, R_BOX_H = 1.2, R_PAGE = 0.5, R_EDGE = 0.012

function ruleRuns(group, mh) {
  // rules._runs: a gathered line's strokes joined over gaps of R_JOIN line heights: [start, end, place, place, ink]
  const out = []
  for (const s of sortBy(group, (s) => s)) {
    const a = out[out.length - 1]
    if (a && s[0] - a[1] <= R_JOIN * mh) out[out.length - 1] = [a[0], Math.max(a[1], s[1]), a[2], s[1] >= a[1] ? s[3] : a[3], a[4] + s[1] - s[0]]
    else out.push([s[0], s[1], s[2], s[3], s[1] - s[0]])
  }
  return out
}

export function findRules(g, quads, mh) {
  // rules.find. g: the page in grey ({ w, h, data }), upright; quads: its text lines
  mh = Math.max(6.0, mh)
  const out = { v: [], h: [], boxes: [] }
  const [hm, vm] = strokes(g, mh, R_ACROSS, R_DOWN), low = []
  for (const q of quads) {     // a line's own long strokes are no rule
    const e = [(q[3][0] - q[0][0] + q[2][0] - q[1][0]) / 2, (q[3][1] - q[0][1] + q[2][1] - q[1][1]) / 2]
    if (Math.abs(e[1]) < 1.8 * mh) {
      low.push(q)
      const p = [[q[0], 0.15], [q[1], 0.15], [q[2], -0.15], [q[3], -0.15]].map(([v, k]) => [npRound(v[0] + k * e[0]), npRound(v[1] + k * e[1])])
      fillPoly(hm, p, 0)
    }
  }
  if (hm.data.indexOf(1) < 0 && vm.data.indexOf(1) < 0) return out       // masks of 0 and 1
  const W = g.w, H = g.h, k = Math.max(3, Math.trunc(0.7 * mh)) | 1
  const all = dilate(orMask(hm, vm), k, k), lab = new Int32Array(W * H)
  const runs = inkRuns(all.data, W, H)
  for (let r = 0; r < runs.n; r++) lab.fill(runs.of[r] + 1, runs.y[r] * W + runs.s[r], runs.y[r] * W + runs.e[r])
  const at = (y, x) => lab[clip(npRound(y), 0, H - 1) * W + clip(npRound(x), 0, W - 1)]
  const draw = new Map(), of = (d) => { if (!draw.has(d)) draw.set(d, [[], []]); return draw.get(d) }
  // what the painting over left of a line's stroke at the painted band's edge: the edge of a leaning line is drawn a
  // pixel apart by OpenCV and by fillPoly
  const own = (s) => {
    const x = (s[0] + s[1]) / 2, y = s[4]
    return low.some((q) => {
      if (!(Math.min(q[0][0], q[3][0]) <= x && x <= Math.max(q[1][0], q[2][0]))) return false
      const yt = q[0][1] + (x - q[0][0]) / Math.max(1e-3, q[1][0] - q[0][0]) * (q[1][1] - q[0][1])
      const yb = q[3][1] + (x - q[3][0]) / Math.max(1e-3, q[2][0] - q[3][0]) * (q[2][1] - q[3][1])
      return yt + 0.15 * (yb - yt) - 1 <= y && y <= yb - 0.15 * (yb - yt) + 1
    })
  }
  for (const s of piecesOf(hm, true, mh)) if (!own(s) && R_EDGE * H < s[4] && s[4] < (1 - R_EDGE) * H) of(at(s[2], s[0] + 1))[0].push(s)
  for (const s of piecesOf(vm, false, mh)) if (R_EDGE * W < s[4] && s[4] < (1 - R_EDGE) * W) of(at(s[0] + 1, s[2]))[1].push(s)
  const mid = quads.map(qmean)
  const cover = (grp) => grp.reduce((t, s) => t + s[1] - s[0], 0)
  const place = (grp) => grp.reduce((t, s) => t + s[4] * (s[1] - s[0]), 0) / cover(grp)
  // a stroke down that stands inside detected lines for R_LETTERS of its length is the tall letters of two lines set
  // close (rules.LETTERS), not a rule inside a frame
  const QB = quads.map((q) => { const xs = q.map((p) => Math.fround(p[0])), ys = q.map((p) => Math.fround(p[1])); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] })
  const letters = (s) => {
    let n = 0
    const q = QB.filter((b) => b[0] <= s[4] && s[4] <= b[2])
    for (let y = Math.trunc(s[0]); y < Math.trunc(s[1]); y++) if (q.some((b) => b[1] <= y && y <= b[3])) n++
    return n >= R_LETTERS * (Math.trunc(s[1]) - Math.trunc(s[0]))
  }
  for (const d of [...draw.keys()].sort((a, b) => a - b)) {
    let [hs, vs] = draw.get(d), hg = gather(hs, 0.5 * mh), vg = gather(vs, 0.5 * mh)
    if (hg.length >= 2 && vg.length >= 2) {
      const x0 = place(vg[0]), x1 = place(vg[vg.length - 1]), y0 = place(hg[0]), y1 = place(hg[hg.length - 1]), w = x1 - x0, h = y1 - y0
      // the four sides, each shown over most of its length; one of them may be worn down to R_WORN of it
      const side = (grp, a, n) => {
        const c = cover(grp)
        return c >= R_SIDE * n && Math.min(...grp.map((s) => s[0])) <= a + 0.25 * n && Math.max(...grp.map((s) => s[1])) >= a + 0.75 * n ? 2 : c >= R_WORN * n ? 1 : 0
      }
      const sides = w > 0 && h > 0 ? [side(hg[0], x0, w), side(hg[hg.length - 1], x0, w), side(vg[0], y0, h), side(vg[vg.length - 1], y0, h)] : [0]
      if (Math.min(...sides) >= 1 && sides.reduce((t, v) => t + v, 0) >= 7) {
        const held = mid.filter((m) => x0 <= m[0] && m[0] <= x1 && y0 <= m[1] && m[1] <= y1).length
        if (mid.length > 1 && held >= R_PAGE * mid.length) { hg = hg.slice(1, -1); vg = vg.slice(1, -1) }   // the page's own border
        else {
          const inner = hg.slice(1, -1).some((s) => cover(s) >= R_INNER * w) || vg.slice(1, -1).some((s) => cover(s.filter((p) => !letters(p))) >= R_INNER * h)
          if (!inner && w >= R_BOX_W * mh && h >= R_BOX_H * mh) out.boxes.push([x0, y0, x1, y1])
          continue                                    // with rules inside it is a table or a form
        }
      }
    }
    const hr = hg.flatMap((grp) => ruleRuns(grp, mh)), vr = vg.flatMap((grp) => ruleRuns(grp, mh))
    // a grid: a rule down and a rule across that cross, each going on a line height past the other on both sides
    if (vr.some((a) => hr.some((b) => a[0] + mh < (b[2] + b[3]) / 2 && (b[2] + b[3]) / 2 < a[1] - mh && b[0] + mh < (a[2] + a[3]) / 2 && (a[2] + a[3]) / 2 < b[1] - mh))) continue
    out.v.push(...vr.filter((r) => r[1] - r[0] >= R_SEPARATOR * mh && r[4] >= 0.5 * (r[1] - r[0])).map((r) => r.slice(0, 4)))
    out.h.push(...hr.filter((r) => r[1] - r[0] >= R_ACROSS * mh && r[4] >= 0.5 * (r[1] - r[0])).map((r) => r.slice(0, 4)))
  }
  for (const key of ['v', 'h', 'boxes']) out[key] = sortBy(out[key], (r) => r)
  return out
}

export const rulesAny = (rl) => !!rl && (rl.v.length > 0 || rl.h.length > 0 || rl.boxes.length > 0)

export function rulesWithout(rl, tables) {
  // rules.without: the rules and boxes that are not part of a table the table finder found
  if (!tables.length || !rulesAny(rl)) return rl
  const inside = (x, y) => tables.some((t) => t.box[0] <= x && x <= t.box[2] && t.box[1] <= y && y <= t.box[3])
  return { v: rl.v.filter((r) => !inside((r[2] + r[3]) / 2, (r[0] + r[1]) / 2)), h: rl.h.filter((r) => !inside((r[0] + r[1]) / 2, (r[2] + r[3]) / 2)),
           boxes: rl.boxes.filter((b) => !inside((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)) }
}

const ruleAt = (r, u) => r[2] + (r[3] - r[2]) * Math.min(1.0, Math.max(0.0, (u - r[0]) / Math.max(1e-6, r[1] - r[0])))

const R_GUTTER = 0.75      // of a column rule's length has clean paper on both sides

export function ruleBeside(ink, r, mh, quads) {
  // rules.beside: of the rows where a vertical rule runs through a detected line, the share with no ink on either
  // side of it, from 0.1 to 0.25 of a line height away; 1 when it runs through none. A scanner's streak or a fold
  // runs through the letters, a column rule stands in a gutter
  const H = ink.h, W = ink.w, a = Math.max(2, Math.trunc(0.1 * mh)), b = Math.max(2, Math.trunc(0.15 * mh))
  const B = quads.map((q) => {
    const xs = q.map((p) => Math.fround(p[0])), ys = q.map((p) => Math.fround(p[1]))
    const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys)
    return [x0, y0 + 0.2 * (y1 - y0), x1, y1 - 0.2 * (y1 - y0)]
  })
  let free = 0, n = 0
  const ya = Math.max(0, Math.trunc(r[0])), yz = Math.min(H, Math.trunc(r[1]) + 1)
  if (yz <= ya) return 1.0
  // only the lines the rule can run through (it is straight, so its ends are its extremes)
  const xa = pyRound(ruleAt(r, ya)), xz = pyRound(ruleAt(r, yz - 1)), near = B.filter((q) => q[0] < Math.max(xa, xz) && q[2] > Math.min(xa, xz))
  for (let y = ya; y < yz; y++) {
    const x = pyRound(ruleAt(r, y))
    if (x - a - b < 0 || x + a + 1 + b > W || !near.some((q) => q[0] < x && x < q[2] && q[1] <= y && y <= q[3])) continue
    n++
    let clean = true
    for (let k = x - a - b; k < x - a && clean; k++) if (ink.data[y * W + k]) clean = false
    for (let k = x + a + 1; k < x + a + 1 + b && clean; k++) if (ink.data[y * W + k]) clean = false
    if (clean) free++
  }
  return n ? free / n : 1.0
}

export function ruleCrossings(q, rl, mh) {
  // rules.crossings: x where free vertical rules cross a detected line
  const xl = Math.min(q[0][0], q[3][0]), xr = Math.max(q[1][0], q[2][0]), ym = mean(q.map((p) => p[1])), cuts = []
  for (const r of rl.v) {
    const x = ruleAt(r, ym)
    if (!(xl + mh < x && x < xr - mh)) continue
    const [yt, yb] = [[q[0], q[1]], [q[3], q[2]]].map(([a, b]) => a[1] + (x - a[0]) / Math.max(1e-3, b[0] - a[0]) * (b[1] - a[1]))
    if (Math.min(r[1], yb) - Math.max(r[0], yt) >= 0.6 * (yb - yt) && Math.max(yt - r[0], r[1] - yb) >= mh) cuts.push(ruleAt(r, (yt + yb) / 2))
  }
  const out = []
  for (const x of cuts.sort((a, b) => a - b)) if (!out.length || x - out[out.length - 1] >= mh) out.push(x)
  return out
}

export function cutAtRules(quads, rl, mh) {
  // rules.cut: each detected line cut where a column rule crosses it
  if (!rl.v.length) return quads.slice()
  return quads.flatMap((q) => { const c = ruleCrossings(q, rl, mh); return c.length ? cutQuad(q, c, mh) : [q] })
}

export function boxOf(rl, boxes, share = 0.5) {
  // rules.box_of: for each line box the index of the ruled box its middle lies in (the smallest), or null
  let own = boxes.map((b) => {
    const x = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2
    let best = null, area = Infinity
    rl.boxes.forEach((r, k) => {
      const a = (r[2] - r[0]) * (r[3] - r[1])
      if (r[0] <= x && x <= r[2] && r[1] <= y && y <= r[3] && a < area) { area = a; best = k }
    })
    return best
  })
  rl.boxes.forEach((_, k) => {
    if (own.filter((o) => o === k).length >= Math.max(1.0, share * boxes.length) && boxes.length > 1) own = own.map((o) => (o === k ? null : o))
  })
  return own
}

// ------------------------------------------------------------------------------------------------------------
// Is a line Nastaliq? (khatkhan/script.py) A 50 KB net over the line's ink; such a line is never shown as sure, and is kept
// as a picture unless the Nastaliq reader (addNastaliq) reads it and does not find its reading hopeless

const NQ_H = 32, NQ_MAXW = 512, NQ_LINE = 0.9, NQ_PAGE = 0.5, NQ_MOST = 0.5, NQ_UNSURE = 0.9, NQ_SURE = 0.9, NQ_SHORT = 2.0
export const NASTALIQ_CONF = 0.5     // a Nastaliq line's score is capped here: under every flag threshold
// The Nastaliq reader's readings (reader.py read_nastaliq): a page whose Nastaliq readings hold more than GIBBERISH of
// their characters in words outside the word list, over at least GIBBERISH_WORDS words, is not printed Nastaliq
// (lithographed handwriting): those lines keep their pictures. Lines are read GIBBERISH_CHUNK at a
// time, and such a page stops being read after GIBBERISH_SURE words.
export const GIBBERISH = 0.45, GIBBERISH_WORDS = 12, GIBBERISH_CHUNK = 8, GIBBERISH_SURE = 36
const NASTALIQ_WORDS = true     // the Persian word model on the Nastaliq reader's readings: dev 6.9 -> 5.7 % CER
// document.py NASTALIQ_HOPELESS: a Nastaliq line is typed only when the Nastaliq reader's own score reaches this
export const NASTALIQ_HOPELESS = 0.7
export const gibberish = (u) => u[2] >= GIBBERISH_WORDS && u[0] > GIBBERISH * u[1]
// document.readable: set as type, not kept as a picture (document.js keepReadable holds the rule for other lines)
export const nastaliqReadable = (l) => !!l.text.trim() && (l.nread || 0) >= NASTALIQ_HOPELESS

export function resizeArea(g, tw, th) {
  // cv2.resize(INTER_AREA) of a one-channel image: the mean over each target pixel's patch when shrinking both ways,
  // else OpenCV's "area" linear weights
  const { w, h, data } = g, out = new Uint8Array(tw * th)
  if (tw === w && th === h) { out.set(data); return { w, h, c: 1, data: out } }
  const sx = w / tw, sy = h / th
  if (sx >= 1 && sy >= 1) {
    // each target pixel's source pixels and their shares, flat: [first, count] and the weights in turn (the sums are
    // taken in the order they always were; as lists of pairs this was 4 % of the reader's own time)
    const spans = (n, s, tn) => {
      const first = new Int32Array(tn), start = new Int32Array(tn + 1), wt = []
      for (let k = 0; k < tn; k++) {
        const a = k * s, b = Math.min(n, (k + 1) * s)
        first[k] = Math.floor(a); start[k] = wt.length
        for (let i = Math.floor(a); i < b; i++) wt.push(Math.min(b, i + 1) - Math.max(a, i))
      }
      start[tn] = wt.length
      return [first, start, Float64Array.from(wt)]
    }
    const [fx, ax, wx] = spans(w, sx, tw), [fy, ay, wy] = spans(h, sy, th), area = sx * sy
    for (let y = 0, o = 0; y < th; y++) {
      const j0 = fy[y], a0 = ay[y], nj = ay[y + 1] - a0
      for (let x = 0; x < tw; x++, o++) {
        const i0 = fx[x], b0 = ax[x], ni = ax[x + 1] - b0
        let s = 0
        for (let j = 0; j < nj; j++) {
          const r = (j0 + j) * w + i0, v = wy[a0 + j]
          for (let i = 0; i < ni; i++) s += data[r + i] * wx[b0 + i] * v
        }
        out[o] = Math.round(s / area)
      }
    }
    return { w: tw, h: th, c: 1, data: out }
  }
  const coef = (n, s, k) => { const i = Math.floor(k * s); let f = (k + 1) - (i + 1) / s; f = f <= 0 ? 0 : f - Math.floor(f); return [i, f] }
  for (let y = 0; y < th; y++) {
    let [j, fy] = coef(h, sy, y)
    for (let x = 0; x < tw; x++) {
      let [i, fx] = coef(w, sx, x)
      const i1 = Math.min(i + 1, w - 1), j1 = Math.min(j + 1, h - 1), i0 = Math.min(i, w - 1), j0 = Math.min(j, h - 1)
      const v = (data[j0 * w + i0] * (1 - fx) + data[j0 * w + i1] * fx) * (1 - fy) + (data[j1 * w + i0] * (1 - fx) + data[j1 * w + i1] * fx) * fy
      out[y * tw + x] = Math.round(v)
    }
  }
  return { w: tw, h: th, c: 1, data: out }
}

export function nastaliqInk(crop) {
  // script.ink: the line as ink 1.0 on paper 0.0, cut to its ink and scaled to 32 px high; null for an empty crop
  let g = grey(crop)
  if (g.h < 4 || g.w < 4) return null
  if (g.h > 2 * NQ_H) g = resizeArea(g, Math.max(4, Math.trunc(g.w * 2 * NQ_H / g.h)), 2 * NQ_H)
  const t = otsu(g), n = g.w * g.h, m = new Uint8Array(n)
  let on = 0
  for (let i = 0; i < n; i++) { m[i] = g.data[i] > t ? 0 : 255; on += m[i] ? 1 : 0 }
  if (on * 255 / n > 127) for (let i = 0; i < n; i++) m[i] = 255 - m[i]          // light letters on a dark ground
  // the ink in each row (the ink pixels' rows, in order, are these counts unrolled) and its left and right ends
  const rows = new Int32Array(g.h)
  let x0 = Infinity, x1 = -1, count = 0
  for (let y = 0, i = 0; y < g.h; y++) for (let x = 0; x < g.w; x++, i++) if (m[i]) { rows[y]++; count++; if (x < x0) x0 = x; if (x > x1) x1 = x }
  if (count < 8) return null
  // the ink box without the outer 1 % of the ink above and below: a neighbour line's clipped letters are not the line
  const rowOf = (k) => { let y = 0, c = rows[0]; while (c <= k) c += rows[++y]; return y }      // the k-th ink pixel's row
  const pct = (p) => { const r = (count - 1) * p / 100, i = Math.floor(r); return i + 1 < count ? rowOf(i) + (r - i) * (rowOf(i + 1) - rowOf(i)) : rowOf(i) }
  const y0 = Math.trunc(pct(1)), y1 = Math.trunc(pct(99))
  if (y1 - y0 < 3) return null
  const cw = x1 - x0 + 1, chh = y1 - y0 + 1, cut = new Uint8Array(cw * chh)
  for (let y = 0; y < chh; y++) cut.set(m.subarray((y + y0) * g.w + x0, (y + y0) * g.w + x1 + 1), y * cw)
  const w = Math.max(4, pyRound(cw * NQ_H / chh))
  const r = resizeArea({ w: cw, h: chh, data: cut }, Math.min(w, 40 * NQ_H), NQ_H)
  const a = new Float32Array(r.data.length)
  for (let i = 0; i < a.length; i++) a[i] = r.data[i] / 255
  return { w: r.w, h: NQ_H, data: a }
}

export function nastaliqWindow(a) {
  // script.window: the middle 512 px of a long line, its width rounded up to a multiple of 8 with paper
  const o = a.w > NQ_MAXW ? (a.w - NQ_MAXW) >> 1 : 0, aw = Math.min(a.w, NQ_MAXW)
  const W = Math.max(16, Math.ceil(aw / 8) * 8), x = new Float32Array(NQ_H * W)
  for (let y = 0; y < NQ_H; y++) x.set(a.data.subarray(y * a.w + o, y * a.w + o + aw), y * W)
  return [x, W]
}

const numeric = (text) => [...text].filter(isAlpha).length < 3     // script.numeric: read as fewer than three letters

export function vote(p, aspect, texts = null, conf = null) {
  // script.vote: Nastaliq or not for each of a page's lines from their chances, ink shapes and readings
  if (!p.length) return []
  p = p.map((v, i) => (texts && numeric(texts[i]) ? 0 : v))
  const bar = p.map((_, i) => (conf && conf[i] < NQ_SURE ? Math.min(NQ_LINE, NQ_UNSURE) : NQ_LINE))
  const long = aspect.map((a) => a >= NQ_SHORT), L = [...p.keys()].filter((i) => long[i])
  const most = L.length >= 3 && L.filter((i) => p[i] >= bar[i]).length / L.length >= NQ_MOST
  return most ? p.map((v) => v >= NQ_PAGE) : p.map((v, i) => long[i] && v >= bar[i])
}

// A line set narrow holds nearly as many characters as the reader has steps, and letters get lost: a line on which
// DENSE of the steps or more name a character is read again drawn DENSE_WIDE times as wide, and that second reading
// stands (reader.py DENSE, density, number_marks, second_reading, where the numbers behind them are)
export const DENSE = 0.85, DENSE_WIDE = 1.25

export function density(p, T, C, steps) {
  // the share of the reader's steps across the line that name a character (not the blank)
  let n = 0
  for (let t = 0; t < T; t++) {
    let bi = 0, bv = -Infinity
    for (let c = 0; c < C; c++) if (p[t * C + c] > bv) { bv = p[t * C + c]; bi = c }
    if (bi !== 0) n++
  }
  return n / Math.max(steps, 1.0)
}

export function numberMarks(visual) {
  // the digits of a reading by value, with the signs standing between two digits: what its numbers are
  const cs = [...visual]
  return cs.map((c, k) => isDecimal(c) ? String(digitValue(c))
    : NUM_SEPS.has(c) && k > 0 && k < cs.length - 1 && isDecimal(cs[k - 1]) && isDecimal(cs[k + 1]) ? c : '').join('')
}

export function secondReading(first, wide) {
  // a dense line's reading: the second, wider one. Where the two differ in their numbers, neither number is known: the
  // line's weakest digit becomes NUM_DOUBT so that it is flagged, never one number silently put for the other
  const best = Object.assign([...wide], { spots: wide.spots })
  if (numberMarks(first[0]) !== numberMarks(wide[0])) best[2] = best[2] === null ? NUM_DOUBT : Math.min(best[2], NUM_DOUBT)
  return best
}

export function foot(crop, x) {
  // reader.foot: how far over the line the ink at x (a share of the width) stands, as a share of the tall letters; null: none
  const g = grey(resizeLinear(crop, Math.max(1, Math.ceil(REC_H * crop.w / Math.max(crop.h, 1))), REC_H)), t = otsu(g)
  const ink = g.data.map((v) => (v > t ? 0 : 1)), rows = new Array(g.h).fill(0)
  for (let y = 0; y < g.h; y++) for (let k = 0; k < g.w; k++) rows[y] += ink[y * g.w + k]
  const base = rows.indexOf(Math.max(...rows)), comps = components(ink, g.w, g.h, (c) => c.area >= 3)
  const mine = comps.filter((c) => Math.abs((c.x0 + c.x1 + 1) / 2 - x * g.w) <= 8).map((c) => c.y1 + 1).sort((a, b) => a - b)
  if (!mine.length) return null
  const tops = comps.map((c) => c.y0).sort((a, b) => a - b), h = mine.length >> 1
  return (base - (mine.length % 2 ? mine[h] : (mine[h - 1] + mine[h]) / 2)) / Math.max(1, base - tops[Math.floor(tops.length / 10)])
}

export class Reader {
  static async create({ ort, bidi, det, rec, dict, lexicon, words, detPP, sessionOptions = {}, detTrim = true,
                        columns = true, level = true, splitRules = null, tables = false, finder = null, nastaliq = null,
                        recMeta = null, sheet = true, edge = true, curved = true, kafgaf = true, checks = true, detStrip = DET_STRIP,
                        ruled = true, shade = true, recBatch = REC_BATCH, dense = true, numbers = null, pageNumbers = true }) {
    const r = new Reader()
    // lines read at once, the widest setting the width for all (reader.py's REC_BATCH); another number only to measure:
    // a line's scores move in their last digits with the width it is padded to
    r.recBatch = recBatch
    // detection in strips (reader.py's det_strip): [S, O], the page's DET_STRIP unless given (so the Node
    // tests read as the page does), or null for the whole page in one run
    r.detStrip = detStrip
    // rec.json, when the folder has one: the reader was trained on lines drawn `stretch` times as wide as they are, so
    // each line is widened the same way here; its step width needs nothing, as the steps the model returns are taken
    r.stretch = Number((recMeta || {}).stretch ?? 1.0)
    r.dense = dense ? DENSE : 0               // 0: no second reading of dense lines (reader.py's `dense`)
    // the Nastaliq finder: on when its weights are given (nastaliq.onnx), as reader.py when the file is there
    if (nastaliq && !finder) throw new Error('nastaliq: true needs the finder (nastaliq.onnx)')
    r.nastaliq = nastaliq === null ? !!finder : nastaliq
    r.finder = r.nastaliq ? await ort.InferenceSession.create(finder, sessionOptions) : null
    Object.assign(r, { detTrim, columns, level, splitRules, findTables: tables, tables: [], cellOf: [], turn: null })
    // printed rules (findRules; reader.py's `ruled`): lines cut at column rules, ruled boxes read as blocks, sections
    // ended by rules; after readPage, rules: what was found on the page turned level, or null
    r.ruled = ruled; r.rules = null
    r.pageNumbers = pageNumbers     // a number in the first or last row that the line finder missed (pagenum.js)
    r.shade = shade             // the fold of an open book looked for in the picture too (foldShades)
    // the facing page's edge cut (edgeCuts, on by default as in reader.py); after readPage, edges: [left, right]
    r.edge = edge; r.edges = [null, null]
    // a photographed page put flat (flat.js); after readPage, flat: the map to the sheet, null on a flat page
    r.sheet = sheet; r.flat = null
    // bent lines cut along their curve (cropCurved, on by default); core: the last page's text map
    r.curved = curved; r.core = null
    // the number checks (on by default as in reader.py): a number they doubt sets weakestDigit to NUM_DOUBT
    r.checks = checks
    r.ort = ort
    r.det = await ort.InferenceSession.create(det, sessionOptions)
    r.rec = await ort.InferenceSession.create(rec, sessionOptions)
    // the small number reader (numbers.js, numbers.onnx), when the release has one
    r.numbers = numbers ? await ort.InferenceSession.create(numbers, sessionOptions) : null
    r.table = ['<blank>', ...dict.split('\n'), ' ']
    r.lexicon = lexicon ? new Lexicon(lexicon) : null
    r.words = words ? new Words(words, r.table) : null
    // the ک/گ chooser: off by default, the reading stays as printed (decided 2026-12-08); Line.edition holds the proposal
    // on by default (decided 2026-12-18), as khatkhan/reader.py; quietly off without the word list
    r.kafgaf = kafgaf && r.words ? new KafGaf(r.words.count) : null
    r.detPP = detPP
    r.reading = makeReading(bidi)
    r.nr = null; r.nrOn = false          // the Nastaliq reader: none until addNastaliq
    return r
  }

  async detect(img) {
    // detStrip [S, O]: the page in strips (stripBounds), as reader.det_run; null: in one run
    const { s, rw, rh, sx, sy } = detPreprocess(img, DET_LIMIT_SIDE, false)
    const name = this.det.inputNames[0]
    let prob
    if (!this.detStrip || rh <= this.detStrip[0]) {
      const out = (await this.det.run({ [name]: new this.ort.Tensor('float32', detInput(s, 0, rh), [1, 3, rh, rw]) }))[this.det.outputNames[0]]
      prob = out.data
    } else {
      prob = new Float32Array(rh * rw)
      for (const [a, b, y0, y1] of stripBounds(rh, ...this.detStrip)) {
        const out = (await this.det.run({ [name]: new this.ort.Tensor('float32', detInput(s, a, b), [1, 3, b - a, rw]) }))[this.det.outputNames[0]]
        prob.set(out.data.subarray((y0 - a) * rw, (y1 - a) * rw), y0 * rw)
        out.dispose?.()
      }
    }
    const pw = rw, ph = rh
    if (this.curved) {
      const t = this.detPP.thresh, core = new Uint8Array(pw * ph)
      for (let i = 0; i < pw * ph; i++) core[i] = prob[i] > t ? 1 : 0
      this.core = { data: core, w: pw, h: ph, sx, sy, W: img.w, H: img.h }
    }
    return dbPostprocess(prob, pw, ph, sx, sy, img.w, img.h, this.detPP, this.detTrim)
  }

  async recognize(crops, progress = () => {}) {
    // reader.py recognize: a line set densely (`density` of its first reading at DENSE or over) is read a second time,
    // drawn DENSE_WIDE times as wide
    const [out, dense] = await this.recognizeAt(crops, this.stretch, progress)
    const again = this.dense ? [...crops.keys()].filter((i) => dense[i] >= this.dense) : []
    this.readLines = (this.readLines || 0) + crops.length; this.readTwice = (this.readTwice || 0) + again.length
    if (again.length) {
      const [wide] = await this.recognizeAt(again.map((i) => crops[i]), this.stretch * DENSE_WIDE)
      again.forEach((i, k) => { out[i] = secondReading(out[i], wide[k]) })
    }
    return out
  }

  async recognizeAt(crops, stretch, progress = () => {}) {
    // reader.py _recognize: [the readings, each line drawn `stretch` times as wide; each line's density]
    const asp = (c) => c.w / Math.max(c.h, 1)
    const ord = stableSort([...crops.keys()], (i) => asp(crops[i]))
    const out = new Array(crops.length), dense = new Array(crops.length).fill(0)
    const batch = this.recBatch || REC_BATCH         // the Nastaliq reader has none of its own
    for (let s = 0; s < ord.length; s += batch) {
      progress(s, ord.length)
      const chunk = ord.slice(s, s + batch)
      const widest = Math.max(...chunk.map((i) => asp(crops[i])))
      const bw = Math.min(Math.max(Math.ceil(REC_H * stretch * widest / 8) * 8, 16), pyRound(REC_MAX_W * stretch))
      const x = new Float32Array(chunk.length * 3 * REC_H * bw)
      chunk.forEach((i, k) => recPreprocess(crops[i], bw, x, k * 3 * REC_H * bw, stretch))
      const feeds = { [this.rec.inputNames[0]]: new this.ort.Tensor('float32', x, [chunk.length, 3, REC_H, bw]) }
      const res = (await this.rec.run(feeds))[this.rec.outputNames[0]]
      const [, T, C] = res.dims
      chunk.forEach((i, k) => {
        const p = res.data.subarray(k * T * C, (k + 1) * T * C)
        const tw = Math.min(Math.max(Math.ceil(REC_H * stretch * crops[i].w / Math.max(crops[i].h, 1)), 1), bw)
        const dropped = dropBareSigns(p, T, C, crops[i], this.table, tw, bw / T)
        dense[i] = density(p, T, C, tw / (bw / T))
        let r = ctcDecode(p, T, C, this.table)
        const spots = spotsOf(p, T, C, this.table, bw / T / tw)
        if (dropped && this.checks && r[2] !== null) r[2] = Math.min(r[2], NUM_DOUBT)
        if (this.words && r[0]) {
          const frames = []
          let prev = -1
          for (let t = 0; t < T; t++) {
            let bi = 0, bv = -Infinity
            for (let c = 0; c < C; c++) if (p[t * C + c] > bv) { bv = p[t * C + c]; bi = c }
            if (bi !== 0 && (t === 0 || bi !== prev)) frames.push(t)
            prev = bi
          }
          // the blank width at each space, for joining a word split at a non-joining letter: only if asked
          const gaps = () => spaceGaps(crops[i], r[0], frames, bw / T, tw)
          const [text, put] = this.words.fix(p, T, C, r[0], frames, gaps)
          r = [text, r[1], r[2], put]
        } else r = [...r, []]
        r.spots = spots
        out[i] = r
      })
    }
    return [out, dense]
  }

  async readLong(crop, first = null, depth = 0) {
    first = first || (await this.recognize([crop]))[0]
    const aspect = crop.w / Math.max(crop.h, 1)
    if (depth > 2 || aspect <= LONG_SOFT || (aspect <= LONG_HARD && first[1] >= LONG_OK)) return first
    const x = wordGap(crop)
    if (x === null) return first
    const a = await this.readLong(cols(crop, 0, x), null, depth + 1)
    const b = await this.readLong(cols(crop, x, crop.w), null, depth + 1)
    const ds = [a[2], b[2]].filter((v) => v !== null)
    const left = pyStrip(a[0]), right = pyStrip(b[0])          // the spans move with the text
    const sa = -(a[0].length - pyLstrip(a[0]).length)
    const sb = (left ? left.length + 1 : 0) - (b[0].length - pyLstrip(b[0]).length)
    const put = [...a[3].map(([s, e]) => [s + sa, e + sa]), ...b[3].map(([s, e]) => [s + sb, e + sb])]
    const joined = [pyStrip(left + ' ' + right), Math.min(a[1], b[1]), ds.length ? Math.min(...ds) : null, put]
    joined.spots = [...a.spots.map(([c, at]) => [c, at * x / crop.w]), ...b.spots.map(([c, at]) => [c, (x + at * (crop.w - x)) / crop.w])]
    return joined[1] > first[1] ? joined : first
  }

  unsure(text, fixed = []) {
    // fixed: the spans of the words the word model put in place of the reading; never shown as sure. Only those very
    // words, as reader._unsure: one set for the whole page flagged every copy of a word once fixed (46
    // of 175 words on a newspaper clipping, 2026-12-14).
    const spans = [...(this.lexicon ? this.lexicon.unsure(text) : []), ...fixed]
    for (const m of text.matchAll(/\ufffd+/g)) spans.push([m.index, m.index + m[0].length])
    const seen = new Set()
    return spans.filter(([a, b]) => !seen.has(`${a},${b}`) && seen.add(`${a},${b}`)).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  }

  async judge(crop) {
    // script.Finder.judge: [chance the line is Nastaliq, its ink's width over its height]
    const a = nastaliqInk(crop)
    if (!a) return [0, 0]
    const [x, W] = nastaliqWindow(a)
    const z = (await this.finder.run({ [this.finder.inputNames[0]]: new this.ort.Tensor('float32', x, [1, 1, NQ_H, W]) }))[this.finder.outputNames[0]].data[0]
    return [1 / (1 + Math.exp(-z)), a.w / NQ_H]
  }

  async markNastaliq(lines, crops) {
    // reader.mark_nastaliq: Line.nastaliq, and the score capped so that every later step shows the line as unsure
    if (!lines.length) return
    const pa = []
    for (const c of crops) pa.push(await this.judge(c))
    vote(pa.map((v) => v[0]), pa.map((v) => v[1]), lines.map((l) => l.text), lines.map((l) => l.conf)).forEach((f, i) => {
      if (f) { lines[i].nastaliq = true; lines[i].conf = Math.min(lines[i].conf, NASTALIQ_CONF) }
    })
    if (this.nr && this.nrOn) await this.readNastaliq(lines, crops)
  }

  async addNastaliq({ rec, dict, recMeta = null, sessionOptions = {} }) {
    // reader.py Reader(nastaliq_model=DIR): a second reader for the lines the finder marks, sharing the main reader's
    // letters, word list and word model (NASTALIQ_WORDS); no finder, ک/گ chooser or detector of its own
    if (!this.nastaliq) throw new Error('the Nastaliq reader needs the Nastaliq finder')
    const table = ['<blank>', ...dict.split('\n'), ' ']
    if (table.length !== this.table.length || table.some((c, i) => c !== this.table[i])) throw new Error("the Nastaliq reader's letter list is not the main reader's")
    const nr = Object.create(Reader.prototype)
    Object.assign(nr, { ort: this.ort, table: this.table, stretch: Number((recMeta || {}).stretch ?? 1.0), lexicon: this.lexicon,
                        words: NASTALIQ_WORDS ? this.words : null, kafgaf: null, checks: this.checks, reading: this.reading,
                        nastaliq: false, finder: null })
    nr.rec = await this.ort.InferenceSession.create(rec, sessionOptions)
    this.nr = nr; this.nrOn = true
  }

  useNastaliq(on) {
    // on: the lines the finder marks are read by the Nastaliq reader (once added); off: they stay pictures, as before
    if (on && !this.nr) throw new Error('no Nastaliq reader: addNastaliq first')
    this.nrOn = !!on
  }

  async readNastaliq(lines, crops) {
    // reader.read_nastaliq: the lines marked Nastaliq read again by the Nastaliq reader, in place: its text, every word
    // unsure, its own score in nread and the line's score still capped at NASTALIQ_CONF
    const which = [...lines.keys()].filter((k) => lines[k].nastaliq)
    if (!which.length) return
    const unknown = [0, 0, 0], done = []      // characters in words not in the word list, characters, words
    for (let s = 0; s < which.length; s += GIBBERISH_CHUNK) {
      // stop once the readings so far are mostly non-words: the rest keep the first reader's text and stay pictures
      if (unknown[2] >= GIBBERISH_SURE && gibberish(unknown)) break
      const part = which.slice(s, s + GIBBERISH_CHUNK)
      const firsts = await this.nr.recognize(part.map((k) => crops[k]))
      for (let j = 0; j < part.length; j++) {
        const k = part[j], first = await this.nr.readLong(crops[k], firsts[j])
        done.push(k)
        const old = lines[k], l = this.line(old.box, ...first, old.quad)
        // the same line changed in place: readPage keys its table cells by the object
        for (const f of ['text', 'weakestDigit', 'fixed', 'edition', 'proposed']) old[f] = l[f]
        old.spots = first.spots
        old.nread = l.conf; old.conf = Math.min(l.conf, NASTALIQ_CONF)
        const spans = new Map(l.unsure.map(([a, b]) => [`${a},${b}`, [a, b]]))
        for (const m of l.text.matchAll(/\S+/g)) spans.set(`${m.index},${m.index + m[0].length}`, [m.index, m.index + m[0].length])
        old.unsure = [...spans.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1])
        if (this.lexicon) {
          const ws = l.text.split(/\s+/).filter(Boolean)
          for (const [a, b] of this.lexicon.unsure(l.text)) unknown[0] += b - a
          unknown[1] += ws.reduce((a, w) => a + w.length, 0); unknown[2] += ws.length
        }
      }
    }
    if (gibberish(unknown)) for (const k of done) lines[k].nread = Math.min(lines[k].nread, NASTALIQ_CONF)
  }

  line(box, visual, conf, digit, put, quad = null) {     // reader._line
    const mended = this.checks ? visual.replace(DEGREE, '٬') : visual
    if (mended !== visual) { visual = mended; digit = digit === null ? NUM_DOUBT : Math.min(digit, NUM_DOUBT) }
    const text = this.finish(visual)
    if (this.checks && digit !== null && (SPLIT.test(text) || [...text.matchAll(PERCENT)].some((m) => oddPercent(m[1] || m[2])))) digit = Math.min(digit, NUM_DOUBT)
    const fixed = put.length ? spansPutIn(text, wordsPutIn(visual, put)) : []
    const l = { box, quad, text, conf, weakestDigit: digit, unsure: this.unsure(text, fixed), fixed, nastaliq: false, nread: null, bent: false, edition: '', proposed: [], raised: [] }
    if (this.kafgaf) {
      const [ed, sp] = this.kafgaf.propose(text)
      if (sp.length) {
        const seen = new Set()
        l.edition = ed; l.proposed = sp
        l.unsure = [...l.unsure, ...sp].filter(([a, b]) => !seen.has(`${a},${b}`) && seen.add(`${a},${b}`)).sort((a, b) => a[0] - b[0] || a[1] - b[1])
      }
    }
    return l
  }

  async readNumbers(crops) {
    // numbers.Numbers.one for each tall cut: a line at a time, BLANK px behind it
    const out = []
    for (const crop of crops) {
      const p = grey(crop), w = Math.max(8, pyRound(p.w * N.HIGH / p.h))
      const g = p.w === w && p.h === N.HIGH ? p : p.h > N.HIGH ? resizeArea(p, w, N.HIGH) : resizeLinear(p, w, N.HIGH)
      const W = Math.ceil((w + N.BLANK) / 8) * 8, x = new Float32Array(N.HIGH * W)
      for (let y = 0; y < N.HIGH; y++) for (let c = 0; c < w; c++) x[y * W + c] = Math.fround(g.data[y * w + c] / 127.5) - 1
      const res = (await this.numbers.run({ [this.numbers.inputNames[0]]: new this.ort.Tensor('float32', x, [1, 1, N.HIGH, W]) }))[this.numbers.outputNames[0]]
      const [, T, C] = res.dims
      out.push(N.decode(res.data, Math.max(1, Math.min(T, Math.ceil(w / 4))), C))
    }
    return out
  }

  async places(crop) {
    // reader.places: [[character, its middle as a share of the width]] as the reader emits them, left to right
    const w = Math.max(1, Math.ceil(REC_H * this.stretch * crop.w / Math.max(crop.h, 1))), bw = Math.max(16, Math.ceil(w / 8) * 8)
    const x = new Float32Array(3 * REC_H * bw)
    recPreprocess(crop, bw, x, 0, this.stretch)
    const res = (await this.rec.run({ [this.rec.inputNames[0]]: new this.ort.Tensor('float32', x, [1, 3, REC_H, bw]) }))[this.rec.outputNames[0]]
    const [, T, C] = res.dims, out = []
    let prev = 0
    for (let t = 0; t < T; t++) {
      let i = 0, v = -Infinity
      for (let c = 0; c < C; c++) if (res.data[t * C + c] > v) { v = res.data[t * C + c]; i = c }
      if (i && i !== prev) out.push([this.table[i], (t + 0.5) * bw / T / w])
      prev = i
    }
    return out
  }

  async secondNumbers(img, lines, crops, back = null) {
    // reader.second_numbers: the number reader's word on each line's numbers (weakestDigit) and its raised ones (raised), in place
    const some = [...lines.keys()].filter((k) => !lines[k].nastaliq)
    const got = await this.readNumbers(some.map((k) => cropQuad(img, N.taller(back ? move(lines[k].quad, back) : lines[k].quad))))
    for (let j = 0; j < some.length; j++) {
      const l = lines[some[j]], crop = crops[some[j]], [tokens, low, notes] = got[j]
      if (l.weakestDigit === null) for (const s of N.lost(l.text, tokens, low))
        if (!l.unsure.some((u) => u[0] === s[0] && u[1] === s[1])) l.unsure = [...l.unsure, s].sort((a, b) => a[0] - b[0] || a[1] - b[1])
      l.weakestDigit = N.weigh(this.reading(l.text), l.weakestDigit, tokens, low, DIGIT_CONF, NUM_DOUBT)
      if (!notes.some((n) => n[2] >= N.BOTH) && !/[\p{L}\p{Nl}\p{No}][»)\]]?\(?\p{Nd}{1,3}\)?(?!\p{Nd})/u.test(l.text)) continue
      const [text, raised, cuts] = N.marks(notes, await this.places(crop), l.text, (x) => foot(crop, x))
      l.raised = raised
      if (!cuts.length) continue
      if (l.edition) { l.raised = []; continue }       // the edition is a text of its own: such a line keeps its digits
      const fixed = N.shifted(l.fixed, cuts)
      Object.assign(l, { text, fixed, unsure: this.unsure(text, fixed) })       // «شد۴» was doubted for its digit; «شد» is a word
      if (![...text].some(isDecimal)) l.weakestDigit = null
    }
    N.repeated(lines)
  }

  // reader._missed_numbers: page numbers the line finder missed, or cut so close that nothing could be read in them
  // (pagenum.js): [[line, the lines it stands for]]
  async missedNumbers(img, ink, lines, back) {
    if (!this.pageNumbers || lines.length < 4 || !ink) return []
    const mh = Math.max(4.0, lowMid(lines.map((l) => l.box[3] - l.box[1]))), out = []
    const vain = lines.filter((l) => l.conf < 0.6 && l.box[2] - l.box[0] < 3 * mh)
    lines = lines.filter((l) => !vain.includes(l))
    if (lines.length < 4) return []
    const core = this.core && this.core.W === img.w && this.core.H === img.h ? this.core : null
    // in a read line's own quadrangle, and print in the finder's map: one of the two alone says little
    const taken = (b) => {
      const p = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]
      if (lines.some((l) => { const q = !l.bent && PN.signRoom(b, l.quad); return q && insidePoly(q, p) })) return true
      if (!lines.some((l) => insidePoly(l.quad, p))) return false
      if (!core) return true
      let q = PN.quad(b, 0)
      if (back) q = move(q, back)
      const [x0, y0, x1, y1] = bounds(q.map(([x, y]) => [x / core.sx, y / core.sy])).map(Math.trunc)
      let on = 0, n = 0
      for (let y = Math.max(0, y0); y <= Math.min(core.h - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(core.w - 1, x1); x++) { n++; on += core.data[y * core.w + x] }
      return !n || on / n >= 0.2
    }
    for (const b of PN.find(ink, lines.map((l) => [l.box, l.text]), mh, taken)) {
      const quads = PN.PADS.map((p) => PN.quad(b, p)), got = await this.recognize(quads.map((q) => cropQuad(img, back ? move(q, back) : q)))
      const ls = got.map((g, i) => this.line(bounds(quads[i]), ...g, quads[i])), k = PN.vote(ls.map((l) => [l.text, l.conf, l.weakestDigit]))
      if (k === null) continue
      // never shown as sure: of «۲۴۹» with its 9 in shadow all that is seen reads «۲۴»
      const l = Object.assign(ls[k], { won: true, unsure: [[0, ls[k].text.length]], weakestDigit: Math.min(ls[k].weakestDigit, NUM_DOUBT), spots: got[k].spots })
      const holds = ({ box: o }) => b[0] < (o[0] + o[2]) / 2 && (o[0] + o[2]) / 2 < b[2] && b[1] < (o[1] + o[3]) / 2 && (o[1] + o[3]) / 2 < b[3]
      out.push([l, vain.filter(holds)])
    }
    return out
  }

  finish(visual) {
    let t = ''
    for (const c of this.reading(visual)) t += FOLD[c] || c
    return t.replace(/ {2,}/g, ' ').trim()
  }

  async readLine(img, tight = false) {
    // reader.read_line: one line picture, cut to its ink unless `tight`
    const c = tight ? img : inkCrop(img)
    const first = await this.readLong(c)
    if (this.checks && first[2] !== null && cutNumber(c, first[0])) first[2] = Math.min(first[2], NUM_DOUBT)
    const l = this.line([0, 0, c.w, c.h], ...first)
    if (this.nastaliq) await this.markNastaliq([l], [c])
    return l
  }

  async readPage(img, progress = () => {}) {
    // reader.read_page
    progress('detect', 0, 1)
    let quads = await this.detect(img)
    // a photographed page: its map, and the facing page's strip as the lines on the sheet show it (flat.js); it looks first
    let strip = [null, null], drop = new Set()
    this.flat = null
    const map = this.sheet && this.core && this.core.W === img.w && this.core.H === img.h
    if (map) {
      const r = FL.find(img, quads, this.core)
      this.flat = r.flat; strip = r.cut; drop = new Set(quads.filter((_, i) => !r.keep[i]))
    }
    this.edges = this.edge && (!this.flat || (strip[0] === null && strip[1] === null)) ? edgeCuts(quads, img) : [null, null]
    if (this.edges[0] !== null || this.edges[1] !== null) {
      const [left, right] = this.edges, mid = (q) => { const b = bounds(q); return (b[0] + b[2]) / 2 }
      quads = quads.filter((q) => (left === null || mid(q) > left) && (right === null || mid(q) < right))
      if (this.flat) this.flat = FL.find(img, quads, this.core).flat
    }
    if (strip[0] !== null || strip[1] !== null) {
      quads = quads.filter((q) => !drop.has(q))
      this.edges = this.edges.map((a, i) => strip[i] ?? a)
    }
    // A turned page is put straight for everything that looks at positions: the boxes and the ink are turned, the
    // page is not searched again and the lines are still cut from the picture as given, each along its own box
    const turn = this.level ? pageAngle(quads) : 0
    let back = null, m = null, size = [img.w, img.h]
    if (Math.abs(turn) >= MIN_TURN) {
      [m, size] = turnMatrix(img.w, img.h, turn)
      back = invertAffine(m)
      quads = quads.map((q) => move(q, m))
    }
    this.turn = back ? { degrees: turn, matrix: m, back, size } : null
    const mh = Math.max(4.0, lowMid(quads.map((q) => bounds(q)).map((b) => b[3] - b[1])) || 0)
    const dense = quads.length >= 4 && (this.splitRules || (this.splitRules === null && newspaperLike(quads.map(bounds), mh)))
    // the page in grey, made once for the ink, the rules and the tables (it was made four times a page)
    let grey0 = null
    const greyOf = () => grey0 || (grey0 = grey(img))
    let ink = quads.length >= 4 ? adaptiveInk(greyOf(), 31, 15) : null       // pageInk; with fewer lines nothing below looks at it
    if (back && ink) ink = warpMask(ink, m, size[0], size[1])
    if (dense) {
      quads = splitAtRules(quads, rulePieces(ink, mh), mh, ink)
      quads = cutAtNeighbours(ink, quads, mh)
    }
    // the page in grey, put straight
    const upright = () => (back ? warpGrey(greyOf(), [m[0], m[1], [0, 0, 1]], size[0], size[1]) : greyOf())
    let rl = null, g = null
    this.rules = null
    if (this.ruled && !dense && quads.length >= 4) {
      g = upright()
      rl = findRules(g, quads, mh)
      rl.v = rl.v.filter((r) => ruleBeside(ink, r, mh, quads) >= R_GUTTER)        // not a scanner's streak (reader.py)
    }
    // tables are looked for on the page put straight, and moved back with the lines at the end (reader.py)
    this.tables = []; this.cellOf = []
    let owner = quads.map(() => null)
    if (this.findTables) {
      g = g || upright()
      this.tables = findTables(g, quads, g);
      [quads, owner] = cutLines(quads, this.tables, g, g)
    }
    if (rulesAny(rl)) {
      rl = this.rules = rulesWithout(rl, this.tables)
      const free = [...owner.keys()].filter((n) => owner[n] === null), cut = cutAtRules(free.map((n) => quads[n]), rl, mh)
      if (cut.length !== free.length) {
        quads = [...quads.filter((_, n) => owner[n] !== null), ...cut]
        owner = [...owner.filter((o) => o !== null), ...cut.map(() => null)]
      }
    } else rl = null
    if (!dense && this.columns && quads.length >= 4) {
      // a table's aligned gaps look like a gutter: its lines were cut at its cells already
      const free = [...owner.keys()].filter((n) => owner[n] === null), cut = cutJoinedColumns(ink, free.map((n) => quads[n]), this.ruled)
      if (cut.length !== free.length) {
        quads = [...quads.filter((_, n) => owner[n] !== null), ...cut]
        owner = [...owner.filter((o) => o !== null), ...cut.map(() => null)]
      }
    }
    // columns set close together: the gutters many rows show together, and the lines still joined over them cut
    let close = []
    if (this.columns && quads.length >= 4) {
      const free = [...owner.keys()].filter((n) => owner[n] === null)
      let cut
      [cut, close] = splitCloseColumns(ink, free.map((n) => quads[n]))
      if (cut.length !== free.length) {
        quads = [...quads.filter((_, n) => owner[n] !== null), ...cut]
        owner = [...owner.filter((o) => o !== null), ...cut.map(() => null)]
      }
    }
    // the text map only if it came from a picture of this size
    const core = this.curved && this.core && this.core.W === img.w && this.core.H === img.h ? this.core : null
    const cut = quads.map((q) => (core ? cropCurved(img, back ? move(q, back) : q, core) : [cropQuad(img, back ? move(q, back) : q), false]))
    const crops = cut.map((c) => c[0])
    const firsts = await this.recognize(crops, (i, n) => progress('read', i, n))
    let out = []
    const cell = new Map(), kept = []
    for (let i = 0; i < quads.length; i++) {
      const q = quads[i], got = await this.readLong(crops[i], firsts[i]), l = this.line(bounds(q), ...got, q)
      l.spots = got.spots
      l.bent = cut[i][1]
      const o = owner[i]        // a lone dash is sometimes read as «۰»; its shape says what it is (reader.py)
      if (o && this.tables[o[0]].cells[o[1]].dash && !/^[-–—ـ]*$/.test(l.text.trim())) Object.assign(l, { text: '-', unsure: [[0, 1]], weakestDigit: null, notes: [], fixed: [] })
      if (l.text.trim()) { out.push(l); cell.set(l, owner[i]); kept.push(crops[i]) }
    }
    if (this.nastaliq) await this.markNastaliq(out, kept)
    if (this.numbers) await this.secondNumbers(img, out, kept, back)
    let won = await this.missedNumbers(img, ink, out.filter((l) => !cell.get(l)), back)
    if (won.length && this.flat) {
      // on the sheet put flat the facing page's number stands beside the paper: not this page's
      FL.layLines(this.flat, won.map(([l]) => l), this.core, back)
      won = won.filter(([l]) => -mh < (l.sheet[0] + l.sheet[2]) / 2 && (l.sheet[0] + l.sheet[2]) / 2 < this.flat.shape[1] + mh)
    }
    out = out.filter((q) => !won.some(([, vain]) => vain.includes(q)))
    progress('order', 1, 1)
    let rules = ink ? verticalRules(ink, out) : []
    if (this.columns && this.flat) {                         // ordered as it stands on the sheet put flat
      let ruled
      FL.layLines(this.flat, out, this.core, back);
      [ruled, rules] = FL.layRules(this.flat, rl, rules, size[1], back)
      out = readingOrder(out, rules, { width: this.flat.shape[1], text: (l) => l.text, ruled, shades: null, box: (l) => l.sheet })
    } else if (this.columns) {
      const low = this.level ? keystone(out.map((l) => l.quad), mh) : null
      const flat = low && new Map(out.map((l) => [l, flatBox(l.quad, low)]))
      // (a keystone moves the boxes up and down only, so the picture's x is the boxes' x)
      const shades = this.shade && !dense && out.length >= 2 ? foldShades(g || upright()) : null
      out = readingOrder(out, rules, { width: size[0], text: (l) => l.text, ruled: low && rl ? flattenedRules(rl, low) : rl, shades, close,
                                       ...(low ? { box: (l) => flat.get(l) } : {}) })
    } else out = readingOrder(out, rules, { narrow: false })
    if (this.tables.length) {
      let own
      [this.tables, own] = dropForms(this.tables, out, out.map((l) => cell.get(l)));
      [out, this.cellOf] = inTableOrder(out, own, this.tables)
    } else this.cellOf = out.map(() => null)
    for (const [l] of won) {
      const i = PN.slot(out.map((q) => q.sheet || q.box), l.sheet || l.box)
      out.splice(i, 0, l); this.cellOf.splice(i, 0, null)
    }
    if (back) {
      for (const l of out) {                                // back to where the line stands in the picture
        l.quad = move(l.quad, back).map(([x, y]) => [Math.min(Math.max(x, 0), img.w - 1), Math.min(Math.max(y, 0), img.h - 1)])
        l.box = bounds(l.quad)
      }
      for (const t of this.tables) for (const c of [t, ...t.cells]) { c.quad = move(c.quad, back); c.box = bounds(c.quad) }
    }
    return out
  }
}

// What a reader is unsure of, as khatkhan/__main__.py marks it: [[start, end]] of the line's text
export function flagged(line) {
  const spans = line.unsure.slice()
  if (line.weakestDigit !== null && line.weakestDigit < DIGIT_CONF)
    for (const m of line.text.matchAll(/\S*\p{Nd}\S*/gu)) spans.push([m.index, m.index + m[0].length])
  spans.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const out = []
  let last = 0
  for (const [a, b] of spans) { if (a < last) continue; out.push([a, b]); last = b }
  return out
}
