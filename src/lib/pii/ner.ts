import * as transformers from '@huggingface/transformers'
import { modelManager } from '@/lib/models/manager'
import { configureOrt, createSession, ort } from '@/lib/ort/runtime'
import type { Backend } from '@/workers/protocol'

/**
 * Persian PII token-classification engine (OpenMed TookaBERT int4 ONNX).
 *
 * The installed `@huggingface/transformers` build exposes no offset mapping, so
 * every token is aligned to the original text by a bounded forward scan. The
 * input text is chunked by tokens with an overlap to keep long documents inside
 * the model's context window.
 */
export const NER_MODEL_ID = 'persian-pii-ner'
export const NER_MODEL_FILE = 'model.onnx'
export const MAX_TEXT_CHARS = 20000

const CHUNK_TOKENS = 380
const OVERLAP_TOKENS = 40
const MAX_TOKENS = 512
const SEARCH_WINDOW = 48

const SPECIAL_TOKENS = ['[CLS]', '[SEP]', '[PAD]', '<s>', '</s>', '<pad>', '<unk>', '[UNK]']

type TensorLike = { data: BigInt64Array; dims: number[] }

type TokenizerOutput = {
  input_ids: TensorLike
  attention_mask?: TensorLike
  token_type_ids?: TensorLike
}

interface TokenizerInstance {
  (text: string, options: Record<string, unknown>): TokenizerOutput
  tokenize(text: string, options?: Record<string, unknown>): string[]
  dispose?: () => void
}

type PreTrainedTokenizerCtor = new (tokenizerJSON: unknown, tokenizerConfig: unknown) => TokenizerInstance

interface NerModel {
  session: ort.InferenceSession
  tokenizer: TokenizerInstance
  labels: readonly string[]
  dispose(): Promise<void>
}

export interface NerEntity {
  /** Raw BIO label, e.g. `B-GIVENNAME`. */
  label: string
  start: number
  end: number
  text: string
  score: number
}

export interface NerResult {
  entities: NerEntity[]
  backend: Backend
}

export interface NerOptions {
  threshold?: number
  onProgress?: (done: number, total: number) => void
}

async function loadModel(): Promise<NerModel> {
  const loaded = await modelManager.load<NerModel>(NER_MODEL_ID, async (context) => {
    configureOrt()
    const [tokenizerJson, tokenizerConfig, configJson, modelBytes] = await Promise.all([
      context.text('tokenizer.json'),
      context.text('tokenizer_config.json'),
      context.text('config.json'),
      context.bytes(NER_MODEL_FILE),
    ])
    const Ctor = (transformers as unknown as { PreTrainedTokenizer: PreTrainedTokenizerCtor }).PreTrainedTokenizer
    const tokenizer = new Ctor(JSON.parse(tokenizerJson) as unknown, JSON.parse(tokenizerConfig) as unknown)
    const config = JSON.parse(configJson) as { id2label?: Record<string, string> }
    const labels = Object.keys(config.id2label ?? {})
      .map(Number)
      .sort((a, b) => a - b)
      .map((index) => config.id2label?.[String(index)] ?? `LABEL_${index}`)
    if (!labels.length) throw new Error('فهرست برچسب‌های مدل شناسایی اطلاعات شخصی یافت نشد.')
    const session = await createSession(modelBytes, 'wasm')
    return {
      value: {
        session,
        tokenizer,
        labels,
        async dispose() {
          tokenizer.dispose?.()
          await session.release()
        },
      },
      backend: 'wasm',
    }
  })
  return loaded.value
}

function stripMarker(token: string): string {
  if (token.startsWith('##')) return token.slice(2)
  if (token.startsWith('\u2581')) return token.slice(1)
  if (token.startsWith('\u0120')) return token.slice(1)
  return token
}

function isSpecial(token: string): boolean {
  return SPECIAL_TOKENS.includes(token)
}

function findInText(text: string, needle: string, from: number): number | null {
  if (!needle) return null
  const direct = text.indexOf(needle, from)
  if (direct >= 0 && direct - from <= SEARCH_WINDOW) return direct
  const folded = text.toLowerCase()
  const index = folded.indexOf(needle.toLowerCase(), from)
  if (index >= 0 && index - from <= SEARCH_WINDOW) return index
  return null
}

interface TokenSpan {
  start: number
  end: number
}

/** Aligns tokenizer tokens to character offsets of `text` (null when unmatched). */
function alignTokens(text: string, tokens: readonly string[]): Array<TokenSpan | null> {
  const spans: Array<TokenSpan | null> = []
  let position = 0
  for (const token of tokens) {
    if (isSpecial(token)) {
      spans.push(null)
      continue
    }
    const needle = stripMarker(token)
    const index = findInText(text, needle, position)
    if (index === null) {
      spans.push(null)
      continue
    }
    spans.push({ start: index, end: index + needle.length })
    position = index + needle.length
  }
  return spans
}

function softmaxArgmax(row: Float32Array, offset: number, size: number): { index: number; score: number } {
  let max = -Infinity
  for (let i = 0; i < size; i++) {
    const value = row[offset + i]
    if (value > max) max = value
  }
  let sum = 0
  let best = 0
  let bestScore = 0
  for (let i = 0; i < size; i++) {
    const value = Math.exp(row[offset + i] - max)
    sum += value
    if (value > bestScore) {
      bestScore = value
      best = i
    }
  }
  return { index: best, score: sum > 0 ? bestScore / sum : 0 }
}

function decodeBio(tokens: readonly string[], spans: ReadonlyArray<TokenSpan | null>, text: string, labelIndexes: readonly number[], labels: readonly string[], scores: readonly number[], offset: number): NerEntity[] {
  const entities: NerEntity[] = []
  let currentLabel = ''
  let currentKind = ''
  let currentStart = -1
  let currentEnd = -1
  let currentScore = 0
  let currentCount = 0

  const flush = (): void => {
    if (currentStart >= 0 && currentEnd > currentStart && currentLabel) {
      entities.push({
        label: currentLabel,
        start: currentStart,
        end: currentEnd,
        text: text.slice(currentStart, currentEnd),
        score: currentCount ? currentScore / currentCount : 0,
      })
    }
    currentLabel = ''
    currentKind = ''
    currentStart = -1
    currentEnd = -1
    currentScore = 0
    currentCount = 0
  }

  for (let i = 0; i < tokens.length; i++) {
    const span = spans[i]
    const label = labels[labelIndexes[i]] ?? 'O'
    if (!span || label === 'O' || !label) {
      flush()
      continue
    }
    const prefix = label.slice(0, 2)
    const kind = label.slice(2)
    const isBegin = prefix === 'B-'
    if (!isBegin && currentKind !== kind) flush()
    if (currentStart < 0) {
      currentStart = span.start + offset
      currentLabel = label
      currentKind = kind
    }
    currentEnd = Math.max(currentEnd, span.end + offset)
    currentScore += scores[i]
    currentCount++
  }
  flush()
  return entities
}

function mergeEntities(entities: readonly NerEntity[]): NerEntity[] {
  const merged: NerEntity[] = []
  for (const entity of [...entities].sort((a, b) => (a.start !== b.start ? a.start - b.start : a.end - b.end))) {
    const last = merged[merged.length - 1]
    if (last && last.label.slice(2) === entity.label.slice(2) && entity.start <= last.end) {
      last.end = Math.max(last.end, entity.end)
      last.score = Math.max(last.score, entity.score)
      continue
    }
    merged.push({ ...entity })
  }
  return merged
}

async function runChunk(model: NerModel, chunkText: string, offset: number, threshold: number): Promise<NerEntity[]> {
  const rawTokens = model.tokenizer.tokenize(chunkText, { add_special_tokens: true })
  const tokens = rawTokens.slice(0, MAX_TOKENS)
  const spans = alignTokens(chunkText, tokens)
  const encoded = model.tokenizer(chunkText, {
    add_special_tokens: true,
    padding: true,
    truncation: true,
    max_length: MAX_TOKENS,
    return_tensors: 'pt',
  })

  const ids = encoded.input_ids
  const sequenceLength = Number(ids.dims[ids.dims.length - 1])
  const mask = encoded.attention_mask ?? ids
  const types = encoded.token_type_ids
  const feeds: Record<string, ort.Tensor> = {}
  for (const name of model.session.inputNames) {
    if (name.includes('input_ids')) feeds[name] = new ort.Tensor('int64', ids.data, [1, sequenceLength])
    else if (name.includes('attention_mask')) feeds[name] = new ort.Tensor('int64', mask.data, [1, sequenceLength])
    else if (name.includes('token_type_ids')) {
      const data = types ? types.data : new BigInt64Array(sequenceLength)
      feeds[name] = new ort.Tensor('int64', data, [1, sequenceLength])
    }
  }

  const outputs = await model.session.run(feeds)
  const logits = outputs.logits ?? outputs[model.session.outputNames[0]]
  if (!logits) throw new Error('خروجی مدل شناسایی اطلاعات شخصی نامعتبر است.')
  const data = logits.data as Float32Array
  const dims = logits.dims
  const classCount = Number(dims[dims.length - 1])
  const effectiveLength = Math.min(sequenceLength, tokens.length)

  const labelIndexes: number[] = []
  const scores: number[] = []
  for (let i = 0; i < effectiveLength; i++) {
    const best = softmaxArgmax(data, i * classCount, classCount)
    labelIndexes.push(best.index)
    scores.push(best.score)
  }

  const entities = decodeBio(tokens, spans, chunkText, labelIndexes, model.labels, scores, offset)
  return entities.filter((entity) => entity.score >= threshold)
}

export async function detectPersianPii(text: string, options: NerOptions = {}): Promise<NerResult> {
  const threshold = options.threshold ?? 0.5
  if (!text.trim()) return { entities: [], backend: 'wasm' }
  if (text.length > MAX_TEXT_CHARS) {
    throw new Error(`متن بیش از حد طولانی است؛ حداکثر ${MAX_TEXT_CHARS.toLocaleString('fa-IR')} نویسه پشتیبانی می‌شود.`)
  }

  const model = await loadModel()
  const allTokens = model.tokenizer.tokenize(text, { add_special_tokens: false })
  const allSpans = alignTokens(text, allTokens)

  const chunks: Array<{ start: number; end: number }> = []
  let index = 0
  if (!allTokens.length) chunks.push({ start: 0, end: text.length })
  while (index < allTokens.length) {
    const end = Math.min(index + CHUNK_TOKENS, allTokens.length)
    const first = allSpans[index]
    const last = allSpans[end - 1]
    if (first && last) chunks.push({ start: first.start, end: last.end })
    if (end >= allTokens.length) break
    index += Math.max(1, CHUNK_TOKENS - OVERLAP_TOKENS)
  }
  if (!chunks.length) chunks.push({ start: 0, end: Math.min(text.length, CHUNK_TOKENS * 4) })

  const collected: NerEntity[] = []
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i]
    const chunkText = text.slice(chunk.start, chunk.end)
    if (chunkText.trim()) {
      const entities = await runChunk(model, chunkText, chunk.start, threshold)
      collected.push(...entities)
    }
    options.onProgress?.(i + 1, chunks.length)
  }

  return { entities: mergeEntities(collected), backend: 'wasm' }
}
