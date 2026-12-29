export interface KhatkhanLine {
  box: [number, number, number, number]
  text: string
  confidence: number
  /** Spans of `text` the model did not trust; empty for clean lines. */
  unsure: Array<[number, number]>
  nastaliq: boolean
}

export interface KhatkhanResult {
  text: string
  lines: KhatkhanLine[]
  width: number
  height: number
}
