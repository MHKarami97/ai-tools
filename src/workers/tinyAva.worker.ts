import { expose } from 'comlink'
import { modelManager } from '@/lib/models/manager'
import { configureOrt, createSession, ort } from '@/lib/ort/runtime'

const MODEL_ID = 'tiny-ava'
const SAMPLE_RATE = 24000
const PEAK = 0.99
const BOS = '<bos>'
const EOS = '<eos>'
const SP = '<sp>'
const UNK = '<unk>'

const SYMBOLS = [
  '<pad>', '<bos>', '<eos>', '<sp>', '<unk>', ',', '.', '?', '!', ';', ':', '"', "'", '(', ')', '—', '…',
  'p', 'b', 't', 'd', 'k', 'ɡ', 'f', 'v', 'θ', 'ð', 's', 'z', 'ʃ', 'ʒ', 'h', 'm', 'n', 'ŋ', 'l', 'ɹ', 'j', 'w',
  'tʃ', 'dʒ', 'ɾ', 'ʔ', 'q', 'x', 'r', 'ə', 'ɐ', 'ɚ', 'ᵻ', 'ɪ', 'i', 'iː', 'ɛ', 'æ', 'ʌ', 'ɑː', 'ɔ', 'ɔː', 'ʊ', 'uː', 'ɜː',
  'eɪ', 'aɪ', 'ɔɪ', 'oʊ', 'aʊ', 'iə', 'oː', 'ɑːɹ', 'ɔːɹ', 'oːɹ', 'ɪɹ', 'ɛɹ', 'ʊɹ', 'aɪɚ', 'aɪə', 'əl', 'n̩',
  'a', 'e', 'o', 'u', 'ɑ',
]
const PUNCTUATION = new Set([',', '.', '?', '!', ';', ':', '"', "'", '(', ')', '—', '…'])
const SYMBOL_TO_ID: Record<string, number> = Object.fromEntries(SYMBOLS.map((s, i) => [s, i]))
const PHONE_SET = new Set(SYMBOLS.slice(17))
const VOWELS = new Set(SYMBOLS.slice(46))
export const TINY_AVA_VOICES = ['parisa', 'voa_man', 'mana', 'en_f2'] as const
export type TinyAvaVoice = (typeof TINY_AVA_VOICES)[number]

const REPR1_TO_IPA: Record<string, string> = {
  a: 'a', A: 'ɑ', e: 'e', o: 'o', i: 'i', u: 'u', p: 'p', b: 'b', t: 't', d: 'd', k: 'k', g: 'ɡ', q: 'q', '?': 'ʔ',
  f: 'f', v: 'v', s: 's', z: 'z', S: 'ʃ', Z: 'ʒ', ';': 'ʒ', x: 'x', h: 'h', C: 'tʃ', j: 'dʒ', m: 'm', n: 'n', l: 'l', r: 'r', y: 'j',
}

const CHAR_MAP: Record<string, string> = {
  '\u064a': '\u06cc', '\u0649': '\u06cc', '\u0643': '\u06a9', '\u0629': '\u0647', '\u06c0': '\u0647',
  '\u0623': '\u0627', '\u0625': '\u0627', '\u0671': '\u0627', '\u0640': '', '\u200b': '', '\u200d': '', '\ufeff': '',
  '\u00a0': ' ', '،': ',', '؟': '?', '؛': ';', '«': '"', '»': '"', '‘': "'", '’': "'", '“': '"', '”': '"', '–': '—', '―': '—',
}

const EN_LETTERS: Record<string, string> = {
  a: 'ˈeɪ', b: 'b ˈiː', c: 's ˈiː', d: 'd ˈiː', e: 'ˈiː', f: 'ˈɛ f', g: 'dʒ ˈiː', h: 'ˈeɪ tʃ', i: 'ˈaɪ', j: 'dʒ ˈeɪ',
  k: 'k ˈeɪ', l: 'ˈɛ l', m: 'ˈɛ m', n: 'ˈɛ n', o: 'ˈoʊ', p: 'p ˈiː', q: 'k j ˈuː', r: 'ˈɑːɹ', s: 'ˈɛ s', t: 't ˈiː',
  u: 'j ˈuː', v: 'v ˈiː', w: 'd ˈʌ b əl j uː', x: 'ˈɛ k s', y: 'w ˈaɪ', z: 'z ˈiː',
}

const utf8Enc = new TextEncoder()
const utf8Dec = new TextDecoder('utf-8', { fatal: false })
const REPEATED_BLANK = /\s+/g

interface EngineState {
  g2pEncoder: ort.InferenceSession
  g2pDecoder: ort.InferenceSession
  tts: ort.InferenceSession
  lexicon: Map<string, string>
}

function normalizeText(text: string): string {
  const s = text.normalize('NFC')
  let out = ''
  for (const ch of s) out += CHAR_MAP[ch] ?? ch
  out = out.replace(/[\u064b-\u064d\u0652-\u065f\u0670]/g, '')
  out = out.replace(/\.{3,}/g, '…').replace(/-{2,}|\s-\s/g, '—')
  out = out.replace(/\u200c+/g, '\u200c').replace(/\s+\u200c|\u200c\s+/g, ' ')
  return out.replace(REPEATED_BLANK, ' ').trim()
}

function splitSentences(text: string): string[] {
  const cleaned = text.replace(/[\s\ufeff]+/g, ' ').trim()
  if (!cleaned) return []
  const raw = cleaned
    .split(/(?<=[.!؟?…]["')\]»]?)\s+/)
    .map((s) => s.trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s))
  const out: string[] = []
  for (const s of raw) {
    if (s.length <= 95) {
      out.push(s)
      continue
    }
    const clauses = s
      .split(/(?<=[،,؛;:—])\s+/)
      .map((c) => c.trim())
      .filter((c) => /[\p{L}\p{N}]/u.test(c))
    if (clauses.length > 1) out.push(...clauses)
    else out.push(s)
  }
  return out
}

function ensureMark(text: string): string {
  const s = text.trim()
  if (!s) return s
  return '.!؟?…،,;؛:'.includes(s.slice(-1)) ? s : `${s}.`
}

function splitPunctChunks(text: string): Array<[boolean, string]> {
  const pieces: Array<[boolean, string]> = []
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (!PUNCTUATION.has(ch)) continue
    const prev = i > 0 ? text[i - 1] : ''
    const nxt = i + 1 < text.length ? text[i + 1] : ''
    if (ch === "'" && /[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(nxt)) continue
    if ('.,:'.includes(ch) && /\d/.test(prev) && /\d/.test(nxt)) continue
    const seg = text.slice(start, i).trim()
    if (seg) pieces.push([false, seg])
    pieces.push([true, ch])
    start = i + 1
  }
  const tail = text.slice(start).trim()
  if (tail) pieces.push([false, tail])
  return pieces
}

function splitLangSpans(piece: string): Array<[string, string]> {
  const hasFa = /[\u0600-\u06FF]/.test(piece)
  const hasEn = /[A-Za-z]/.test(piece)
  if (hasFa && !hasEn) return [['fa', piece]]
  if (hasEn && !hasFa) return [['en', piece]]
  if (!hasFa && !hasEn) return [['fa', piece]]
  const spans: Array<[string, string]> = []
  let cur: string | null = null
  let buf: string[] = []
  for (const tok of piece.split(/\s+/)) {
    const lang: string = /[\u0600-\u06FF]/.test(tok) ? 'fa' : /[A-Za-z]/.test(tok) ? 'en' : (cur ?? 'fa')
    if (cur && lang !== cur) {
      spans.push([cur, buf.join(' ')])
      buf = []
    }
    cur = lang
    buf.push(tok)
  }
  if (buf.length && cur) spans.push([cur, buf.join(' ')])
  return spans
}

function byt5Encode(text: string): BigInt64Array {
  const bytes = utf8Enc.encode(text)
  const out = new BigInt64Array(bytes.length + 1)
  for (let i = 0; i < bytes.length; i++) out[i] = BigInt(bytes[i] + 3)
  out[bytes.length] = 1n
  return out
}

function byt5Decode(ids: number[]): string {
  const bytes: number[] = []
  for (const id of ids) if (id >= 3 && id <= 258) bytes.push(id - 3)
  return utf8Dec.decode(new Uint8Array(bytes)).trim()
}

async function runFaG2P(state: EngineState, clause: string, maxLen = 256): Promise<string> {
  const inIds = byt5Encode(clause)
  const srcLen = inIds.length
  const attn = new BigInt64Array(srcLen).fill(1n)
  const encOut = await state.g2pEncoder.run({
    input_ids: new ort.Tensor('int64', inIds, [1, srcLen]),
    attention_mask: new ort.Tensor('int64', attn, [1, srcLen]),
  })
  const encHidden = encOut.encoder_hidden_states
  const attnTensor = new ort.Tensor('int64', attn, [1, srcLen])
  const decIds = [0]
  for (let step = 0; step < maxLen; step++) {
    const dTensor = new ort.Tensor('int64', BigInt64Array.from(decIds.map(BigInt)), [1, decIds.length])
    const decOut = await state.g2pDecoder.run({
      decoder_input_ids: dTensor,
      encoder_hidden_states: encHidden,
      encoder_attention_mask: attnTensor,
    })
    const logits = decOut.logits.data as Float32Array
    const vocab = Number(decOut.logits.dims[2])
    const off = (decIds.length - 1) * vocab
    let bestId = 0
    let bestVal = -Infinity
    for (let v = 0; v < vocab; v++) {
      if (logits[off + v] > bestVal) {
        bestVal = logits[off + v]
        bestId = v
      }
    }
    if (bestId === 1) break
    decIds.push(bestId)
  }
  return byt5Decode(decIds.slice(1))
}

function repr1ToWords(repr1: string): Array<Array<[string, number]>> {
  const words: Array<Array<[string, number]>> = []
  for (const rawW of repr1.trim().split(/\s+/)) {
    if (!rawW) continue
    const m = rawW.match(/^(.*?)-(ye|e)$/)
    let stem = m && m[1] ? m[1].replace(/-/g, '') : rawW.replace(/-/g, '')
    const ez = m && m[1] ? m[2] : ''
    if (stem.length >= 2 && stem[0] === '?' && 'aAeoiu'.includes(stem[1])) stem = stem.slice(1)
    const phones: Array<[string, number]> = []
    for (let i = 0; i < stem.length; i++) {
      if (i + 1 < stem.length && stem[i] === 'z' && stem[i + 1] === 'h') {
        phones.push(['ʒ', 0])
        i++
        continue
      }
      const ipa = REPR1_TO_IPA[stem[i]]
      if (ipa) phones.push([ipa, 0])
    }
    for (let i = phones.length - 1; i >= 0; i--) {
      if (VOWELS.has(phones[i][0])) {
        phones[i][1] = 1
        break
      }
    }
    if (ez) {
      for (const ch of ez) {
        const ipa = REPR1_TO_IPA[ch]
        if (ipa) phones.push([ipa, VOWELS.has(ipa) ? 2 : 0])
      }
    }
    if (phones.length) words.push(phones)
  }
  return words
}

function enRuleFallback(word: string): string {
  const out: string[] = []
  for (let i = 0; i < word.length; ) {
    const r = word.slice(i)
    if (r.startsWith('tion')) { out.push('ʃ', 'ə', 'n'); i += 4 }
    else if (r.startsWith('ch')) { out.push('tʃ'); i += 2 }
    else if (r.startsWith('sh')) { out.push('ʃ'); i += 2 }
    else if (r.startsWith('th')) { out.push('θ'); i += 2 }
    else if (r.startsWith('ph')) { out.push('f'); i += 2 }
    else if (r.startsWith('ng')) { out.push('ŋ'); i += 2 }
    else if (r.startsWith('ee') || r.startsWith('ea')) { out.push('iː'); i += 2 }
    else if (r.startsWith('oo')) { out.push('uː'); i += 2 }
    else if (r.startsWith('ou') || r.startsWith('ow')) { out.push('aʊ'); i += 2 }
    else if (r.startsWith('ai') || r.startsWith('ay')) { out.push('eɪ'); i += 2 }
    else if (r.startsWith('ck')) { out.push('k'); i += 2 }
    else {
      const map: Record<string, string> = {
        a: 'æ', b: 'b', c: 'k', d: 'd', e: 'ɛ', f: 'f', g: 'ɡ', h: 'h', i: 'ɪ', j: 'dʒ', k: 'k', l: 'l', m: 'm', n: 'n',
        o: 'ɑː', p: 'p', q: 'k', r: 'ɹ', s: 's', t: 't', u: 'ʌ', v: 'v', w: 'w', x: 'k s', y: 'j', z: 'z',
      }
      const mapped = map[word[i]]
      if (mapped) out.push(...mapped.split(' '))
      i++
    }
  }
  return out.join(' ')
}

function englishToWords(lexicon: Map<string, string>, span: string): Array<Array<[string, number]>> {
  const spaced = span.replace(/([a-z])([A-Z])/g, '$1 $2')
  const words: Array<Array<[string, number]>> = []
  for (const m of spaced.matchAll(/[A-Za-z]+(?:'[A-Za-z]+)?/g)) {
    const w = m[0]
    const low = w.toLowerCase()
    let ipaStr = lexicon.get(low)
    if (!ipaStr) {
      if ((w.length >= 2 && w.length <= 4 && w === w.toUpperCase() && !/[AEIOU]/.test(w)) || ['AI', 'UI', 'UX', 'ID', 'OS', 'TV', 'PC', 'OK', 'FT'].includes(w)) {
        ipaStr = [...low].map((c) => EN_LETTERS[c] ?? '').filter(Boolean).join(' ')
      } else if (low.endsWith('s') && lexicon.has(low.slice(0, -1))) {
        ipaStr = `${lexicon.get(low.slice(0, -1))} z`
      } else if (low.endsWith('ing') && (lexicon.has(low.slice(0, -3)) || lexicon.has(`${low.slice(0, -3)}e`))) {
        ipaStr = `${lexicon.get(low.slice(0, -3)) ?? lexicon.get(`${low.slice(0, -3)}e`)} ɪ ŋ`
      } else if (low.endsWith('ed') && (lexicon.has(low.slice(0, -2)) || lexicon.has(`${low.slice(0, -2)}e`))) {
        ipaStr = `${lexicon.get(low.slice(0, -2)) ?? lexicon.get(`${low.slice(0, -2)}e`)} d`
      } else {
        ipaStr = enRuleFallback(low)
      }
    }
    const units: Array<[string, number]> = []
    for (const rawUnit of ipaStr.split(/\s+/)) {
      if (!rawUnit) continue
      let u = rawUnit
      let lvl = 0
      if (u.startsWith('ˈ')) { lvl = 1; u = u.slice(1) }
      else if (u.startsWith('ˌ')) { lvl = 2; u = u.slice(1) }
      if (PHONE_SET.has(u)) units.push([u, lvl])
    }
    if (units.length) words.push(units)
  }
  return words
}

async function phonemizeSentence(state: EngineState, sentence: string): Promise<{ ids: number[]; stress: number[]; syms: string[] } | null> {
  const norm = normalizeText(ensureMark(sentence))
  const chunks = splitPunctChunks(norm)
  const syms: string[] = [BOS]
  const stress: number[] = [0]
  for (const [isPunct, val] of chunks) {
    if (isPunct) {
      if (syms[syms.length - 1] !== val && val in SYMBOL_TO_ID) {
        syms.push(val)
        stress.push(0)
      }
      continue
    }
    for (const [lang, span] of splitLangSpans(val)) {
      const words = lang === 'fa' ? repr1ToWords(await runFaG2P(state, span)) : englishToWords(state.lexicon, span)
      for (const word of words) {
        const prev = syms[syms.length - 1]
        if (PHONE_SET.has(prev) || prev === UNK) {
          syms.push(SP)
          stress.push(0)
        }
        for (const [ph, lvl] of word) {
          syms.push(PHONE_SET.has(ph) ? ph : UNK)
          stress.push(PHONE_SET.has(ph) ? lvl : 0)
        }
      }
    }
  }
  syms.push(EOS)
  stress.push(0)
  if (!syms.some((s) => PHONE_SET.has(s))) return null
  return { syms, stress, ids: syms.map((s) => SYMBOL_TO_ID[s]) }
}

function limitPeak(wave: Float32Array): Float32Array {
  let m = 0
  for (let i = 0; i < wave.length; i++) {
    const a = Math.abs(wave[i])
    if (a > m) m = a
  }
  if (m <= PEAK || m === 0) return wave
  const scale = PEAK / m
  const out = new Float32Array(wave.length)
  for (let i = 0; i < wave.length; i++) out[i] = wave[i] * scale
  return out
}

class TinyAvaEngine {
  private state: EngineState | null = null
  private loading: Promise<EngineState> | null = null

  private async ensure(): Promise<EngineState> {
    if (this.state) return this.state
    this.loading ??= (async () => {
      configureOrt()
      const loaded = await modelManager.load<EngineState>(MODEL_ID, async (context) => {
        const [ttsBytes, encBytes, decBytes, lexText] = await Promise.all([
          context.bytes('onnx/tiny-ava-v2.onnx'),
          context.bytes('g2p/g2p_encoder.onnx'),
          context.bytes('g2p/g2p_decoder.onnx'),
          context.text('lexicon_en.tsv'),
        ])
        const lexicon = new Map<string, string>()
        for (const line of lexText.split('\n')) {
          const tab = line.indexOf('\t')
          if (tab > 0) lexicon.set(line.slice(0, tab), line.slice(tab + 1).trim())
        }
        const [tts, g2pEncoder, g2pDecoder] = await Promise.all([
          createSession(ttsBytes, 'wasm'),
          createSession(encBytes, 'wasm'),
          createSession(decBytes, 'wasm'),
        ])
        return {
          value: {
            tts,
            g2pEncoder,
            g2pDecoder,
            lexicon,
            async dispose() {
              await Promise.all([tts.release(), g2pEncoder.release(), g2pDecoder.release()])
              lexicon.clear()
            },
          } satisfies EngineState & { dispose(): Promise<void> },
          backend: 'wasm',
        }
      })
      this.state = loaded.value as EngineState
      return this.state
    })()
    return this.loading
  }

  async synthesize(request: {
    text: string
    voice: TinyAvaVoice
    speed: number
    pitchShift: number
    pitchRange: number
  }): Promise<{ samples: Float32Array; sampleRate: number; phones: string; sentences: number }> {
    const state = await this.ensure()
    const sents = splitSentences(request.text)
    if (!sents.length) throw new Error('متنی برای خواندن پیدا نشد.')
    const voiceId = BigInt(Math.max(0, TINY_AVA_VOICES.indexOf(request.voice)))
    const waves: Float32Array[] = []
    const allPhones: string[] = []
    const speed = Math.min(1.3, Math.max(0.5, request.speed))
    for (const sentence of sents) {
      const ph = await phonemizeSentence(state, sentence)
      if (!ph) continue
      const out = await state.tts.run({
        tokens: new ort.Tensor('int64', BigInt64Array.from(ph.ids.map(BigInt)), [1, ph.ids.length]),
        stress: new ort.Tensor('int64', BigInt64Array.from(ph.stress.map(BigInt)), [1, ph.stress.length]),
        voice: new ort.Tensor('int64', BigInt64Array.from([voiceId]), [1]),
        speed: new ort.Tensor('float32', Float32Array.from([speed]), [1]),
        pitch_shift: new ort.Tensor('float32', Float32Array.from([request.pitchShift]), [1]),
        pitch_range: new ort.Tensor('float32', Float32Array.from([request.pitchRange]), [1]),
      })
      const audio = out.audio ?? out[Object.keys(out)[0]]
      waves.push(limitPeak(new Float32Array(audio.data as Float32Array)))
      allPhones.push(ph.syms.join(' '))
    }
    if (!waves.length) throw new Error('در متن چیزی برای تلفظ پیدا نشد.')
    const gap = Math.round(SAMPLE_RATE * 0.1)
    const totalLen = waves.reduce((sum, w, index) => sum + w.length + (index < waves.length - 1 ? gap : 0), 0)
    const full = new Float32Array(totalLen)
    let offset = 0
    waves.forEach((w, index) => {
      full.set(w, offset)
      offset += w.length + (index < waves.length - 1 ? gap : 0)
    })
    return { samples: full, sampleRate: SAMPLE_RATE, phones: allPhones.join('\n'), sentences: waves.length }
  }

  async dispose(): Promise<void> {
    this.state = null
    this.loading = null
  }
}

const engine = new TinyAvaEngine()
expose({
  synthesize: (request: Parameters<TinyAvaEngine['synthesize']>[0]) => engine.synthesize(request),
  dispose: () => engine.dispose(),
})
