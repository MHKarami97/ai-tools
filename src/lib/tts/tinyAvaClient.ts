import { wrap, type Remote } from 'comlink'
import type { TinyAvaVoice } from '@/workers/tinyAva.worker'

export interface TinyAvaRequest {
  text: string
  voice: TinyAvaVoice
  speed: number
  pitchShift: number
  pitchRange: number
}

export interface TinyAvaResult {
  samples: Float32Array
  sampleRate: number
  phones: string
  sentences: number
}

interface WorkerApi {
  synthesize(request: TinyAvaRequest): Promise<TinyAvaResult>
  dispose(): Promise<void>
}

export class TinyAvaClient {
  private worker: Worker | null = null
  private api: Remote<WorkerApi> | null = null

  private ensure(): Remote<WorkerApi> {
    if (!this.api) {
      this.worker = new Worker(new URL('../../workers/tinyAva.worker.ts', import.meta.url), { type: 'module' })
      this.api = wrap<WorkerApi>(this.worker)
    }
    return this.api
  }

  synthesize(request: TinyAvaRequest): Promise<TinyAvaResult> {
    return this.ensure().synthesize(request)
  }

  async terminate(): Promise<void> {
    const api = this.api
    this.worker?.terminate()
    this.worker = null
    this.api = null
    if (api) await api.dispose().catch(() => undefined)
  }
}
