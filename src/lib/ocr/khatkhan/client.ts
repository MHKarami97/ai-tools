import { wrap, type Remote } from 'comlink'
import type { KhatkhanResult } from './types'

interface InputImage {
  data: Uint8ClampedArray
  width: number
  height: number
}

interface WorkerApi {
  recognize(image: InputImage): Promise<KhatkhanResult>
  dispose(): Promise<void>
}

export class KhatkhanOcrClient {
  private worker: Worker | null = null
  private api: Remote<WorkerApi> | null = null

  private ensure(): Remote<WorkerApi> {
    if (!this.api) {
      this.worker = new Worker(new URL('../../../workers/khatkhan.worker.ts', import.meta.url), { type: 'module' })
      this.api = wrap<WorkerApi>(this.worker)
    }
    return this.api
  }

  recognize(image: InputImage): Promise<KhatkhanResult> {
    return this.ensure().recognize(image)
  }

  async terminate(): Promise<void> {
    const api = this.api
    this.worker?.terminate()
    this.worker = null
    this.api = null
    if (api) await api.dispose().catch(() => undefined)
  }
}
