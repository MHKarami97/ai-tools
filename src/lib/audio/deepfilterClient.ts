import { wrap, type Remote } from 'comlink'

type ProgressFn = (stage: string) => void | Promise<void>

interface WorkerApi {
  denoise(audio: Float32Array, onProgress?: ProgressFn): Promise<Float32Array>
  dispose(): Promise<void>
}

export class DeepFilterClient {
  private worker: Worker | null = null
  private api: Remote<WorkerApi> | null = null

  private ensure(): Remote<WorkerApi> {
    if (!this.api) {
      this.worker = new Worker(new URL('../../workers/deepfilter.worker.ts', import.meta.url), {
        type: 'module',
      })
      this.api = wrap<WorkerApi>(this.worker)
    }
    return this.api
  }

  denoise(audio: Float32Array, onProgress?: ProgressFn): Promise<Float32Array> {
    return this.ensure().denoise(audio, onProgress)
  }

  async terminate(): Promise<void> {
    const api = this.api
    this.worker?.terminate()
    this.worker = null
    this.api = null
    if (api) await api.dispose().catch(() => undefined)
  }
}
