import { expose } from 'comlink'
import bidiFactory from 'bidi-js'
import { Reader, flagged, type KhatkhanSession } from '@/lib/ocr/khatkhan/khatkhan.js'
import { raisedIn } from '@/lib/ocr/khatkhan/numbers.js'
import type { KhatkhanLine, KhatkhanResult } from '@/lib/ocr/khatkhan/types'
import { modelManager } from '@/lib/models/manager'
import { configureOrt, ort } from '@/lib/ort/runtime'

const MODEL_ID = 'khatkhan-ocr'
/** Detector post-process values published in the model's `det/inference.yml`. */
const DET_POST_PROCESS = { thresh: 0.2, boxThresh: 0.45, unclipRatio: 1.4 }

interface InputImage {
  data: Uint8ClampedArray
  width: number
  height: number
}

interface KhatkhanEngine {
  reader: Reader
  dispose(): Promise<void>
}

async function gunzipText(blob: Blob): Promise<string> {
  const decompressed = blob.stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(decompressed).text()
}

/** The reader expects RGB bytes row by row; canvas pixels arrive as RGBA. */
function toRgb(image: InputImage): Uint8Array {
  const rgb = new Uint8Array(image.width * image.height * 3)
  const pixels = image.data
  for (let i = 0, j = 0; j < rgb.length; i += 4, j += 3) {
    rgb[j] = pixels[i]
    rgb[j + 1] = pixels[i + 1]
    rgb[j + 2] = pixels[i + 2]
  }
  return rgb
}

class KhatkhanRunner {
  private engine: KhatkhanEngine | null = null
  private loading: Promise<KhatkhanEngine> | null = null

  private async ensure(): Promise<KhatkhanEngine> {
    if (this.engine) return this.engine
    this.loading ??= this.load()
    this.engine = await this.loading
    return this.engine
  }

  private async load(): Promise<KhatkhanEngine> {
    configureOrt()
    const loaded = await modelManager.load<KhatkhanEngine>(MODEL_ID, async (context) => {
      const [det, rec, numbers, nastaliq, dictionary, lexiconBlob, wordsBlob] = await Promise.all([
        context.bytes('det/inference.onnx'),
        context.bytes('rec.onnx'),
        context.bytes('numbers.onnx'),
        context.bytes('nastaliq.onnx'),
        context.text('rec.dict.txt'),
        context.blob('lexicon.txt.gz'),
        context.blob('words.tsv.gz'),
      ])
      const [lexicon, words] = await Promise.all([gunzipText(lexiconBlob), gunzipText(wordsBlob)])
      const reader = await Reader.create({
        ort,
        bidi: bidiFactory(),
        det,
        rec,
        dict: dictionary,
        lexicon,
        words,
        detPP: DET_POST_PROCESS,
        numbers,
        finder: nastaliq,
        sessionOptions: { executionProviders: ['wasm'] },
      })
      return {
        value: {
          reader,
          async dispose(): Promise<void> {
            const sessions = [reader.det, reader.rec, reader.numbers, reader.finder].filter(
              (session): session is KhatkhanSession => session !== null,
            )
            await Promise.all(sessions.map((session) => session.release()))
          },
        },
        backend: 'wasm',
      }
    })
    return loaded.value
  }

  async recognize(image: InputImage): Promise<KhatkhanResult> {
    const engine = await this.ensure()
    const lines = await engine.reader.readPage({ w: image.width, h: image.height, data: toRgb(image) })
    const recognized: KhatkhanLine[] = []
    const texts: string[] = []
    for (const line of lines) {
      const [text, unsure] = raisedIn(line.text, line.raised, flagged(line))
      recognized.push({ box: line.box, text, confidence: line.conf, unsure, nastaliq: line.nastaliq })
      if (text.trim()) texts.push(text)
    }
    return {
      text: texts.join('\n'),
      lines: recognized,
      width: image.width,
      height: image.height,
    }
  }

  async dispose(): Promise<void> {
    const engine = this.engine
    this.engine = null
    this.loading = null
    if (engine) await engine.dispose()
  }
}

const runner = new KhatkhanRunner()

expose({
  recognize: (image: InputImage) => runner.recognize(image),
  dispose: () => runner.dispose(),
})
