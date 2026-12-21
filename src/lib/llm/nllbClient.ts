import { wrap, type Remote } from 'comlink'
import type { NllbTranslateRequest, NllbTranslateResult } from './nllbTypes'

type ProgressFn = (stage: string) => void | Promise<void>

interface WorkerApi {
  translate(request: NllbTranslateRequest, onProgress?: ProgressFn): Promise<NllbTranslateResult>
  dispose(): Promise<void>
}

export class NllbClient {
  private worker: Worker | null = null
  private api: Remote<WorkerApi> | null = null

  private ensure(): Remote<WorkerApi> {
    if (!this.api) {
      this.worker = new Worker(new URL('../../workers/nllb.worker.ts', import.meta.url), {
        type: 'module',
      })
      this.api = wrap<WorkerApi>(this.worker)
    }
    return this.api
  }

  translate(request: NllbTranslateRequest, onProgress?: ProgressFn): Promise<NllbTranslateResult> {
    return this.ensure().translate(request, onProgress)
  }

  async terminate(): Promise<void> {
    const api = this.api
    this.worker?.terminate()
    this.worker = null
    this.api = null
    if (api) await api.dispose().catch(() => undefined)
  }
}
