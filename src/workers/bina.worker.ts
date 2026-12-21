import { expose } from 'comlink'
import { modelManager } from '@/lib/models/manager'
import { configureOrt, createSession, ort } from '@/lib/ort/runtime'
import type { OcrRecognitionResult, OcrLine } from '@/lib/ocr/types'

const MODEL_ID = 'bina-ocr'
const MAIN_DET = { file: 'det_main.onnx', thr: 0.3, hf: 1.6 }
const PRINT_DET = { file: 'det_print.onnx', thr: 0.2, hf: 1.9 }
const READER_BATCH = 8
const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«', '‹': '›', '›': '‹' }
const TATWEEL = '\u0640'
const MARK_RE = /^\p{M}$/u

interface InputImage {
  data: Uint8ClampedArray
  width: number
  height: number
}

interface BinaEngine {
  detMain: ort.InferenceSession
  detPrint: ort.InferenceSession
  reader: ort.InferenceSession
  alpha: string[]
  dispose(): Promise<void>
}

function isRtlChar(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0
  return (
    (c >= 0x0590 && c <= 0x05ff) ||
    (c >= 0x0600 && c <= 0x06ff) ||
    (c >= 0x0750 && c <= 0x077f) ||
    (c >= 0x08a0 && c <= 0x08ff) ||
    (c >= 0xfb1d && c <= 0xfdff) ||
    (c >= 0xfe70 && c <= 0xfeff)
  )
}

function isLtrChar(ch: string): boolean {
  return /[A-Za-z0-9\u00c0-\u024f\u1e00-\u1eff]/.test(ch)
}

function isLatinLetter(ch: string): boolean {
  return /[A-Za-z\u00c0-\u024f\u1e00-\u1eff]/.test(ch)
}

function normalizeText(text: string): string {
  let out = ''
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    if ((cp >= 0xfb1d && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfeff)) {
      out += ch.normalize('NFKC')
    } else if (ch !== TATWEEL) {
      if (out || !MARK_RE.test(ch)) out += ch
    }
  }
  return out
}

function clustersOf(text: string): string[] {
  const out: string[] = []
  for (const ch of text) {
    if (out.length && MARK_RE.test(ch)) out[out.length - 1] += ch
    else out.push(ch)
  }
  return out
}

function kindOf(cluster: string): 'R' | 'L' | 'N' {
  const c = [...cluster][0] ?? ''
  return isRtlChar(c) ? 'R' : isLtrChar(c) ? 'L' : 'N'
}

function runsOf(kinds: string[], strong: string, stop: Set<string>): Array<[number, number]> {
  const spans: Array<[number, number]> = []
  let start: number | null = null
  let last = 0
  for (let i = 0; i <= kinds.length; i++) {
    const k = i < kinds.length ? kinds[i] : '#'
    if (k === strong) {
      if (start === null) start = i
      last = i
    } else if (stop.has(k) || k === '#') {
      if (start !== null) spans.push([start, last + 1])
      start = null
    }
  }
  return spans
}

function mirrorCluster(cluster: string): string {
  const chars = [...cluster]
  const first = chars[0]
  if (!first) return cluster
  const mirrored = MIRROR[first]
  return mirrored ? mirrored + chars.slice(1).join('') : cluster
}

function flip(text: string, baseRtl: boolean): string {
  if (![...text].some(isRtlChar)) return text
  const cls = clustersOf(normalizeText(text))
  const kinds = cls.map(kindOf)
  const rtlCount = [...text].filter(isRtlChar).length
  const ltrCount = [...text].filter(isLatinLetter).length
  const base = baseRtl || rtlCount > ltrCount
  if (base) {
    const units: string[] = []
    let i = 0
    const spans = runsOf(kinds, 'L', new Set(['R']))
    for (const [a, b] of [...spans, [cls.length, cls.length] as [number, number]]) {
      for (let j = i; j < a; j++) units.push(mirrorCluster(cls[j]))
      if (a < b) units.push(cls.slice(a, b).join(''))
      i = b
    }
    return units.reverse().join('')
  }
  const out = [...cls]
  for (const [a, b] of runsOf(kinds, 'R', new Set(['L']))) {
    const seg = cls.slice(a, b).reverse()
    out.splice(a, b - a, ...seg.map(mirrorCluster))
  }
  return out.join('')
}

function toGray(image: InputImage): Uint8Array {
  const { data, width, height } = image
  const gray = new Uint8Array(width * height)
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2])
  }
  return gray
}

function resizeRgbNormalized(image: InputImage, tw: number, th: number): Float32Array {
  const { data, width: ow, height: oh } = image
  const out = new Float32Array(3 * tw * th)
  const plane = tw * th
  for (let ty = 0; ty < th; ty++) {
    const sy = ((ty + 0.5) * oh) / th - 0.5
    const y0 = Math.max(0, Math.min(oh - 1, Math.floor(sy)))
    const y1 = Math.max(0, Math.min(oh - 1, y0 + 1))
    const wy = Math.max(0, Math.min(1, sy - Math.floor(sy)))
    for (let tx = 0; tx < tw; tx++) {
      const sx = ((tx + 0.5) * ow) / tw - 0.5
      const x0 = Math.max(0, Math.min(ow - 1, Math.floor(sx)))
      const x1 = Math.max(0, Math.min(ow - 1, x0 + 1))
      const wx = Math.max(0, Math.min(1, sx - Math.floor(sx)))
      const i00 = (y0 * ow + x0) * 4
      const i10 = (y0 * ow + x1) * 4
      const i01 = (y1 * ow + x0) * 4
      const i11 = (y1 * ow + x1) * 4
      const idx = ty * tw + tx
      for (let c = 0; c < 3; c++) {
        const top = data[i00 + c] * (1 - wx) + data[i10 + c] * wx
        const bottom = data[i01 + c] * (1 - wx) + data[i11 + c] * wx
        const value = top * (1 - wy) + bottom * wy
        out[c * plane + idx] = value / 127.5 - 1
      }
    }
  }
  return out
}

function median(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

type Box = [number, number, number, number]

function detectBoxes(prob: Float32Array, pw: number, ph: number, ow: number, oh: number, thr: number, hf: number): Box[] {
  const mask = new Uint8Array(pw * ph)
  for (let i = 0; i < mask.length; i++) mask[i] = prob[i] > thr ? 1 : 0
  const visited = new Uint8Array(pw * ph)
  const stack = new Int32Array(pw * ph)
  const fx = ow / pw
  const fy = oh / ph
  const boxes: Box[] = []
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || visited[start]) continue
    let top = 0
    stack[top++] = start
    visited[start] = 1
    let minX = pw
    let maxX = -1
    let minY = ph
    let maxY = -1
    let area = 0
    while (top > 0) {
      const idx = stack[--top]
      const y = Math.floor(idx / pw)
      const x = idx - y * pw
      area++
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= ph) continue
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          if (nx < 0 || nx >= pw) continue
          const n = ny * pw + nx
          if (mask[n] && !visited[n]) {
            visited[n] = 1
            stack[top++] = n
          }
        }
      }
    }
    if (area < 4) continue
    const cx = (minX + maxX + 1) / 2
    const cy = (minY + maxY + 1) / 2
    const kw = maxX - minX + 1
    const kh = maxY - minY + 1
    const lh = kh * hf
    const W = kw + 0.6 * lh
    const x0 = Math.max(0, (cx - W / 2) * fx)
    const y0 = Math.max(0, (cy - lh / 2) * fy)
    const x1 = Math.min(ow, (cx + W / 2) * fx)
    const y1 = Math.min(oh, (cy + lh / 2) * fy)
    if (x1 - x0 >= 2 && y1 - y0 >= 2) boxes.push([x0, y0, x1, y1])
  }
  return boxes
}

function orderBoxes(boxes: Box[]): Box[] {
  const colg = 0.4
  const rowt = 0.55
  const cut = (bs: Box[]): Box[] => {
    if (bs.length <= 1) return bs
    const H = median(bs.map((b) => b[3] - b[1]))
    if (H <= 0) return bs
    const ivs = bs.map((b) => [b[0], b[2]] as [number, number]).sort((a, b) => a[0] - b[0])
    const merged: Array<[number, number]> = []
    for (const iv of ivs) {
      const last = merged[merged.length - 1]
      if (!last || iv[0] > last[1] + colg * H) merged.push([iv[0], iv[1]])
      else last[1] = Math.max(last[1], iv[1])
    }
    if (merged.length > 1) {
      const out: Box[] = []
      for (const m of [...merged].sort((a, b) => b[0] - a[0])) {
        out.push(...cut(bs.filter((q) => q[0] >= m[0] - 1 && q[2] <= m[1] + 1)))
      }
      return out
    }
    const rows: Array<{ c: number; b: Box[] }> = []
    const sorted = [...bs].sort((a, b) => (a[1] + a[3]) / 2 - (b[1] + b[3]) / 2)
    for (const b of sorted) {
      const cy = (b[1] + b[3]) / 2
      const lastRow = rows[rows.length - 1]
      if (lastRow && cy - lastRow.c < rowt * H) {
        lastRow.b.push(b)
        lastRow.c = lastRow.b.reduce((sum, q) => sum + (q[1] + q[3]) / 2, 0) / lastRow.b.length
      } else {
        rows.push({ c: cy, b: [b] })
      }
    }
    return rows.flatMap((row) => row.b.sort((a, b) => b[2] - a[2]))
  }
  return boxes.length ? cut(boxes) : []
}

function percentileFromHist(hist: Uint32Array, cum: Uint32Array, n: number, q: number): number {
  if (n <= 0) return 0
  const x = q * (n - 1)
  const i = Math.floor(x)
  const g = x - i
  const lookup = (rank: number): number => {
    let lo = 0
    let hi = 255
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cum[mid] > rank) hi = mid
      else lo = mid + 1
    }
    return lo
  }
  return lookup(i) + g * (lookup(Math.min(i + 1, n - 1)) - lookup(i))
}

function isDarkLine(gray: Uint8Array, width: number, height: number, box: Box): boolean {
  const x0 = Math.max(0, Math.floor(box[0]))
  const y0 = Math.max(0, Math.floor(box[1]))
  const x1 = Math.min(width - 1, Math.floor(box[2]))
  const y1 = Math.min(height - 1, Math.floor(box[3]))
  if (x1 < x0 || y1 < y0) return false
  const hist = new Uint32Array(256)
  let n = 0
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      hist[gray[y * width + x]]++
      n++
    }
  }
  if (!n) return false
  const cum = new Uint32Array(256)
  let acc = 0
  for (let i = 0; i < 256; i++) {
    acc += hist[i]
    cum[i] = acc
  }
  const lo = percentileFromHist(hist, cum, n, 0.02)
  const med = percentileFromHist(hist, cum, n, 0.5)
  const hi = percentileFromHist(hist, cum, n, 0.98)
  return hi - med > 2 * (med - lo) + 8
}

interface LineCrop {
  data: Float32Array
  width: number
}

function cropLine64(gray: Uint8Array, imgW: number, imgH: number, box: Box): LineCrop {
  const [x0, y0, x1, y1] = box
  const h = Math.max(1, y1 - y0)
  const ix0 = Math.floor(x0 - 0.3 * h)
  const ix1 = Math.ceil(x1 + 0.3 * h)
  const iy0 = Math.floor(y0 - 0.2 * h)
  const iy1 = Math.ceil(y1 + 0.2 * h)
  const cw = Math.max(1, ix1 - ix0)
  const ch = Math.max(1, iy1 - iy0)
  const dark = isDarkLine(gray, imgW, imgH, box)
  const canvas = new Float32Array(cw * ch)
  canvas.fill(dark ? 0 : 255)
  const sx0 = Math.max(0, ix0)
  const sy0 = Math.max(0, iy0)
  const sx1 = Math.min(imgW, ix1)
  const sy1 = Math.min(imgH, iy1)
  for (let y = sy0; y < sy1; y++) {
    const cy = y - iy0
    if (cy < 0 || cy >= ch) continue
    for (let x = sx0; x < sx1; x++) {
      const cx = x - ix0
      if (cx < 0 || cx >= cw) continue
      canvas[cy * cw + cx] = gray[y * imgW + x]
    }
  }
  const width = Math.max(1, Math.round((cw * 64) / ch))
  const out = new Float32Array(64 * width)
  for (let ty = 0; ty < 64; ty++) {
    const sy = Math.max(0, Math.min(ch - 1, ((ty + 0.5) * ch) / 64 - 0.5))
    const y0i = Math.floor(sy)
    const y1i = Math.min(ch - 1, y0i + 1)
    const wy = sy - y0i
    for (let tx = 0; tx < width; tx++) {
      const sx = Math.max(0, Math.min(cw - 1, ((tx + 0.5) * cw) / width - 0.5))
      const x0i = Math.floor(sx)
      const x1i = Math.min(cw - 1, x0i + 1)
      const wx = sx - x0i
      const top = canvas[y0i * cw + x0i] * (1 - wx) + canvas[y0i * cw + x1i] * wx
      const bottom = canvas[y1i * cw + x0i] * (1 - wx) + canvas[y1i * cw + x1i] * wx
      const r = (top * (1 - wy) + bottom * wy) / 255
      out[ty * width + tx] = dark ? r : 1 - r
    }
  }
  return { data: out, width }
}

function levenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (!m) return n
  if (!n) return m
  let prev = new Array<number>(n + 1)
  let cur = new Array<number>(n + 1)
  for (let j = 0; j <= n; j++) prev[j] = j
  for (let i = 1; i <= m; i++) {
    cur[0] = i
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
    }
    const tmp = prev
    prev = cur
    cur = tmp
  }
  return prev[n]
}

function partialRatio(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 100
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (long.includes(short)) return 100
  if (long.length > 400) return (2 * short.length * 100) / (short.length + long.length)
  let best = 0
  for (let start = 0; start <= long.length - short.length; start++) {
    const window = long.slice(start, start + short.length)
    const dist = levenshtein(short, window)
    const ratio = (1 - dist / short.length) * 100
    if (ratio > best) best = ratio
    if (best >= 100) break
  }
  return best
}

interface RawLine extends OcrLine {
  box: [number, number, number, number]
}

function intersectionOverSmaller(a: Box, b: Box): number {
  const iw = Math.min(a[2], b[2]) - Math.max(a[0], b[0])
  const ih = Math.min(a[3], b[3]) - Math.max(a[1], b[1])
  if (iw <= 0 || ih <= 0) return 0
  const areaA = (a[2] - a[0]) * (a[3] - a[1])
  const areaB = (b[2] - b[0]) * (b[3] - b[1])
  return (iw * ih) / Math.max(1e-6, Math.min(areaA, areaB))
}

function cleanLines(lines: RawLine[]): RawLine[] {
  if (!lines.length) return lines
  const heights = lines.map((l) => l.box[3] - l.box[1])
  const weights = lines.map((l) => Math.max(1, l.text.replace(/\s/g, '').length))
  const indexed = heights.map((h, i) => ({ h, w: weights[i] })).sort((a, b) => a.h - b.h)
  const total = weights.reduce((a, b) => a + b, 0)
  let acc = 0
  let med = indexed[indexed.length - 1]?.h ?? 0
  for (const item of indexed) {
    acc += item.w
    if (acc >= total / 2) {
      med = item.h
      break
    }
  }
  let kept = lines.filter((l) => l.box[3] - l.box[1] >= 0.4 * med)
  const drop = new Set<number>()
  for (let i = 0; i < kept.length; i++) {
    for (let j = 0; j < kept.length; j++) {
      if (i === j || drop.has(j)) continue
      const a = kept[i]
      const b = kept[j]
      if (a.text.length > b.text.length || (a.text.length === b.text.length && i > j)) continue
      if (intersectionOverSmaller(a.box, b.box) > 0.5) {
        const compactA = a.text.replace(/\s/g, '')
        const compactB = b.text.replace(/\s/g, '')
        if (partialRatio(compactA, compactB) >= 80) {
          drop.add(i)
          break
        }
      }
    }
  }
  kept = kept.filter((_, i) => !drop.has(i))
  return kept
}

class BinaRunner {
  private engine: BinaEngine | null = null
  private loading: Promise<BinaEngine> | null = null

  private async ensure(): Promise<BinaEngine> {
    if (this.engine) return this.engine
    this.loading ??= (async () => {
      configureOrt()
      const loaded = await modelManager.load<BinaEngine>(MODEL_ID, async (context) => {
        const [detMainBytes, detPrintBytes, readerBytes, vocabText] = await Promise.all([
          context.bytes('det_main.onnx'),
          context.bytes('det_print.onnx'),
          context.bytes('reader.int8.onnx'),
          context.text('vocab.json'),
        ])
        const [detMain, detPrint, reader] = await Promise.all([
          createSession(detMainBytes, 'wasm'),
          createSession(detPrintBytes, 'wasm'),
          createSession(readerBytes, 'wasm'),
        ])
        const parsed = JSON.parse(vocabText) as { chars?: string }
        const alpha = [...(parsed.chars ?? '')]
        return {
          value: {
            detMain,
            detPrint,
            reader,
            alpha,
            async dispose() {
              await Promise.all([detMain.release(), detPrint.release(), reader.release()])
            },
          },
          backend: 'wasm',
        }
      })
      return loaded.value
    })()
    this.engine = await this.loading
    return this.engine
  }

  private async detect(
    engine: BinaEngine,
    session: ort.InferenceSession,
    gray: Uint8Array,
    image: InputImage,
    det: { thr: number; hf: number },
  ): Promise<RawLine[]> {
    const { width: ow, height: oh } = image
    const sc = Math.min(1, 1024 / Math.max(oh, ow))
    const h = Math.max(32, Math.round((oh * sc) / 32) * 32)
    const w = Math.max(32, Math.round((ow * sc) / 32) * 32)
    const tensor = resizeRgbNormalized(image, w, h)
    const inputName = session.inputNames.includes('x') ? 'x' : session.inputNames[0]
    const out = await session.run({ [inputName]: new ort.Tensor('float32', tensor, [1, 3, h, w]) })
    const outputName = session.outputNames.includes('prob') ? 'prob' : session.outputNames[0]
    const probTensor = out[outputName]
    if (!probTensor) throw new Error('خروجی تشخیص‌دهنده Bina در دسترس نیست.')
    const dims = probTensor.dims
    const pw = Number(dims[dims.length - 1])
    const ph = Number(dims[dims.length - 2])
    const probData = probTensor.data as Float32Array
    const offset = probData.length - pw * ph
    const prob = probData.slice(offset)
    const boxes = orderBoxes(detectBoxes(prob, pw, ph, ow, oh, det.thr, det.hf))
    if (!boxes.length) return []
    const crops = boxes.map((box) => cropLine64(gray, ow, oh, box))
    const order = crops.map((_, i) => i).sort((a, b) => crops[a].width - crops[b].width)
    const decoded = new Array<{ text: string; confidence: number }>(crops.length)
    const reader = engine.reader
    const xName = reader.inputNames.includes('x') ? 'x' : reader.inputNames[0]
    const widthsName = reader.inputNames.includes('widths') ? 'widths' : reader.inputNames[1]
    for (let start = 0; start < order.length; start += READER_BATCH) {
      const idxs = order.slice(start, start + READER_BATCH)
      let maxWidth = 0
      for (const i of idxs) maxWidth = Math.max(maxWidth, crops[i].width)
      const P = Math.ceil(maxWidth / 8) * 8
      const B = idxs.length
      const x = new Float32Array(B * 64 * P)
      const ws = new BigInt64Array(B)
      idxs.forEach((cropIdx, j) => {
        const crop = crops[cropIdx]
        ws[j] = BigInt(crop.width)
        const base = j * 64 * P
        for (let y = 0; y < 64; y++) {
          const src = y * crop.width
          const dst = base + y * P
          for (let xx = 0; xx < crop.width; xx++) x[dst + xx] = crop.data[src + xx]
        }
      })
      const feeds: Record<string, ort.Tensor> = {
        [xName]: new ort.Tensor('float32', x, [B, 1, 64, P]),
        [widthsName]: new ort.Tensor('int64', ws, [B]),
      }
      const outs = await reader.run(feeds)
      const tensors = reader.outputNames.map((name) => outs[name]).filter((t): t is ort.Tensor => Boolean(t))
      const lp = tensors.find((t) => t.dims.length === 3) ?? tensors[0]
      const ln = tensors.find((t) => t.dims.length === 1) ?? tensors[1] ?? tensors[0]
      if (!lp) throw new Error('خروجی خواننده Bina در دسترس نیست.')
      const dimsOut = lp.dims
      const classes = Number(dimsOut[dimsOut.length - 1])
      const T = Number(dimsOut[dimsOut.length - 2])
      const lpData = lp.data as Float32Array
      const lnData = ln.data as ArrayLike<number | bigint>
      for (let j = 0; j < B; j++) {
        const length = Math.max(0, Math.min(T, Number(lnData[j] ?? T)))
        const base = j * T * classes
        let prev = -1
        let text = ''
        let confSum = 0
        let kept = 0
        for (let t = 0; t < length; t++) {
          const off = base + t * classes
          let bestId = 0
          let best = -Infinity
          for (let c = 0; c < classes; c++) {
            const v = lpData[off + c]
            if (v > best) {
              best = v
              bestId = c
            }
          }
          if (bestId !== 0 && bestId !== prev && bestId - 1 < engine.alpha.length) {
            text += engine.alpha[bestId - 1]
            confSum += Math.exp(best)
            kept++
          }
          prev = bestId
        }
        const flipped = flip(text, true)
        decoded[idxs[j]] = {
          text: flipped,
          confidence: kept ? confSum / kept : 0,
        }
      }
    }
    const lines: RawLine[] = []
    boxes.forEach((box, index) => {
      const result = decoded[index]
      if (!result || !result.text.trim() || result.confidence < 0.5) return
      lines.push({
        box: [Math.round(box[0] * 10) / 10, Math.round(box[1] * 10) / 10, Math.round(box[2] * 10) / 10, Math.round(box[3] * 10) / 10],
        text: result.text,
        confidence: Math.round(result.confidence * 10000) / 10000,
      })
    })
    return cleanLines(lines)
  }

  async recognize(image: InputImage, single = false): Promise<OcrRecognitionResult> {
    if (!image || image.width <= 0 || image.height <= 0) throw new Error('تصویر ورودی معتبر نیست.')
    const engine = await this.ensure()
    const gray = toGray(image)
    const branches: Array<{ file: string; lines: RawLine[] }> = []
    const main = await this.detect(engine, engine.detMain, gray, image, MAIN_DET)
    branches.push({ file: MAIN_DET.file, lines: main })
    if (!single) {
      const print = await this.detect(engine, engine.detPrint, gray, image, PRINT_DET)
      branches.push({ file: PRINT_DET.file, lines: print })
    }
    const score = (lines: RawLine[]): number =>
      lines.reduce((sum, line) => sum + (line.confidence >= 0.8 ? line.text.length * line.confidence : 0), 0)
    let best = branches[0]
    for (const branch of branches.slice(1)) if (score(branch.lines) > score(best.lines)) best = branch
    const lines: OcrLine[] = best.lines.map((line) => ({ box: line.box, text: line.text, confidence: line.confidence }))
    return {
      text: lines.map((line) => line.text).join('\n'),
      lines,
      detector: best.file,
      width: image.width,
      height: image.height,
    }
  }

  async dispose(): Promise<void> {
    const engine = this.engine
    this.engine = null
    this.loading = null
    if (engine) await engine.dispose()
  }
}

const runner = new BinaRunner()
expose({
  recognize: (image: InputImage, single?: boolean) => runner.recognize(image, single),
  dispose: () => runner.dispose(),
})
