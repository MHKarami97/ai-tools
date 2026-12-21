export interface SamPoint {
  x: number
  y: number
  label: 0 | 1
}

export interface SamSegmentResult {
  masks: Uint8Array[]
  scores: number[]
  width: number
  height: number
}

export interface SamInputImage {
  data: Uint8ClampedArray
  width: number
  height: number
}
