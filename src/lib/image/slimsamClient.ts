import { wrap, type Remote } from 'comlink'
import type { SamInputImage, SamPoint, SamSegmentResult } from './slimsamTypes'

interface WorkerApi {
  segment(image: SamInputImage, points: SamPoint[]): Promise<SamSegmentResult>
  dispose(): Promise<void>
}

export class SlimSamClient {
  private worker: Worker | null = null
  private api: Remote<WorkerApi> | null = null

  private ensure(): Remote<WorkerApi> {
    if (!this.api) {
      this.worker = new Worker(new URL('../../workers/slimsam.worker.ts', import.meta.url), { type: 'module' })
      this.api = wrap<WorkerApi>(this.worker)
    }
    return this.api
  }

  segment(image: SamInputImage, points: SamPoint[]): Promise<SamSegmentResult> {
    return this.ensure().segment(image, points)
  }

  async terminate(): Promise<void> {
    const api = this.api
    this.worker?.terminate()
    this.worker = null
    this.api = null
    if (api) await api.dispose().catch(() => undefined)
  }
}
