import { expose } from 'comlink'
import * as transformers from '@huggingface/transformers'
import { modelManager } from '@/lib/models/manager'
import { configureOrt, createSession, ort } from '@/lib/ort/runtime'
import type { NllbTranslateRequest, NllbTranslateResult } from '@/lib/llm/nllbTypes'

const MODEL_ID = 'nllb-200-distilled-600m'
const DECODER_START_ID = 2
const EOS_ID = 2
const MAX_INPUT_CHARS = 3000
const CHUNK_CHARS = 600
const MAX_NEW_TOKENS = 320
const NUM_HEADS = 16
const HEAD_DIM = 64

type ProgressFn = (stage: string) => void | Promise<void>

type TokenizerTensor = {
  data: BigInt64Array | Int32Array | number[]
  dims: number[]
}

type NllbTokenizerLike = {
  src_lang: string
  tgt_lang: string
  _build_translation_inputs(
    text: string,
    options: Record<string, unknown>,
    extra: { src_lang: string; tgt_lang: string },
  ): { input_ids: TokenizerTensor; attention_mask: TokenizerTensor }
  (text: string, options: Record<string, unknown>): { input_ids: TokenizerTensor }
  decode(ids: number[], options?: Record<string, unknown>): string
  dispose?: () => void
}

type NllbTokenizerCtor = new (tokenizerJSON: unknown, tokenizerConfig: unknown) => NllbTokenizerLike

interface NllbEngine {
  encoder: ort.InferenceSession
  decoder: ort.InferenceSession
  tokenizer: NllbTokenizerLike
  presentNames: string[]
  dispose(): Promise<void>
}

function int64(values: number[]): ort.Tensor {
  return new ort.Tensor('int64', BigInt64Array.from(values, (value) => BigInt(value)), [1, values.length])
}

function emptyPast(): ort.Tensor {
  return new ort.Tensor('float32', new Float32Array(0), [1, NUM_HEADS, 0, HEAD_DIM])
}

function tokenId(tokenizer: NllbTokenizerLike, token: string): number {
  const encoded = tokenizer(token, { add_special_tokens: false })
  const id = Number(encoded.input_ids.data[0])
  if (!Number.isFinite(id)) throw new Error(`کد زبان «${token}» در مدل پیدا نشد.`)
  return id
}

function splitLongLine(line: string, maxChars: number): string[] {
  const sentences = line.split(/(?<=[.!?؟۔…])\s+/).filter((part) => part.trim().length > 0)
  const chunks: string[] = []
  let current = ''
  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (current) {
        chunks.push(current)
        current = ''
      }
      for (let start = 0; start < sentence.length; start += maxChars) {
        chunks.push(sentence.slice(start, start + maxChars))
      }
      continue
    }
    if (current && current.length + 1 + sentence.length > maxChars) {
      chunks.push(current)
      current = sentence
    } else {
      current = current ? `${current} ${sentence}` : sentence
    }
  }
  if (current) chunks.push(current)
  return chunks
}

function splitIntoLines(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((line) => (line.trim() ? splitLongLine(line.trim(), CHUNK_CHARS) : []))
}

async function loadEngine(): Promise<NllbEngine> {
  configureOrt()
  const loaded = await modelManager.load<NllbEngine>(MODEL_ID, async (context) => {
    const [tokenizerJson, tokenizerConfig, encoderBytes, decoderBytes] = await Promise.all([
      context.text('tokenizer.json'),
      context.text('tokenizer_config.json'),
      context.bytes('onnx/encoder_model_quantized.onnx'),
      context.bytes('onnx/decoder_model_merged_quantized.onnx'),
    ])
    const Ctor = (transformers as unknown as { NllbTokenizer: NllbTokenizerCtor }).NllbTokenizer
    const tokenizer = new Ctor(JSON.parse(tokenizerJson) as unknown, JSON.parse(tokenizerConfig) as unknown)
    const encoder = await createSession(encoderBytes, 'wasm')
    const decoder = await createSession(decoderBytes, 'wasm')
    const presentNames = decoder.outputNames.filter((name) => name.startsWith('present'))
    return {
      value: {
        encoder,
        decoder,
        tokenizer,
        presentNames,
        async dispose() {
          await decoder.release()
          await encoder.release()
          tokenizer.dispose?.()
        },
      },
      backend: 'wasm',
    }
  })
  return loaded.value
}

async function translateChunk(
  engine: NllbEngine,
  text: string,
  sourceLang: string,
  targetLang: string,
  targetTokenId: number,
): Promise<string> {
  const tokenizer = engine.tokenizer
  tokenizer.src_lang = sourceLang
  tokenizer.tgt_lang = targetLang
  const built = tokenizer._build_translation_inputs(text, {}, { src_lang: sourceLang, tgt_lang: targetLang })
  const ids = Array.from(built.input_ids.data, Number)
  const mask = Array.from(built.attention_mask.data, Number)
  if (ids.length > 1024) throw new Error('متن ورودی برای مدل ترجمه بیش از حد طولانی است.')

  const encoderOutputs = await engine.encoder.run({
    input_ids: int64(ids),
    attention_mask: int64(mask),
  })
  const hidden = encoderOutputs.last_hidden_state ?? encoderOutputs[engine.encoder.outputNames[0]]
  if (!hidden) throw new Error('خروجی رمزگذار مدل ترجمه در دسترس نیست.')
  const encoderMask = int64(mask)

  let decoderPast: Record<string, ort.Tensor> = {}
  let encoderPast: Record<string, ort.Tensor> | null = null
  const generated: number[] = []
  let feedIds = [DECODER_START_ID]

  for (let step = 0; step < MAX_NEW_TOKENS; step++) {
    const feeds: Record<string, ort.Tensor> = {}
    for (const name of engine.decoder.inputNames) {
      if (name === 'input_ids') feeds[name] = int64(feedIds)
      else if (name === 'encoder_hidden_states') feeds[name] = hidden
      else if (name === 'encoder_attention_mask') feeds[name] = encoderMask
      else if (name === 'use_cache_branch') {
        feeds[name] = new ort.Tensor('bool', Uint8Array.from([step > 0 ? 1 : 0]), [1])
      } else if (name.startsWith('past_key_values')) {
        if (name.includes('.encoder.')) {
          feeds[name] = encoderPast?.[name] ?? emptyPast()
        } else {
          feeds[name] = decoderPast[name] ?? emptyPast()
        }
      }
    }

    const outputs = await engine.decoder.run(feeds)
    const logits = outputs.logits ?? outputs[engine.decoder.outputNames[0]]
    if (!logits) throw new Error('خروجی رمزگشای مدل ترجمه در دسترس نیست.')
    const data = logits.data as Float32Array
    const vocab = Number(logits.dims[logits.dims.length - 1])
    const offset = data.length - vocab

    let next = targetTokenId
    if (step > 0) {
      next = 0
      let best = -Infinity
      for (let i = 0; i < vocab; i++) {
        const value = data[offset + i]
        if (value > best) {
          best = value
          next = i
        }
      }
    }
    if (next === EOS_ID) break
    generated.push(next)

    const nextDecoderPast: Record<string, ort.Tensor> = {}
    for (const name of engine.presentNames) {
      const tensor = outputs[name]
      if (!tensor) continue
      const pastName = name.replace('present', 'past_key_values')
      if (name.includes('.encoder.')) {
        // Cross-attention K/V are constant across decoding steps; keep step-0
        // tensors because later merged-graph encoder outputs are not reusable.
        if (step === 0) encoderPast = { ...(encoderPast ?? {}), [pastName]: tensor }
      } else {
        nextDecoderPast[pastName] = tensor
      }
    }
    decoderPast = nextDecoderPast
    feedIds = [next]
  }

  return tokenizer.decode(generated, { skip_special_tokens: true }).trim()
}

class NllbRunner {
  private engine: NllbEngine | null = null
  private loading: Promise<NllbEngine> | null = null

  private async ensure(): Promise<NllbEngine> {
    if (this.engine) return this.engine
    this.loading ??= loadEngine().then((engine) => {
      this.engine = engine
      return engine
    })
    return this.loading
  }

  async translate(request: NllbTranslateRequest, onProgress?: ProgressFn): Promise<NllbTranslateResult> {
    const text = request.text.trim()
    if (!text) throw new Error('متنی برای ترجمه وارد کنید.')
    if (text.length > MAX_INPUT_CHARS) throw new Error(`حداکثر طول متن ورودی ${MAX_INPUT_CHARS} نویسه است.`)
    if (!request.sourceLang || !request.targetLang) throw new Error('زبان مبدأ و مقصد را انتخاب کنید.')
    if (request.sourceLang === request.targetLang) return { text, chunks: 0 }

    await onProgress?.('بارگذاری مدل ترجمه...')
    const engine = await this.ensure()
    const targetTokenId = tokenId(engine.tokenizer, request.targetLang)
    const lines = splitIntoLines(text)
    const totalChunks = lines.reduce((sum, chunks) => sum + chunks.length, 0)
    let done = 0
    const translatedLines: string[] = []

    for (const chunks of lines) {
      if (chunks.length === 0) {
        translatedLines.push('')
        continue
      }
      const translatedChunks: string[] = []
      for (const chunk of chunks) {
        done++
        await onProgress?.(`در حال ترجمه بخش ${done} از ${totalChunks}...`)
        translatedChunks.push(
          await translateChunk(engine, chunk, request.sourceLang, request.targetLang, targetTokenId),
        )
      }
      translatedLines.push(translatedChunks.join(' '))
    }
    await onProgress?.('')
    return { text: translatedLines.join('\n').trim(), chunks: totalChunks }
  }

  async dispose(): Promise<void> {
    const engine = this.engine
    this.engine = null
    this.loading = null
    if (engine) await engine.dispose()
  }
}

const runner = new NllbRunner()
expose({
  translate: (request: NllbTranslateRequest, onProgress?: ProgressFn) => runner.translate(request, onProgress),
  dispose: () => runner.dispose(),
})
