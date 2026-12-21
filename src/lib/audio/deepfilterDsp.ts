// Faithful TypeScript port of the DeepFilterNet3 offline DSP contract from
// soniqo/speech-core (Apache-2.0), which in turn matches Rikorose/DeepFilterNet
// v0.5.6 libdf. The ONNX graph only performs the neural stage; STFT, ERB
// feature normalization, mask/deep-filter fusion and overlap-add synthesis are
// implemented here.

export const DFN_SAMPLE_RATE = 48000
export const DFN_FFT_SIZE = 960
export const DFN_HOP_SIZE = 480
export const DFN_FREQ_BINS = 481
export const DFN_ERB_BANDS = 32
export const DFN_DF_BINS = 96
export const DFN_DF_ORDER = 5
export const DFN_DF_LOOKAHEAD = 2

const TWO_PI = Math.PI * 2
const ERB_WIDTHS: readonly number[] = [
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 5, 5, 7, 7, 8, 10, 12, 13, 15, 18, 20, 24, 28, 31, 37,
  42, 50, 56, 67,
]

export function deepFilterFrameCount(inputLength: number): number {
  return Math.floor((inputLength + DFN_FFT_SIZE) / DFN_HOP_SIZE)
}

export function makeVorbisWindow(): Float64Array {
  const window = new Float64Array(DFN_FFT_SIZE)
  for (let i = 0; i < DFN_FFT_SIZE; i++) {
    const inner = Math.sin((Math.PI * (i + 0.5)) / DFN_FFT_SIZE)
    window[i] = Math.sin(0.5 * Math.PI * inner * inner)
  }
  return window
}

function linspace(first: number, last: number, count: number): Float64Array {
  const values = new Float64Array(count)
  const step = (last - first) / (count - 1)
  for (let i = 0; i < count; i++) values[i] = first + i * step
  return values
}

function smallestFactor(n: number): number {
  if (n % 2 === 0) return 2
  if (n % 3 === 0) return 3
  return 5
}

/**
 * Mixed-radix complex FFT for N = 960 = 2^6 * 3 * 5, using precomputed roots
 * of unity. Forward uses sign -1, inverse uses sign +1 and is unnormalized
 * (matching kissfft's unnormalized inverse used by libdf).
 */
export class MixedRadixFFT {
  private readonly rootsRe = new Float64Array(DFN_FFT_SIZE)
  private readonly rootsIm = new Float64Array(DFN_FFT_SIZE)
  private readonly tempRe: Float64Array[] = []
  private readonly tempIm: Float64Array[] = []

  constructor(sign: 1 | -1) {
    for (let t = 0; t < DFN_FFT_SIZE; t++) {
      const angle = (sign * TWO_PI * t) / DFN_FFT_SIZE
      this.rootsRe[t] = Math.cos(angle)
      this.rootsIm[t] = Math.sin(angle)
    }
  }

  transform(
    inRe: Float64Array,
    inIm: Float64Array,
    outRe: Float64Array,
    outIm: Float64Array,
  ): void {
    this.run(inRe, inIm, outRe, outIm, 0, 0, 1, DFN_FFT_SIZE, 0)
  }

  private run(
    inRe: Float64Array,
    inIm: Float64Array,
    outRe: Float64Array,
    outIm: Float64Array,
    inOffset: number,
    outOffset: number,
    stride: number,
    n: number,
    depth: number,
  ): void {
    if (n <= 5) {
      const rootStep = DFN_FFT_SIZE / n
      for (let q = 0; q < n; q++) {
        let re = 0
        let im = 0
        for (let j = 0; j < n; j++) {
          const idx = inOffset + j * stride
          const root = (j * q * rootStep) % DFN_FFT_SIZE
          const wr = this.rootsRe[root]
          const wi = this.rootsIm[root]
          const xr = inRe[idx]
          const xi = inIm[idx]
          re += xr * wr - xi * wi
          im += xr * wi + xi * wr
        }
        outRe[outOffset + q] = re
        outIm[outOffset + q] = im
      }
      return
    }

    const p = smallestFactor(n)
    const m = n / p
    for (let j = 0; j < p; j++) {
      this.run(
        inRe,
        inIm,
        outRe,
        outIm,
        inOffset + j * stride,
        outOffset + j * m,
        stride * p,
        m,
        depth + 1,
      )
    }

    let tRe = this.tempRe[depth]
    let tIm = this.tempIm[depth]
    if (!tRe) {
      tRe = new Float64Array(DFN_FFT_SIZE)
      tIm = new Float64Array(DFN_FFT_SIZE)
      this.tempRe[depth] = tRe
      this.tempIm[depth] = tIm
    }

    const nRootStep = DFN_FFT_SIZE / n
    const pRootStep = DFN_FFT_SIZE / p
    for (let k = 0; k < m; k++) {
      for (let r = 0; r < p; r++) {
        let re = 0
        let im = 0
        for (let j = 0; j < p; j++) {
          const subIndex = outOffset + j * m + k
          const xr = outRe[subIndex]
          const xi = outIm[subIndex]
          const rootA = (j * k * nRootStep) % DFN_FFT_SIZE
          const ar = xr * this.rootsRe[rootA] - xi * this.rootsIm[rootA]
          const ai = xr * this.rootsIm[rootA] + xi * this.rootsRe[rootA]
          const rootB = (j * r * pRootStep) % DFN_FFT_SIZE
          const wr = this.rootsRe[rootB]
          const wi = this.rootsIm[rootB]
          re += ar * wr - ai * wi
          im += ar * wi + ai * wr
        }
        tRe[k + m * r] = re
        tIm[k + m * r] = im
      }
    }
    for (let i = 0; i < n; i++) {
      outRe[outOffset + i] = tRe[i]
      outIm[outOffset + i] = tIm[i]
    }
  }
}

export interface DeepFilterSpectrum {
  frames: number
  real: Float64Array
  imag: Float64Array
}

export function analyzeAudio(
  audio: Float32Array,
  window: Float64Array,
  forward: MixedRadixFFT,
): DeepFilterSpectrum {
  const frames = deepFilterFrameCount(audio.length)
  const real = new Float64Array(frames * DFN_FREQ_BINS)
  const imag = new Float64Array(frames * DFN_FREQ_BINS)
  const history = DFN_FFT_SIZE - DFN_HOP_SIZE
  const paddedLength = history + audio.length + DFN_FFT_SIZE
  const padded = new Float32Array(paddedLength)
  padded.set(audio, history)

  const frameRe = new Float64Array(DFN_FFT_SIZE)
  const frameIm = new Float64Array(DFN_FFT_SIZE)
  const outRe = new Float64Array(DFN_FFT_SIZE)
  const outIm = new Float64Array(DFN_FFT_SIZE)
  const scale = (2 * DFN_HOP_SIZE) / (DFN_FFT_SIZE * DFN_FFT_SIZE)

  for (let t = 0; t < frames; t++) {
    const start = t * DFN_HOP_SIZE
    for (let i = 0; i < DFN_FFT_SIZE; i++) {
      frameRe[i] = padded[start + i] * window[i]
      frameIm[i] = 0
    }
    forward.transform(frameRe, frameIm, outRe, outIm)
    const base = t * DFN_FREQ_BINS
    for (let f = 0; f < DFN_FREQ_BINS; f++) {
      real[base + f] = outRe[f] * scale
      imag[base + f] = outIm[f] * scale
    }
  }
  return { frames, real, imag }
}

export interface DeepFilterFeatures {
  featErb: Float32Array
  featSpec: Float32Array
}

export function computeFeatures(spectrum: DeepFilterSpectrum): DeepFilterFeatures {
  const { frames, real, imag } = spectrum
  const featErb = new Float32Array(frames * DFN_ERB_BANDS)
  const featSpec = new Float32Array(2 * frames * DFN_DF_BINS)
  const alpha = 0.99
  const oneMinusAlpha = 1 - alpha
  const meanState = linspace(-60, -90, DFN_ERB_BANDS)
  const unitState = linspace(0.001, 0.0001, DFN_DF_BINS)
  const channelStride = frames * DFN_DF_BINS

  for (let t = 0; t < frames; t++) {
    const spectrumBase = t * DFN_FREQ_BINS
    let frequency = 0
    for (let band = 0; band < DFN_ERB_BANDS; band++) {
      const width = ERB_WIDTHS[band]
      let power = 0
      for (let j = 0; j < width; j++, frequency++) {
        const re = real[spectrumBase + frequency]
        const im = imag[spectrumBase + frequency]
        power += re * re + im * im
      }
      power /= width
      const x = 10 * Math.log10(power + 1e-10)
      const state = x * oneMinusAlpha + meanState[band] * alpha
      meanState[band] = state
      featErb[t * DFN_ERB_BANDS + band] = (x - state) / 40
    }

    const featureBase = t * DFN_DF_BINS
    for (let f = 0; f < DFN_DF_BINS; f++) {
      const re = real[spectrumBase + f]
      const im = imag[spectrumBase + f]
      const magnitude = Math.sqrt(re * re + im * im)
      const state = magnitude * oneMinusAlpha + unitState[f] * alpha
      unitState[f] = state
      const divisor = Math.sqrt(state)
      featSpec[featureBase + f] = re / divisor
      featSpec[channelStride + featureBase + f] = im / divisor
    }
  }
  return { featErb, featSpec }
}

export function applyNetworkOutput(
  spectrum: DeepFilterSpectrum,
  erbMask: Float32Array,
  dfCoefs: Float32Array,
): { real: Float64Array; imag: Float64Array } {
  const { frames, real: specReal, imag: specImag } = spectrum
  const enhancedReal = new Float64Array(frames * DFN_FREQ_BINS)
  const enhancedImag = new Float64Array(frames * DFN_FREQ_BINS)

  for (let t = 0; t < frames; t++) {
    const base = t * DFN_FREQ_BINS
    let frequency = 0
    for (let band = 0; band < DFN_ERB_BANDS; band++) {
      const gain = erbMask[t * DFN_ERB_BANDS + band]
      const width = ERB_WIDTHS[band]
      for (let j = 0; j < width; j++, frequency++) {
        const index = base + frequency
        enhancedReal[index] = specReal[index] * gain
        enhancedImag[index] = specImag[index] * gain
      }
    }
  }

  const padBefore = DFN_DF_ORDER - 1 - DFN_DF_LOOKAHEAD
  for (let t = 0; t < frames; t++) {
    for (let f = 0; f < DFN_DF_BINS; f++) {
      let outRe = 0
      let outIm = 0
      for (let tap = 0; tap < DFN_DF_ORDER; tap++) {
        const sourceT = t + tap - padBefore
        if (sourceT < 0 || sourceT >= frames) continue
        const sourceIndex = sourceT * DFN_FREQ_BINS + f
        const coefIndex = ((tap * frames + t) * DFN_DF_BINS + f) * 2
        const xRe = specReal[sourceIndex]
        const xIm = specImag[sourceIndex]
        const wRe = dfCoefs[coefIndex]
        const wIm = dfCoefs[coefIndex + 1]
        outRe += xRe * wRe - xIm * wIm
        outIm += xRe * wIm + xIm * wRe
      }
      const outputIndex = t * DFN_FREQ_BINS + f
      enhancedReal[outputIndex] = outRe
      enhancedImag[outputIndex] = outIm
    }
  }
  return { real: enhancedReal, imag: enhancedImag }
}

export function synthesizeAudio(
  enhancedReal: Float64Array,
  enhancedImag: Float64Array,
  frames: number,
  window: Float64Array,
  inverse: MixedRadixFFT,
  outputLength: number,
): Float32Array {
  const delay = DFN_FFT_SIZE - DFN_HOP_SIZE
  const output = new Float32Array(outputLength)
  if (outputLength === 0) return output

  const specRe = new Float64Array(DFN_FFT_SIZE)
  const specIm = new Float64Array(DFN_FFT_SIZE)
  const timeRe = new Float64Array(DFN_FFT_SIZE)
  const timeIm = new Float64Array(DFN_FFT_SIZE)
  const windowed = new Float64Array(DFN_FFT_SIZE)
  const memory = new Float64Array(delay)

  for (let t = 0; t < frames; t++) {
    const base = t * DFN_FREQ_BINS
    for (let f = 0; f < DFN_FREQ_BINS; f++) {
      specRe[f] = enhancedReal[base + f]
      specIm[f] = enhancedImag[base + f]
    }
    for (let f = 1; f < DFN_HOP_SIZE; f++) {
      specRe[DFN_FFT_SIZE - f] = enhancedReal[base + f]
      specIm[DFN_FFT_SIZE - f] = -enhancedImag[base + f]
    }
    specIm[0] = 0
    specIm[DFN_HOP_SIZE] = 0
    inverse.transform(specRe, specIm, timeRe, timeIm)
    for (let i = 0; i < DFN_FFT_SIZE; i++) windowed[i] = timeRe[i] * window[i]

    const rawBase = t * DFN_HOP_SIZE
    for (let i = 0; i < DFN_HOP_SIZE; i++) {
      const rawIndex = rawBase + i
      if (rawIndex >= delay && rawIndex < delay + outputLength) {
        output[rawIndex - delay] = windowed[i] + memory[i]
      }
    }
    for (let i = 0; i < delay; i++) memory[i] = windowed[DFN_HOP_SIZE + i]
  }
  return output
}

export function runDeepFilterDsp(
  audio: Float32Array,
  erbMask: Float32Array,
  dfCoefs: Float32Array,
): Float32Array {
  const window = makeVorbisWindow()
  const forward = new MixedRadixFFT(-1)
  const inverse = new MixedRadixFFT(1)
  const spectrum = analyzeAudio(audio, window, forward)
  const enhanced = applyNetworkOutput(spectrum, erbMask, dfCoefs)
  return synthesizeAudio(
    enhanced.real,
    enhanced.imag,
    spectrum.frames,
    window,
    inverse,
    audio.length,
  )
}
