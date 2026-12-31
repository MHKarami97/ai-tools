export interface TinyAsrModelAsset {
  readonly file: string;
  readonly packed: string;
  readonly parts: readonly { readonly file: string; readonly bytes: number }[];
  readonly languages: readonly string[];
}

export const TINYASR_MODEL_ID = 'tinyasr-fa';
export const TINYASR_MODEL_FILE = 'fa.tzf';
export const TINYASR_MODEL_PACKED_FILE = `${TINYASR_MODEL_FILE}.gz`;
export const TINYASR_MODEL_PARTS = [
  { file: `${TINYASR_MODEL_PACKED_FILE}.part1`, bytes: 20_000_000 },
  { file: `${TINYASR_MODEL_PACKED_FILE}.part2`, bytes: 15_815_700 },
] as const;
export const TINYASR_FA_MODEL: TinyAsrModelAsset = {
  file: TINYASR_MODEL_FILE,
  packed: TINYASR_MODEL_PACKED_FILE,
  parts: TINYASR_MODEL_PARTS,
  languages: ['fa'],
};
export const TINYASR_EN_FA_MODEL: TinyAsrModelAsset = {
  file: 'en-fa.tzf',
  packed: 'en-fa.tzf.gz',
  parts: [
    { file: 'en-fa.tzf.gz.part1', bytes: 20_000_000 },
    { file: 'en-fa.tzf.gz.part2', bytes: 10_111_631 },
  ],
  languages: ['en', 'fa'],
};
export const TINYASR_MODEL_ASSETS: readonly TinyAsrModelAsset[] = [TINYASR_FA_MODEL, TINYASR_EN_FA_MODEL];
export const TINYASR_LID_PACKED_FILE = 'tinylid.bin.gz';
export const TINYASR_AUTO_MODEL_FILE = TINYASR_EN_FA_MODEL.file;
export const TINYASR_AUTO_LANGUAGES = ['fa', 'en'] as const;
export const TINYASR_LANGUAGE = 'fa';
export const TINYASR_SAMPLE_RATE = 16000;
export const TINYASR_CACHE_NAME = 'tinyasr-assets-v1';

export interface TinyAsrWord {
  readonly text: string;
  readonly join?: boolean;
  readonly start?: number;
  readonly end?: number;
}

export type TinyAsrEvent =
  | { readonly type: 'commit'; readonly words: readonly TinyAsrWord[] }
  | { readonly type: 'replace'; readonly words: readonly TinyAsrWord[] }
  | { readonly type: 'partial'; readonly open: readonly TinyAsrWord[]; readonly tail: readonly TinyAsrWord[] }
  | { readonly type: 'language'; readonly lang: string };

export type TinyAsrWorkerRequest =
  | { readonly type: 'file'; readonly audio: Float32Array; readonly auto?: boolean }
  | { readonly type: 'live-start'; readonly auto?: boolean }
  | { readonly type: 'live-audio'; readonly audio: Float32Array }
  | { readonly type: 'live-stop' };

export type TinyAsrWorkerResponse =
  | { readonly type: 'model-progress'; readonly loaded: number; readonly total: number }
  | { readonly type: 'status'; readonly message: string }
  | { readonly type: 'events'; readonly events: readonly TinyAsrEvent[]; readonly reset?: boolean }
  | { readonly type: 'language'; readonly lang: string; readonly confidence: number }
  | { readonly type: 'progress'; readonly done: number }
  | { readonly type: 'file-done'; readonly text: string; readonly rtf: number; readonly lang: string; readonly words?: readonly TinyAsrWord[] }
  | { readonly type: 'live-ready' }
  | { readonly type: 'live-stopped' }
  | { readonly type: 'error'; readonly message: string };

export function isNewlineWord(word: TinyAsrWord): boolean {
  return word.text === '\n' || word.text === '\n\n';
}

export function wordsToText(words: readonly TinyAsrWord[]): string {
  let output = '';

  for (const word of words) {
    if (!word.text) continue;
    if (isNewlineWord(word)) {
      output = `${output.replace(/[ \t]+$/, '')}${word.text}`;
      continue;
    }
    if (output && !word.join) {
      const last = output[output.length - 1];
      if (last !== '\n' && last !== ' ' && last !== '\t') output += ' ';
    }
    output += word.text;
  }

  return output
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
