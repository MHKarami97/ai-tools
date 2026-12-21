import { modelManager } from '@/lib/models/manager'
import { createSession, ort, withBackendFallback } from '@/lib/ort/runtime'
import type { Backend } from '@/workers/protocol'

/** Layout categories of PP-DocLayoutV3, in model label-index order. */
export const LAYOUT_LABELS: readonly { en: string; fa: string }[] = [
  { en: 'abstract', fa: 'چکیده' },
  { en: 'algorithm', fa: 'الگوریتم' },
  { en: 'aside_text', fa: 'متن کنار' },
  { en: 'chart', fa: 'نمودار' },
  { en: 'content', fa: 'فهرست مطالب' },
  { en: 'display_formula', fa: 'فرمول نمایشی' },
  { en: 'doc_title', fa: 'عنوان سند' },
  { en: 'figure_title', fa: 'عنوان تصویر' },
  { en: 'footer', fa: 'پانویس صفحه' },
  { en: 'footer_image', fa: 'تصویر پانویس' },
  { en: 'footnote', fa: 'پانوشت' },
  { en: 'formula_number', fa: 'شماره فرمول' },
  { en: 'header', fa: 'سرصفحه' },
  { en: 'header_image', fa: 'تصویر سرصفحه' },
  { en: 'image', fa: 'تصویر' },
  { en: 'inline_formula', fa: 'فرمول درون‌خطی' },
  { en: 'number', fa: 'عدد' },
  { en: 'paragraph_title', fa: 'عنوان پاراگراف' },
  { en: 'reference', fa: 'منبع' },
  { en: 'reference_content', fa: 'متن منبع' },
  { en: 'seal', fa: 'مُهر' },
  { en: 'table', fa: 'جدول' },
  { en: 'text', fa: 'متن' },
  { en: 'vertical_text', fa: 'متن عمودی' },
  { en: 'vision_footnote', fa: 'پانوشت تصویری' },
]

const LABEL_COLORS = [
  '#0ea5e9', '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e',
  '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e', '#10b981',
  '#14b8a6', '#06b6d4', '#3b82f6', '#7c3aed', '#c026d3', '#db2777', '#dc2626',
  '#ea580c', '#ca8a04', '#16a34a', '#0891b2',
]

export function labelColor(index: number): string {
  return LABEL_COLORS[index % LABEL_COLORS.length]
}

export interface LayoutDetection {
  labelIndex: number
  label: string
  labelFa: string
  score: number
  /** Pixel box in the analysed page: [x, y, width, height]. */
  box: [number, number, number, number]
  readOrder: number | null
}

export interface LayoutResult {
  detections: LayoutDetection[]
  width: number
  height: number
  backend: Backend
}

interface LayoutModel {
  session: ort.InferenceSession
  backend: Backend
  dispose(): Promise<void>
}

const MODEL_ID = 'pp-doclayout-v3'
const INPUT_SIZE = 800

async function loadModel(): Promise<LayoutModel> {
  const loaded = await modelManager.load<LayoutModel>(MODEL_ID, async (context) => {
    const bytes = await context.bytes('PP-DocLayoutV3.onnx')
    const result = await withBackendFallback('wasm', async (backend) => {
      const session = await createSession(bytes, backend)
      return {
        session,
        backend,
        async dispose() {
          await session.release()
        },
      } satisfies LayoutModel
    })
    return { value: result.value, backend: result.backend }
  })
  return loaded.value
}

/**
 * Runs layout analysis on a page canvas. The page is squashed to 800×800
 * (Paddle detection preprocessing without padding) and boxes are scaled back
 * by the original width/height ratio.
 */
export async function analyzeLayout(
  source: HTMLCanvasElement,
  threshold: number,
): Promise<LayoutResult> {
  const model = await loadModel()

  const inputCanvas = document.createElement('canvas')
  inputCanvas.width = INPUT_SIZE
  inputCanvas.height = INPUT_SIZE
  const context = inputCanvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Canvas در دسترس نیست.')
  context.drawImage(source, 0, 0, INPUT_SIZE, INPUT_SIZE)
  const pixels = context.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data

  const plane = INPUT_SIZE * INPUT_SIZE
  const image = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++) {
    const p = i * 4
    image[i] = pixels[p] / 255
    image[plane + i] = pixels[p + 1] / 255
    image[2 * plane + i] = pixels[p + 2] / 255
  }

  const shape = new Float32Array([INPUT_SIZE, INPUT_SIZE])
  const scale = new Float32Array([1, 1])
  const feeds: Record<string, ort.Tensor> = {}
  for (const name of model.session.inputNames) {
    if (name === 'image') feeds[name] = new ort.Tensor('float32', image, [1, 3, INPUT_SIZE, INPUT_SIZE])
    else if (name === 'im_shape') feeds[name] = new ort.Tensor('float32', shape, [1, 2])
    else if (name === 'scale_factor') feeds[name] = new ort.Tensor('float32', scale, [1, 2])
  }
  const outputs = await model.session.run(feeds)

  let cells: Float32Array | null = null
  let rowCount = 0
  for (const output of Object.values(outputs)) {
    const dims = output.dims
    if (dims.length === 2 && Number(dims[1]) >= 7) {
      cells = output.data as Float32Array
      rowCount = Number(dims[0])
      break
    }
  }
  if (!cells) throw new Error('خروجی مدل تحلیل چیدمان نامعتبر است.')

  const width = source.width
  const height = source.height
  const scaleX = width / INPUT_SIZE
  const scaleY = height / INPUT_SIZE
  const detections: LayoutDetection[] = []

  for (let row = 0; row < rowCount; row++) {
    const base = row * 7
    const score = cells[base + 1]
    if (!(score >= threshold)) continue
    const labelIndex = Math.round(cells[base])
    const meta = LAYOUT_LABELS[labelIndex]
    if (!meta) continue
    const x1 = Math.max(0, Math.min(width, cells[base + 2] * scaleX))
    const y1 = Math.max(0, Math.min(height, cells[base + 3] * scaleY))
    const x2 = Math.max(0, Math.min(width, cells[base + 4] * scaleX))
    const y2 = Math.max(0, Math.min(height, cells[base + 5] * scaleY))
    if (x2 - x1 < 2 || y2 - y1 < 2) continue
    const order = cells[base + 6]
    detections.push({
      labelIndex,
      label: meta.en,
      labelFa: meta.fa,
      score,
      box: [x1, y1, x2 - x1, y2 - y1],
      readOrder: Number.isFinite(order) ? order : null,
    })
  }

  detections.sort((a, b) => {
    const ao = a.readOrder ?? Number.POSITIVE_INFINITY
    const bo = b.readOrder ?? Number.POSITIVE_INFINITY
    if (ao !== bo) return ao - bo
    return b.score - a.score
  })

  return { detections, width, height, backend: model.backend }
}

export interface DrawLayoutOptions {
  threshold: number
  hiddenLabels: ReadonlySet<number>
  showLabels: boolean
  showConfidence: boolean
  showOrder: boolean
}

/** Draws the layout boxes on top of the page canvas. */
export function drawLayout(
  canvas: HTMLCanvasElement,
  base: HTMLCanvasElement,
  detections: readonly LayoutDetection[],
  options: DrawLayoutOptions,
): void {
  canvas.width = base.width
  canvas.height = base.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.drawImage(base, 0, 0)
  const lineWidth = Math.max(2, Math.round(base.width / 400))
  const fontSize = Math.max(12, Math.round(base.width / 55))
  ctx.lineWidth = lineWidth
  ctx.font = `600 ${fontSize}px sans-serif`
  ctx.textBaseline = 'top'

  for (const item of detections) {
    if (item.score < options.threshold || options.hiddenLabels.has(item.labelIndex)) continue
    const [x, y, w, h] = item.box
    const color = labelColor(item.labelIndex)
    ctx.strokeStyle = color
    ctx.strokeRect(x, y, w, h)

    if (!options.showLabels && !options.showConfidence && !options.showOrder) continue
    const parts: string[] = [item.labelFa]
    if (options.showConfidence) parts.push(`${Math.round(item.score * 100)}٪`)
    if (options.showOrder && item.readOrder !== null) parts.push(`#${Math.round(item.readOrder)}`)
    const text = parts.join(' ')
    const textWidth = ctx.measureText(text).width
    const labelHeight = fontSize * 1.5
    const labelY = y > labelHeight ? y - labelHeight : y
    ctx.fillStyle = color
    ctx.fillRect(x, labelY, textWidth + fontSize * 0.8, labelHeight)
    ctx.fillStyle = '#ffffff'
    ctx.fillText(text, x + fontSize * 0.4, labelY + fontSize * 0.2)
  }
}

export function layoutJson(
  fileName: string,
  pages: readonly {
    page: number
    width: number
    height: number
    detections: readonly LayoutDetection[]
  }[],
  options: DrawLayoutOptions & { backend?: string },
): string {
  return JSON.stringify(
    {
      fileName,
      backend: options.backend ?? null,
      threshold: options.threshold,
      pages: pages.map((page) => ({
        page: page.page,
        width: page.width,
        height: page.height,
        detections: page.detections
          .filter(
            (item) =>
              item.score >= options.threshold && !options.hiddenLabels.has(item.labelIndex),
          )
          .map((item) => ({
            label: item.label,
            labelIndex: item.labelIndex,
            score: Number(item.score.toFixed(4)),
            box: [
              Math.round(item.box[0]),
              Math.round(item.box[1]),
              Math.round(item.box[2]),
              Math.round(item.box[3]),
            ],
            readOrder: item.readOrder,
          })),
      })),
    },
    null,
    2,
  )
}
