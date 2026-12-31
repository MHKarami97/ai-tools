import type { TinyAsrEvent, TinyAsrWorkerRequest, TinyAsrWorkerResponse, TinyAsrWord } from './tinyasrProtocol';

export type TinyAsrProgress =
  | { readonly kind: 'model'; readonly loaded: number; readonly total: number }
  | { readonly kind: 'decode'; readonly done: number }
  | { readonly kind: 'status'; readonly message: string };

export interface TinyAsrFileResult {
  readonly text: string;
  readonly rtf: number;
  readonly lang: string;
  readonly words: readonly TinyAsrWord[];
}

export const TINYASR_CANCELLED_MESSAGE = 'تشخیص گفتار لغو شد.';

interface PendingRequest {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

export class TinyAsrClient {
  onProgress: ((progress: TinyAsrProgress) => void) | null = null;
  onEvents: ((events: readonly TinyAsrEvent[], reset: boolean) => void) | null = null;
  onLanguage: ((lang: string, confidence: number) => void) | null = null;
  onError: ((message: string) => void) | null = null;

  private worker: Worker | null = null;
  private pending: PendingRequest | null = null;

  transcribeFile(
    audio: Float32Array,
    options: { readonly auto?: boolean } = {},
  ): Promise<TinyAsrFileResult> {
    this.cancel();
    let worker: Worker;
    try {
      worker = this.startWorker();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }

    return new Promise<TinyAsrFileResult>((resolve, reject) => {
      this.pending = {
        resolve: (value) => resolve(value as TinyAsrFileResult),
        reject,
      };
      const request: TinyAsrWorkerRequest = { type: 'file', audio, auto: options.auto === true };
      worker.postMessage(request, [audio.buffer]);
    });
  }

  startLive(options: { readonly auto?: boolean } = {}): Promise<void> {
    this.cancel();
    let worker: Worker;
    try {
      worker = this.startWorker();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }

    return new Promise<void>((resolve, reject) => {
      this.pending = {
        resolve: () => resolve(),
        reject,
      };
      const request: TinyAsrWorkerRequest = { type: 'live-start', auto: options.auto === true };
      worker.postMessage(request);
    });
  }

  pushAudio(chunk: Float32Array): void {
    if (!this.worker) return;
    try {
      const request: TinyAsrWorkerRequest = { type: 'live-audio', audio: chunk };
      this.worker.postMessage(request, [chunk.buffer]);
    } catch (error) {
      this.onError?.(error instanceof Error ? error.message : String(error));
    }
  }

  stopLive(): Promise<void> {
    if (!this.worker) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      this.pending = {
        resolve: () => resolve(),
        reject,
      };
      const request: TinyAsrWorkerRequest = { type: 'live-stop' };
      this.worker?.postMessage(request);
    });
  }

  cancel(): void {
    const pending = this.pending;
    this.pending = null;
    this.releaseWorker();
    pending?.reject(new Error(TINYASR_CANCELLED_MESSAGE));
  }

  terminate(): void {
    this.cancel();
  }

  private startWorker(): Worker {
    const worker = new Worker(new URL('../../workers/tinyasr.worker.ts', import.meta.url), {
      type: 'module',
    });
    this.worker = worker;
    worker.onmessage = (event: MessageEvent<TinyAsrWorkerResponse>) => {
      this.handleMessage(event.data);
    };
    worker.onerror = (event) => {
      this.fail(new Error(event.message || 'خطا در موتور تشخیص گفتار'));
    };
    return worker;
  }

  private handleMessage(message: TinyAsrWorkerResponse): void {
    switch (message.type) {
      case 'model-progress':
        this.onProgress?.({ kind: 'model', loaded: message.loaded, total: message.total });
        break;
      case 'status':
        this.onProgress?.({ kind: 'status', message: message.message });
        break;
      case 'progress':
        this.onProgress?.({ kind: 'decode', done: message.done });
        break;
      case 'events':
        this.onEvents?.(message.events, message.reset === true);
        break;
      case 'language':
        this.onLanguage?.(message.lang, message.confidence);
        break;
      case 'file-done': {
        const pending = this.pending;
        this.pending = null;
        this.releaseWorker();
        pending?.resolve({
          text: message.text,
          rtf: message.rtf,
          lang: message.lang,
          words: message.words ?? [],
        });
        break;
      }
      case 'live-ready': {
        const pending = this.pending;
        this.pending = null;
        pending?.resolve(undefined);
        break;
      }
      case 'live-stopped': {
        const pending = this.pending;
        this.pending = null;
        this.releaseWorker();
        pending?.resolve(undefined);
        break;
      }
      case 'error':
        this.fail(new Error(message.message));
        break;
    }
  }

  private fail(error: Error): void {
    const pending = this.pending;
    this.pending = null;
    this.releaseWorker();
    if (pending) {
      pending.reject(error);
    } else {
      this.onError?.(error.message);
    }
  }

  private releaseWorker(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
