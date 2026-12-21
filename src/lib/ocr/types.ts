export interface OcrLine {
  box: [number, number, number, number]
  text: string
  confidence: number
}

export interface OcrRecognitionResult {
  text: string
  lines: OcrLine[]
  detector: string
  width: number
  height: number
}
