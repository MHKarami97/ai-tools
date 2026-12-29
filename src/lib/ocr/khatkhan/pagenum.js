// A page number the line finder missed, read after all: khatkhan/pagenum.py for the browser; why each limit is what it
// is stands there.
//
//   const boxes = find(ink, lines, mh, taken)     // small print standing alone in the page's first or last row
//   vote(readings)                                // which of its readings is the page's number, or null
//
// ink: { w, h, data } of 0 and 1; lines: [[upright box, text]]; taken(box): is it part of a line that is read already?
import { opening, dilate, components } from './khatkhan.js'

export const PADS = [0.25, 0.4, 0.6], SURE = 0.9, LEAST = 0.5, LONE = 0.85, ALONE = 0.9, SIGN = 0.4, TOUCH = 0.3, MOST = 3, SHORT = 60

export function number(text) {
  const m = /^[^\p{L}\p{N}]{0,3}(\p{Nd}{1,4})[^\p{L}\p{N}]{0,3}$/u.exec(text.trim())
  return m && /[^0۰٠]/u.test(m[1]) ? m[1] : null
}

export function numbered(text) {
  const t = text.trim()
  return number(t) !== null || ([...t].length <= SHORT && /^[^\p{L}\p{N}]*\p{Nd}|\p{Nd}[^\p{L}\p{N}]*$/u.test(t))
}

export function find(ink, lines, mh, taken) {
  const { w: W, h: H } = ink, mid = (v) => v[0][1] + v[0][3]
  const x0 = Math.min(...lines.map(([b]) => b[0])) - mh, x1 = Math.max(...lines.map(([b]) => b[2])) + mh, out = []
  const first = lines.reduce((a, l) => (mid(l) < mid(a) ? l : a)), last = lines.reduce((a, l) => (mid(l) > mid(a) ? l : a))
  for (const [end, [row]] of [[0, first], [1, last]]) {
    if (lines.some(([b, t]) => Math.min(b[3], row[3]) - Math.max(b[1], row[1]) > 0.3 * Math.min(b[3] - b[1], row[3] - row[1]) && numbered(t))) continue
    const [a, z] = end ? [row[1] - 0.7 * mh, row[3] + 3 * mh] : [row[1] - 3 * mh, row[3] + 0.7 * mh]
    const s = Math.max(0, Math.trunc(a)), t = Math.min(H, Math.trunc(z)), u = Math.max(0, Math.trunc(x0)), v = Math.min(W, Math.trunc(x1))
    if (t - s < 3 || v - u < 3) continue
    const w = v - u, h = t - s, d = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0, o = (y + s) * W + u; x < w; x++) d[y * w + x] = ink.data[o + x] ? 1 : 0
    const sub = { w, h, data: d }, long = dilate(opening(sub, Math.max(12, Math.trunc(1.2 * mh)), 1), 1, 3)      // the head's rule is not the number's
    for (let i = 0; i < d.length; i++) if (long.data[i]) d[i] = 0
    // letters and digits of one piece joined over the gaps between them
    const k = Math.max(1, Math.trunc(0.35 * mh)), own = [], m = Math.trunc(ALONE * mh)
    const count = (xa, ya, xb, yb) => { let n = 0; for (let y = ya; y < yb; y++) for (let x = Math.max(0, xa); x < Math.min(w, xb); x++) n += d[y * w + x]; return n }
    const right = (c) => c.x1 - c.x0 + 1 <= 5 * mh && c.y1 - c.y0 + 1 <= 2 * mh
    for (const c of components(dilate(sub, k, Math.max(1, Math.floor(k / 3))).data, w, h, right, true)) {
      let xa = w, ya = h, xb = -1, yb = -1, area = 0
      for (const p of c.px) if (d[p]) {
        const x = p % w, y = (p - x) / w
        if (x < xa) xa = x; if (x > xb) xb = x; if (y < ya) ya = y; if (y > yb) yb = y
        area++
      }
      if (!area) continue
      const cw = xb - xa + 1, ch = yb - ya + 1
      if (ch < 0.2 * mh || ch > 1.3 * mh || cw < 0.08 * mh || cw > 4 * mh || (area > 0.8 * cw * ch && ch < 1.8 * cw) || area < 0.12 * cw * ch) continue
      if (ya <= 0 || ya + ch >= h) continue                 // cut by the band: a part of something larger
      // alone: the white beside it, a speck of dust let pass
      if (count(xa - m, ya, xa, ya + ch) + count(xa + cw, ya, xa + cw + m, ya + ch) > 0.02 * mh * mh) continue
      const q = [u + xa, s + ya, u + xa + cw, s + ya + ch]
      if (!taken(q)) own.push(q)
    }
    if (own.length <= MOST) out.push(...own)                // more is a dirty scan
  }
  return out
}

export function quad(b, pad) {
  const p = pad * (b[3] - b[1])
  return [[b[0] - p, b[1] - p], [b[2] + p, b[1] - p], [b[2] + p, b[3] + p], [b[0] - p, b[3] + p]]
}

// is the small print at b a sign of this much larger line? [the line widened over and under it, or null]
export function signRoom(b, q) {
  const a = [q[3][0] - q[0][0], q[3][1] - q[0][1]], z = [q[2][0] - q[1][0], q[2][1] - q[1][1]]
  if (b[3] - b[1] >= SIGN * (Math.hypot(...a) + Math.hypot(...z)) / 2) return null
  const to = (p, v, k) => [p[0] + k * v[0], p[1] + k * v[1]]
  return [to(q[0], a, -TOUCH), to(q[1], z, -TOUCH), to(q[2], z, TOUCH), to(q[3], a, TOUCH)]
}

// where the number at b goes among the lines, whose order is settled without it: pagenum.slot
export function slot(boxes, b) {
  const x = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2, midX = (q) => (q[0] + q[2]) / 2, midY = (q) => (q[1] + q[3]) / 2
  const away = (q) => Math.max(q[0] - b[2], b[0] - q[2], 0.0), least = (some, f) => some.reduce((a, i) => (f(boxes[i]) < f(boxes[a]) ? i : a))
  const row = [...boxes.keys()].filter((i) => { const q = boxes[i]; return Math.min(q[3], b[3]) - Math.max(q[1], b[1]) > 0.3 * Math.min(q[3] - q[1], b[3] - b[1]) })
  if (row.length) { const i = least(row, away); return x > midX(boxes[i]) ? i : i + 1 }
  const i = least([...boxes.keys()], (q) => away(q) + Math.abs(midY(q) - y))
  return y < midY(boxes[i]) ? i : i + 1
}

// readings: [[text, score, weakest digit]] of each cut: they all are the same number, or none is
export function vote(readings) {
  const a = number(readings[0][0])
  if (a === null || readings.some(([t]) => number(t) !== a)) return null
  const v = readings.map((r) => r[1]), least = Math.min(...v, ...readings.map((r) => r[2] || 0)), best = Math.max(...v)
  return least < (a.length === 1 ? LONE : LEAST) || best < SURE ? null : v.indexOf(best)
}

