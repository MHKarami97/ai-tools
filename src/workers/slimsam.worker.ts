import { expose } from 'comlink'
import { modelManager } from '@/lib/models/manager'
import { configureOrt, createSession, ort } from '@/lib/ort/runtime'
import type { SamInputImage, SamPoint, SamSegmentResult } from '@/lib/image/slimsamTypes'

const MODEL_ID = 'slimsam-77'
const SIZE = 1024
const MASK_SCALE = 256
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]

interface SamModel {
  vision: ort.InferenceSession
  decoder: ort.InferenceSession
  dispose(): Promise<void>
}

function preprocess(
  image: SamInputImage,
): { tensor: Float32Array; rw: number; rh: number } {
  const { data, width, height } = image
  const scale = SIZE / Math.max(width, height)
  const rw = Math.max(1, Math.round(width * scale))
  const rh = Math.max(1, Math.round(height * scale))
  const plane = SIZE * SIZE
  const tensor = new Float32Array(3 * plane)
  for (let y = 0; y < rh; y++) {
    const sy = Math.max(0, Math.min(height - 1, ((y + 0.5) * height) / rh - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(height - 1, y0 + 1)
    const wy = sy - y0
    for (let x = 0; x < rw; x++) {
      const sx = Math.max(0, Math.min(width - 1, ((x + 0.5) * width) / rw - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(width - 1, x0 + 1)
      const wx = sx - x0
      const i00 = (y0 * width + x0) * 4
      const i10 = (y0 * width + x1) * 4
      const i01 = (y1 * width + x0) * 4
      const i11 = (y1 * width + x1) * 4
      const dst = y * SIZE + x
      for (let c = 0; c < 3; c++) {
        const top = data[i00 + c] * (1 - wx) + data[i10 + c] * wx
        const bottom = data[i01 + c] * (1 - wx) + data[i11 + c] * wx
        const rgb = (top * (1 - wy) + bottom * wy) / 255
        tensor[c * plane + dst] = (rgb - MEAN[c]) / STD[c]
      }
    }
  }
  return { tensor, rw, rh }
}

function bilinearSample(src: Float32Array, width: number, height: number, sx: number, sy: number): number {
  const x = Math.max(0, Math.min(width - 1, sx))
  const y = Math.max(0, Math.min(height - 1, sy))
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const x1 = Math.min(width - 1, x0 + 1)
  const y1 = Math.min(height - 1, y0 + 1)
  const wx = x - x0
  const wy = y - y0
  const top = src[y0 * width + x0] * (1 - wx) + src[y0 * width + x1] * wx
  const bottom = src[y1 * width + x0] * (1 - wx) + src[y1 * width + x1] * wx
  return top * (1 - wy) + bottom * wy
}

function bilinearResize(src: Float32Array, inW: number, inH: number, outW: number, outH: number): Float32Array {
  const out = new Float32Array(outW * outH)
  const scaleX = inW / outW
  const scaleY = inH / outH
  for (let y = 0; y < outH; y++) {
    const sy = (y + 0.5) * scaleY - 0.5
    for (let x = 0; x < outW; x++) {
      const sx = (x + 0.5) * scaleX - 0.5
      out[y * outW + x] = bilinearSample(src, inW, inH, sx, sy)
    }
  }
  return out
}

function postprocessMask(
  logits: Float32Array,
  rw: number,
  rh: number,
  width: number,
  height: number,
): Uint8Array {
  // 256x256 -> 1024x1024 bilinear, cropped to the unpadded region [rh, rw].
  const cropped = new Float32Array(rw * rh)
  const step = MASK_SCALE / SIZE
  for (let y = 0; y < rh; y++) {
    const sy = (y + 0.5) * step - 0.5
    for (let x = 0; x < rw; x++) {
      const sx = (x + 0.5) * step - 0.5
      cropped[y * rw + x] = bilinearSample(logits, MASK_SCALE, MASK_SCALE, sx, sy)
    }
  }
  const final = bilinearResize(cropped, rw, rh, width, height)
  const mask = new Uint8Array(width * height)
  for (let i = 0; i < mask.length; i++) mask[i] = final[i] > 0 ? 255 : 0
  return mask
}

class SlimSamRunner {
  private model: SamModel | null = null
  private loading: Promise<SamModel> | null = null

  private async ensure(): Promise<SamModel> {
    if (this.model) return this.model
    this.loading ??= (async () => {
      configureOrt()
      const loaded = await modelManager.load<SamModel>(MODEL_ID, async (context) => {
        const [visionBytes, decoderBytes] = await Promise.all([
          context.bytes('onnx/vision_encoder_quantized.onnx'),
          context.bytes('onnx/prompt_encoder_mask_decoder_quantized.onnx'),
        ])
        const [vision, decoder] = await Promise.all([
          createSession(visionBytes, 'wasm'),
          createSession(decoderBytes, 'wasm'),
        ])
        return {
          value: {
            vision,
            decoder,
            async dispose() {
              await Promise.all([vision.release(), decoder.release()])
            },
          },
          backend: 'wasm',
        }
      })
      return loaded.value
    })()
    this.model = await this.loading
    return this.model
  }

  async segment(image: SamInputImage, points: SamPoint[]): Promise<SamSegmentResult> {
    if (!image || image.width <= 0 || image.height <= 0) throw new Error('تصویر ورودی معتبر نیست.')
    if (!points.length) throw new Error('حداقل یک نقطه روی تصویر انتخاب کنید.')
    if (points.length > 16) throw new Error('حداکثر ۱۶ نقطه پشتیبانی می‌شود.')
    const model = await this.ensure()
    const { tensor, rw, rh } = preprocess(image)
    const visionOut = await model.vision.run({
      pixel_values: new ort.Tensor('float32', tensor, [1, 3, SIZE, SIZE]),
    })
    const embeddings = visionOut.image_embeddings ?? visionOut[model.vision.outputNames[0]]
    const positional =
      visionOut.image_positional_embeddings ?? visionOut[model.vision.outputNames[1]]
    if (!embeddings || !positional) throw new Error('خروجی رمزگذار مدل جداسازی اشیا در دسترس نیست.')

    const scaleX = rw / image.width
    const scaleY = rh / image.height
    const coords = new Float32Array(points.length * 2)
    const labels = new BigInt64Array(points.length)
    points.forEach((point, index) => {
      coords[index * 2] = point.x * scaleX
      coords[index * 2 + 1] = point.y * scaleY
      labels[index] = BigInt(point.label)
    })

    const decoderOut = await model.decoder.run({
      input_points: new ort.Tensor('float32', coords, [1, 1, points.length, 2]),
      input_labels: new ort.Tensor('int64', labels, [1, 1, points.length]),
      image_embeddings: embeddings,
      image_positional_embeddings: positional,
    })
    const predTensor = decoderOut.pred_masks ?? decoderOut[model.decoder.outputNames[0]]
    const iouTensor = decoderOut.iou_scores ?? decoderOut[model.decoder.outputNames[1]]
    if (!predTensor || !iouTensor) throw new Error('خروجی جداکننده مدل جداسازی اشیا در دسترس نیست.')

    const iouData = iouTensor.data as Float32Array
    const maskData = predTensor.data as Float32Array
    const candidateCount = Math.max(1, iouData.length)
    const masks: Uint8Array[] = []
    const scores: number[] = []
    for (let c = 0; c < candidateCount; c++) {
      const offset = c * MASK_SCALE * MASK_SCALE
      const slice = maskData.slice(offset, offset + MASK_SCALE * MASK_SCALE)
      masks.push(postprocessMask(slice, rw, rh, image.width, image.height))
      scores.push(Math.round(Number(iouData[c] ?? 0) * 10000) / 10000)
    }
    return { masks, scores, width: image.width, height: image.height }
  }

  async dispose(): Promise<void> {
    const model = this.model
    this.model = null
    this.loading = null
    if (model) await model.dispose()
  }
}

const runner = new SlimSamRunner()
expose({
  segment: (image: SamInputImage, points: SamPoint[]) => runner.segment(image, points),
  dispose: () => runner.dispose(),
})
