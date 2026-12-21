import { expose } from 'comlink'
import {
  analyzeAudio,
  applyNetworkOutput,
  computeFeatures,
  makeVorbisWindow,
  MixedRadixFFT,
  synthesizeAudio,
} from '@/lib/audio/deepfilterDsp'
import { modelManager } from '@/lib/models/manager'
import { configureOrt, createSession, ort } from '@/lib/ort/runtime'

const MODEL_ID = 'deepfilter3'
const MAX_SAMPLES = 180 * 48000

type ProgressFn = (stage: string) => void | Promise<void>

interface DfnModel {
  session: ort.InferenceSession
  dispose(): Promise<void>
}

class DenoiseRunner {
  private model: DfnModel | null = null
  private loading: Promise<DfnModel> | null = null

  private async ensure(): Promise<DfnModel> {
    if (this.model) return this.model
    this.loading ??= (async () => {
      configureOrt()
      const loaded = await modelManager.load<DfnModel>(MODEL_ID, async (context) => {
        const bytes = await context.bytes('deepfilter.onnx')
        const session = await createSession(bytes, 'wasm')
        return {
          value: {
            session,
            async dispose() {
              await session.release()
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

  async denoise(audio: Float32Array, onProgress?: ProgressFn): Promise<Float32Array> {
    if (!audio || audio.length === 0) throw new Error('فایل صوتی خالی است.')
    if (audio.length > MAX_SAMPLES) throw new Error('حداکثر طول مجاز فایل صوتی ۳ دقیقه است.')
    const model = await this.ensure()

    await onProgress?.('تحلیل طیفی صدا...')
    const window = makeVorbisWindow()
    const forward = new MixedRadixFFT(-1)
    const inverse = new MixedRadixFFT(1)
    const spectrum = analyzeAudio(audio, window, forward)
    const frames = spectrum.frames
    const features = computeFeatures(spectrum)

    await onProgress?.('اجرای شبکه DeepFilterNet3...')
    const output = await model.session.run({
      feat_erb: new ort.Tensor('float32', features.featErb, [1, 1, frames, 32]),
      feat_spec: new ort.Tensor('float32', features.featSpec, [1, 2, frames, 96]),
    })
    const maskTensor = output.erb_mask ?? output[model.session.outputNames[0]]
    const coefTensor = output.df_coefs ?? output[model.session.outputNames[1]]
    if (!maskTensor || !coefTensor) throw new Error('خروجی شبکه DeepFilterNet3 در دسترس نیست.')

    await onProgress?.('اعمال فیلتر و بازسازی صدا...')
    const enhanced = applyNetworkOutput(
      spectrum,
      maskTensor.data as Float32Array,
      coefTensor.data as Float32Array,
    )
    const result = synthesizeAudio(
      enhanced.real,
      enhanced.imag,
      frames,
      window,
      inverse,
      audio.length,
    )
    await onProgress?.('')
    return result
  }

  async dispose(): Promise<void> {
    const model = this.model
    this.model = null
    this.loading = null
    if (model) await model.dispose()
  }
}

const runner = new DenoiseRunner()
expose({
  denoise: (audio: Float32Array, onProgress?: ProgressFn) => runner.denoise(audio, onProgress),
  dispose: () => runner.dispose(),
})
