import { STT_ENGINES, STT_MODEL_ID } from '@/lib/stt/protocol';
import { TINYASR_MODEL_ID } from '@/lib/stt/tinyasrProtocol';
import type { LyricWord, TimeRange } from './types';

export interface WhisperModelOption {
  readonly id: string;
  readonly label: string;
}

export type TranscriptionEngine = 'tinyasr' | 'stt-whisper' | 'legacy-whisper';

export interface TranscriptionModelOption extends WhisperModelOption {
  readonly engine: TranscriptionEngine;
}

export interface LanguageOption {
  readonly code: string | null;
  readonly label: string;
}

export type ExecutionProfile = 'smooth' | 'balanced' | 'fast';

export interface ExecutionProfileOption {
  readonly id: ExecutionProfile;
  readonly label: string;
}

export const WHISPER_MODELS: readonly WhisperModelOption[] = [
  { id: 'onnx-community/whisper-base_timestamped', label: 'Base (سریع‌تر، دقت کمتر)' },
  { id: 'onnx-community/whisper-small_timestamped', label: 'Small (دقیق‌تر، سنگین‌تر)' },
];

const TINYASR_LABEL =
  STT_ENGINES.find((item) => item.id === 'tinyasr')?.label ?? 'TinyASR فارسی';
const STT_WHISPER_LABEL =
  STT_ENGINES.find((item) => item.id === 'whisper')?.label ?? 'Whisper Large v3 Turbo';

export const TRANSCRIPTION_MODELS: readonly TranscriptionModelOption[] = [
  { id: TINYASR_MODEL_ID, label: TINYASR_LABEL, engine: 'tinyasr' },
  { id: STT_MODEL_ID, label: STT_WHISPER_LABEL, engine: 'stt-whisper' },
  ...WHISPER_MODELS.map(
    (model): TranscriptionModelOption => ({
      id: model.id,
      label: model.label,
      engine: 'legacy-whisper',
    }),
  ),
];

export function engineOfModel(modelId: string): TranscriptionEngine {
  return (
    TRANSCRIPTION_MODELS.find((item) => item.id === modelId)?.engine ??
    'legacy-whisper'
  );
}

export const LANGUAGES: readonly LanguageOption[] = [
  { code: 'persian', label: 'فارسی' },
  { code: 'english', label: 'English' },
  { code: 'arabic', label: 'العربية' },
  { code: 'turkish', label: 'Türkçe' },
  { code: null, label: 'تشخیص خودکار' },
];

export const EXECUTION_PROFILES: readonly ExecutionProfileOption[] = [
  { id: 'smooth', label: 'روان (CPU سبک، کندتر)' },
  { id: 'balanced', label: 'متعادل (WebGPU، نصف هسته‌ها)' },
  { id: 'fast', label: 'سریع (WebGPU، بیشترین منابع)' },
];

export const WHISPER_SAMPLE_RATE = 16000;

export interface TranscribeInput {
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly sampleRate: number;
  readonly range: TimeRange;
  readonly modelId: string;
  readonly language: string | null;
  readonly profile: ExecutionProfile;
}

export interface TranscribeRequest {
  readonly type: 'transcribe';
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly sampleRate: number;
  readonly rangeStart: number;
  readonly modelId: string;
  readonly language: string | null;
  readonly profile: ExecutionProfile;
}

export interface RawWord {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export type TranscribeMessage =
  | { readonly type: 'model-progress'; readonly loaded: number; readonly total: number }
  | { readonly type: 'window-progress'; readonly done: number; readonly total: number }
  | { readonly type: 'status'; readonly message: string }
  | { readonly type: 'done'; readonly words: readonly LyricWord[]; readonly device: 'webgpu' | 'wasm' }
  | { readonly type: 'error'; readonly message: string };