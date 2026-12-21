import { modelManager } from '@/lib/models/manager'
import { configureOrt, createSession, ort } from '@/lib/ort/runtime'

const MODEL_ID = 'pyannote-segmentation-3'
const MODEL_FILE = 'onnx/model_quantized.onnx'
const SAMPLE_RATE = 16000
const WINDOW_SAMPLES = 160000
const STEP_SAMPLES = 144000
const FRAME_STEP = 270
const FRAME_SECONDS = FRAME_STEP / SAMPLE_RATE
const NUM_CLASSES = 7
const POWERSET: ReadonlyArray<readonly number[]> = [
  [],
  [0],
  [1],
  [2],
  [0, 1],
  [0, 2],
  [1, 2],
]
const MAX_GAP_FRAMES = 3
const MIN_SEGMENT_SECONDS = 0.2

const POWERSET_MASK = POWERSET.map((ids) => ids.reduce((mask, id) => mask | (1 << id), 0))

export interface DiarizationSegment {
  speaker: number
  start: number
  end: number
}

export interface DiarizationResult {
  segments: DiarizationSegment[]
  speakerCount: number
  duration: number
  backend: string
}

interface DiarizationModel {
  session: ort.InferenceSession
}

async function loadModel(): Promise<DiarizationModel> {
  const loaded = await modelManager.load<DiarizationModel>(MODEL_ID, async (context) => {
    configureOrt()
    const bytes = await context.bytes(MODEL_FILE)
    const session = await createSession(bytes, 'wasm')
    return {
      value: { session },
      backend: 'wasm',
      dispose: async () => {
        await session.release()
      },
    }
  })
  return loaded.value
}

function decodeWindow(logits: Float32Array, frames: number, offset: number): { classes: Int8Array; probs: Float32Array } {
  const classes = new Int8Array(frames)
  const probs = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    const base = offset + i * NUM_CLASSES
    let bestId = 0
    let bestVal = -Infinity
    let maxVal = -Infinity
    for (let c = 0; c < NUM_CLASSES; c++) {
      const v = logits[base + c]
      if (v > maxVal) maxVal = v
      if (v > bestVal) {
        bestVal = v
        bestId = c
      }
    }
    let sum = 0
    for (let c = 0; c < NUM_CLASSES; c++) sum += Math.exp(logits[base + c] - maxVal)
    classes[i] = bestId
    probs[i] = 1 / sum
  }
  return { classes, probs }
}

export async function diarizeAudio(
  audio: Float32Array,
  sampleRate: number,
  options: { onProgress?: (done: number, total: number) => void } = {},
): Promise<DiarizationResult> {
  if (sampleRate !== SAMPLE_RATE) {
    throw new Error('نرخ نمونه‌برداری صدا باید ۱۶ کیلوهرتز باشد.')
  }
  const totalSamples = audio.length
  if (totalSamples < SAMPLE_RATE / 2) {
    throw new Error('فایل صوتی بسیار کوتاه است؛ حداقل نیم ثانیه صدا لازم است.')
  }
  const model = await loadModel()
  const inputName = model.session.inputNames.includes('input_values')
    ? 'input_values'
    : model.session.inputNames[0]
  const outputName = model.session.outputNames.includes('logits')
    ? 'logits'
    : model.session.outputNames[0]

  const frameMask = new Map<number, number>()
  let nextSpeaker = 0
  let windowStart = 0
  const totalWindows = Math.max(1, Math.ceil(Math.max(0, totalSamples - WINDOW_SAMPLES) / STEP_SAMPLES) + 1)
  let windowIndex = 0

  while (windowStart < totalSamples) {
    const windowEnd = Math.min(totalSamples, windowStart + WINDOW_SAMPLES)
    const chunk = audio.subarray(windowStart, windowEnd)
    const outputs = await model.session.run({
      [inputName]: new ort.Tensor('float32', chunk, [1, 1, chunk.length]),
    })
    const logitsTensor = outputs[outputName] ?? outputs[model.session.outputNames[0]]
    if (!logitsTensor) throw new Error('خروجی مدل جداسازی گویندگان در دسترس نیست.')
    const dims = logitsTensor.dims
    const frames = Number(dims[dims.length - 2])
    const classesDim = Number(dims[dims.length - 1])
    if (classesDim !== NUM_CLASSES) {
      throw new Error(`ابعاد خروجی مدل جداسازی گویندگان نامعتبر است (${classesDim}).`)
    }
    const logits = logitsTensor.data as Float32Array
    const { classes } = decodeWindow(logits, frames, logits.length - frames * NUM_CLASSES)
    const g0 = Math.round(windowStart / FRAME_STEP)

    const localPresent = new Set<number>()
    for (let i = 0; i < frames; i++) {
      for (const id of POWERSET[classes[i]] ?? []) localPresent.add(id)
    }

    // Match local speaker slots of this window to existing global speakers using overlap frames.
    const localToGlobal = new Map<number, number>()
    const overlapFrames: number[] = []
    for (let i = 0; i < frames; i++) {
      if (frameMask.has(g0 + i)) overlapFrames.push(i)
    }
    const overlapTally = new Map<number, Map<number, number>>()
    if (overlapFrames.length > 0) {
      for (const local of localPresent) {
        const tally = new Map<number, number>()
        for (const i of overlapFrames) {
          if (!(POWERSET_MASK[classes[i]] & (1 << local))) continue
          const prev = frameMask.get(g0 + i) ?? 0
          for (let global = 0; global < nextSpeaker; global++) {
            if (prev & (1 << global)) tally.set(global, (tally.get(global) ?? 0) + 1)
          }
        }
        overlapTally.set(local, tally)
      }
    }
    const localOrder = [...localPresent].sort((a, b) => {
      const total = (id: number): number => {
        let n = 0
        for (const count of overlapTally.get(id)?.values() ?? []) n += count
        return n
      }
      return total(b) - total(a) || a - b
    })
    const usedGlobals = new Set<number>()
    for (const local of localOrder) {
      let bestGlobal = -1
      let bestCount = 0
      for (const [global, count] of overlapTally.get(local) ?? []) {
        if (usedGlobals.has(global)) continue
        if (count > bestCount) {
          bestCount = count
          bestGlobal = global
        }
      }
      let activeInOverlap = 0
      for (const i of overlapFrames) {
        if (POWERSET_MASK[classes[i]] & (1 << local)) activeInOverlap++
      }
      if (bestGlobal >= 0 && bestCount >= Math.max(2, Math.ceil(activeInOverlap * 0.4))) {
        localToGlobal.set(local, bestGlobal)
        usedGlobals.add(bestGlobal)
      } else {
        const global = nextSpeaker++
        localToGlobal.set(local, global)
        usedGlobals.add(global)
      }
    }

    for (let i = 0; i < frames; i++) {
      let mask = 0
      for (const local of POWERSET[classes[i]] ?? []) {
        const global = localToGlobal.get(local)
        if (global !== undefined) mask |= 1 << global
      }
      frameMask.set(g0 + i, mask)
    }

    windowIndex++
    options.onProgress?.(windowIndex, totalWindows)
    if (windowEnd >= totalSamples) break
    windowStart += STEP_SAMPLES
  }

  let maxFrame = -1
  for (const g of frameMask.keys()) if (g > maxFrame) maxFrame = g
  if (maxFrame < 0) {
    return { segments: [], speakerCount: 0, duration: totalSamples / SAMPLE_RATE, backend: 'wasm' }
  }

  // Group active frames per global speaker into temporal segments.
  const speakerSpans = new Map<number, Array<{ startFrame: number; endFrame: number }>>()
  for (let g = 0; g <= maxFrame; g++) {
    const mask = frameMask.get(g) ?? 0
    for (let sp = 0; sp < nextSpeaker; sp++) {
      if (!(mask & (1 << sp))) continue
      const list = speakerSpans.get(sp) ?? []
      const last = list[list.length - 1]
      if (last && g - last.endFrame <= MAX_GAP_FRAMES) last.endFrame = g
      else list.push({ startFrame: g, endFrame: g })
      speakerSpans.set(sp, list)
    }
  }

  const rawSegments: DiarizationSegment[] = []
  for (const [speaker, spans] of speakerSpans) {
    for (const span of spans) {
      const start = span.startFrame * FRAME_SECONDS
      const end = Math.min(totalSamples / SAMPLE_RATE, (span.endFrame + 1) * FRAME_SECONDS)
      if (end - start < MIN_SEGMENT_SECONDS) continue
      rawSegments.push({
        speaker,
        start: Math.round(start * 1000) / 1000,
        end: Math.round(end * 1000) / 1000,
      })
    }
  }
  rawSegments.sort((a, b) => a.start - b.start || a.end - b.end || a.speaker - b.speaker)

  // Merge short gaps for the same speaker and renumber by first appearance.
  const merged: DiarizationSegment[] = []
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1]
    if (prev && prev.speaker === seg.speaker && seg.start - prev.end <= 0.08) {
      prev.end = Math.max(prev.end, seg.end)
    } else {
      merged.push({ ...seg })
    }
  }
  const renumber = new Map<number, number>()
  const segments = merged.map((seg) => {
    if (!renumber.has(seg.speaker)) renumber.set(seg.speaker, renumber.size + 1)
    return { ...seg, speaker: renumber.get(seg.speaker) as number }
  })

  return {
    segments,
    speakerCount: renumber.size,
    duration: Math.round((totalSamples / SAMPLE_RATE) * 1000) / 1000,
    backend: 'wasm',
  }
}
