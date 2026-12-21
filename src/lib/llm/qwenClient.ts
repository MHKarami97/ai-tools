import { wrap, type Remote } from 'comlink'
import type { QwenGenerateRequest, QwenGenerateResult } from './qwenTypes'

interface WorkerApi {
  generate(request: QwenGenerateRequest): Promise<QwenGenerateResult>
  dispose(): Promise<void>
}

export class QwenClient {
  private worker: Worker | null = null
  private api: Remote<WorkerApi> | null = null

  private ensure(): Remote<WorkerApi> {
    if (!this.api) {
      this.worker = new Worker(new URL('../../workers/qwen.worker.ts', import.meta.url), { type: 'module' })
      this.api = wrap<WorkerApi>(this.worker)
    }
    return this.api
  }

  generate(request: QwenGenerateRequest): Promise<QwenGenerateResult> {
    return this.ensure().generate(request)
  }

  async terminate(): Promise<void> {
    const api = this.api
    this.worker?.terminate()
    this.worker = null
    this.api = null
    if (api) await api.dispose().catch(() => undefined)
  }
}
