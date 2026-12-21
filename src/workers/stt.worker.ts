import { env, pipeline } from '@huggingface/transformers';
import {
  STT_SAMPLE_RATE,
  type ExecutionProfile,
  type SttMessage,
  type SttRequest,
  type SttWord,
} from '@/lib/stt/protocol';

type Device = 'webgpu' | 'wasm';
type Dtype = 'q4f16' | 'q4' | 'q8';
type Transcriber = (audio: Float32Array, options: Record<string, unknown>) => Promise<unknown>;

interface ProgressInfo {
  readonly status: string;
  readonly file?: string;
  readonly loaded?: number;
  readonly total?: number;
}

interface WhisperChunk {
  readonly text?: string;
  readonly timestamp?: readonly [number, number | null];
}

interface AudioWindow {
  readonly start: number;
  readonly end: number;
  readonly keepFrom: number;
  readonly keepTo: number;
}

interface ProfileSettings {
  readonly allowWebGpu: boolean;
  readonly threadShare: number;
  readonly yieldMs: number;
  readonly label: string;
}

interface GpuAdapterLike {
  readonly features?: { has(name: string): boolean };
}

interface NavigatorGpuLike {
  readonly gpu?: { requestAdapter(): Promise<GpuAdapterLike | null> };
}

const WINDOW_SECONDS = 30;
const OVERLAP_SECONDS = 4;
const PROGRESS_THROTTLE_MS = 150;

const PROFILES: Readonly<Record<ExecutionProfile, ProfileSettings>> = {
  smooth: { allowWebGpu: false, threadShare: 0.25, yieldMs: 150, label: 'روان' },
  balanced: { allowWebGpu: true, threadShare: 0.5, yieldMs: 60, label: 'متعادل' },
  fast: { allowWebGpu: true, threadShare: 0.75, yieldMs: 0, label: 'سریع' },
};

env.allowLocalModels = false;

function send(message: SttMessage): void {
  self.postMessage(message);
}

function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

class ThreadConfigurator {
  apply(share: number): number {
    const cores = navigator.hardwareConcurrency ?? 4;
    const threads = Math.max(1, Math.floor(cores * share));
    const wasm = env.backends.onnx.wasm;

    if (wasm) {
      wasm.numThreads = threads;
    }
    return self.crossOriginIsolated ? threads : 1;
  }
}

class AudioPreprocessor {
  toInput(audio: Float32Array, sampleRate: number): Float32Array {
    return this.resample(audio, sampleRate, STT_SAMPLE_RATE);
  }

  private resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
    if (fromRate === toRate) {
      return input;
    }

    const ratio = fromRate / toRate;
    const length = Math.max(1, Math.floor(input.length / ratio));
    const output = new Float32Array(length);

    for (let i = 0; i < length; i += 1) {
      const from = i * ratio;
      const to = Math.min((i + 1) * ratio, input.length);
      const first = Math.floor(from);
      const last = Math.min(input.length, Math.max(first + 1, Math.ceil(to)));

      let sum = 0;
      let weights = 0;
      for (let j = first; j < last; j += 1) {
        const overlap = Math.min(j + 1, to) - Math.max(j, from);
        if (overlap <= 0) {
          continue;
        }
        sum += input[j] * overlap;
        weights += overlap;
      }
      output[i] = weights > 0 ? sum / weights : 0;
    }

    return output;
  }
}

class WindowPlanner {
  plan(totalSeconds: number): AudioWindow[] {
    const step = WINDOW_SECONDS - OVERLAP_SECONDS;
    const half = OVERLAP_SECONDS / 2;
    const windows: AudioWindow[] = [];

    for (let start = 0; ; start += step) {
      const end = Math.min(start + WINDOW_SECONDS, totalSeconds);
      const isFirst = start === 0;
      const isLast = end >= totalSeconds;

      windows.push({
        start,
        end,
        keepFrom: isFirst ? 0 : start + half,
        keepTo: isLast ? Number.POSITIVE_INFINITY : end - half,
      });

      if (isLast) {
        return windows;
      }
    }
  }
}

class DownloadProgress {
  private readonly files = new Map<string, { loaded: number; total: number }>();
  private lastSentAt = 0;

  update(info: ProgressInfo): void {
    if (info.status !== 'progress' || !info.file) {
      return;
    }

    this.files.set(info.file, { loaded: info.loaded ?? 0, total: info.total ?? 0 });

    let loaded = 0;
    let total = 0;
    for (const file of this.files.values()) {
      loaded += file.loaded;
      total += file.total;
    }

    const now = performance.now();
    if (loaded < total && now - this.lastSentAt < PROGRESS_THROTTLE_MS) {
      return;
    }

    this.lastSentAt = now;
    send({ type: 'model-progress', loaded, total });
  }
}

class SttJob {
  private readonly settings: ProfileSettings;
  private wordTimestamps = true;

  constructor(private readonly request: SttRequest) {
    this.settings = PROFILES[request.profile] ?? PROFILES.smooth;
  }

  async run(): Promise<void> {
    const threads = new ThreadConfigurator().apply(this.settings.threadShare);
    send({
      type: 'status',
      message: `حالت ${this.settings.label}: ${threads} رشتهٔ پردازنده${self.crossOriginIsolated ? '' : ' (صفحه isolated نیست)'}`,
    });

    if (this.request.audio.length === 0) {
      throw new Error('فایل صوتی خالی است.');
    }

    const audio = new AudioPreprocessor().toInput(this.request.audio, this.request.sampleRate);
    const outcome = await this.transcribeWithFallback(audio);
    send({
      type: 'done',
      text: outcome.text,
      device: outcome.device,
      words: this.request.returnWords ? outcome.words : undefined,
    });
  }

  private async transcribeWithFallback(
    audio: Float32Array,
  ): Promise<{ text: string; device: Device; words?: SttWord[] }> {
    const adapter = this.settings.allowWebGpu ? await this.detectAdapter() : null;
    const attempts: readonly { device: Device; dtype: Dtype }[] = adapter
      ? [
          { device: 'webgpu', dtype: adapter.features?.has('shader-f16') ? 'q4f16' : 'q4' },
          { device: 'wasm', dtype: 'q8' },
        ]
      : [{ device: 'wasm', dtype: 'q8' }];
    let lastError: unknown = null;

    for (const attempt of attempts) {
      try {
        const transcriber = await this.createTranscriber(attempt.device, attempt.dtype);
        const outcome = await this.transcribeWindows(transcriber, audio, attempt.device);
        return { ...outcome, device: attempt.device };
      } catch (error) {
        lastError = error;
        if (attempt.device === 'webgpu') {
          send({ type: 'status', message: 'اجرای کارت گرافیک ممکن نشد، اجرای دوباره با پردازنده...' });
        }
      }
    }

    throw lastError;
  }

  private async createTranscriber(device: Device, dtype: Dtype): Promise<Transcriber> {
    const progress = new DownloadProgress();
    send({ type: 'status', message: 'در حال بارگذاری مدل...' });

    const options = {
      device,
      dtype: { encoder_model: dtype, decoder_model_merged: dtype },
      progress_callback: (info: ProgressInfo) => progress.update(info),
    } as unknown as Parameters<typeof pipeline>[2];

    return (await pipeline(
      'automatic-speech-recognition',
      this.request.modelId,
      options,
    )) as unknown as Transcriber;
  }

  private async transcribeWindows(
    transcriber: Transcriber,
    audio: Float32Array,
    device: Device,
  ): Promise<{ text: string; words?: SttWord[] }> {
    const windows = new WindowPlanner().plan(audio.length / STT_SAMPLE_RATE);
    const parts: string[] = [];
    const words: SttWord[] = [];

    send({
      type: 'status',
      message: device === 'webgpu' ? 'تشخیص متن روی کارت گرافیک...' : 'تشخیص متن روی پردازنده...',
    });

    for (const [index, audioWindow] of windows.entries()) {
      send({ type: 'window-progress', done: index, total: windows.length });

      const from = Math.floor(audioWindow.start * STT_SAMPLE_RATE);
      const to = Math.min(audio.length, Math.ceil(audioWindow.end * STT_SAMPLE_RATE));
      const slice = audio.subarray(from, to);
      let output: unknown;
      try {
        output = await transcriber(slice, this.buildOptions());
      } catch (error) {
        if (!this.request.returnWords || !this.wordTimestamps) {
          throw error;
        }
        this.wordTimestamps = false;
        output = await transcriber(slice, this.buildOptions(false));
      }

      parts.push(...this.parseTexts(output, audioWindow));
      if (this.request.returnWords) {
        words.push(...this.parseWords(output, audioWindow));
      }
      if (this.settings.yieldMs > 0) {
        await pause(this.settings.yieldMs);
      }
    }

    send({ type: 'window-progress', done: windows.length, total: windows.length });
    return {
      text: normalizeText(parts.join(' ')),
      words: this.request.returnWords ? words : undefined,
    };
  }

  private buildOptions(wordTimestamps = this.wordTimestamps): Record<string, unknown> {
    const options: Record<string, unknown> = {
      return_timestamps: this.request.returnWords && wordTimestamps ? 'word' : true,
      task: 'transcribe',
      top_k: 0,
      do_sample: false,
    };

    if (this.request.language) {
      options.language = this.request.language;
    }

    return options;
  }

  private parseWords(output: unknown, audioWindow: AudioWindow): SttWord[] {
    const result = (Array.isArray(output) ? output[0] : output) as
      | { text?: string; chunks?: WhisperChunk[] }
      | undefined;
    if (!result) {
      return [];
    }

    if (!result.chunks || result.chunks.length === 0) {
      const text = (result.text ?? '').trim();
      if (!text) {
        return [];
      }
      return text
        .split(/\s+/)
        .filter((part) => part.length > 0)
        .map((part, index, list) => {
          const step = (audioWindow.end - audioWindow.start) / list.length;
          return {
            text: part,
            start: audioWindow.start + index * step,
            end: audioWindow.start + (index + 1) * step,
          };
        });
    }

    const words: SttWord[] = [];
    for (const chunk of result.chunks) {
      const text = (chunk.text ?? '').trim();
      if (text.length === 0) {
        continue;
      }

      const rawStart = chunk.timestamp?.[0] ?? 0;
      const rawEnd = chunk.timestamp?.[1] ?? rawStart + 0.4;
      const start = rawStart + audioWindow.start;
      const end = rawEnd + audioWindow.start;
      const middle = (start + end) / 2;

      if (middle < audioWindow.keepFrom || middle >= audioWindow.keepTo) {
        continue;
      }

      const tokens = text.split(/\s+/).filter((part) => part.length > 0);
      const safeEnd = Math.max(end, start + 0.01);
      const span = safeEnd - start;
      const totalWeight =
        tokens.reduce((sum, token) => sum + token.length, 0) || tokens.length || 1;
      let cursor = start;

      for (const token of tokens) {
        const tokenSpan = span * (token.length / totalWeight);
        const tokenStart = cursor;
        const tokenEnd = Math.min(safeEnd, cursor + tokenSpan);
        cursor = tokenEnd;
        words.push({
          text: token,
          start: tokenStart,
          end: Math.max(tokenEnd, tokenStart + 0.01),
        });
      }
    }

    return words;
  }

  private parseTexts(output: unknown, audioWindow: AudioWindow): string[] {
    const result = (Array.isArray(output) ? output[0] : output) as
      | { text?: string; chunks?: WhisperChunk[] }
      | undefined;
    if (!result) {
      return [];
    }

    if (!result.chunks || result.chunks.length === 0) {
      const text = (result.text ?? '').trim();
      return text.length > 0 ? [text] : [];
    }

    const texts: string[] = [];
    for (const chunk of result.chunks) {
      const text = (chunk.text ?? '').trim();
      if (text.length === 0) {
        continue;
      }

      const rawStart = chunk.timestamp?.[0] ?? 0;
      const rawEnd = chunk.timestamp?.[1] ?? rawStart + 1;
      const start = rawStart + audioWindow.start;
      const end = rawEnd + audioWindow.start;
      const middle = (start + end) / 2;

      if (middle < audioWindow.keepFrom || middle >= audioWindow.keepTo) {
        continue;
      }

      texts.push(text);
    }

    return texts;
  }

  private async detectAdapter(): Promise<GpuAdapterLike | null> {
    const gpu = (navigator as unknown as NavigatorGpuLike).gpu;
    if (!gpu) {
      return null;
    }

    try {
      return await gpu.requestAdapter();
    } catch {
      return null;
    }
  }
}

self.onmessage = async (event: MessageEvent<SttRequest>) => {
  if (event.data?.type !== 'transcribe') {
    return;
  }

  try {
    await new SttJob(event.data).run();
  } catch (error) {
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
