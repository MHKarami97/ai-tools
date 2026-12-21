import { modelManager } from '@/lib/models/manager'
import { createSession, ort, withBackendFallback } from '@/lib/ort/runtime'
import type { Backend } from '@/workers/protocol'

const MODEL_ID = 'lama-int4-int8'
const MODEL_FILE = 'lama_int4_int8_r4.onnx'
const INPUT_SIZE = 512

interface LamaModel {
  session: ort.InferenceSession
  backend: Backend
  dispose(): Promise<void>
}

let forceWasm = false

async function loadLama(): Promise<LamaModel> {
  const loaded = await modelManager.load<LamaModel>(MODEL_ID, async (context) => {
    const bytes = await context.bytes(MODEL_FILE)
    const result = await withBackendFallback(forceWasm ? 'wasm' : 'auto', async (backend) => {
      const session = await createSession(bytes, backend, undefined, {
        session: { disable_quant_qdq: '1' },
      })
      return {
        session,
        backend,
        async dispose() {
          await session.release()
        },
      } satisfies LamaModel
    })
    return { value: result.value, backend: result.backend }
  })
  return loaded.value
}

export interface InpaintResult {
  canvas: HTMLCanvasElement
  backend: Backend
}

interface CropRect {
  x: number
  y: number
  width: number
  height: number
}

function maskBounds(mask: Uint8Array, width: number, height: number): CropRect | null {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      if (mask[row + x] === 0) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  if (maxX < 0) return null
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas در دسترس نیست.')
  return ctx
}

function buildCrop(source: HTMLCanvasElement, mask: Uint8Array): CropRect {
  const bounds = maskBounds(mask, source.width, source.height)
  if (!bounds) throw new Error('ابتدا ناحیه‌ای را که می‌خواهید حذف شود با قلم مو مشخص کنید.')
  const pad = Math.max(32, Math.round(Math.max(bounds.width, bounds.height) * 0.35))
  const x = Math.max(0, bounds.x - pad)
  const y = Math.max(0, bounds.y - pad)
  const right = Math.min(source.width, bounds.x + bounds.width + pad)
  const bottom = Math.min(source.height, bounds.y + bounds.height + pad)
  return { x, y, width: right - x, height: bottom - y }
}

async function runModel(
  image: Float32Array,
  maskInput: Float32Array,
): Promise<Float32Array> {
  let model = await loadLama()
  const feeds = (): Record<string, ort.Tensor> => {
    const names = model.session.inputNames
    const imageName = names.find((name) => name.toLowerCase().includes('image')) ?? names[0]
    const maskName = names.find((name) => name.toLowerCase().includes('mask')) ?? names[1]
    return {
      [imageName]: new ort.Tensor('float32', image, [1, 3, INPUT_SIZE, INPUT_SIZE]),
      [maskName]: new ort.Tensor('float32', maskInput, [1, 1, INPUT_SIZE, INPUT_SIZE]),
    }
  }
  let outputs: ort.InferenceSession.OnnxValueMapType
  try {
    outputs = await model.session.run(feeds())
  } catch (error) {
    if (model.backend !== 'webgpu') throw error
    // WebGPU execution can fail on some drivers even when the session was created.
    forceWasm = true
    modelManager.release(MODEL_ID)
    model = await loadLama()
    outputs = await model.session.run(feeds())
  }
  const output = outputs.output ?? outputs[model.session.outputNames[0]]
  if (!output) throw new Error('خروجی مدل حذف شیء نامعتبر است.')
  return output.data as Float32Array
}

export async function inpaintImage(
  source: HTMLCanvasElement,
  mask: Uint8Array,
): Promise<InpaintResult> {
  if (mask.length !== source.width * source.height) {
    throw new Error('ابعاد ماسک با تصویر هم‌خوانی ندارد.')
  }
  const crop = buildCrop(source, mask)

  const inputCanvas = document.createElement('canvas')
  inputCanvas.width = INPUT_SIZE
  inputCanvas.height = INPUT_SIZE
  const inputCtx = context2d(inputCanvas)
  inputCtx.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, INPUT_SIZE, INPUT_SIZE)
  const pixels = inputCtx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data

  const plane = INPUT_SIZE * INPUT_SIZE
  const imageTensor = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++) {
    const p = i * 4
    imageTensor[i] = pixels[p] / 255
    imageTensor[plane + i] = pixels[p + 1] / 255
    imageTensor[2 * plane + i] = pixels[p + 2] / 255
  }

  const maskTensor = new Float32Array(plane)
  for (let y = 0; y < INPUT_SIZE; y++) {
    const sy = crop.y + Math.min(crop.height - 1, Math.floor(((y + 0.5) * crop.height) / INPUT_SIZE))
    for (let x = 0; x < INPUT_SIZE; x++) {
      const sx = crop.x + Math.min(crop.width - 1, Math.floor(((x + 0.5) * crop.width) / INPUT_SIZE))
      maskTensor[y * INPUT_SIZE + x] = mask[sy * source.width + sx] > 0 ? 1 : 0
    }
  }

  const outputData = await runModel(imageTensor, maskTensor)
  if (outputData.length < 3 * plane) throw new Error('ابعاد خروجی مدل حذف شیء نامعتبر است.')

  const outputCanvas = document.createElement('canvas')
  outputCanvas.width = INPUT_SIZE
  outputCanvas.height = INPUT_SIZE
  const outputCtx = context2d(outputCanvas)
  const outImage = outputCtx.createImageData(INPUT_SIZE, INPUT_SIZE)
  for (let i = 0; i < plane; i++) {
    const p = i * 4
    outImage.data[p] = Math.max(0, Math.min(255, outputData[i]))
    outImage.data[p + 1] = Math.max(0, Math.min(255, outputData[plane + i]))
    outImage.data[p + 2] = Math.max(0, Math.min(255, outputData[2 * plane + i]))
    outImage.data[p + 3] = 255
  }
  outputCtx.putImageData(outImage, 0, 0)

  const resizedCanvas = document.createElement('canvas')
  resizedCanvas.width = crop.width
  resizedCanvas.height = crop.height
  const resizedCtx = context2d(resizedCanvas)
  resizedCtx.drawImage(outputCanvas, 0, 0, crop.width, crop.height)
  const resized = resizedCtx.getImageData(0, 0, crop.width, crop.height)

  const result = document.createElement('canvas')
  result.width = source.width
  result.height = source.height
  const resultCtx = context2d(result)
  resultCtx.drawImage(source, 0, 0)
  const region = resultCtx.getImageData(crop.x, crop.y, crop.width, crop.height)
  for (let y = 0; y < crop.height; y++) {
    const sy = crop.y + y
    for (let x = 0; x < crop.width; x++) {
      const sx = crop.x + x
      if (mask[sy * source.width + sx] === 0) continue
      const p = (y * crop.width + x) * 4
      region.data[p] = resized.data[p]
      region.data[p + 1] = resized.data[p + 1]
      region.data[p + 2] = resized.data[p + 2]
      region.data[p + 3] = 255
    }
  }
  resultCtx.putImageData(region, crop.x, crop.y)

  const loaded = await loadLama()
  return { canvas: result, backend: loaded.backend }
}
