export interface NllbTranslateRequest {
  text: string
  sourceLang: string
  targetLang: string
}

export interface NllbTranslateResult {
  text: string
  chunks: number
}
