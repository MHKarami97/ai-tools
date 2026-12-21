import { wrap, type Remote } from 'comlink'
import type { OcrRecognitionResult } from './types'

interface InputImage {
  data: Uint8ClampedArray
  width: number
  height: number
}

interface WorkerApi {
  recognize(image: InputImage, single?: boolean): Promise<OcrRecognitionResult>
  dispose(): Promise<void>
}

export class BinaOcrClient {
  private worker: Worker | null = null
  private api: Remote<WorkerApi> | null = null

  private ensure(): Remote<WorkerApi> {
    if (!this.api) {
      this.worker = new Worker(new URL('../../workers/bina.worker.ts', import.meta.url), { type: 'module' })
      this.api = wrap<WorkerApi>(this.worker)
    }
    return this.api
  }

  recognize(image: InputImage, single = false): Promise<OcrRecognitionResult> {
    return this.ensure().recognize(image, single)
  }

  async terminate(): Promise<void> {
    const api = this.api
    this.worker?.terminate()
    this.worker = null
    this.api = null
    if (api) await api.dispose().catch(() => undefined)
  }
}
