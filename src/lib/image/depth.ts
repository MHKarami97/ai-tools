import { modelManager } from '@/lib/models/manager'
import { configureOrt, createSession, ort } from '@/lib/ort/runtime'
import type { Backend } from '@/workers/protocol'

const MODEL_ID = 'depth-anything-v2-small'
export const DEPTH_INPUT_SIZE = 518

interface DepthModel {
  session: ort.InferenceSession
  backend: Backend
  dispose(): Promise<void>
}

async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  if (!gpu) return false
  try {
    return (await gpu.requestAdapter()) !== null
  } catch {
    return false
  }
}

async function loadDepthModel(): Promise<DepthModel> {
  const loaded = await modelManager.load<DepthModel>(MODEL_ID, async (context) => {
    configureOrt()
    const make = async (file: string, backend: Backend): Promise<DepthModel> => {
      const session = await createSession(await context.bytes(file), backend)
      return {
        session,
        backend,
        async dispose() {
          await session.release()
        },
      }
    }
    if (await hasWebGpu()) {
      try {
        const model = await make('onnx/model_q4f16.onnx', 'webgpu')
        return { value: model, backend: 'webgpu' }
      } catch {
        // q4f16 is not supported by every WebGPU adapter; use the int8 graph on CPU below.
      }
    }
    const model = await make('onnx/model_quantized.onnx', 'wasm')
    return { value: model, backend: 'wasm' }
  })
  return loaded.value
}

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('خواندن تصویر ناموفق بود.'))
    }
    image.src = url
  })
}

export interface DepthMapResult {
  readonly depthUrl: string
  readonly depthBlob: Blob
  readonly originalUrl: string
  readonly backend: Backend
  readonly width: number
  readonly height: number
}

function colorize(value: number): [number, number, number] {
  // Perceptual "magma-like" ramp: far (0) dark violet, near (1) bright yellow.
  const stops: Array<[number, number, number, number]> = [
    [0, 10, 8, 36],
    [0.25, 84, 15, 110],
    [0.5, 187, 55, 84],
    [0.75, 249, 142, 9],
    [1, 252, 255, 164],
  ]
  let index = 0
  while (index < stops.length - 2 && value > stops[index + 1][0]) index++
  const [t0, r0, g0, b0] = stops[index]
  const [t1, r1, g1, b1] = stops[index + 1]
  const t = Math.min(1, Math.max(0, (value - t0) / (t1 - t0 || 1)))
  return [Math.round(r0 + (r1 - r0) * t), Math.round(g0 + (g1 - g0) * t), Math.round(b0 + (b1 - b0) * t)]
}

export async function estimateDepth(file: Blob): Promise<DepthMapResult> {
  const image = await loadImage(file)
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('تصویر ورودی معتبر نیست.')
  const model = await loadDepthModel()

  const size = DEPTH_INPUT_SIZE
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas در دسترس نیست.')
  ctx.drawImage(image, 0, 0, size, size)
  const pixels = ctx.getImageData(0, 0, size, size).data
  const plane = size * size
  const input = new Float32Array(3 * plane)
  const mean = [0.485, 0.456, 0.406]
  const std = [0.229, 0.224, 0.225]
  for (let i = 0; i < plane; i++) {
    const p = i * 4
    input[i] = (pixels[p] / 255 - mean[0]) / std[0]
    input[plane + i] = (pixels[p + 1] / 255 - mean[1]) / std[1]
    input[2 * plane + i] = (pixels[p + 2] / 255 - mean[2]) / std[2]
  }
  const feeds: Record<string, ort.Tensor> = {
    [model.session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, size, size]),
  }
  const outputs = await model.session.run(feeds)
  const output = outputs[model.session.outputNames[0]]
  if (!output) throw new Error('خروجی مدل عمق در دسترس نیست.')
  const raw = output.data as Float32Array
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] < min) min = raw[i]
    if (raw[i] > max) max = raw[i]
  }
  const range = max - min || 1

  const depthCanvas = document.createElement('canvas')
  depthCanvas.width = size
  depthCanvas.height = size
  const depthCtx = depthCanvas.getContext('2d')
  if (!depthCtx) throw new Error('Canvas در دسترس نیست.')
  const depthImage = depthCtx.createImageData(size, size)
  for (let i = 0; i < plane; i++) {
    const [r, g, b] = colorize((raw[i] - min) / range)
    const p = i * 4
    depthImage.data[p] = r
    depthImage.data[p + 1] = g
    depthImage.data[p + 2] = b
    depthImage.data[p + 3] = 255
  }
  depthCtx.putImageData(depthImage, 0, 0)

  const depthBlob = await new Promise<Blob>((resolve, reject) => {
    depthCanvas.toBlob((value) => (value ? resolve(value) : reject(new Error('ساخت خروجی ناموفق بود.'))), 'image/png')
  })
  return {
    depthBlob,
    depthUrl: URL.createObjectURL(depthBlob),
    originalUrl: URL.createObjectURL(file),
    backend: model.backend,
    width: size,
    height: size,
  }
}
