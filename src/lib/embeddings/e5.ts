import * as transformers from '@huggingface/transformers'
import { modelManager } from '@/lib/models/manager'
import { configureOrt, createSession, ort } from '@/lib/ort/runtime'

export const E5_MODEL_ID = 'multilingual-e5-small'
export const E5_DIMENSIONS = 384
const MAX_TOKENS = 512

type TokenizerOutput = {
  input_ids: { data: BigInt64Array; dims: number[] }
  attention_mask?: { data: BigInt64Array; dims: number[] }
  token_type_ids?: { data: BigInt64Array; dims: number[] }
}

type TokenizerLike = ((text: string, options: Record<string, unknown>) => TokenizerOutput) & {
  dispose?: () => void
}

interface E5Engine {
  session: ort.InferenceSession
  tokenizer: TokenizerLike
  dispose(): Promise<void>
}

type PreTrainedTokenizerCtor = new (tokenizerJSON: unknown, tokenizerConfig: unknown) => TokenizerLike

async function loadEngine(): Promise<E5Engine> {
  const loaded = await modelManager.load<E5Engine>(E5_MODEL_ID, async (context) => {
    configureOrt()
    const [tokenizerJson, tokenizerConfig, modelBytes] = await Promise.all([
      context.text('tokenizer.json'),
      context.text('tokenizer_config.json'),
      context.bytes('onnx/model_quantized.onnx'),
    ])
    const Ctor = (transformers as unknown as { PreTrainedTokenizer: PreTrainedTokenizerCtor }).PreTrainedTokenizer
    const tokenizer = new Ctor(JSON.parse(tokenizerJson) as unknown, JSON.parse(tokenizerConfig) as unknown)
    const session = await createSession(modelBytes, 'wasm')
    return {
      value: {
        session,
        tokenizer,
        async dispose() {
          await session.release()
          tokenizer.dispose?.()
        },
      },
      backend: 'wasm',
    }
  })
  return loaded.value
}

function meanPool(output: ort.Tensor, mask: BigInt64Array, length: number): Float32Array {
  const dims = output.dims
  const hidden = Number(dims[dims.length - 1])
  const data = output.data as Float32Array
  const vector = new Float32Array(hidden)
  let count = 0
  for (let t = 0; t < length; t++) {
    if (mask[t] === 0n) continue
    count++
    const offset = t * hidden
    for (let h = 0; h < hidden; h++) vector[h] += data[offset + h]
  }
  const divisor = count || 1
  let norm = 0
  for (let h = 0; h < hidden; h++) {
    vector[h] /= divisor
    norm += vector[h] * vector[h]
  }
  norm = Math.sqrt(norm) || 1
  for (let h = 0; h < hidden; h++) vector[h] /= norm
  return vector
}

/** Embeds texts with the E5 prefixes (`query: ` or `passage: `) and L2-normalises the result. */
export async function embedTexts(texts: readonly string[], kind: 'query' | 'passage'): Promise<Float32Array[]> {
  if (texts.length === 0) return []
  const engine = await loadEngine()
  const results: Float32Array[] = []
  const prefix = kind === 'query' ? 'query: ' : 'passage: '
  for (const text of texts) {
    const encoded = engine.tokenizer(prefix + text, {
      padding: true,
      truncation: true,
      max_length: MAX_TOKENS,
      return_tensors: 'pt',
    })
    const ids = encoded.input_ids
    const length = Number(ids.dims[ids.dims.length - 1])
    const mask = encoded.attention_mask?.data ?? new BigInt64Array(length).fill(1n)
    const feeds: Record<string, ort.Tensor> = {
      input_ids: new ort.Tensor('int64', ids.data, [1, length]),
      attention_mask: new ort.Tensor('int64', mask, [1, length]),
    }
    if (engine.session.inputNames.includes('token_type_ids')) {
      const types = encoded.token_type_ids?.data ?? new BigInt64Array(length)
      feeds.token_type_ids = new ort.Tensor('int64', types, [1, length])
    }
    const outputs = await engine.session.run(feeds)
    const firstOutput = outputs[engine.session.outputNames[0]]
    if (!firstOutput) throw new Error('خروجی مدل embedding در دسترس نیست.')
    results.push(meanPool(firstOutput, mask, length))
  }
  return results
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const length = Math.min(a.length, b.length)
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < length; i++) {
    dot += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  const denominator = Math.sqrt(normA) * Math.sqrt(normB)
  return denominator === 0 ? 0 : dot / denominator
}
