export const STT_MODEL_ID = 'mehrshadjavid/whisper-large-v3-turbo-persian-ONNX';
export const STT_SAMPLE_RATE = 16000;

export type SttEngine = 'whisper' | 'tinyasr';
export type SttMode = 'file' | 'live';

export interface SttEngineOption {
  readonly id: SttEngine;
  readonly label: string;
}

export const STT_ENGINES: readonly SttEngineOption[] = [
  { id: 'tinyasr', label: 'سبک و سریع — TinyASR فارسی (حدود ۳۶ مگابایت)' },
  { id: 'whisper', label: 'دقیق — Whisper Large v3 Turbo (حدود ۵۶۰ مگابایت)' },
];

export type ExecutionProfile = 'smooth' | 'balanced' | 'fast';

export interface ExecutionProfileOption {
  readonly id: ExecutionProfile;
  readonly label: string;
}

export interface SttLanguageOption {
  readonly code: string | null;
  readonly label: string;
}

export const STT_EXECUTION_PROFILES: readonly ExecutionProfileOption[] = [
  { id: 'smooth', label: 'روان (CPU سبک، کندتر)' },
  { id: 'balanced', label: 'متعادل (WebGPU، نصف هسته‌ها)' },
  { id: 'fast', label: 'سریع (WebGPU، بیشترین منابع)' },
];

export const STT_LANGUAGES: readonly SttLanguageOption[] = [
  { code: 'persian', label: 'فارسی' },
  { code: null, label: 'تشخیص خودکار' },
];

export interface SttWord {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export interface SttInput {
  readonly audio: Float32Array;
  readonly sampleRate: number;
  readonly modelId: string;
  readonly language: string | null;
  readonly profile: ExecutionProfile;
  readonly returnWords?: boolean;
}

export interface SttRequest extends SttInput {
  readonly type: 'transcribe';
}

export type SttMessage =
  | { readonly type: 'model-progress'; readonly loaded: number; readonly total: number }
  | { readonly type: 'window-progress'; readonly done: number; readonly total: number }
  | { readonly type: 'status'; readonly message: string }
  | { readonly type: 'done'; readonly text: string; readonly device: 'webgpu' | 'wasm'; readonly words?: readonly SttWord[] }
  | { readonly type: 'error'; readonly message: string };
