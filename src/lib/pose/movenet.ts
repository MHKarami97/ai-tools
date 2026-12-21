import { modelManager } from '@/lib/models/manager'
import { createSession, ort, withBackendFallback } from '@/lib/ort/runtime'
import type { Backend } from '@/workers/protocol'

export type PoseMode = 'single' | 'multi'

export interface PoseKeypoint {
  /** Pixel coordinates in the source image. */
  x: number
  y: number
  score: number
}

export interface PoseBox {
  x: number
  y: number
  width: number
  height: number
}

export interface PosePerson {
  keypoints: PoseKeypoint[]
  /** Bounding box of the person; only the multi-person model predicts it. */
  box: PoseBox | null
  score: number
}

export interface PoseResult {
  persons: PosePerson[]
  width: number
  height: number
  backend: Backend
}

interface PoseModel {
  session: ort.InferenceSession
  backend: Backend
  dispose(): Promise<void>
}

/** MoveNet lightning takes a 192×192 letterboxed RGB frame as int32 values in [0, 255]. */
const INPUT_SIZE = 192
const MAX_SIDE = 1600

export const POSE_MODEL_IDS: Readonly<Record<PoseMode, string>> = {
  single: 'movenet-single',
  multi: 'movenet-multi',
}

export const KEYPOINT_NAMES: readonly string[] = [
  'بینی',
  'چشم چپ',
  'چشم راست',
  'گوش چپ',
  'گوش راست',
  'شانه چپ',
  'شانه راست',
  'آرنج چپ',
  'آرنج راست',
  'مچ چپ',
  'مچ راست',
  'لگن چپ',
  'لگن راست',
  'زانوی چپ',
  'زانوی راست',
  'مچ پای چپ',
  'مچ پای راست',
]

export const SKELETON_EDGES: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [0, 2],
  [1, 3],
  [2, 4],
  [0, 5],
  [0, 6],
  [5, 7],
  [7, 9],
  [6, 8],
  [8, 10],
  [5, 6],
  [5, 11],
  [6, 12],
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
]

function loadModel(mode: PoseMode): Promise<PoseModel> {
  const modelId = POSE_MODEL_IDS[mode]
  return modelManager
    .load<PoseModel>(modelId, async (context) => {
      const bytes = await context.bytes('onnx/model.onnx')
      // The MoveNet input tensor is int32, which the WebGPU provider does not reliably
      // support, so this runs on the wasm CPU backend.
      const result = await withBackendFallback('wasm', async (backend) => {
        const session = await createSession(bytes, backend)
        return {
          session,
          backend,
          async dispose() {
            await session.release()
          },
        } satisfies PoseModel
      })
      return { value: result.value, backend: result.backend }
    })
    .then((loaded) => loaded.value)
}

/** Letterboxes the source into a 192×192 frame, preserving the aspect ratio with black padding. */
function buildInput(source: HTMLCanvasElement): {
  tensor: ort.Tensor
  scale: number
  offsetX: number
  offsetY: number
} {
  const frame = document.createElement('canvas')
  frame.width = INPUT_SIZE
  frame.height = INPUT_SIZE
  const ctx = frame.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas در دسترس نیست.')
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE)

  const scale = Math.min(INPUT_SIZE / source.width, INPUT_SIZE / source.height)
  const drawWidth = Math.max(1, Math.round(source.width * scale))
  const drawHeight = Math.max(1, Math.round(source.height * scale))
  const offsetX = Math.round((INPUT_SIZE - drawWidth) / 2)
  const offsetY = Math.round((INPUT_SIZE - drawHeight) / 2)
  ctx.drawImage(source, offsetX, offsetY, drawWidth, drawHeight)

  const pixels = ctx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data
  const values = new Int32Array(INPUT_SIZE * INPUT_SIZE * 3)
  for (let i = 0; i < INPUT_SIZE * INPUT_SIZE; i++) {
    const p = i * 4
    values[i * 3] = pixels[p]
    values[i * 3 + 1] = pixels[p + 1]
    values[i * 3 + 2] = pixels[p + 2]
  }

  return {
    tensor: new ort.Tensor('int32', values, [1, INPUT_SIZE, INPUT_SIZE, 3]),
    scale,
    offsetX,
    offsetY,
  }
}

export async function estimatePose(
  source: HTMLCanvasElement,
  mode: PoseMode,
  threshold: number,
): Promise<PoseResult> {
  if (!source.width || !source.height) throw new Error('ابعاد تصویر نامعتبر است.')
  const model = await loadModel(mode)
  const { tensor, scale, offsetX, offsetY } = buildInput(source)

  const outputs = await model.session.run({ [model.session.inputNames[0]]: tensor })
  const output = outputs[model.session.outputNames[0]]
  if (!output) throw new Error('خروجی مدل تشخیص حالت نامعتبر است.')
  const data = output.data as Float32Array
  const dims = output.dims

  const toSource = (x: number, y: number): { x: number; y: number } => ({
    x: Math.max(0, Math.min(source.width, (x * INPUT_SIZE - offsetX) / scale)),
    y: Math.max(0, Math.min(source.height, (y * INPUT_SIZE - offsetY) / scale)),
  })

  const persons: PosePerson[] = []
  if (mode === 'single') {
    // The single-person model always predicts exactly one skeleton.
    const stride = Number(dims[dims.length - 1])
    const count = Number(dims[dims.length - 2])
    const keypoints: PoseKeypoint[] = []
    for (let k = 0; k < count; k++) {
      const base = k * stride
      const point = toSource(data[base + 1], data[base])
      keypoints.push({ x: point.x, y: point.y, score: data[base + 2] })
    }
    persons.push({
      keypoints,
      box: null,
      score: Math.max(...keypoints.map((item) => item.score)),
    })
  } else {
    const stride = Number(dims[dims.length - 1])
    const count = Number(dims[dims.length - 2])
    const keypointValues = 17 * 3
    for (let row = 0; row < count; row++) {
      const base = row * stride
      const keypoints: PoseKeypoint[] = []
      for (let k = 0; k < 17; k++) {
        const offset = base + k * 3
        const point = toSource(data[offset + 1], data[offset])
        keypoints.push({ x: point.x, y: point.y, score: data[offset + 2] })
      }
      const personScore = data[base + keypointValues + 4]
      const confidence = Math.max(...keypoints.map((item) => item.score))
      if (personScore < threshold && confidence < threshold) continue
      const boxTop = toSource(data[base + keypointValues + 1], data[base + keypointValues])
      const boxBottom = toSource(data[base + keypointValues + 3], data[base + keypointValues + 2])
      persons.push({
        keypoints,
        box: {
          x: Math.min(boxTop.x, boxBottom.x),
          y: Math.min(boxTop.y, boxBottom.y),
          width: Math.abs(boxBottom.x - boxTop.x),
          height: Math.abs(boxBottom.y - boxTop.y),
        },
        score: personScore >= threshold ? personScore : confidence,
      })
    }
  }

  persons.sort((a, b) => b.score - a.score)
  return { persons, width: source.width, height: source.height, backend: model.backend }
}

export interface DrawOptions {
  threshold: number
  showKeypoints: boolean
  showConnections: boolean
  showBoxes: boolean
}

const KEYPOINT_COLOR = '#22c55e'
const LOW_COLOR = '#f59e0b'
const EDGE_COLOR = '#0ea5e9'
const BOX_COLOR = '#8b5cf6'

export function drawPose(
  canvas: HTMLCanvasElement,
  result: PoseResult,
  options: DrawOptions,
  base?: HTMLCanvasElement,
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  canvas.width = result.width
  canvas.height = result.height
  if (base) ctx.drawImage(base, 0, 0)
  const lineWidth = Math.max(2, Math.round(result.width / 400))
  const radius = Math.max(2.5, Math.round(result.width / 280))

  for (const person of result.persons) {
    if (options.showBoxes && person.box) {
      ctx.strokeStyle = BOX_COLOR
      ctx.lineWidth = lineWidth
      ctx.strokeRect(person.box.x, person.box.y, person.box.width, person.box.height)
    }
    if (options.showConnections) {
      ctx.strokeStyle = EDGE_COLOR
      ctx.lineWidth = lineWidth
      for (const [from, to] of SKELETON_EDGES) {
        const a = person.keypoints[from]
        const b = person.keypoints[to]
        if (!a || !b) continue
        if (a.score < options.threshold || b.score < options.threshold) continue
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }
    }
    if (options.showKeypoints) {
      for (const point of person.keypoints) {
        const strong = point.score >= options.threshold
        if (!strong && point.score < options.threshold * 0.5) continue
        ctx.beginPath()
        ctx.fillStyle = strong ? KEYPOINT_COLOR : LOW_COLOR
        ctx.arc(point.x, point.y, strong ? radius : radius * 0.7, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
}

export { MAX_SIDE }
