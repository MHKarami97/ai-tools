import { modelManager } from '@/lib/models/manager'
import { createSession, ort, withBackendFallback } from '@/lib/ort/runtime'
import type { Backend } from '@/workers/protocol'

/**
 * Table Transformer (Microsoft) ported to ONNX by Xenova. The detection model
 * finds tables (and rotated tables) on a page; the structure-recognition model
 * is then run on the table crop to recover columns, rows, headers and merged
 * cells. Cell text is NOT read by the model — that is an OCR job — so the grid
 * is a starting point the user fills in.
 */

export const TABLE_MODEL_IDS = {
  detection: 'table-detection',
  structure: 'table-structure',
} as const
export const TABLE_MODEL_FILE = 'onnx/model_quantized.onnx'

export interface TableLabel {
  readonly en: string
  readonly fa: string
}

export const DETECTION_LABELS: readonly TableLabel[] = [
  { en: 'table', fa: 'جدول' },
  { en: 'table rotated', fa: 'جدول چرخیده' },
]

export const STRUCTURE_LABELS: readonly TableLabel[] = [
  { en: 'table', fa: 'جدول' },
  { en: 'table column', fa: 'ستون' },
  { en: 'table row', fa: 'ردیف' },
  { en: 'table column header', fa: 'سرستون' },
  { en: 'table projected row header', fa: 'سرردیف' },
  { en: 'table spanning cell', fa: 'خانه ادغام‌شده' },
]

export type TableRect = [number, number, number, number]

export interface TableDetection {
  labelIndex: number
  label: string
  labelFa: string
  score: number
  /** Pixel rect [x, y, x2, y2] in the page coordinate space. */
  rect: TableRect
  rotated: boolean
}

export interface StructureItem {
  labelIndex: number
  label: string
  labelFa: string
  score: number
  /** Pixel rect [x, y, x2, y2] in the crop canvas coordinate space. */
  rect: TableRect
}

export interface GridCell {
  row: number
  col: number
  rowSpan: number
  colSpan: number
  headerRow: boolean
  headerCol: boolean
  /** Covered by a merged anchor cell; do not render or export separately. */
  merged: boolean
  /** Rect [x, y, x2, y2] in the crop canvas coordinate space. */
  rect: TableRect
}

export interface GridResult {
  rows: number
  cols: number
  cells: GridCell[]
  truncated: boolean
  headerRows: number[]
  headerCols: number[]
}

export interface TableModel {
  session: ort.InferenceSession
  backend: Backend
  dispose(): Promise<void>
}

const IMAGENET_MEAN = [0.485, 0.456, 0.406]
const IMAGENET_STD = [0.229, 0.224, 0.225]
const MAX_CLUSTERS = 32
const MAX_CLUSTER_OVERLAP = 0.5

interface RawPrediction {
  labelIndex: number
  score: number
  cx: number
  cy: number
  w: number
  h: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function overlapRatio(a: TableRect, b: TableRect): number {
  const x1 = Math.max(a[0], b[0])
  const y1 = Math.max(a[1], b[1])
  const x2 = Math.min(a[2], b[2])
  const y2 = Math.min(a[3], b[3])
  if (x2 <= x1 || y2 <= y1) return 0
  const inter = (x2 - x1) * (y2 - y1)
  const area = Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
  return area > 0 ? inter / area : 0
}

/**
 * Maps a rect measured on a crop that was rotated 90° counter-clockwise back to
 * the un-rotated crop. Verified numerically against PIL/numpy in development.
 */
export function unrotateRect(rect: TableRect, originalWidth: number): TableRect {
  return [originalWidth - rect[3], rect[0], originalWidth - rect[1], rect[2]]
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas در دسترس نیست.')
  return ctx
}

async function loadModel(modelId: string): Promise<TableModel> {
  const loaded = await modelManager.load<TableModel>(modelId, async (context) => {
    const bytes = await context.bytes(TABLE_MODEL_FILE)
    const result = await withBackendFallback('wasm', async (backend) => {
      const session = await createSession(bytes, backend)
      return {
        session,
        backend,
        async dispose() {
          await session.release()
        },
      } satisfies TableModel
    })
    return { value: result.value, backend: result.backend }
  })
  return loaded.value
}

function preprocess(
  source: HTMLCanvasElement,
  shortEdge: number,
  longEdge: number,
): { input: Float32Array; width: number; height: number } {
  const sw = source.width
  const sh = source.height
  const scale = Math.min(shortEdge / Math.min(sw, sh), longEdge / Math.max(sw, sh))
  const width = Math.max(1, Math.round(sw * scale))
  const height = Math.max(1, Math.round(sh * scale))
  const scaled = document.createElement('canvas')
  scaled.width = width
  scaled.height = height
  const ctx = context2d(scaled)
  ctx.drawImage(source, 0, 0, width, height)
  const pixels = ctx.getImageData(0, 0, width, height).data
  const plane = width * height
  const input = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++) {
    const p = i * 4
    input[i] = (pixels[p] / 255 - IMAGENET_MEAN[0]) / IMAGENET_STD[0]
    input[plane + i] = (pixels[p + 1] / 255 - IMAGENET_MEAN[1]) / IMAGENET_STD[1]
    input[2 * plane + i] = (pixels[p + 2] / 255 - IMAGENET_MEAN[2]) / IMAGENET_STD[2]
  }
  return { input, width, height }
}

async function runModel(
  model: TableModel,
  input: Float32Array,
  width: number,
  height: number,
  classCount: number,
): Promise<RawPrediction[]> {
  const feeds: Record<string, ort.Tensor> = {
    [model.session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, height, width]),
  }
  const outputs = await model.session.run(feeds)
  const logitsTensor = outputs.logits ?? outputs[model.session.outputNames[0]]
  const boxesTensor = outputs.pred_boxes ?? outputs[model.session.outputNames[1]]
  if (!logitsTensor || !boxesTensor) throw new Error('خروجی مدل جدول نامعتبر است.')

  const logits = logitsTensor.data as Float32Array
  const boxes = boxesTensor.data as Float32Array
  const dims = logitsTensor.dims
  const classTotal = Number(dims[dims.length - 1])
  const queries = Number(dims[dims.length - 2])
  if (!Number.isFinite(classTotal) || !Number.isFinite(queries)) {
    throw new Error('ابعاد خروجی مدل جدول نامعتبر است.')
  }

  const predictions: RawPrediction[] = []
  for (let q = 0; q < queries; q++) {
    const base = q * classTotal
    let expSum = 0
    for (let c = 0; c < classTotal; c++) expSum += Math.exp(logits[base + c])
    let best = -1
    let bestScore = 0
    for (let c = 0; c < classCount; c++) {
      const score = Math.exp(logits[base + c]) / expSum
      if (score > bestScore) {
        bestScore = score
        best = c
      }
    }
    if (best < 0) continue
    const b = q * 4
    predictions.push({
      labelIndex: best,
      score: bestScore,
      cx: boxes[b],
      cy: boxes[b + 1],
      w: boxes[b + 2],
      h: boxes[b + 3],
    })
  }
  return predictions
}

function toRect(
  prediction: RawPrediction,
  targetWidth: number,
  targetHeight: number,
): TableRect | null {
  const x1 = (prediction.cx - prediction.w / 2) * targetWidth
  const y1 = (prediction.cy - prediction.h / 2) * targetHeight
  const x2 = (prediction.cx + prediction.w / 2) * targetWidth
  const y2 = (prediction.cy + prediction.h / 2) * targetHeight
  const rect: TableRect = [
    clamp(x1, 0, targetWidth),
    clamp(y1, 0, targetHeight),
    clamp(x2, 0, targetWidth),
    clamp(y2, 0, targetHeight),
  ]
  if (rect[2] - rect[0] < 2 || rect[3] - rect[1] < 2) return null
  return rect
}

export async function detectTables(
  source: HTMLCanvasElement,
  threshold: number,
): Promise<{ tables: TableDetection[]; backend: Backend }> {
  const model = await loadModel(TABLE_MODEL_IDS.detection)
  const prepared = preprocess(source, 800, 800)
  const predictions = await runModel(
    model,
    prepared.input,
    prepared.width,
    prepared.height,
    DETECTION_LABELS.length,
  )

  const tables: TableDetection[] = []
  for (const prediction of predictions) {
    if (prediction.score < threshold) continue
    const meta = DETECTION_LABELS[prediction.labelIndex]
    const rect = toRect(prediction, source.width, source.height)
    if (!meta || !rect) continue
    tables.push({
      labelIndex: prediction.labelIndex,
      label: meta.en,
      labelFa: meta.fa,
      score: prediction.score,
      rect,
      rotated: prediction.labelIndex === 1,
    })
  }
  tables.sort((a, b) => b.score - a.score)
  return { tables, backend: model.backend }
}

/**
 * Runs structure recognition on an upright table crop. Coordinates are returned
 * in the coordinate space of the canvas that was passed in.
 */
export async function recognizeStructure(
  crop: HTMLCanvasElement,
  threshold: number,
): Promise<{ items: StructureItem[]; backend: Backend }> {
  const model = await loadModel(TABLE_MODEL_IDS.structure)
  const prepared = preprocess(crop, 800, 1000)
  const predictions = await runModel(
    model,
    prepared.input,
    prepared.width,
    prepared.height,
    STRUCTURE_LABELS.length,
  )

  const items: StructureItem[] = []
  for (const prediction of predictions) {
    if (prediction.score < threshold) continue
    const meta = STRUCTURE_LABELS[prediction.labelIndex]
    const rect = toRect(prediction, crop.width, crop.height)
    if (!meta || !rect) continue
    items.push({
      labelIndex: prediction.labelIndex,
      label: meta.en,
      labelFa: meta.fa,
      score: prediction.score,
      rect,
    })
  }
  items.sort((a, b) => b.score - a.score)
  return { items, backend: model.backend }
}

interface Cluster {
  rect: TableRect
  score: number
  header: boolean
}

function clusterBoxes(items: readonly StructureItem[], labels: readonly number[]): Cluster[] {
  const kept: Cluster[] = []
  const sorted = [...items]
    .filter((item) => labels.includes(item.labelIndex))
    .sort((a, b) => b.score - a.score)
  for (const item of sorted) {
    if (kept.some((cluster) => overlapRatio(cluster.rect, item.rect) > MAX_CLUSTER_OVERLAP)) continue
    kept.push({ rect: item.rect, score: item.score, header: item.labelIndex === 3 || item.labelIndex === 4 })
  }
  return kept
}

/**
 * Builds a rows×cols grid from structure-recognition boxes. Returns null when
 * the model did not find at least one row and one column, so the caller can
 * show an explicit message instead of an invented grid.
 */
export function buildGrid(
  items: readonly StructureItem[],
  width: number,
  height: number,
): GridResult | null {
  const columns = clusterBoxes(items, [1, 4])
  const rows = clusterBoxes(items, [2, 3])
  if (!columns.length || !rows.length) return null

  columns.sort((a, b) => (a.rect[0] + a.rect[2]) / 2 - (b.rect[0] + b.rect[2]) / 2)
  rows.sort((a, b) => (a.rect[1] + a.rect[3]) / 2 - (b.rect[1] + b.rect[3]) / 2)

  let truncated = false
  if (columns.length > MAX_CLUSTERS) {
    columns.length = MAX_CLUSTERS
    truncated = true
  }
  if (rows.length > MAX_CLUSTERS) {
    rows.length = MAX_CLUSTERS
    truncated = true
  }

  const headerCols = columns.map((cluster, index) => (cluster.header ? index : -1)).filter((i) => i >= 0)
  const headerRows = rows.map((cluster, index) => (cluster.header ? index : -1)).filter((i) => i >= 0)

  const cells: GridCell[] = []
  for (let row = 0; row < rows.length; row++) {
    for (let col = 0; col < columns.length; col++) {
      const r = rows[row]
      const c = columns[col]
      const rect: TableRect = [
        clamp(Math.max(r.rect[0], c.rect[0]), 0, width),
        clamp(Math.max(r.rect[1], c.rect[1]), 0, height),
        clamp(Math.min(r.rect[2], c.rect[2]), 0, width),
        clamp(Math.min(r.rect[3], c.rect[3]), 0, height),
      ]
      cells.push({
        row,
        col,
        rowSpan: 1,
        colSpan: 1,
        headerRow: headerRows.includes(row),
        headerCol: headerCols.includes(col),
        merged: false,
        rect,
      })
    }
  }

  const cellAt = (row: number, col: number): GridCell | undefined =>
    cells.find((cell) => cell.row === row && cell.col === col)

  const spanning = items.filter((item) => item.labelIndex === 5)
  for (const span of spanning) {
    const cx = (span.rect[0] + span.rect[2]) / 2
    const cy = (span.rect[1] + span.rect[3]) / 2
    const col = columns.findIndex((cluster) => cx >= cluster.rect[0] && cx <= cluster.rect[2])
    const row = rows.findIndex((cluster) => cy >= cluster.rect[1] && cy <= cluster.rect[3])
    if (row < 0 || col < 0) continue
    const colSpan = Math.max(
      1,
      columns.filter((cluster) => (cluster.rect[0] + cluster.rect[2]) / 2 >= span.rect[0] && (cluster.rect[0] + cluster.rect[2]) / 2 <= span.rect[2]).length,
    )
    const rowSpan = Math.max(
      1,
      rows.filter((cluster) => (cluster.rect[1] + cluster.rect[3]) / 2 >= span.rect[1] && (cluster.rect[1] + cluster.rect[3]) / 2 <= span.rect[3]).length,
    )
    const anchor = cellAt(row, col)
    if (anchor) {
      anchor.colSpan = Math.min(colSpan, columns.length - col)
      anchor.rowSpan = Math.min(rowSpan, rows.length - row)
    }
    for (let r = row; r < row + rowSpan && r < rows.length; r++) {
      for (let c = col; c < col + colSpan && c < columns.length; c++) {
        if (r === row && c === col) continue
        const covered = cellAt(r, c)
        if (covered) covered.merged = true
      }
    }
  }

  return {
    rows: rows.length,
    cols: columns.length,
    cells,
    truncated,
    headerRows,
    headerCols,
  }
}

export interface CropFrame {
  /** Offset of the crop inside the page. */
  x: number
  y: number
  /** True when the crop canvas is the table rotated counter-clockwise. */
  rotated: boolean
  pageRect: TableRect
}

export interface CropResult extends CropFrame {
  canvas: HTMLCanvasElement
}

/** Crops the table rect out of the page; rotated tables are turned upright. */
export function cropTable(page: HTMLCanvasElement, table: TableDetection): CropResult {
  const x = clamp(Math.floor(table.rect[0]), 0, page.width - 1)
  const y = clamp(Math.floor(table.rect[1]), 0, page.height - 1)
  const w = Math.max(2, Math.min(page.width - x, Math.ceil(table.rect[2] - table.rect[0])))
  const h = Math.max(2, Math.min(page.height - y, Math.ceil(table.rect[3] - table.rect[1])))

  if (!table.rotated) {
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = context2d(canvas)
    ctx.drawImage(page, x, y, w, h, 0, 0, w, h)
    return { canvas, x, y, rotated: false, pageRect: [x, y, x + w, y + h] }
  }

  const canvas = document.createElement('canvas')
  canvas.width = h
  canvas.height = w
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas در دسترس نیست.')
  ctx.save()
  ctx.translate(0, w)
  ctx.rotate(-Math.PI / 2)
  ctx.drawImage(page, x, y, w, h, 0, 0, w, h)
  ctx.restore()
  return { canvas, x, y, rotated: true, pageRect: [x, y, x + w, y + h] }
}

/** Maps a rect measured on a CropResult back into page coordinates. */
export function cropRectToPage(rect: TableRect, crop: CropFrame): TableRect {
  if (!crop.rotated) {
    return [crop.x + rect[0], crop.y + rect[1], crop.x + rect[2], crop.y + rect[3]]
  }
  const originalWidth = crop.pageRect[2] - crop.pageRect[0]
  const mapped = unrotateRect(rect, originalWidth)
  return [crop.x + mapped[0], crop.y + mapped[1], crop.x + mapped[2], crop.y + mapped[3]]
}

export interface TableDrawOptions {
  threshold: number
  showDetections: boolean
  showGrid: boolean
}

/** Draws table detections and the selected grid on top of the page/source. */
export function drawTables(
  canvas: HTMLCanvasElement,
  base: HTMLCanvasElement | null,
  tables: readonly TableDetection[],
  selected: TableDetection | null,
  grid: GridResult | null,
  crop: CropFrame | null,
  options: TableDrawOptions,
): void {
  canvas.width = base ? base.width : canvas.width
  canvas.height = base ? base.height : canvas.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  if (base) ctx.drawImage(base, 0, 0)
  const lineWidth = Math.max(2, Math.round(canvas.width / 400))
  const fontSize = Math.max(12, Math.round(canvas.width / 55))
  ctx.lineWidth = lineWidth
  ctx.font = `600 ${fontSize}px sans-serif`
  ctx.textBaseline = 'top'

  for (const table of tables) {
    if (table.score < options.threshold) continue
    if (!options.showDetections && table !== selected) continue
    const color = table === selected ? '#8b5cf6' : table.rotated ? '#f59e0b' : '#10b981'
    ctx.strokeStyle = color
    ctx.strokeRect(table.rect[0], table.rect[1], table.rect[2] - table.rect[0], table.rect[3] - table.rect[1])
    const text = `${table.labelFa} ${Math.round(table.score * 100)}٪`
    const textWidth = ctx.measureText(text).width
    const labelY = table.rect[1] > fontSize * 1.5 ? table.rect[1] - fontSize * 1.5 : table.rect[1]
    ctx.fillStyle = color
    ctx.fillRect(table.rect[0], labelY, textWidth + fontSize * 0.8, fontSize * 1.5)
    ctx.fillStyle = '#ffffff'
    ctx.fillText(text, table.rect[0] + fontSize * 0.4, labelY + fontSize * 0.2)
  }

  if (!options.showGrid || !grid || !crop) return
  const gridLine = Math.max(1, lineWidth - 1)
  ctx.lineWidth = gridLine
  for (const cell of grid.cells) {
    if (cell.merged) continue
    const rect = cropRectToPage(cell.rect, crop)
    ctx.strokeStyle = cell.headerRow || cell.headerCol ? '#0ea5e9' : '#64748b'
    ctx.strokeRect(rect[0], rect[1], rect[2] - rect[0], rect[3] - rect[1])
  }
}
