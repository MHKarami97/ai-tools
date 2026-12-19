import type { SttInput, SttMessage, SttRequest, SttWord } from './protocol';

export type { SttWord };

export type SttProgress =
  | { readonly kind: 'model'; readonly loaded: number; readonly total: number }
  | { readonly kind: 'decode'; readonly done: number; readonly total: number }
  | { readonly kind: 'status'; readonly message: string };

export interface SttResult {
  readonly text: string;
  readonly device: 'webgpu' | 'wasm';
  readonly words?: readonly SttWord[];
}

export const STT_CANCELLED_MESSAGE = 'تشخیص گفتار لغو شد.';

export class SttClient {
  onProgress: ((progress: SttProgress) => void) | null = null;

  private worker: Worker | null = null;
  private rejectPending: ((error: Error) => void) | null = null;

  transcribe(input: SttInput): Promise<SttResult> {
    this.cancel();

    const request: SttRequest = {
      type: 'transcribe',
      audio: input.audio,
      sampleRate: input.sampleRate,
      modelId: input.modelId,
      language: input.language,
      profile: input.profile,
      returnWords: input.returnWords,
    };
    const worker = new Worker(new URL('../../workers/stt.worker.ts', import.meta.url), {
      type: 'module',
    });
    this.worker = worker;

    return new Promise<SttResult>((resolve, reject) => {
      this.rejectPending = reject;

      worker.onmessage = (event: MessageEvent<SttMessage>) => {
        this.handle(event.data, resolve, reject);
      };
      worker.onerror = (event) => {
        this.release();
        reject(new Error(event.message || 'خطا در Worker تشخیص گفتار'));
      };

      worker.postMessage(request, [request.audio.buffer]);
    });
  }

  cancel(): void {
    const reject = this.rejectPending;
    this.release();
    reject?.(new Error(STT_CANCELLED_MESSAGE));
  }

  terminate(): void {
    this.release();
  }

  private handle(
    message: SttMessage,
    resolve: (result: SttResult) => void,
    reject: (error: Error) => void,
  ): void {
    switch (message.type) {
      case 'model-progress':
        this.onProgress?.({ kind: 'model', loaded: message.loaded, total: message.total });
        break;
      case 'window-progress':
        this.onProgress?.({ kind: 'decode', done: message.done, total: message.total });
        break;
      case 'status':
        this.onProgress?.({ kind: 'status', message: message.message });
        break;
      case 'done':
        this.release();
        resolve({ text: message.text, device: message.device, words: message.words });
        break;
      case 'error':
        this.release();
        reject(new Error(message.message));
        break;
    }
  }

  private release(): void {
    this.worker?.terminate();
    this.worker = null;
    this.rejectPending = null;
  }
}
