// The photographed page put flat: a port of khatkhan/flat.py, which says how and why. Pure JavaScript with no DOM.
//
//   const { flat, keep, cut } = find(img, quads, core)      // Flat or null; which quads to keep; where a strip was cut
//   flat.toFlat([x, y])      photo -> sheet;   flat.toPhoto([x, y])   sheet -> photo;   flat.warp(img)   the sheet's picture
//
// img: { w, h, c: 3, data } RGB; core: the detector's text map { data, w, h, sx, sy } of khatkhan.js. The numbers are
// numpy's; only pixels differ a little (OpenCV blurs 8-bit pictures in fixed point).
import { pageAngle, grey, newspaperLike, facingPages, shadedFold, foldShades, perspective, inv3, solve } from './khatkhan.js'

const FOCAL = 0.85, LONG = 5.0, LINES = 6, DEGREE = 5, STIFF = [0, 1e-5, 1e-4, 1e-3, 3e-3, 1e-2], FIT = 0.22
const LIMIT_BEND = 0.45, LIMIT_SIDE = 1.7, LIMIT_PHOTO = 0.4, SIDE_TOL = 0.4, SIDE_MANY = 0.5, CHANCE = 0.01, N = 65
const STRIP = 0.45, FREE = 3.0, SLOPE = 0.03, SCRAP = 0.25, MARGIN = 0.12
const EDGE_DARK = 0.74, EDGE_LIGHT = 1.3, EDGE_STEP = 0.12, EDGE_SHARE = 0.6

const clip = (v, a, b) => (v < a ? a : v > b ? b : v)
const range = (n) => Array.from({ length: n }, (_, i) => i)
const linspace = (a, b, n) => range(n).map((i) => a + (b - a) * i / (n - 1))
const sum = (v) => { let s = 0; for (const x of v) s += x; return s }
const mean = (v) => sum(v) / v.length
const least = (v) => { let m = Infinity; for (const x of v) if (x < m) m = x; return m }
const most = (v) => { let m = -Infinity; for (const x of v) if (x > m) m = x; return m }
const ptp = (v) => most(v) - least(v)
const rint = (x) => { const f = Math.floor(x), d = x - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1) }
function percentile(v, q) {                                    // numpy's, linear
  const a = Float64Array.from(v).sort(), k = (a.length - 1) * q / 100, i = Math.floor(k)
  return i + 1 < a.length ? a[i] + (k - i) * (a[i + 1] - a[i]) : a[i]
}
const median = (v) => percentile(v, 50)
const mid2 = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1])
const through = (M, x, y) => { const z = M[2][0] * x + M[2][1] * y + M[2][2]; return [(M[0][0] * x + M[0][1] * y + M[0][2]) / z, (M[1][0] * x + M[1][1] * y + M[1][2]) / z] }

export function middles(core, quads) {
  // for each line box the middle of its text: { p: [[x, y]] in the photo, up, down } or null (flat.middles)
  const f = Math.fround, scale = [core.sx, core.sy]
  return quads.map((q0) => {
    const q = q0.map(([x, y]) => [f(x), f(y)])
    const w = Math.max(Math.trunc(Math.max(dist(q[0], q[1]), dist(q[2], q[3])) / scale[0]), 1)
    const h = Math.max(Math.trunc(Math.max(dist(q[0], q[3]), dist(q[1], q[2])) / scale[1]), 1)
    if (w < 3 * h || h < 3) return null
    const back = inv3(perspective(q.map(([x, y]) => [f(x / f(scale[0])), f(y / f(scale[1]))]), [[0, 0], [w, 0], [w, h], [0, h]]))
    const on = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const [a, b] = through(back, x, y), sx = rint(a), sy = rint(b)
      if (sx >= 0 && sy >= 0 && sx < core.w && sy < core.h && core.data[sy * core.w + sx]) on[y * w + x] = 1
    }
    // the largest piece, 8-connected
    const lab = new Int32Array(w * h), st = []
    let n = 0, best = 0, bestArea = 0, bestW = 0
    for (let s = 0; s < w * h; s++) {
      if (!on[s] || lab[s]) continue
      n++; lab[s] = n; st.push(s)
      let area = 0, x0 = w, x1 = -1
      while (st.length) {
        const p = st.pop(), x = p % w, y = (p - x) / w
        area++; if (x < x0) x0 = x; if (x > x1) x1 = x
        for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
          const r = yy * w + xx
          if (on[r] && !lab[r]) { lab[r] = n; st.push(r) }
        }
      }
      if (area > bestArea) { bestArea = area; best = n; bestW = x1 - x0 + 1 }
    }
    if (!n || bestW < 0.6 * w) return null
    const cols = [], mid = [], tall = []
    for (let x = 0; x < w; x++) {
      let top = -1, bot = -1
      for (let y = 0; y < h; y++) if (lab[y * w + x] === best) { if (top < 0) top = y; bot = y }
      if (top >= 0) { cols.push(x); mid.push((top + bot + 1) / 2); tall.push(bot - top + 1) }
    }
    const b = Math.max(3, rint(1.5 * median(tall))), x = [], y = []
    for (let i = 0; i < Math.ceil(w / b); i++) {
      const s = range(cols.length).filter((k) => cols[k] >= i * b && cols[k] < (i + 1) * b)
      if (s.length >= Math.max(2, Math.floor(b / 2))) { x.push(mean(s.map((k) => cols[k])) + 0.5); y.push(median(s.map((k) => mid[k]))) }
    }
    if (x.length < 4) return null
    return { p: x.map((v, i) => { const [a, c] = through(back, v, y[i]); return [a * scale[0], c * scale[1]] }), up: least(y) * scale[1], down: (h - most(y)) * scale[1] }
  })
}

function powers(z, n) {                                         // [z ** 1..n, going on straight past |z| > 1]
  const c = clip(z, -1, 1), out = []
  for (let k = 1; k <= n; k++) out.push(c ** k + k * c ** (k - 1) * (z - c))
  return out
}

function polyline(v, x) {                                       // np.polyfit(v, x, 1) -> [slope, value at 0]
  const mv = mean(v), mx = mean(x)
  let a = 0, b = 0
  for (let i = 0; i < v.length; i++) { a += (v[i] - mv) * (x[i] - mx); b += (v[i] - mv) ** 2 }
  return [a / b, mx - a / b * mv]
}

function side(x, v, mh, sign) {
  // [a, b, sure]: the margin x = a + b v most line ends lie on, or null (flat._side)
  const n = x.length, span = n ? ptp(v) : 0
  if (n < 4 || span < 6 * mh) return null
  const mid = median(v), mx = median(x)
  let best = null, top = -Infinity
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (Math.abs(v[i] - v[j]) < 0.25 * span) continue
    const b = (x[i] - x[j]) / (v[i] - v[j])
    if (!(Math.abs(b) <= 0.5)) continue
    const a = x[i] - b * v[i]
    let w = 0
    for (let k = 0; k < n; k++) w += clip(1 - ((x[k] - a - b * v[k]) / (SIDE_TOL * mh)) ** 2, 0, 1)
    w += 0.02 * n * sign * (a + b * mid - mx) / mh / 5
    if (w > top) { top = w; best = [a, b] }
  }
  if (!best) return null
  let [a, b] = best
  const near = () => range(n).filter((k) => Math.abs(x[k] - a - b * v[k]) <= SIDE_TOL * mh)
  let on = near()
  for (let t = 0; t < 3; t++) {
    if (on.length < Math.max(4, SIDE_MANY * n) || ptp(on.map((k) => v[k])) < 0.4 * span) return null
    ;[b, a] = polyline(on.map((k) => v[k]), on.map((k) => x[k]))
    on = near()
  }
  // how likely is it by chance, for ends strewn as widely as these?
  const k = on.length, p = 2 * SIDE_TOL * mh / Math.max(1e-6, percentile(x, 90) - percentile(x, 10))
  let sure = k >= 0.8 * n
  if (!sure && p < 1) {
    let s = 0
    for (let j = k - 2; j < n - 1; j++) {
      let c = 1                                                 // n - 2 over j
      for (let i = 0; i < j; i++) c = c * (n - 2 - i) / (i + 1)
      s += c * p ** j * (1 - p) ** (n - 2 - j)
    }
    sure = n * (n - 1) / 2 * s <= CHANCE
  }
  return [a, b, sure]
}

function table(x, a, b) {                                       // np.interp that goes on straight past both ends
  const n = a.length
  if (x < a[0]) return b[0] + (x - a[0]) * (b[1] - b[0]) / (a[1] - a[0])
  if (x > a[n - 1]) return b[n - 1] + (x - a[n - 1]) * (b[n - 1] - b[n - 2]) / (a[n - 1] - a[n - 2])
  let lo = 0, hi = n - 1
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m; else hi = m }
  return b[lo] + (x - a[lo]) * (b[hi] - b[lo]) / (a[hi] - a[lo])
}

const KEYS = ['turn', 'size', 'cx', 'hx', 'v0', 'hv', 'p0', 'p1', 'left', 'right', 'u', 'xs', 'v', 'ys', 'box']

export class Flat {
  constructor(d) { Object.assign(this, d) }

  toDict() {
    const r = (v) => Math.round(v * 1e6) / 1e6
    return Object.fromEntries(KEYS.map((k) => [k, Array.isArray(this[k]) ? this[k].map(r) : r(this[k])]))
  }

  level([x, y], back = false) {                                 // the photo turned level about its middle, and back
    const a = this.turn * Math.PI / 180 * (back ? 1 : -1), c = Math.cos(a), s = Math.sin(a), mx = this.size[0] / 2, my = this.size[1] / 2
    const dx = x - mx, dy = y - my
    return [c * dx - s * dy + mx, s * dx + c * dy + my]
  }

  family(x) {
    const P = powers((x - this.cx) / this.hx, this.p0.length)
    let a = 0, b = 0
    for (let i = 0; i < P.length; i++) { a += P[i] * this.p0[i]; b += P[i] * this.p1[i] }
    return [a, b]
  }

  sides(v) {
    const { left: l, right: r } = this, at = l[0] + l[1] * v
    return [at, Math.max(r[0] + r[1] * v - at, 0.3 * (r[0] - l[0] + (r[1] - l[1]) * this.v0))]
  }

  toFlat(p) {
    const [x, y] = this.level(p), [a, b] = this.family(x)
    const v = (y - a + b * this.v0 / this.hv) / Math.max(0.3, 1 + b / this.hv), [l, w] = this.sides(v)
    return [table((x - l) / w, this.u, this.xs) - this.box[0], table(v, this.v, this.ys) - this.box[1]]
  }

  toPhoto([px, py]) {
    const u = table(px + this.box[0], this.xs, this.u), v = table(py + this.box[1], this.ys, this.v), [l, w] = this.sides(v)
    const x = l + u * w, [a, b] = this.family(x)
    return this.level([x, v + a + b * (v - this.v0) / this.hv], true)
  }

  get shape() {                                                 // [height, width] of the sheet in pixels
    return [Math.max(1, rint(this.box[3] - this.box[1])), Math.max(1, rint(this.box[2] - this.box[0]))]
  }

  warp(img, step = 16) {
    // the picture of the sheet: the map worked out every `step` pixels and drawn out between; what the photo does not
    // show is the paper's colour
    const [h, w] = this.shape, gw = Math.floor(w / step) + 2, gh = Math.floor(h / step) + 2, c = img.c || 3, d = img.data, W = img.w, H = img.h
    const gx = new Float32Array(gw * gh), gy = new Float32Array(gw * gh), px = range(c).map(() => new Uint8Array(gw * gh))
    for (let j = 0, k = 0; j < gh; j++) for (let i = 0; i < gw; i++, k++) {
      const [x, y] = this.toPhoto([i * step, j * step])
      gx[k] = x; gy[k] = y
      const o = c * (clip(rint(y), 0, H - 1) * W + clip(rint(x), 0, W - 1))
      for (let ch = 0; ch < c; ch++) px[ch][k] = d[o + ch]
    }
    const fill = px.map((v) => Math.min(255, rint(median(v)))), out = new Uint8Array(w * h * c), four = new Float64Array(4)
    for (let y = 0, o = 0; y < h; y++) {
      const j = Math.floor(y / step), fy = (y - j * step) / step
      for (let x = 0; x < w; x++, o += c) {
        const i = Math.floor(x / step), fx = (x - i * step) / step, k = j * gw + i
        const a = (1 - fx) * (1 - fy), b = fx * (1 - fy), e = (1 - fx) * fy, g = fx * fy
        const sx = a * gx[k] + b * gx[k + 1] + e * gx[k + gw] + g * gx[k + gw + 1], sy = a * gy[k] + b * gy[k + 1] + e * gy[k + gw] + g * gy[k + gw + 1]
        const x0 = Math.floor(sx), y0 = Math.floor(sy), tx = sx - x0, ty = sy - y0
        const p00 = (1 - tx) * (1 - ty), p01 = tx * (1 - ty), p10 = (1 - tx) * ty, p11 = tx * ty
        if (x0 >= 0 && y0 >= 0 && x0 + 1 < W && y0 + 1 < H) {
          const q = c * (y0 * W + x0), r = q + c * W
          for (let ch = 0; ch < c; ch++) out[o + ch] = p00 * d[q + ch] + p01 * d[q + c + ch] + p10 * d[r + ch] + p11 * d[r + c + ch] + 0.5
        } else for (let ch = 0; ch < c; ch++) {
          for (let m = 0; m < 4; m++) {
            const xx = x0 + (m & 1), yy = y0 + (m >> 1)
            four[m] = xx >= 0 && yy >= 0 && xx < W && yy < H ? d[c * (yy * W + xx) + ch] : fill[ch]
          }
          out[o + ch] = p00 * four[0] + p01 * four[1] + p10 * four[2] + p11 * four[3] + 0.5
        }
      }
    }
    return { w, h, c, data: out }
  }

  line(q, mid) {
    // the upright box on the sheet of a line with box q in the photo and `mid` from middles()
    if (!mid) {
      const f = [...q, ...q.map((p, i) => mid2(p, q[(i + 1) % 4]))].map((p) => this.toFlat(p))
      return [(f[0][0] + f[3][0]) / 2, (f[0][1] + f[1][1] + f[4][1]) / 3, (f[1][0] + f[2][0]) / 2, (f[2][1] + f[3][1] + f[6][1]) / 3]
    }
    const { p, up, down } = mid
    let t = [q[1][0] - q[0][0] + q[2][0] - q[3][0], q[1][1] - q[0][1] + q[2][1] - q[3][1]]
    const s = Math.max(1e-6, Math.hypot(...t))
    t = [t[0] / s, t[1] / s]                                    // along the box, and down it
    const n = [-t[1], t[0]], y = median(p.map((v) => this.toFlat(v)[1]))
    const [a, b] = [-up, down].map((d) => median(p.map((v) => this.toFlat([v[0] + n[0] * d, v[1] + n[1] * d])[1])) - y)
    const p0 = p[0], p1 = p[p.length - 1], ql = mid2(q[0], q[3]), qr = mid2(q[1], q[2])
    const dl = Math.max(0, (p0[0] - ql[0]) * t[0] + (p0[1] - ql[1]) * t[1]), dr = Math.max(0, (qr[0] - p1[0]) * t[0] + (qr[1] - p1[1]) * t[1])
    return [this.toFlat([p0[0] - t[0] * dl, p0[1] - t[1] * dl])[0], y + a, this.toFlat([p1[0] + t[0] * dr, p1[1] + t[1] * dr])[0], y + b]
  }
}

function fit(size, quads, mids, mh) {
  // { f, bend, side } or null (flat.fit)
  const f = new Flat({ turn: pageAngle(quads), size: [...size] })
  const use = range(mids.length).filter((i) => mids[i] && ptp(mids[i].p.map((p) => p[0])) >= LONG * mh)
  if (use.length < LINES) return null
  const P = use.map((i) => mids[i].p.map((p) => f.level(p))), x = [], y = [], own = []
  P.forEach((ps, k) => ps.forEach((p) => { x.push(p[0]); y.push(p[1]); own.push(k) }))
  const lo = least(x), hi = most(x), K = P.length, M = x.length
  f.cx = (lo + hi) / 2; f.hx = Math.max(1, (hi - lo) / 2)
  const m = P.map((ps) => median(ps.map((p) => p[1])))
  f.v0 = (least(m) + most(m)) / 2; f.hv = Math.max(1, ptp(m) / 2)
  if (f.hv < 3 * mh) return null
  const pw = x.map((v) => powers((v - f.cx) / f.hx, DEGREE)), D = 2 * DEGREE
  let v = m.slice(), wt = new Float64Array(M).fill(1), p = null, r = null
  for (let it = 0; it < 8; it++) {
    const A = pw.map((q, i) => { const eta = (v[own[i]] - f.v0) / f.hv; return [...q, ...q.map((z) => z * eta)] })
    // each line's own height taken out
    const wsum = new Float64Array(K), am = range(K).map(() => new Float64Array(D)), ym = new Float64Array(K)
    for (let i = 0; i < M; i++) { const k = own[i], w = wt[i]; wsum[k] += w; ym[k] += y[i] * w; for (let c = 0; c < D; c++) am[k][c] += A[i][c] * w }
    for (let k = 0; k < K; k++) { const w = Math.max(1e-9, wsum[k]); ym[k] /= w; for (let c = 0; c < D; c++) am[k][c] /= w }
    const S = range(D).map(() => new Array(D).fill(0)), b = new Array(D).fill(0), Ac = A.map((q, i) => q.map((z, c) => z - am[own[i]][c])), yc = y.map((z, i) => z - ym[own[i]])
    for (let i = 0; i < M; i++) for (let c = 0; c < D; c++) {
      const w = wt[i] * Ac[i][c]
      b[c] += w * yc[i]
      for (let e = 0; e < D; e++) S[c][e] += w * Ac[i][e]
    }
    for (let c = 0; c < D; c++) S[c][c] += STIFF[Math.min(c % DEGREE, 5)] * M + 1e-9
    p = solve(S, b)
    r = yc.map((z, i) => z - Ac[i].reduce((s, q, c) => s + q * p[c], 0))
    const top = new Float64Array(K)
    for (let i = 0; i < M; i++) top[own[i]] += (y[i] - A[i].reduce((s, q, c) => s + q * p[c], 0)) * wt[i]
    v = range(K).map((k) => top[k] / Math.max(1e-9, wsum[k]))
    const s = Math.max(0.03 * mh, median(r.map(Math.abs)))
    wt = Float64Array.from(r, (z) => 1 / (1 + (z / (3 * s)) ** 2))
  }
  f.p0 = p.slice(0, DEGREE); f.p1 = p.slice(DEGREE)
  if (median(r.map(Math.abs)) > FIT * mh) return null
  const b = linspace(-1, 1, N).map((z) => 1 + powers(z, DEGREE).reduce((s, q, c) => s + q * f.p1[c], 0) / f.hv)
  if (least(b) < 0.45 || most(b) > 2.2) return null
  const bend = most(P.map((ps) => { const a = mean(ps.map((q) => q[1])); return most(ps.map((q) => Math.abs(q[1] - a))) })) / mh
  // the margins, from the ends of the long lines at their own heights; of two lines on a row the outer one's
  const xl = use.map((i) => f.level(mid2(quads[i][0], quads[i][3]))[0]), xr = use.map((i) => f.level(mid2(quads[i][1], quads[i][2]))[0])
  const row = (i, j) => Math.abs(v[i] - v[j]) < 0.5 * mh, all = range(K)
  const ol = all.filter((i) => !all.some((j) => row(i, j) && xl[j] < xl[i] - mh)), or = all.filter((i) => !all.some((j) => row(i, j) && xr[j] > xr[i] + mh))
  let left = side(ol.map((i) => xl[i]), ol.map((i) => v[i]), mh, -1), right = side(or.map((i) => xr[i]), or.map((i) => v[i]), mh, 1)
  f.seen = [!!left, !!right]
  const sure = [left, right].filter((q) => q && q[2]).map((q) => Math.abs(q[1]))
  if (!left) { const s = right ? right[1] : 0; left = [percentile(xl, 10) - s * f.v0, s] }
  if (!right) { const s = f.seen[0] ? left[1] : 0; right = [percentile(xr, 90) - s * f.v0, s] }
  f.left = left.slice(0, 2); f.right = right.slice(0, 2)
  let lean = (sure.length ? most(sure) : 0) * 2 * f.hv / mh
  if (!(f.seen[0] && f.seen[1]) && bend < LIMIT_PHOTO * LIMIT_BEND) lean = 0
  tables(f)
  return { f, bend, side: lean }
}

function tables(f) {
  // the two one-way tables: across the page u to pixels of the sheet, and down it v to pixels (flat._tables)
  const [W, H] = f.size, F = FOCAL * Math.max(W, H), w = (v) => f.right[0] - f.left[0] + (f.right[1] - f.left[1]) * v
  const w0 = w(f.v0), g = -(f.right[1] - f.left[1]) / w0, y0 = f.v0 - H / 2, t = g ? Math.atan2(g * F, 1 + g * y0) : 0
  const slant = Math.min(1, Math.max(0.6, Math.cos(t) - y0 / F * Math.sin(t)))
  f.v = linspace(f.v0 - 1.6 * f.hv, f.v0 + 1.6 * f.hv, N)
  const k = f.v.map((v) => clip(w(v) / w0, 0.5, 2) ** -2 / slant)
  const add = (n, step) => { const o = [0]; for (let i = 1; i < n; i++) o.push(o[i - 1] + step(i)); return o }
  const zero = (o, z) => o.map((q) => q - z)
  f.ys = add(N, (i) => (k[i] + k[i - 1]) / 2 * (f.v[i] - f.v[i - 1]))
  f.ys = zero(f.ys, table(f.v0, f.v, f.ys))
  f.u = linspace(-0.3, 1.3, N)
  const l = f.left[0] + f.left[1] * f.v0, xz = f.u.map((u) => { const x = l + u * w0, b = clip(1 + f.family(x)[1] / f.hv, 0.45, 2.2); return [(x - W / 2) / b, F / b] })
  f.xs = add(N, (i) => Math.max(1e-3, Math.hypot(xz[i][0] - xz[i - 1][0], xz[i][1] - xz[i - 1][1])))
  f.xs = zero(f.xs, table(0, f.u, f.xs))
  f.box = [0, 0, 1, 1]
}

// cv2.GaussianBlur of a grey picture, its size from sigma, the edge reflected (in floating point: a level apart at most),
// worked out only at the pixels asked for: the whole of a 4-megapixel photo cost more than all the rest of the map
function blurred(g, sigma) {
  const n = rint(sigma * 6 + 1) | 1, r = n >> 1, { w, h, data } = g, k = new Float64Array(n), known = new Uint16Array(w * h)
  let s = 0
  for (let i = 0; i < n; i++) { k[i] = Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)); s += k[i] }
  for (let i = 0; i < n; i++) k[i] /= s
  const at = (i, m) => { if (m === 1) return 0; while (i < 0 || i >= m) i = i < 0 ? -i : 2 * m - 2 - i; return i }
  const work = (x, y) => {
    const inside = x >= r && x < w - r
    let v = 0
    for (let j = 0; j < n; j++) {
      const o = at(y + j - r, h) * w
      let q = 0
      if (inside) for (let i = 0, p = o + x - r; i < n; i++, p++) q += k[i] * data[p]
      else for (let i = 0; i < n; i++) q += k[i] * data[o + at(x + i - r, w)]
      v += k[j] * q
    }
    return Math.floor(v + 0.5)
  }
  return { w, h, px: (x, y) => { const p = y * w + x; return (known[p] || (known[p] = work(x, y) + 1)) - 1 } }
}

const OUT = -1e6
function look(g, f, xs, ys) {
  // [rows of] the grey g of the photo at places xs (columns), ys (rows) of the sheet; OUT where the photo ends
  const { w, h } = g, px = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : g.px(x, y))
  return ys.map((sy) => xs.map((sx) => {
    const [x, y] = f.toPhoto([sx, sy])
    if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return OUT
    const x0 = Math.floor(x), y0 = Math.floor(y), a = x - x0, b = y - y0
    return rint((px(x0, y0) * (1 - a) + px(x0 + 1, y0) * a) * (1 - b) + (px(x0, y0 + 1) * (1 - a) + px(x0 + 1, y0 + 1) * a) * b)
  }))
}

function edge(rows, start) {
  // the first column past the paper, or null (flat._edge)
  let g = [], out = []
  for (const r of rows) {
    const o = r.map((v) => v < -1e5), head = r.slice(0, start).filter((_, i) => !o[i]), lv = head.length ? median(head) : NaN
    if (lv > 20) { g.push(r.map((v) => v / lv)); out.push(o) }
  }
  if (g.length < 8) return null
  const n = g[0].length, seen = new Array(n).fill(0), hits = new Array(n).fill(0)
  g.forEach((r, i) => {
    const o = out[i], past = r.map((v, x) => {
      if (o[x]) return false
      if (v < EDGE_DARK || v > EDGE_LIGHT) return true
      if (x < 2 || x >= n - 2 || Math.abs(r[x + 1] + r[x + 2] - r[x - 2] - r[x - 1]) / 2 < EDGE_STEP) return false
      for (let q = Math.max(0, x - 3); q <= Math.min(n - 1, x + 3); q++) if (o[q]) return false      // the photo's border is no paper's edge
      return true
    })
    for (let x = 0; x < n; x++) if (!o[x]) { seen[x]++; if (past[x] || past[x - 1] || past[x + 1]) hits[x]++ }
  })
  for (let x = start; x < n; x++) if (hits[x] / Math.max(1, seen[x]) >= EDGE_SHARE && seen[x] >= 0.4 * g.length) return x
  return null
}

const arange = (a, b, c) => range(Math.max(0, Math.ceil((b - a) / c))).map((i) => a + i * c)
const flip = (m) => m[0].map((_, x) => m.map((r) => r[x]))

function paper(g0, f, [x0, y0, x1, y1], mh, folds = [null, null]) {
  // [the paper's box on the sheet, how far each side was seen from the text, or null] (flat.paper)
  const c = Math.max(2, mh / 5), g = blurred(g0, Math.max(0.8, c / 3)), out = arange(0, Math.max(0.7 * (x1 - x0), 8 * mh), c)
  const ys = linspace(y0, y1, 72), xs = linspace(x0, x1, 72), n = Math.max(3, Math.trunc(0.6 * mh / c)), d = 0.35 * mh, seen = {}
  for (const [name, m] of [['l', look(g, f, out.map((v) => x0 - d - v), ys)], ['r', look(g, f, out.map((v) => x1 + d + v), ys)],
    ['t', flip(look(g, f, xs, out.map((v) => y0 - d - v)))], ['b', flip(look(g, f, xs, arange(0, 1.6 * (y1 - y0) + 8 * mh, c).map((v) => y1 + d + v)))]]) {
    const k = edge(m, n)
    seen[name] = k === null ? null : d + Math.max(0, k - 2) * c
  }
  for (const [name, v] of [['l', folds[0] === null ? null : x0 - folds[0]], ['r', folds[1] === null ? null : folds[1] - x1]])
    if (v !== null) seen[name] = Math.max(0, Math.min(v, seen[name] ?? v))
  const m = MARGIN * (x1 - x0)
  return [[x0 - (seen.l ?? m), y0 - (seen.t ?? m), x1 + (seen.r ?? m), y1 + (seen.b ?? m)], seen]
}

function lean(f, quads, mh) {
  // how far from level these lines are on the sheet (flat._lean)
  const t = []
  for (const q of quads) {
    const a = f.toFlat(mid2(q[0], q[3])), b = f.toFlat(mid2(q[1], q[2]))
    if (b[0] - a[0] > 1.5 * mh) t.push(Math.abs((b[1] - a[1]) / (b[0] - a[0])))
  }
  return t.length >= 2 ? median(t) : 0
}

function strip(g0, f, B, quads, mh, photo) {
  // [which boxes belong to a cut strip of the facing page, where it was cut in the photo, and on the sheet] (flat._strip)
  const W = f.size[0], x0 = table(0, f.u, f.xs), x1 = table(1, f.u, f.xs), full = f.right[0] - f.left[0] + (f.right[1] - f.left[1]) * f.v0
  const gone = B.map(() => false), cut = [null, null], folds = [null, null]
  const lo = quads.map((q) => least(q.map((p) => p[0]))), hi = quads.map((q) => most(q.map((p) => p[0])))
  f.seen.forEach((seen, k) => {
    const s = range(B.length).filter((i) => (k === 0 ? B[i][2] < x0 + 0.3 * mh : B[i][0] > x1 - 0.3 * mh))
    if (!seen || !s.length) return
    const touch = s.filter((i) => (k === 0 ? lo[i] <= 0.012 * W : hi[i] >= W - 1 - 0.012 * W)).length
    const inner = k === 0 ? most(s.map((i) => B[i][2])) : least(s.map((i) => B[i][0]))
    const wide = s.length < 3 ? most(s.map((i) => hi[i] - lo[i])) : percentile(s.map((i) => hi[i]), 95) - percentile(s.map((i) => lo[i]), 5)
    if (touch < 0.5 * s.length || wide > STRIP * full) return
    const [a, b] = k === 0 ? [inner, x0] : [x1, inner], c = Math.max(1.5, mh / 8)
    const y = linspace(least(s.map((i) => B[i][1])) - 2 * mh, most(s.map((i) => B[i][3])) + 2 * mh, 48)
    let fold = false, at = (a + b) / 2
    if (b - a > 0) {
      const all = look(blurred(g0, c / 2), f, arange(a - mh, b + mh, c), y), rows = all.filter((r) => r.filter((v) => v >= 0).length > 0.6 * r.length)
      if (rows.length >= 8) {
        const m = Math.trunc(mh / c), h = Math.floor(m / 2), low = [], where = []
        for (const r of rows) {                                 // darker than the paper on both sides of it
          const ok = (v) => v.filter((q) => q >= 0), l = ok(r.slice(0, 2 * m)), z = ok(r.slice(-2 * m)), n = r.slice(h, r.length - h)
          let best = -1
          n.forEach((v, i) => { if (v >= 0 && (best < 0 || v < n[best])) best = i })
          low.push(l.length && z.length && best >= 0 && n[best] < 0.86 * Math.min(percentile(l, 90), percentile(z, 90)) ? 1 : 0); where.push(best)
        }
        fold = mean(low) >= 0.7
        if (fold) at = a - mh + (h + median(where)) * c
      }
    }
    if (!fold && !(touch >= 3 && (b - a >= FREE * mh || lean(f, s.map((i) => quads[i]), mh) >= SLOPE ||
                                  (photo && b - a >= mh && touch >= 0.8 * s.length && wide <= SCRAP * full)))) return
    for (const i of s) gone[i] = true
    folds[k] = at
    cut[k] = f.toPhoto([at, table(f.v0, f.v, f.ys)])[0]
  })
  return [gone, cut, folds]
}

const through2 = (q, m) => (m ? q.map(([x, y]) => [Math.fround(m[0][0] * x + m[0][1] * y + m[0][2]), Math.fround(m[1][0] * x + m[1][1] * y + m[1][2])]) : q)

export function layLines(f, lines, core, back = null) {         // sets line.sheet, its upright box on the sheet
  const qs = lines.map((l) => through2(l.quad, back)), mids = middles(core, qs)
  lines.forEach((l, i) => { l.sheet = f.line(qs[i], mids[i]) })
}

export function layRules(f, rl, uprights, height, back = null) {
  // [the reader's rules, the x of upright column rules] on the sheet, for the reading order (flat.lay_rules)
  const to = (...p) => through2(p, back).map((q) => f.toFlat(q)), order = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0 }
  let out = null
  if (rl) {
    out = { v: rl.v.map(([y0, y1, x0, x1]) => { const [a, b] = to([x0, y0], [x1, y1]); return [a[1], b[1], a[0], b[0]] }),
      h: rl.h.map(([x0, x1, y0, y1]) => { const [a, b] = to([x0, y0], [x1, y1]); return [a[0], b[0], a[1], b[1]] }),
      boxes: rl.boxes.map(([x0, y0, x1, y1]) => { const [a, b, c, d] = to([x0, y0], [x1, y0], [x1, y1], [x0, y1]); return [(a[0] + d[0]) / 2, (a[1] + b[1]) / 2, (b[0] + c[0]) / 2, (c[1] + d[1]) / 2] }) }
    for (const k of ['v', 'h', 'boxes']) out[k].sort(order)
  }
  return [out, uprights.map((x) => to([x, height / 2])[0][0])]
}

export function flatten(f, img, lines, tbs) {
  // { img, lines, tables }: the picture of the sheet, and the lines and tables with their boxes on it (flat.flatten)
  const r = Math.fround, put = (b) => ({ box: b, quad: [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([x, y]) => [r(x), r(y)]) })
  const upright = (q) => { const p = q.map((v) => f.toFlat(v)); return put([(p[0][0] + p[3][0]) / 2, (p[0][1] + p[1][1]) / 2, (p[1][0] + p[2][0]) / 2, (p[2][1] + p[3][1]) / 2]) }
  // where its letters were read, on the sheet: the paper is pressed together towards the fold
  const spots = ({ spots: s, quad: q }, b) => (s && s.length ? s.map(([c, u]) => {
    const [x] = f.toFlat([0, 1].map((k) => ((q[0][k] + q[3][k]) * (1 - u) + (q[1][k] + q[2][k]) * u) / 2))
    return [c, (x - b[0]) / Math.max(1, b[2] - b[0])]
  }) : [])
  const onSheet = (l) => { const u = l.sheet ? put([...l.sheet]) : upright(l.quad); return { ...l, ...u, spots: spots(l, u.box) } }
  return { img: f.warp(img), lines: lines.map(onSheet),
    tables: (tbs || []).map((t) => ({ ...t, ...upright(t.quad), cells: t.cells.map((c) => ({ ...c, ...upright(c.quad) })) })) }
}

export function offPage(pics, rules, text, [W, H], mh) {
  // [pictures, rules] of a sheet put flat, without what is no print: fingers, table, fold, paper's edge (flat.off_page)
  if (!text.length) return [pics, rules]
  const x0 = least(text.map((b) => b[0])), y0 = least(text.map((b) => b[1])), x1 = most(text.map((b) => b[2])), y1 = most(text.map((b) => b[3]))
  const ex = 0.025 * W, ey = 0.025 * H, atSide = (b) => b[0] < ex || b[1] < ey || b[2] > W - ex || b[3] > H - ey
  const apart = (b) => b[2] < x0 + mh || b[0] > x1 - mh || b[3] < y0 + mh || b[1] > y1 - mh
  pics = pics.filter((b) => !(atSide(b) && apart(b) && Math.min((b[2] - b[0]) / W, (b[3] - b[1]) / H) < 0.2))
  const level = (r) => r[2] - r[0] > r[3] - r[1]
  rules = rules.filter((r) => !(level(r) ? r[0] < ex || r[2] > W - ex : r[1] < ey || r[3] > H - ey))
  const left = rules.filter((r) => !level(r) && r[2] < x0 + 0.3 * mh), right = rules.filter((r) => !level(r) && r[0] > x1 - 0.3 * mh)
  return [pics, left.length && right.length ? rules : rules.filter((r) => !left.includes(r) && !right.includes(r))]
}

export function find(img, quads, core) {
  // { flat: Flat or null, keep: [which quads to keep], cut: [left, right] where a strip was cut } (flat.find)
  const all = quads.map(() => true), none = [null, null], no = { flat: null, keep: all, cut: none }
  if (quads.length < LINES) return no
  const { w: W, h: H } = img, mh = Math.max(4, median(quads.map((q) => dist(q[3], q[0])))), ws = quads.map((q) => dist(q[1], q[0]))
  const mids = middles(core, quads), wide = 0.5 * percentile(ws, 90), big = range(quads.length).filter((i) => ws[i] >= wide)
  const got = fit([W, H], big.map((i) => quads[i]), big.map((i) => mids[i]), mh)
  if (!got) return no
  const { f, bend, side: leaning } = got, B = quads.map((q, i) => f.line(q, mids[i])), g = grey(img)
  const much = Math.max(bend / LIMIT_BEND, leaning / LIMIT_SIDE)
  let [gone, cut, folds] = strip(g, f, B, quads, mh, much >= 1), keep = gone.map((v) => !v)
  if (much < LIMIT_PHOTO) return { flat: null, keep, cut }
  if (newspaperLike(B, mh)) return no                           // cut and ordered in its own way
  const P = quads.map((q) => [least(q.map((p) => p[0])), least(q.map((p) => p[1])), most(q.map((p) => p[0])), most(q.map((p) => p[1]))])
  const ix = range(quads.length).filter((i) => keep[i])
  if (facingPages(ix, B, mh) !== null || shadedFold(ix, P, mh, foldShades(g)) !== null) return no       // two whole pages: each bends its own way
  const cutTo = () => {
    const b = B.filter((_, i) => keep[i])
    ;[f.box, f.edges] = paper(g, f, [least(b.map((v) => v[0])), least(b.map((v) => v[1])), most(b.map((v) => v[2])), most(b.map((v) => v[3]))], mh, folds)
  }
  cutTo()
  if (much < 1) {
    if (Object.values(f.edges).filter((v) => v !== null).length < 3) return { flat: null, keep, cut }
    if (keep.every(Boolean)) {                                  // a photo after all: a strip that its border alone shows
      const box = f.box
      f.box = [0, 0, 1, 1]
      const again = strip(g, f, B, quads, mh, true)
      if (again[0].some(Boolean)) { [gone, cut, folds] = again; keep = gone.map((v) => !v); cutTo() } else { f.box = box; cut = none }
    }
  }
  f.mh = mh
  return { flat: f, keep, cut }
}

