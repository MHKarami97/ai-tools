export interface QwenGenerateRequest {
  system: string
  user: string
  maxNewTokens?: number
}

export interface QwenGenerateResult {
  text: string
  promptTokens: number
  generatedTokens: number
}

export interface QwenProgress {
  stage: 'load' | 'prefill' | 'decode'
  done?: number
  total?: number
}
