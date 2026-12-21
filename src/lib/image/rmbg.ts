import { modelManager } from '@/lib/models/manager'
import { createSession, ort, withBackendFallback } from '@/lib/ort/runtime'
import type { Backend } from '@/workers/protocol'

const MODEL_ID = 'rmbg-1.4'
const INPUT_SIZE = 1024

interface RmbgModel {
  session: ort.InferenceSession
  backend: Backend
  dispose(): Promise<void>
}

async function loadRmbg(): Promise<RmbgModel> {
  const loaded = await modelManager.load<RmbgModel>(MODEL_ID, async (context) => {
    const bytes = await context.bytes('onnx/model_quantized.onnx')
    const result = await withBackendFallback('auto', async (backend) => {
      const session = await createSession(bytes, backend)
      return {
        session,
        backend,
        async dispose() {
          await session.release()
        },
      } satisfies RmbgModel
    })
    return { value: result.value, backend: result.backend }
  })
  return loaded.value
}

export interface BackgroundRemovalResult {
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly backend: Backend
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

export async function removeBackground(file: Blob): Promise<BackgroundRemovalResult> {
  const image = await loadImage(file)
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('تصویر ورودی معتبر نیست.')
  const model = await loadRmbg()

  const inputCanvas = document.createElement('canvas')
  inputCanvas.width = INPUT_SIZE
  inputCanvas.height = INPUT_SIZE
  const inputContext = inputCanvas.getContext('2d', { willReadFrequently: true })
  if (!inputContext) throw new Error('Canvas در دسترس نیست.')
  inputContext.drawImage(image, 0, 0, INPUT_SIZE, INPUT_SIZE)
  const pixels = inputContext.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data

  const plane = INPUT_SIZE * INPUT_SIZE
  const input = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++) {
    const p = i * 4
    input[i] = pixels[p] / 255 - 0.5
    input[plane + i] = pixels[p + 1] / 255 - 0.5
    input[2 * plane + i] = pixels[p + 2] / 255 - 0.5
  }

  const feeds: Record<string, ort.Tensor> = {
    [model.session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, INPUT_SIZE, INPUT_SIZE]),
  }
  const outputs = await model.session.run(feeds)
  const output = outputs[model.session.outputNames[0]]
  if (!output) throw new Error('خروجی مدل حذف پس‌زمینه در دسترس نیست.')
  const raw = output.data as Float32Array
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] < min) min = raw[i]
    if (raw[i] > max) max = raw[i]
  }
  const range = max - min || 1

  const maskCanvas = document.createElement('canvas')
  maskCanvas.width = INPUT_SIZE
  maskCanvas.height = INPUT_SIZE
  const maskContext = maskCanvas.getContext('2d')
  if (!maskContext) throw new Error('Canvas در دسترس نیست.')
  const maskImage = maskContext.createImageData(INPUT_SIZE, INPUT_SIZE)
  const dims = output.dims
  const outH = dims.length >= 2 ? Number(dims[dims.length - 2]) : INPUT_SIZE
  const outW = dims.length >= 2 ? Number(dims[dims.length - 1]) : INPUT_SIZE
  if (outW === INPUT_SIZE && outH === INPUT_SIZE) {
    for (let i = 0; i < plane; i++) {
      const alpha = Math.round(((raw[i] - min) / range) * 255)
      const p = i * 4
      maskImage.data[p] = 255
      maskImage.data[p + 1] = 255
      maskImage.data[p + 2] = 255
      maskImage.data[p + 3] = alpha
    }
    maskContext.putImageData(maskImage, 0, 0)
  } else {
    const scaled = document.createElement('canvas')
    scaled.width = outW
    scaled.height = outH
    const scaledContext = scaled.getContext('2d')
    if (!scaledContext) throw new Error('Canvas در دسترس نیست.')
    const small = scaledContext.createImageData(outW, outH)
    for (let i = 0; i < outW * outH; i++) {
      const alpha = Math.round(((raw[i] - min) / range) * 255)
      const p = i * 4
      small.data[p] = 255
      small.data[p + 1] = 255
      small.data[p + 2] = 255
      small.data[p + 3] = alpha
    }
    scaledContext.putImageData(small, 0, 0)
    maskContext.drawImage(scaled, 0, 0, INPUT_SIZE, INPUT_SIZE)
  }

  const outputCanvas = document.createElement('canvas')
  outputCanvas.width = image.naturalWidth
  outputCanvas.height = image.naturalHeight
  const outputContext = outputCanvas.getContext('2d')
  if (!outputContext) throw new Error('Canvas در دسترس نیست.')
  outputContext.drawImage(image, 0, 0)
  outputContext.globalCompositeOperation = 'destination-in'
  outputContext.drawImage(maskCanvas, 0, 0, outputCanvas.width, outputCanvas.height)
  outputContext.globalCompositeOperation = 'source-over'

  const blob = await new Promise<Blob>((resolve, reject) => {
    outputCanvas.toBlob((value) => (value ? resolve(value) : reject(new Error('ساخت تصویر خروجی ناموفق بود.'))), 'image/png')
  })
  return { blob, width: outputCanvas.width, height: outputCanvas.height, backend: model.backend }
}
