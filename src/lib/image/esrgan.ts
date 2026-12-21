import { modelManager } from '@/lib/models/manager'
import { configureOrt, createSession, ort } from '@/lib/ort/runtime'

const MODEL_ID = 'real-esrgan'
const SCALE = 4
const DEFAULT_TILE = 128
const DEFAULT_OVERLAP = 16

interface EsrganModel {
  session: ort.InferenceSession
}

export interface UpscaleInput {
  data: Uint8ClampedArray
  width: number
  height: number
}

export interface UpscaleResult {
  data: Uint8ClampedArray
  width: number
  height: number
  scale: number
  backend: string
}

async function loadModel(): Promise<EsrganModel> {
  const loaded = await modelManager.load<EsrganModel>(MODEL_ID, async (context) => {
    configureOrt()
    const bytes = await context.bytes('int8/model.onnx')
    const session = await createSession(bytes, 'wasm')
    return { value: { session }, backend: 'wasm' }
  })
  return loaded.value
}

export async function upscaleImage(
  image: UpscaleInput,
  options: { tileSize?: number; overlap?: number; onProgress?: (done: number, total: number) => void } = {},
): Promise<UpscaleResult> {
  const { width, height, data } = image
  if (width <= 0 || height <= 0) throw new Error('تصویر ورودی معتبر نیست.')
  const tileSize = Math.max(32, options.tileSize ?? DEFAULT_TILE)
  const overlap = Math.max(4, options.overlap ?? DEFAULT_OVERLAP)
  const model = await loadModel()
  const outW = width * SCALE
  const outH = height * SCALE
  const output = new Uint8ClampedArray(outW * outH * 4)
  const cols = Math.ceil(width / tileSize)
  const rows = Math.ceil(height / tileSize)
  const total = cols * rows
  let done = 0
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      const x0 = tx * tileSize
      const y0 = ty * tileSize
      const x1 = Math.min(width, x0 + tileSize)
      const y1 = Math.min(height, y0 + tileSize)
      const coreW = x1 - x0
      const coreH = y1 - y0
      const ex0 = Math.max(0, x0 - overlap)
      const ey0 = Math.max(0, y0 - overlap)
      const ex1 = Math.min(width, x1 + overlap)
      const ey1 = Math.min(height, y1 + overlap)
      const extW = ex1 - ex0
      const extH = ey1 - ey0
      const plane = extW * extH
      const tensor = new Float32Array(3 * plane)
      for (let ey = ey0; ey < ey1; ey++) {
        for (let ex = ex0; ex < ex1; ex++) {
          const src = (ey * width + ex) * 4
          const dst = (ey - ey0) * extW + (ex - ex0)
          tensor[dst] = data[src] / 255
          tensor[plane + dst] = data[src + 1] / 255
          tensor[2 * plane + dst] = data[src + 2] / 255
        }
      }
      const inputName = model.session.inputNames.includes('input') ? 'input' : model.session.inputNames[0]
      const outputs = await model.session.run({
        [inputName]: new ort.Tensor('float32', tensor, [1, 3, extH, extW]),
      })
      const outName = model.session.outputNames.includes('output') ? 'output' : model.session.outputNames[0]
      const outputTensor = outputs[outName] ?? outputs[model.session.outputNames[0]]
      if (!outputTensor) throw new Error('خروجی مدل بزرگ‌نمایی در دسترس نیست.')
      const dims = outputTensor.dims
      const oW = Number(dims[dims.length - 1])
      const oH = Number(dims[dims.length - 2])
      const outData = outputTensor.data as Float32Array
      const outPlane = oW * oH
      const offX = (x0 - ex0) * SCALE
      const offY = (y0 - ey0) * SCALE
      const coreOutW = coreW * SCALE
      const coreOutH = coreH * SCALE
      for (let dy = 0; dy < coreOutH; dy++) {
        const dstY = y0 * SCALE + dy
        const srcY = offY + dy
        if (srcY < 0 || srcY >= oH) continue
        for (let dx = 0; dx < coreOutW; dx++) {
          const srcX = offX + dx
          if (srcX < 0 || srcX >= oW) continue
          const dstX = x0 * SCALE + dx
          const srcIdx = srcY * oW + srcX
          const dstIdx = (dstY * outW + dstX) * 4
          output[dstIdx] = Math.round(Math.min(1, Math.max(0, outData[srcIdx])) * 255)
          output[dstIdx + 1] = Math.round(Math.min(1, Math.max(0, outData[outPlane + srcIdx])) * 255)
          output[dstIdx + 2] = Math.round(Math.min(1, Math.max(0, outData[2 * outPlane + srcIdx])) * 255)
          const alphaX = x0 + Math.min(coreW - 1, Math.floor(dx / SCALE))
          const alphaY = y0 + Math.min(coreH - 1, Math.floor(dy / SCALE))
          output[dstIdx + 3] = data[(alphaY * width + alphaX) * 4 + 3]
        }
      }
      done++
      options.onProgress?.(done, total)
    }
  }
  return { data: output, width: outW, height: outH, scale: SCALE, backend: 'wasm' }
}
