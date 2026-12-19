import type { TimeRange } from './types';

export function extractMonoSlice(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  range: TimeRange,
  targetRate: number,
): Float32Array {
  const length = Math.min(left.length, right.length);
  const from = Math.max(0, Math.floor(range.start * sampleRate));
  const to = Math.min(length, Math.ceil(range.end * sampleRate));
  if (to <= from) {
    throw new Error('بازه‌ی انتخاب‌شده خالی است.');
  }

  const mono = new Float32Array(to - from);
  for (let i = from; i < to; i += 1) {
    mono[i - from] = (left[i] + right[i]) * 0.5;
  }

  return resample(mono, sampleRate, targetRate);
}

function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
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
