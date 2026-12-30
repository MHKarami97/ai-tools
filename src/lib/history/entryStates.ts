import type { TrimSensitivity } from '@/lib/audio/silenceTrimmer'
import type { LyricWord, TimeRange } from '@/lib/lyrics/types'
import type { ExecutionProfile, SttEngine, SttMode } from '@/lib/stt/protocol'
import type { SynthesisMode } from '@/workers/protocol'

export type LyricVideoDraft = {
  rangeStart: number
  rangeEnd: number
  languageCode: string | null
  modelId: string
  profile: string
  words: readonly LyricWord[]
  lyricsText: string
  maxWordsPerLine: number
  transcribedRange: TimeRange | null
  sizePresetId: string
  customWidth: number
  customHeight: number
  fps: number
  fontId: string
  fontWeight: number
  fontScale: number
  animation: string
  textColor: string
  highlightColor: string
  showContext: boolean
  textShadow: boolean
  backgroundKind: string
  backgroundColor: string
  gradientFrom: string
  gradientTo: string
  gradientAngle: number
  imageDim: number
  resultInfo: string
}

export type SplitterEntryState = {
  ext: 'mp3' | 'wav'
  trimVocals: boolean
  trimInstrumental: boolean
  sensitivity: TrimSensitivity
  minSilenceSeconds: number
  trimStats: { vocals: number; instrumental: number }
  fileBytes: number
  video?: LyricVideoDraft
}

export type TtsEntryState = {
  text: string
  mode: SynthesisMode
  pace: number
}

export type SttEntryState = {
  text: string
  profile: ExecutionProfile
  language: string | null
  modelId: string
  outputName: string
  sourceName: string
  fileBytes: number
  durationSeconds: number | null
  engine?: SttEngine
  mode?: SttMode
}

export type NormalizerEntryState = {
  input: string
  output: string
  options: Record<string, unknown>
}

export type SpellcheckEntryState = {
  input: string
  report: string
}

export type ImageEntryState = {
  fileName: string
  width: number
  height: number
  backend?: string
}

export type TinyAvaEntryState = {
  text: string
  voice: string
  speed: number
  pitchShift: number
  pitchRange: number
}

export type SimilarityEntryState = {
  textA: string
  textB: string
  score: number
}

export type ClassificationEntryState = {
  text: string
  labels: readonly string[]
  scores: ReadonlyArray<{ label: string; score: number }>
}

export type SemanticSearchEntryState = {
  query: string
  results: ReadonlyArray<{ source: string; text: string; score: number }>
}

export type LlmEntryState = {
  input: string
  output: string
  option?: string
}

export type OcrEntryState = {
  fileName: string
  width: number
  height: number
  text: string
  lines: ReadonlyArray<{ box: [number, number, number, number]; text: string; confidence: number }>
  detector?: string
}

export type KhatkhanEntryState = {
  fileName: string
  width: number
  height: number
  text: string
  lines: ReadonlyArray<{
    box: [number, number, number, number]
    text: string
    confidence: number
    unsure: [number, number][]
    nastaliq: boolean
  }>
}

export type UpscaleEntryState = {
  fileName: string
  width: number
  height: number
  scale: number
}

export type DiarizationEntryState = {
  fileName: string
  duration: number
  speakerCount: number
  segments: ReadonlyArray<{ speaker: number; start: number; end: number }>
}

export type SegmentationEntryState = {
  fileName: string
  width: number
  height: number
  points: ReadonlyArray<{ x: number; y: number; label: 0 | 1 }>
  score: number
}

export type DenoiseEntryState = {
  fileName: string
  duration: number
}

export type TinyTranslateEntryState = {
  input: string
  output: string
  sourceLang: string
  targetLang: string
  mode: 'text' | 'live'
}

export type TranslationEntryState = {
  input: string
  output: string
  sourceLang: string
  targetLang: string
}

export type DetectionEntryState = {
  fileName: string
  width: number
  height: number
  detections: ReadonlyArray<{ label: string; score: number; box: [number, number, number, number] }>
  threshold: number
  strength: number
  detected: Record<string, boolean>
  blurred: Record<string, boolean>
  mode: 'blur' | 'pixelate'
}

export type InpaintEntryState = {
  fileName: string
  width: number
  height: number
  brushSize: number
}

export type PoseEntryState = {
  fileName: string
  width: number
  height: number
  mode: 'single' | 'multi'
  threshold: number
  showKeypoints: boolean
  showConnections: boolean
  showBoxes: boolean
  personCount: number
  exercise: 'squat' | 'pushup' | 'curl' | 'jumping-jack'
  repCount: number
  persons: ReadonlyArray<{
    keypoints: ReadonlyArray<{ x: number; y: number; score: number }>
    box: { x: number; y: number; width: number; height: number } | null
    score: number
  }>
}

export type DocLayoutEntryState = {
  fileName: string
  input: 'image' | 'pdf'
  pageCount: number
  currentPage: number
  threshold: number
  showLabels: boolean
  showConfidence: boolean
  showOrder: boolean
  hiddenLabels: Record<string, boolean>
  backend: string
  pages: ReadonlyArray<{
    page: number
    width: number
    height: number
    detections: ReadonlyArray<{
      labelIndex: number
      score: number
      box: [number, number, number, number]
      readOrder: number | null
    }>
  }>
}

export type TableEntryState = {
  fileName: string
  input: 'image' | 'pdf'
  pageCount: number
  currentPage: number
  detectionThreshold: number
  structureThreshold: number
  showDetections: boolean
  showGrid: boolean
  backend: string
  pages: ReadonlyArray<{
    page: number
    width: number
    height: number
    tables: ReadonlyArray<{
      labelIndex: number
      label: string
      labelFa: string
      score: number
      rect: [number, number, number, number]
      rotated: boolean
    }>
  }>
  selectedKey: string
  structureCount: number
  grid: {
    rows: number
    cols: number
    truncated: boolean
    headerRows: number[]
    headerCols: number[]
    cells: ReadonlyArray<{
      row: number
      col: number
      rowSpan: number
      colSpan: number
      headerRow: boolean
      headerCol: boolean
      merged: boolean
      rect: [number, number, number, number]
      text: string
    }>
  } | null
  crop: { x: number; y: number; rotated: boolean; pageRect: [number, number, number, number] } | null
}

export type PiiEntryState = {
  fileName: string
  text: string
  threshold: number
  mlEnabled: boolean
  rules: Record<string, boolean>
  placeholders: Record<string, string>
  excluded: Record<string, boolean>
  entities: ReadonlyArray<{
    source: 'rule' | 'ml'
    kind: string
    kindFa: string
    color: string
    start: number
    end: number
    text: string
    score: number
    validated: boolean
    normalized?: string
  }>
}
