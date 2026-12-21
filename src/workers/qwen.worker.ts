import { expose } from 'comlink'
import * as transformers from '@huggingface/transformers'
import { modelManager } from '@/lib/models/manager'
import { configureOrt, createSession, ort } from '@/lib/ort/runtime'
import type { QwenGenerateRequest, QwenGenerateResult } from '@/lib/llm/qwenTypes'

const MODEL_ID = 'qwen2.5-0.5b-instruct'
const MAX_CONTEXT = 2048
const REPETITION_PENALTY = 1.1
const EOS_IDS = new Set([151645, 151643])

type TokenizerOutput = {
  input_ids: { data: BigInt64Array; dims: number[] }
}

type TokenizerLike = ((text: string, options: Record<string, unknown>) => TokenizerOutput) & {
  decode(ids: number[], options?: Record<string, unknown>): string
  dispose?: () => void
}

type PreTrainedTokenizerCtor = new (tokenizerJSON: unknown, tokenizerConfig: unknown) => TokenizerLike

interface QwenEngine {
  session: ort.InferenceSession
  tokenizer: TokenizerLike
  pastInputNames: string[]
  outputToInput: Map<string, string>
  dispose(): Promise<void>
}

interface ValueMeta {
  name: string
  type: string
  shape: ReadonlyArray<number | string>
}

const TYPED_ARRAYS: Record<string, new (length: number) => ArrayBufferView> = {
  float32: Float32Array,
  float16: Uint16Array,
  int64: BigInt64Array,
  int32: Int32Array,
  int16: Int16Array,
  int8: Int8Array,
  uint8: Uint8Array,
  uint16: Uint16Array,
  uint32: Uint32Array,
  bool: Uint8Array,
}

function resolveShape(shape: ReadonlyArray<number | string>): number[] {
  return shape.map((dim) => {
    if (typeof dim === 'number') return dim
    if (dim === 'batch_size') return 1
    if (dim.includes('past') || dim.includes('cache')) return 0
    return 0
  })
}

function emptyCacheTensor(meta: ValueMeta): ort.Tensor {
  const dims = resolveShape(meta.shape)
  const size = dims.reduce((a, b) => a * b, 1)
  const Ctor = TYPED_ARRAYS[meta.type] ?? Float32Array
  const data = new Ctor(size)
  return new ort.Tensor(meta.type as ort.Tensor.Type, data as never, dims)
}

async function loadEngine(): Promise<QwenEngine> {
  const loaded = await modelManager.load<QwenEngine>(MODEL_ID, async (context) => {
    configureOrt()
    const [tokenizerJson, tokenizerConfig, modelBytes] = await Promise.all([
      context.text('tokenizer.json'),
      context.text('tokenizer_config.json'),
      context.bytes('onnx/model_quantized.onnx'),
    ])
    const Ctor = (transformers as unknown as { PreTrainedTokenizer: PreTrainedTokenizerCtor }).PreTrainedTokenizer
    const tokenizer = new Ctor(JSON.parse(tokenizerJson) as unknown, JSON.parse(tokenizerConfig) as unknown)
    const session = await createSession(modelBytes, 'wasm')
    const inputMetas = session.inputMetadata as unknown as ValueMeta[]
    const metaByName = new Map(inputMetas.map((meta) => [meta.name, meta]))
    const pastInputNames = inputMetas
      .map((meta) => meta.name)
      .filter((name) => name.startsWith('past_key_values'))
    const outputToInput = new Map<string, string>()
    for (const name of session.outputNames) {
      if (name.startsWith('present')) outputToInput.set(name, name.replace('present', 'past_key_values'))
    }
    return {
      value: {
        session,
        tokenizer,
        pastInputNames,
        outputToInput,
        metaByName,
        async dispose() {
          await session.release()
          tokenizer.dispose?.()
        },
      } as QwenEngine & { metaByName: Map<string, ValueMeta> },
      backend: 'wasm',
    }
  })
  return loaded.value
}

function chatPrompt(system: string, user: string): string {
  return `<|im_start|>system\n${system}<|im_end|>\n<|im_start|>user\n${user}<|im_end|>\n<|im_start|>assistant\n`
}

function argmaxWithPenalty(logits: Float32Array, recent: number[]): number {
  const vocab = logits.length
  const penalized = new Set(recent)
  let bestId = 0
  let best = -Infinity
  for (let i = 0; i < vocab; i++) {
    let value = logits[i]
    if (penalized.has(i)) {
      value = value > 0 ? value / REPETITION_PENALTY : value * REPETITION_PENALTY
    }
    if (value > best) {
      best = value
      bestId = i
    }
  }
  return bestId
}

function lastLogits(tensor: ort.Tensor): Float32Array {
  const data = tensor.data as Float32Array
  const dims = tensor.dims
  const vocab = Number(dims[dims.length - 1])
  const offset = data.length - vocab
  return data.slice(offset)
}

class QwenEngineRunner {
  private engine: QwenEngine | null = null
  private loading: Promise<QwenEngine> | null = null

  private async ensure(): Promise<QwenEngine> {
    if (this.engine) return this.engine
    this.loading ??= loadEngine().then((engine) => {
      this.engine = engine
      return engine
    })
    return this.loading
  }

  async generate(request: QwenGenerateRequest): Promise<QwenGenerateResult> {
    const engine = await this.ensure()
    const prompt = chatPrompt(request.system, request.user)
    const encoded = engine.tokenizer(prompt, { add_special_tokens: false })
    let ids = Array.from(encoded.input_ids.data, (value) => Number(value))
    if (ids.length > MAX_CONTEXT - 256) ids = ids.slice(ids.length - (MAX_CONTEXT - 256))
    const promptTokens = ids.length
    const maxNew = Math.min(request.maxNewTokens ?? 256, MAX_CONTEXT - ids.length)
    if (maxNew <= 0) throw new Error('متن ورودی بیش از حد طولانی است.')

    const session = engine.session
    const inputNames = session.inputNames
    const hasPast = engine.pastInputNames.length > 0
    const metaByName = (engine as QwenEngine & { metaByName: Map<string, ValueMeta> }).metaByName
    let past: Record<string, ort.Tensor> | null = null
    const generated: number[] = []
    const eosAt = (id: number): boolean => EOS_IDS.has(id)

    if (!hasPast) {
      // Fallback for exports without KV cache inputs: recompute the sequence each step.
      for (let step = 0; step < maxNew; step++) {
        const feeds = buildFeeds(inputNames, ids, null, past, metaByName)
        const outputs = await session.run(feeds)
        const logits = lastLogits(outputs.logits)
        const next = argmaxWithPenalty(logits, [...ids.slice(-48), ...generated.slice(-64)])
        if (eosAt(next)) break
        generated.push(next)
        ids = [...ids, next]
      }
    } else {
      let feedIds = ids
      let pastLen = 0
      while (generated.length < maxNew) {
        const feeds = buildFeeds(inputNames, feedIds, pastLen, past, metaByName)
        const outputs = await session.run(feeds)
        const logits = lastLogits(outputs.logits)
        const recent = [...ids.slice(-48), ...generated.slice(-64)]
        const next = argmaxWithPenalty(logits, recent)
        if (eosAt(next)) break
        generated.push(next)
        const nextPast: Record<string, ort.Tensor> = {}
        for (const [outName, inName] of engine.outputToInput) {
          const tensor = outputs[outName]
          if (tensor) nextPast[inName] = tensor
        }
        past = nextPast
        pastLen += feedIds.length
        feedIds = [next]
      }
    }

    const text = engine.tokenizer.decode(generated, { skip_special_tokens: true }).trim()
    return { text, promptTokens, generatedTokens: generated.length }
  }

  async dispose(): Promise<void> {
    this.engine = null
    this.loading = null
  }
}

function buildFeeds(
  inputNames: readonly string[],
  ids: number[],
  pastLen: number | null,
  past: Record<string, ort.Tensor> | null,
  metaByName: Map<string, ValueMeta>,
): Record<string, ort.Tensor> {
  const feeds: Record<string, ort.Tensor> = {}
  const idsTensor = new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length])
  const totalLen = (pastLen ?? 0) + ids.length
  for (const name of inputNames) {
    if (name === 'input_ids') feeds[name] = idsTensor
    else if (name === 'attention_mask') {
      const mask = new BigInt64Array(totalLen).fill(1n)
      feeds[name] = new ort.Tensor('int64', mask, [1, totalLen])
    } else if (name === 'position_ids') {
      const pos = new BigInt64Array(ids.length)
      for (let i = 0; i < ids.length; i++) pos[i] = BigInt((pastLen ?? 0) + i)
      feeds[name] = new ort.Tensor('int64', pos, [1, ids.length])
    } else if (name === 'use_cache_branch') {
      feeds[name] = new ort.Tensor('bool', Uint8Array.from([past ? 1 : 0]), [])
    } else if (name === 'num_logits_to_keep') {
      feeds[name] = new ort.Tensor('int64', BigInt64Array.from([1n]), [])
    } else if (past && past[name]) {
      feeds[name] = past[name]
    } else if (name.startsWith('past_key_values')) {
      const meta = metaByName.get(name)
      if (meta) feeds[name] = emptyCacheTensor(meta)
    }
  }
  if (!feeds.input_ids) throw new Error('ورودی input_ids در مدل پیدا نشد.')
  return feeds
}

const runner = new QwenEngineRunner()
expose({
  generate: (request: QwenGenerateRequest) => runner.generate(request),
  dispose: () => runner.dispose(),
})
