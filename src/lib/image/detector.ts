import { modelManager } from '@/lib/models/manager'
import { createSession, ort, withBackendFallback } from '@/lib/ort/runtime'
import type { Backend } from '@/workers/protocol'

export interface Detection {
  label: string
  score: number
  /** Pixel coordinates in the processed image: [x, y, width, height]. */
  box: [number, number, number, number]
}

export interface DetectorOptions {
  modelId: string
  filePath: string
  labels: readonly string[]
  threshold: number
}

interface DetectorModel {
  session: ort.InferenceSession
  backend: Backend
  dispose(): Promise<void>
}

export interface DetectionResult {
  detections: Detection[]
  width: number
  height: number
  backend: Backend
}

const INPUT_SIZE = 640
const MAX_SIDE = 2000

async function loadDetector(modelId: string, filePath: string): Promise<DetectorModel> {
  const loaded = await modelManager.load<DetectorModel>(modelId, async (context) => {
    const bytes = await context.bytes(filePath)
    const result = await withBackendFallback('auto', async (backend) => {
      const session = await createSession(bytes, backend)
      return {
        session,
        backend,
        async dispose() {
          await session.release()
        },
      } satisfies DetectorModel
    })
    return { value: result.value, backend: result.backend }
  })
  return loaded.value
}

export async function loadImageCanvas(
  file: Blob,
  maxSide = MAX_SIDE,
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const bitmap = await createImageBitmap(file)
  if (!bitmap.width || !bitmap.height) {
    bitmap.close()
    throw new Error('ابعاد تصویر نامعتبر است.')
  }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    bitmap.close()
    throw new Error('امکان پردازش تصویر در این مرورگر وجود ندارد.')
  }
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return { canvas, width, height }
}

export async function detectObjects(
  source: HTMLCanvasElement,
  options: DetectorOptions,
): Promise<DetectionResult> {
  const model = await loadDetector(options.modelId, options.filePath)

  const inputCanvas = document.createElement('canvas')
  inputCanvas.width = INPUT_SIZE
  inputCanvas.height = INPUT_SIZE
  const inputContext = inputCanvas.getContext('2d', { willReadFrequently: true })
  if (!inputContext) throw new Error('Canvas در دسترس نیست.')
  inputContext.drawImage(source, 0, 0, INPUT_SIZE, INPUT_SIZE)
  const pixels = inputContext.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data

  const plane = INPUT_SIZE * INPUT_SIZE
  const input = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++) {
    const p = i * 4
    input[i] = pixels[p] / 255
    input[plane + i] = pixels[p + 1] / 255
    input[2 * plane + i] = pixels[p + 2] / 255
  }

  const feeds: Record<string, ort.Tensor> = {
    [model.session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, INPUT_SIZE, INPUT_SIZE]),
  }
  const outputs = await model.session.run(feeds)
  const scoresTensor = outputs.scores ?? outputs[model.session.outputNames[0]]
  const boxesTensor = outputs.boxes ?? outputs[model.session.outputNames[1]]
  if (!scoresTensor || !boxesTensor) throw new Error('خروجی مدل تشخیص نامعتبر است.')

  const scores = scoresTensor.data as Float32Array
  const boxes = boxesTensor.data as Float32Array
  const scoreDims = scoresTensor.dims
  const classCount = Number(scoreDims[scoreDims.length - 1])
  const rowCount = Math.min(
    Number(scoreDims[scoreDims.length - 2]),
    Math.floor(boxes.length / 4),
  )
  const width = source.width
  const height = source.height
  const detections: Detection[] = []

  for (let row = 0; row < rowCount; row++) {
    const base = row * 4
    const cx = boxes[base]
    const cy = boxes[base + 1]
    const bw = boxes[base + 2]
    const bh = boxes[base + 3]
    const x1 = Math.max(0, Math.min(width, (cx - bw / 2) * width))
    const y1 = Math.max(0, Math.min(height, (cy - bh / 2) * height))
    const x2 = Math.max(0, Math.min(width, (cx + bw / 2) * width))
    const y2 = Math.max(0, Math.min(height, (cy + bh / 2) * height))
    if (x2 - x1 < 1 || y2 - y1 < 1) continue
    for (let c = 0; c < classCount; c++) {
      const score = scores[row * classCount + c]
      if (score >= options.threshold) {
        detections.push({
          label: options.labels[c] ?? `class-${c}`,
          score,
          box: [x1, y1, x2 - x1, y2 - y1],
        })
      }
    }
  }

  detections.sort((a, b) => b.score - a.score)
  return { detections, width, height, backend: model.backend }
}
