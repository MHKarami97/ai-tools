import { SttClient } from '@/lib/stt/client';
import { STT_SAMPLE_RATE } from '@/lib/stt/protocol';
import { TinyAsrClient } from '@/lib/stt/tinyasrClient';
import {
  TINYASR_SAMPLE_RATE,
  isNewlineWord,
  type TinyAsrWord,
} from '@/lib/stt/tinyasrProtocol';
import { extractMonoSlice } from './audioSlice';
import { TranscribeClient } from './transcribeClient';
import { engineOfModel, type ExecutionProfile } from './transcribeProtocol';
import type { LyricWord, TimeRange } from './types';
import { WordTimingRefiner } from './wordTimingRefiner';

const MIN_WORD_SECONDS = 0.06;
const FALLBACK_WORD_SECONDS = 0.3;

export type TimedTranscribeProgress =
  | { readonly kind: 'model'; readonly loaded: number; readonly total: number }
  | { readonly kind: 'windows'; readonly done: number; readonly total: number }
  | { readonly kind: 'fraction'; readonly done: number }
  | { readonly kind: 'status'; readonly message: string };

export interface TimedTranscribeInput {
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly sampleRate: number;
  readonly range: TimeRange;
  readonly modelId: string;
  readonly language: string | null;
  readonly profile: ExecutionProfile;
}

export interface TimedTranscribeResult {
  readonly words: readonly LyricWord[];
  readonly device: 'webgpu' | 'wasm';
}

interface DraftWord {
  text: string;
  start: number | null;
  end: number | null;
}

export class TimedTranscriber {
  onProgress: ((progress: TimedTranscribeProgress) => void) | null = null;

  private readonly legacyClient = new TranscribeClient();
  private readonly sttClient = new SttClient();
  private readonly tinyClient = new TinyAsrClient();

  transcribe(input: TimedTranscribeInput): Promise<TimedTranscribeResult> {
    const engine = engineOfModel(input.modelId);
    if (engine === 'tinyasr') {
      return this.transcribeTinyAsr(input);
    }
    if (engine === 'stt-whisper') {
      return this.transcribeSttWhisper(input);
    }
    return this.transcribeLegacyWhisper(input);
  }

  cancel(): void {
    this.legacyClient.cancel();
    this.sttClient.cancel();
    this.tinyClient.cancel();
  }

  private transcribeLegacyWhisper(
    input: TimedTranscribeInput,
  ): Promise<TimedTranscribeResult> {
    this.legacyClient.onProgress = (progress) => {
      if (progress.kind === 'model') {
        this.onProgress?.(progress);
      } else if (progress.kind === 'decode') {
        this.onProgress?.({
          kind: 'windows',
          done: progress.done,
          total: progress.total,
        });
      } else {
        this.onProgress?.(progress);
      }
    };

    return this.legacyClient.transcribe({
      left: input.left,
      right: input.right,
      sampleRate: input.sampleRate,
      range: input.range,
      modelId: input.modelId,
      language: input.language,
      profile: input.profile,
    });
  }

  private async transcribeSttWhisper(
    input: TimedTranscribeInput,
  ): Promise<TimedTranscribeResult> {
    const audio = extractMonoSlice(
      input.left,
      input.right,
      input.sampleRate,
      input.range,
      STT_SAMPLE_RATE,
    );
    const refiner = new WordTimingRefiner(audio, STT_SAMPLE_RATE, input.range.start);

    this.sttClient.onProgress = (progress) => {
      if (progress.kind === 'decode') {
        this.onProgress?.({
          kind: 'windows',
          done: progress.done,
          total: progress.total,
        });
        return;
      }
      this.onProgress?.(progress);
    };

    const result = await this.sttClient.transcribe({
      audio,
      sampleRate: STT_SAMPLE_RATE,
      modelId: input.modelId,
      language: input.language,
      profile: input.profile,
      returnWords: true,
    });

    const words: LyricWord[] = [];
    for (const word of result.words ?? []) {
      const text = word.text.trim();
      if (text.length === 0) continue;

      const start = clamp(input.range.start + word.start, input.range.start, input.range.end);
      const end = clamp(
        input.range.start + Math.max(word.end, word.start + MIN_WORD_SECONDS),
        input.range.start,
        input.range.end,
      );
      if (end <= start) continue;
      words.push({ text, start, end });
    }

    return { words: refiner.refine(words), device: result.device };
  }

  private async transcribeTinyAsr(
    input: TimedTranscribeInput,
  ): Promise<TimedTranscribeResult> {
    const audio = extractMonoSlice(
      input.left,
      input.right,
      input.sampleRate,
      input.range,
      TINYASR_SAMPLE_RATE,
    );
    const refiner = new WordTimingRefiner(audio, TINYASR_SAMPLE_RATE, input.range.start);

    this.tinyClient.onProgress = (progress) => {
      if (progress.kind === 'decode') {
        this.onProgress?.({ kind: 'fraction', done: progress.done });
        return;
      }
      this.onProgress?.(progress);
    };

    const result = await this.tinyClient.transcribeFile(audio);
    const words = this.tinyWordsToLyric(result.words, input.range);
    return { words: refiner.refine(words), device: 'wasm' };
  }

  private tinyWordsToLyric(
    inputWords: readonly TinyAsrWord[],
    range: TimeRange,
  ): LyricWord[] {
    const drafts: DraftWord[] = [];
    for (const word of inputWords) {
      const rawText = word.text ?? '';
      if (rawText.trim().length === 0 || isNewlineWord(word)) continue;

      const start = Number.isFinite(word.start) ? (word.start as number) : null;
      const end = Number.isFinite(word.end) ? (word.end as number) : null;
      const previous = drafts[drafts.length - 1];

      if (word.join && previous) {
        previous.text += rawText;
        if (end !== null) previous.end = end;
        if (previous.start === null && start !== null) previous.start = start;
        continue;
      }

      drafts.push({ text: rawText.trim(), start, end });
    }

    if (drafts.length === 0) {
      return [];
    }

    const duration = Math.max(MIN_WORD_SECONDS, range.end - range.start);
    const timed = drafts.some((item) => item.start !== null && item.end !== null);
    const result: LyricWord[] = [];

    for (let index = 0; index < drafts.length; index += 1) {
      const draft = drafts[index];
      let startRel: number;
      let endRel: number;

      if (!timed) {
        const step = duration / drafts.length;
        startRel = index * step;
        endRel = (index + 1) * step;
      } else if (draft.start !== null && draft.end !== null) {
        startRel = draft.start;
        endRel = draft.end;
      } else if (draft.start !== null) {
        startRel = draft.start;
        endRel = draft.start + FALLBACK_WORD_SECONDS;
      } else if (draft.end !== null) {
        endRel = draft.end;
        startRel = Math.max(0, draft.end - FALLBACK_WORD_SECONDS);
      } else {
        const previousEnd = this.findPreviousEnd(drafts, index);
        const nextStart = this.findNextStart(drafts, index);
        startRel = previousEnd ?? nextStart ?? (index / drafts.length) * duration;
        endRel = nextStart ?? startRel + FALLBACK_WORD_SECONDS;
      }

      const start = clamp(range.start + startRel, range.start, range.end);
      const end = clamp(
        range.start + Math.max(endRel, startRel + MIN_WORD_SECONDS),
        range.start,
        range.end,
      );
      if (end <= start) continue;
      result.push({ text: draft.text, start, end });
    }

    return result;
  }

  private findPreviousEnd(drafts: readonly DraftWord[], index: number): number | null {
    for (let i = index - 1; i >= 0; i -= 1) {
      const end = drafts[i].end;
      if (end !== null) return end;
    }
    return null;
  }

  private findNextStart(drafts: readonly DraftWord[], index: number): number | null {
    for (let i = index + 1; i < drafts.length; i += 1) {
      const start = drafts[i].start;
      if (start !== null) return start;
    }
    return null;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
