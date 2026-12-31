import {
  TINYASR_AUTO_LANGUAGES,
  TINYASR_CACHE_NAME,
  TINYASR_EN_FA_MODEL,
  TINYASR_FA_MODEL,
  TINYASR_LANGUAGE,
  TINYASR_LID_PACKED_FILE,
  TINYASR_MODEL_ASSETS,
  TINYASR_SAMPLE_RATE,
  wordsToText,
  type TinyAsrEvent,
  type TinyAsrModelAsset,
  type TinyAsrWord,
  type TinyAsrWorkerRequest,
  type TinyAsrWorkerResponse,
} from '../lib/stt/tinyasrProtocol';

interface WorkerScope {
  onmessage: ((event: MessageEvent<TinyAsrWorkerRequest>) => void) | null;
  postMessage(message: TinyAsrWorkerResponse): void;
  readonly location: Location;
  readonly crossOriginIsolated: boolean;
  readonly navigator: Navigator;
}

const scope = self as unknown as WorkerScope;
const ASSET_BASE = `${(import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')}tinyasr/`;
const BEAM = 1;
const FILE_CHUNK_SAMPLES = 80000;
/** A download that delivers nothing for this long is treated as broken instead of hanging forever. */
const STALL_TIMEOUT_MS = 90_000;
/** The model stays in memory even if writing it to the cache takes too long. */
const CACHE_WRITE_TIMEOUT_MS = 30_000;
/** Audio kept for live language checks; older samples fall out of the ring. */
const LIVE_RING_SAMPLES = TINYASR_SAMPLE_RATE * 12;
/** Audio buffered before the session starts, so its language is known and the opening words are kept. */
const LIVE_DECIDE_SAMPLES = TINYASR_SAMPLE_RATE * 2;
/** Nothing shorter than this is handed to the language identifier. */
const LID_MIN_SPEECH_SAMPLES = TINYASR_SAMPLE_RATE * 0.6;
/** tinylid only looks at the first 30 seconds of the audio it is given. */
const LID_AUDIO_SAMPLES = TINYASR_SAMPLE_RATE * 30;
const FILE_LID_SAMPLES = TINYASR_SAMPLE_RATE * 60;
const LID_MIN_CONFIDENCE = 0.5;
const LID_SWITCH_CONFIDENCE = 0.6;
const LID_SWITCH_STREAK = 2;
const LID_CHECK_INTERVAL_MS = 1200;
const LIVE_SWITCH_MIN_INTERVAL_MS = 4000;

const HELPER_SOURCE = `
onmessage = ev => {
  const w = ev.data;
  const e = new WebAssembly.Instance(w.mod, { env: { memory: w.memory, now: () => performance.now() / 1000, parallel_for: () => { throw new Error("nested parallel step"); } } }).exports;
  e.__stack_pointer.value = w.top; e.__wasm_init_tls(w.tls);
  postMessage("up");
  const ctl = w.ctl, runTask = e[w.name + "_web_task"]; let seen = 0;
  for (;;) {
    for (let k = 0; Atomics.load(ctl, 0) === seen; k++) if (k > w.spin) Atomics.wait(ctl, 0, seen);
    seen = Atomics.load(ctl, 0);
    const n = ctl[1], task = ctl[4], ctx = ctl[5];
    for (;;) { const i = Atomics.add(ctl, 2, 1); if (i >= n) break; runTask(task, ctx, i); }
    Atomics.add(ctl, 3, 1); Atomics.notify(ctl, 3);
  }
};`;

function post(message: TinyAsrWorkerResponse): void {
  scope.postMessage(message);
}

function assetUrl(file: string): string {
  return new URL(`${ASSET_BASE}${file}`, scope.location.href).href;
}

let cachePromise: Promise<Cache | null> | null = null;

function getCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return Promise.resolve(null);
  if (!cachePromise) {
    cachePromise = caches.open(TINYASR_CACHE_NAME).catch((error: unknown) => {
      console.warn('TinyASR cache unavailable', error);
      return null;
    });
  }
  return cachePromise;
}

async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

function concatChunks(chunks: readonly Uint8Array[], total: number): ArrayBuffer {
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged.buffer as ArrayBuffer;
}

interface FetchAssetOptions {
  onProgress?: (loaded: number, total: number) => void;
  onNetworkStart?: () => void;
}

interface AssetPart {
  readonly file: string;
  readonly bytes: number;
}

function assetParts(file: string): readonly AssetPart[] {
  const asset = TINYASR_MODEL_ASSETS.find((item) => item.packed === file);
  return asset ? asset.parts : [{ file, bytes: 0 }];
}

async function fetchAsset(file: string, options: FetchAssetOptions = {}): Promise<ArrayBuffer> {
  const cacheKey = assetUrl(file);
  const cache = await getCache();
  if (cache) {
    const cached = await cache.match(cacheKey).catch(() => undefined);
    if (cached) return cached.arrayBuffer();
  }

  const parts = assetParts(file);
  const expectedTotal = parts.reduce((sum, part) => sum + part.bytes, 0);
  options.onNetworkStart?.();

  const collected: Uint8Array[] = [];
  let previousPartsLoaded = 0;
  let observedTotal = 0;
  let declaredTotal = 0;

  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    const isSplit = parts.length > 1;
    const controller = new AbortController();
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    const armStall = (): void => {
      if (stallTimer !== null) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => controller.abort(), STALL_TIMEOUT_MS);
    };
    const disarmStall = (): void => {
      if (stallTimer !== null) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
    };
    const stalledError = (): Error =>
      new Error(`دریافت فایل ${part.file} متوقف شد؛ اتصال اینترنت را بررسی و دوباره تلاش کنید.`);

    let response: Response;
    try {
      armStall();
      response = await fetch(assetUrl(part.file), { signal: controller.signal });
    } catch {
      disarmStall();
      throw controller.signal.aborted
        ? stalledError()
        : new Error(`دریافت فایل ${part.file} ناموفق بود. اتصال اینترنت را بررسی کنید.`);
    }
    if (!response.ok) {
      disarmStall();
      throw new Error(`دریافت فایل ${part.file} ناموفق بود (کد ${response.status}).`);
    }

    const declaredLength = Number(response.headers.get('content-length'));
    const partTotal = Number.isFinite(declaredLength) && declaredLength > 0 ? declaredLength : part.bytes;
    if (isSplit) declaredTotal += partTotal;
    const total = isSplit
      ? expectedTotal || declaredTotal
      : Number.isFinite(declaredLength) && declaredLength > 0
        ? declaredLength
        : 0;

    let partLoaded = 0;
    const push = (chunk: Uint8Array): void => {
      collected.push(chunk);
      partLoaded += chunk.length;
      observedTotal += chunk.length;
      armStall();
      options.onProgress?.(previousPartsLoaded + partLoaded, total || observedTotal);
    };

    options.onProgress?.(previousPartsLoaded, total || observedTotal);
    try {
      armStall();
      if (!response.body) {
        push(new Uint8Array(await response.arrayBuffer()));
      } else {
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) push(value);
        }
      }
    } catch {
      throw controller.signal.aborted
        ? stalledError()
        : new Error(`دریافت فایل ${part.file} نیمه‌کاره ماند. اتصال اینترنت را بررسی کنید.`);
    } finally {
      disarmStall();
    }
    previousPartsLoaded += partLoaded;
  }

  const buffer = concatChunks(collected, observedTotal);
  if (cache) {
    try {
      const headers: HeadersInit = { 'Content-Type': 'application/octet-stream' };
      await withTimeout(
        cache.put(cacheKey, new Response(buffer.slice(0), { headers })),
        CACHE_WRITE_TIMEOUT_MS,
        'cache write timed out',
      );
    } catch (error) {
      console.warn('TinyASR cache write failed', error);
    }
  }
  return buffer;
}

async function gunzip(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buffer;
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

async function fetchWasm(name: 'tinyasr' | 'tinyasr-mt'): Promise<ArrayBuffer> {
  try {
    const relaxed = await fetchAsset(`${name}-relaxed.wasm`);
    if (WebAssembly.validate(relaxed)) return relaxed;
  } catch {
    // fall through to the baseline build
  }
  return fetchAsset(`${name}.wasm`);
}

type WasmFn = (...args: number[]) => number;

interface EngineExports {
  memory?: WebAssembly.Memory;
  __tls_size: WebAssembly.Global;
  tinyasr_alloc: WasmFn;
  tinyasr_dealloc: (ptr: number, size: number) => void;
  tinyasr_load: WasmFn;
  tinyasr_web_parallel_for: () => number;
  tinyasr_set_para: (...args: number[]) => void;
  tinyasr_set_parallel_for: (...args: number[]) => void;
  tinyasr_clock: () => number;
  tinyasr_free: (model: number) => void;
  tinyasr_session_new: WasmFn;
  tinyasr_session_push: WasmFn;
  tinyasr_session_finish: (session: number) => number;
  tinyasr_session_free: (session: number) => void;
  tinyasr_file_new: (model: number, langs: number, beam: number) => number;
  tinyasr_file_next: (file: number) => number;
  tinyasr_file_push: (file: number, pcm: number, length: number) => void;
  tinyasr_file_position: (file: number) => number;
  tinyasr_file_lang: (file: number) => number;
  tinyasr_file_finish: (file: number) => void;
  tinyasr_file_free: (file: number) => void;
  tinylid_alloc: (bytes: number) => number;
  tinylid_dealloc: (pointer: number, bytes: number) => void;
  tinylid_load: (model: number, length: number) => number;
  tinylid_num_languages: (lid: number) => number;
  tinylid_language: (lid: number, index: number) => number;
  tinylid_predict: (
    lid: number,
    audio: number,
    length: number,
    sampleRate: number,
    exact: number,
    out: number,
  ) => number;
  tinylid_set_vad: (lid: number, vad: number, length: number) => number;
  tinylid_speech: (lid: number, audio: number, length: number, out: number) => bigint;
}

class TinyAsrEngine {
  private exports: EngineExports | null = null;
  private memory: WebAssembly.Memory | null = null;
  private helpers: Worker[] = [];
  private helperCount = 0;
  private ctl: Int32Array | null = null;
  private runTask: WasmFn | null = null;
  private model = 0;
  private modelFile = '';
  private session = 0;
  private lid = 0;
  private lidVad = false;
  private lidLanguages: readonly string[] = [];
  private lidScratch = 0;
  private lidScratchBytes = 0;

  async instantiate(mainWasm: ArrayBuffer, mtWasm: ArrayBuffer | null, threads: number): Promise<void> {
    if (
      mtWasm &&
      threads > 1 &&
      scope.crossOriginIsolated &&
      typeof SharedArrayBuffer === 'function'
    ) {
      if (await this.tryThreaded(mtWasm, threads)) return;
    }
    this.instantiateSingle(mainWasm);
  }

  private async tryThreaded(mtWasm: ArrayBuffer, threads: number): Promise<boolean> {
    const helpers: Worker[] = [];
    let moduleUrl: string | null = null;
    let timeout: ReturnType<typeof setTimeout> | null = null;

    try {
      const memory = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
      const ctl = new Int32Array(new SharedArrayBuffer(64));
      this.ctl = ctl;
      const module = new WebAssembly.Module(mtWasm);
      const imports = {
        env: {
          memory,
          now: () => performance.now() / 1000,
          parallel_for: (n: number, task: number, ctx: number) => this.parallelFor(n, task, ctx),
        },
      } as unknown as WebAssembly.Imports;
      const exports = new WebAssembly.Instance(module, imports).exports as unknown as EngineExports;
      const runTask = (exports as unknown as Record<string, unknown>).tinyasr_web_task;
      if (typeof runTask !== 'function') throw new Error('threaded build has no web task entry');
      this.runTask = runTask as WasmFn;

      const STACK = 1 << 20;
      moduleUrl = URL.createObjectURL(new Blob([HELPER_SOURCE], { type: 'text/javascript' }));
      await new Promise<void>((resolve, reject) => {
        let up = 0;
        timeout = setTimeout(() => reject(new Error('helper startup timed out')), 10000);
        for (let index = 1; index < threads; index += 1) {
          const helper = new Worker(moduleUrl as string);
          helpers.push(helper);
          helper.onerror = (event) => {
            event.preventDefault();
            reject(new Error(event.message || 'helper worker error'));
          };
          helper.onmessageerror = () => reject(new Error('helper worker message error'));
          helper.onmessage = () => {
            up += 1;
            if (up === threads - 1) resolve();
          };
          const top = exports.tinyasr_alloc(STACK) + STACK;
          const tls = exports.tinyasr_alloc(exports.__tls_size.value as number);
          helper.postMessage({
            mod: module,
            name: 'tinyasr',
            memory,
            ctl,
            top,
            tls,
            spin: 2000,
          });
        }
      });

      for (const helper of helpers) {
        helper.onerror = null;
        helper.onmessageerror = null;
        helper.onmessage = null;
      }
      this.memory = memory;
      this.exports = exports;
      this.helpers = helpers;
      this.helperCount = helpers.length;
      return true;
    } catch (error) {
      for (const helper of helpers) helper.terminate();
      this.helpers = [];
      this.helperCount = 0;
      this.ctl = null;
      this.runTask = null;
      console.warn('TinyASR: falling back to one thread', error);
      return false;
    } finally {
      if (timeout !== null) clearTimeout(timeout);
      if (moduleUrl) URL.revokeObjectURL(moduleUrl);
    }
  }

  private instantiateSingle(mainWasm: ArrayBuffer): void {
    const module = new WebAssembly.Module(mainWasm);
    const imports = {
      env: { now: () => performance.now() / 1000 },
    } as unknown as WebAssembly.Imports;
    const exports = new WebAssembly.Instance(module, imports).exports as unknown as EngineExports;
    if (!exports.memory) throw new Error('حافظه موتور تشخیص گفتار در دسترس نیست.');
    this.memory = exports.memory;
    this.exports = exports;
    this.helperCount = 0;
    this.ctl = null;
    this.runTask = null;
  }

  private parallelFor(n: number, task: number, ctx: number): void {
    const ctl = this.ctl;
    const runTask = this.runTask;
    if (!ctl || !runTask) throw new Error('parallel_for is not ready');
    ctl[1] = n;
    ctl[4] = task;
    ctl[5] = ctx;
    Atomics.store(ctl, 2, 0);
    Atomics.store(ctl, 3, 0);
    Atomics.add(ctl, 0, 1);
    Atomics.notify(ctl, 0);
    for (;;) {
      const index = Atomics.add(ctl, 2, 1);
      if (index >= n) break;
      runTask(task, ctx, index);
    }
    for (let spin = 0, done = 0; (done = Atomics.load(ctl, 3)) < this.helperCount; spin += 1) {
      if (spin > 2000) Atomics.wait(ctl, 3, done, 1);
    }
  }

  private requireExports(): EngineExports {
    if (!this.exports) throw new Error('موتور تشخیص گفتار آماده نیست.');
    return this.exports;
  }

  private requireMemory(): WebAssembly.Memory {
    if (!this.memory) throw new Error('حافظه موتور تشخیص گفتار آماده نیست.');
    return this.memory;
  }

  private memoryBytes(): Uint8Array {
    return new Uint8Array(this.requireMemory().buffer);
  }

  private readString(pointer: number): string {
    if (!pointer) return '';
    const bytes = this.memoryBytes();
    let end = pointer;
    while (bytes[end]) end += 1;
    return new TextDecoder().decode(bytes.slice(pointer, end));
  }

  private putBytes(bytes: Uint8Array): [number, number] {
    const exports = this.requireExports();
    const pointer = exports.tinyasr_alloc(bytes.length);
    if (!pointer) throw new Error('حافظه کافی برای بارگذاری مدل گفتار وجود ندارد.');
    this.memoryBytes().set(bytes, pointer);
    return [pointer, bytes.length];
  }

  private putString(value: string): [number, number] {
    return this.putBytes(new TextEncoder().encode(`${value}\0`));
  }

  private deallocate(pointer: number, length: number): void {
    this.requireExports().tinyasr_dealloc(pointer, length);
  }

  private withPcm(samples: Float32Array, callback: (pointer: number) => number): number {
    const exports = this.requireExports();
    const byteLength = samples.length * 4;
    const pointer = exports.tinyasr_alloc(byteLength);
    if (!pointer) throw new Error('حافظه کافی برای پردازش صدا وجود ندارد.');
    new Float32Array(this.requireMemory().buffer, pointer, samples.length).set(samples);
    try {
      return callback(pointer);
    } finally {
      exports.tinyasr_dealloc(pointer, byteLength);
    }
  }

  loadModel(modelData: ArrayBuffer, vadData: ArrayBuffer, paraData: ArrayBuffer | null, file: string): void {
    if (this.model && this.modelFile === file) return;
    const exports = this.requireExports();
    if (this.model) {
      this.discardSession();
      exports.tinyasr_free(this.model);
      this.model = 0;
      this.modelFile = '';
    }
    const [modelPtr, modelLen] = this.putBytes(new Uint8Array(modelData));
    const [vadPtr, vadLen] = this.putBytes(new Uint8Array(vadData));
    const errorPtr = exports.tinyasr_alloc(256);
    try {
      const model = exports.tinyasr_load(modelPtr, modelLen, vadPtr, vadLen, errorPtr, 256);
      if (!model) {
        throw new Error(this.readString(errorPtr) || 'بارگذاری مدل تشخیص گفتار ممکن نشد.');
      }
      if (paraData) {
        const [paraPtr, paraLen] = this.putBytes(new Uint8Array(paraData));
        const paraError = exports.tinyasr_alloc(256);
        try {
          exports.tinyasr_set_para(model, paraPtr, paraLen, paraError, 256);
        } finally {
          exports.tinyasr_dealloc(paraError, 256);
          this.deallocate(paraPtr, paraLen);
        }
      }
      if (this.helperCount > 0) {
        exports.tinyasr_set_parallel_for(model, exports.tinyasr_web_parallel_for(), 0, this.helperCount + 1);
      }
      this.model = model;
      this.modelFile = file;
    } finally {
      this.deallocate(modelPtr, modelLen);
      this.deallocate(vadPtr, vadLen);
      exports.tinyasr_dealloc(errorPtr, 256);
    }
  }

  discardSession(): void {
    if (!this.session) return;
    const session = this.session;
    this.session = 0;
    this.requireExports().tinyasr_session_free(session);
  }

  startSession(language: string): void {
    this.discardSession();
    const exports = this.requireExports();
    if (!this.model) throw new Error('مدل تشخیص گفتار بارگذاری نشده است.');
    const [languagesPtr, languagesLen] = this.putString(language);
    const [startPtr, startLen] = this.putString(language.split(',')[0]);
    try {
      const session = exports.tinyasr_session_new(
        this.model,
        languagesPtr,
        startPtr,
        exports.tinyasr_clock(),
        BEAM,
        0,
      );
      if (!session) throw new Error('شروع نشست تشخیص گفتار ممکن نشد.');
      this.session = session;
    } finally {
      this.deallocate(languagesPtr, languagesLen);
      this.deallocate(startPtr, startLen);
    }
  }

  pushAudio(samples: Float32Array): TinyAsrEvent[] {
    if (!this.session) throw new Error('نشست ضبط فعال نیست.');
    if (samples.length === 0) return [];
    const session = this.session;
    const pointer = this.withPcm(samples, (pcm) => this.requireExports().tinyasr_session_push(session, pcm, samples.length));
    return this.parseEvents(pointer);
  }

  finishSession(): TinyAsrEvent[] {
    if (!this.session) return [];
    const session = this.session;
    this.session = 0;
    try {
      const pointer = this.requireExports().tinyasr_session_finish(session);
      return this.parseEvents(pointer);
    } finally {
      this.requireExports().tinyasr_session_free(session);
    }
  }

  transcribeFile(
    audio: Float32Array,
    language: string,
    onWords: (words: TinyAsrWord[]) => void,
    onProgress: (done: number) => void,
  ): string {
    const exports = this.requireExports();
    if (!this.model) throw new Error('مدل تشخیص گفتار بارگذاری نشده است.');
    this.discardSession();

    const totalSeconds = audio.length / TINYASR_SAMPLE_RATE;
    const [languagesPtr, languagesLen] = this.putString(language);
    let file = 0;
    try {
      file = exports.tinyasr_file_new(this.model, languagesPtr, BEAM);
      if (!file) throw new Error('شروع تشخیص فایل ممکن نشد.');

      const drain = (): void => {
        for (;;) {
          const pointer = exports.tinyasr_file_next(file);
          if (!pointer) break;
          onWords(this.parseWords(pointer));
          const done =
            totalSeconds > 0 ? Math.min(1, exports.tinyasr_file_position(file) / totalSeconds) : 1;
          onProgress(done);
        }
      };

      drain();
      for (let offset = 0; offset < audio.length; offset += FILE_CHUNK_SAMPLES) {
        const chunk = audio.subarray(offset, Math.min(offset + FILE_CHUNK_SAMPLES, audio.length));
        this.withPcm(chunk, (pcm) => {
          exports.tinyasr_file_push(file, pcm, chunk.length);
          return 0;
        });
        drain();
      }
      exports.tinyasr_file_finish(file);
      drain();
      return this.readString(exports.tinyasr_file_lang(file));
    } finally {
      if (file) exports.tinyasr_file_free(file);
      this.deallocate(languagesPtr, languagesLen);
    }
  }

  loadLid(modelData: ArrayBuffer, vadData: ArrayBuffer | null): void {
    if (this.lid) return;
    const exports = this.requireExports();
    const [modelPointer, modelLength] = this.putLidBytes(new Uint8Array(modelData));
    let lid = 0;
    try {
      lid = exports.tinylid_load(modelPointer, modelLength);
    } finally {
      this.deallocateLid(modelPointer, modelLength);
    }
    if (!lid) throw new Error('بارگذاری مدل تشخیص زبان ممکن نشد.');

    if (vadData) {
      const [vadPointer, vadLength] = this.putLidBytes(new Uint8Array(vadData));
      try {
        this.lidVad = exports.tinylid_set_vad(lid, vadPointer, vadLength) === 0;
      } finally {
        this.deallocateLid(vadPointer, vadLength);
      }
    }

    const count = exports.tinylid_num_languages(lid);
    const languages: string[] = [];
    for (let index = 0; index < count; index += 1) {
      languages.push(this.readString(exports.tinylid_language(lid, index)));
    }
    this.lid = lid;
    this.lidLanguages = languages;
  }

  detectLanguage(audio: Float32Array, exact = false): { language: string; confidence: number } | null {
    if (!this.lid || audio.length < LID_MIN_SPEECH_SAMPLES) return null;
    return this.withLidPcm(audio, (pointer, length) => {
      if (!this.lidVad) return this.predictAt(pointer, length, exact);
      const speech = this.ensureLidScratch(length);
      const count = Number(this.requireExports().tinylid_speech(this.lid, pointer, length, speech));
      if (count < LID_MIN_SPEECH_SAMPLES) return null;
      return this.predictAt(speech, count, exact);
    });
  }

  private predictAt(
    pointer: number,
    length: number,
    exact: boolean,
  ): { language: string; confidence: number } | null {
    if (!this.lid || length < LID_MIN_SPEECH_SAMPLES) return null;
    const count = this.lidLanguages.length;
    if (count === 0) return null;
    const exports = this.requireExports();
    const probsBytes = count * 4;
    const probs = exports.tinylid_alloc(probsBytes);
    if (!probs) throw new Error('حافظه کافی برای تشخیص زبان وجود ندارد.');
    try {
      const samples = Math.min(length, LID_AUDIO_SAMPLES);
      const status = exports.tinylid_predict(
        this.lid,
        pointer,
        samples,
        TINYASR_SAMPLE_RATE,
        exact ? 1 : 0,
        probs,
      );
      if (status !== 0) return null;
      const values = new Float32Array(this.requireMemory().buffer, probs, count);
      let best = 0;
      for (let index = 1; index < values.length; index += 1) {
        if (values[index] > values[best]) best = index;
      }
      return { language: this.lidLanguages[best] ?? '', confidence: values[best] };
    } finally {
      exports.tinylid_dealloc(probs, probsBytes);
    }
  }

  private ensureLidScratch(samples: number): number {
    const exports = this.requireExports();
    const bytes = samples * 4;
    if (this.lidScratch && this.lidScratchBytes >= bytes) return this.lidScratch;
    if (this.lidScratch) {
      exports.tinylid_dealloc(this.lidScratch, this.lidScratchBytes);
      this.lidScratch = 0;
      this.lidScratchBytes = 0;
    }
    const pointer = exports.tinylid_alloc(bytes);
    if (!pointer) throw new Error('حافظه کافی برای تشخیص زبان وجود ندارد.');
    this.lidScratch = pointer;
    this.lidScratchBytes = bytes;
    return pointer;
  }

  private putLidBytes(bytes: Uint8Array): [number, number] {
    const exports = this.requireExports();
    const pointer = exports.tinylid_alloc(bytes.length);
    if (!pointer) throw new Error('حافظه کافی برای بارگذاری مدل تشخیص زبان وجود ندارد.');
    this.memoryBytes().set(bytes, pointer);
    return [pointer, bytes.length];
  }

  private deallocateLid(pointer: number, length: number): void {
    if (!pointer) return;
    this.requireExports().tinylid_dealloc(pointer, length);
  }

  private withLidPcm<T>(samples: Float32Array, callback: (pointer: number, length: number) => T): T {
    const exports = this.requireExports();
    const byteLength = samples.length * 4;
    const pointer = exports.tinylid_alloc(byteLength);
    if (!pointer) throw new Error('حافظه کافی برای پردازش صدا وجود ندارد.');
    new Float32Array(this.requireMemory().buffer, pointer, samples.length).set(samples);
    try {
      return callback(pointer, samples.length);
    } finally {
      exports.tinylid_dealloc(pointer, byteLength);
    }
  }

  private parseEvents(pointer: number): TinyAsrEvent[] {
    if (!pointer) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(this.readString(pointer));
    } catch {
      throw new Error('پاسخ موتور تشخیص گفتار قابل خواندن نبود.');
    }
    if (!Array.isArray(parsed)) throw new Error('پاسخ موتور تشخیص گفتار نامعتبر بود.');
    return parsed as TinyAsrEvent[];
  }

  private parseWords(pointer: number): TinyAsrWord[] {
    let parsed: unknown;
    try {
      parsed = JSON.parse(this.readString(pointer));
    } catch {
      throw new Error('نتیجه موتور تشخیص گفتار قابل خواندن نبود.');
    }
    if (!Array.isArray(parsed)) throw new Error('نتیجه موتور تشخیص گفتار نامعتبر بود.');
    return parsed as TinyAsrWord[];
  }
}

let engine: TinyAsrEngine | null = null;
let engineInit: Promise<TinyAsrEngine> | null = null;
let modelInit: Promise<void> | null = null;
let modelInitAsset: TinyAsrModelAsset | null = null;
let loadedModel: TinyAsrModelAsset | null = null;
let lidReady = false;
let vadData: ArrayBuffer | null = null;
let paraData: ArrayBuffer | null = null;
let sessionActive = false;
let liveStarted = false;
let liveAuto = false;
let liveSessionLanguage = '';
let liveLidAt = 0;
let liveLastSwitchAt = 0;
let liveLanguageCandidate = '';
let liveLanguageStreak = 0;
const liveRing = new Float32Array(LIVE_RING_SAMPLES);
let liveRingWrite = 0;
let liveRingFilled = 0;

async function ensureEngine(): Promise<TinyAsrEngine> {
  if (engine) return engine;
  if (engineInit) return engineInit;

  engineInit = (async () => {
    post({ type: 'status', message: 'در حال آماده‌سازی موتور تشخیص گفتار...' });
    const threads =
      scope.crossOriginIsolated && typeof SharedArrayBuffer === 'function'
        ? Math.min(4, scope.navigator.hardwareConcurrency || 1)
        : 1;
    const [mainWasm, mtWasmRaw, vadGz, paraGz] = await Promise.all([
      fetchWasm('tinyasr'),
      threads > 1 ? fetchWasm('tinyasr-mt').catch(() => null) : Promise.resolve(null),
      fetchAsset('silero_vad.onnx.gz'),
      fetchAsset('tinypar.tpar.gz').catch(() => null),
    ]);
    const [vad, para] = await Promise.all([
      gunzip(vadGz),
      paraGz ? gunzip(paraGz) : Promise.resolve(null),
    ]);
    const created = new TinyAsrEngine();
    await created.instantiate(mainWasm, threads > 1 ? mtWasmRaw : null, threads);
    vadData = vad;
    paraData = para;
    engine = created;
    return created;
  })();

  try {
    return await engineInit;
  } catch (error) {
    engineInit = null;
    throw error;
  }
}

async function ensureModel(asset: TinyAsrModelAsset = TINYASR_FA_MODEL): Promise<void> {
  if (loadedModel && loadedModel.file === asset.file) return;
  if (modelInit && modelInitAsset?.file === asset.file) return modelInit;

  const init = (async () => {
    const current = await ensureEngine();
    let lastPostAt = 0;
    const gz = await fetchAsset(asset.packed, {
      onNetworkStart: () => post({ type: 'status', message: 'در حال دانلود مدل تشخیص گفتار...' }),
      onProgress: (loaded, total) => {
        const now = performance.now();
        if (now - lastPostAt < 150 && !(total > 0 && loaded >= total)) return;
        lastPostAt = now;
        post({ type: 'model-progress', loaded, total });
      },
    });
    post({ type: 'status', message: 'در حال بارگذاری مدل تشخیص گفتار...' });
    const modelData = await gunzip(gz);
    if (!vadData) throw new Error('داده‌های تشخیص سکوت در دسترس نیست.');
    current.loadModel(modelData, vadData, paraData, asset.file);
    loadedModel = asset;
  })();

  modelInit = init;
  modelInitAsset = asset;
  try {
    await init;
  } catch (error) {
    if (modelInit === init) {
      modelInit = null;
      modelInitAsset = null;
    }
    throw error;
  }
}

async function ensureLid(): Promise<void> {
  if (lidReady) return;
  const current = await ensureEngine();
  if (!vadData) {
    vadData = await gunzip(await fetchAsset('silero_vad.onnx.gz'));
  }
  const lidData = await gunzip(
    await fetchAsset(TINYASR_LID_PACKED_FILE, {
      onNetworkStart: () => post({ type: 'status', message: 'در حال دانلود مدل تشخیص زبان گفتار...' }),
    }),
  );
  post({ type: 'status', message: 'در حال آماده‌سازی تشخیص زبان گفتار...' });
  current.loadLid(lidData, vadData);
  lidReady = true;
}

function languageBase(language: string): string {
  return (language.split(/[-_]/)[0] ?? '').toLowerCase();
}

/** The identifier's verdict when it names a language we can recognize (Persian or English). */
function autoLanguageCode(base: string): string {
  return (TINYASR_AUTO_LANGUAGES as readonly string[]).includes(base) ? base : '';
}

function autoLanguage(detected: { language: string; confidence: number } | null): string {
  if (!detected || detected.confidence < LID_MIN_CONFIDENCE) return '';
  return autoLanguageCode(languageBase(detected.language));
}

async function transcribeAudio(audio: Float32Array, language: string): Promise<void> {
  const current = engine;
  if (!current) throw new Error('موتور تشخیص گفتار آماده نیست.');
  post({ type: 'status', message: 'در حال تشخیص گفتار...' });
  const totalSeconds = audio.length / TINYASR_SAMPLE_RATE;
  const startedAt = performance.now();
  const words: TinyAsrWord[] = [];
  const lang = current.transcribeFile(
    audio,
    language,
    (committed) => {
      words.push(...committed);
    },
    (done) => post({ type: 'progress', done }),
  );
  const elapsedSeconds = (performance.now() - startedAt) / 1000;
  post({
    type: 'file-done',
    text: wordsToText(words),
    rtf: totalSeconds > 0 ? elapsedSeconds / totalSeconds : 0,
    lang: lang || language,
    words,
  });
}

function pushLiveAudio(samples: Float32Array): void {
  const capacity = liveRing.length;
  let offset = 0;
  while (offset < samples.length) {
    const room = Math.min(capacity - liveRingWrite, samples.length - offset);
    liveRing.set(samples.subarray(offset, offset + room), liveRingWrite);
    liveRingWrite = (liveRingWrite + room) % capacity;
    offset += room;
  }
  liveRingFilled = Math.min(capacity, liveRingFilled + samples.length);
}

/** The buffered audio in order, oldest first. */
function liveRingAudio(): Float32Array {
  const capacity = liveRing.length;
  if (liveRingFilled < capacity) return liveRing.subarray(0, liveRingFilled);
  if (liveRingWrite === 0) return liveRing;
  const ordered = new Float32Array(capacity);
  ordered.set(liveRing.subarray(liveRingWrite), 0);
  ordered.set(liveRing.subarray(0, liveRingWrite), capacity - liveRingWrite);
  return ordered;
}

function resetLiveDetection(): void {
  sessionActive = false;
  liveSessionLanguage = '';
  liveLidAt = 0;
  liveLastSwitchAt = 0;
  liveLanguageCandidate = '';
  liveLanguageStreak = 0;
  liveRingWrite = 0;
  liveRingFilled = 0;
}

/** Starts the session once the opening audio's language is settled, then replays that audio into it. */
function startLiveAutoSession(): void {
  const current = engine;
  if (!current || !liveAuto || sessionActive) return;
  const buffered = liveRingAudio();
  if (buffered.length === 0) return;
  const detected = current.detectLanguage(buffered);
  const ready =
    buffered.length >= LIVE_DECIDE_SAMPLES ||
    (detected !== null && detected.confidence >= LID_MIN_CONFIDENCE);
  if (!ready) return;
  const known = detected ? autoLanguageCode(languageBase(detected.language)) : '';
  const language = known || TINYASR_LANGUAGE;
  current.startSession(language);
  sessionActive = true;
  liveSessionLanguage = language;
  liveLastSwitchAt = performance.now();
  post({ type: 'language', lang: language, confidence: detected?.confidence ?? 0 });
  const events = current.pushAudio(buffered);
  if (events.length > 0) post({ type: 'events', events });
}

/** Re-reads the language of the recent audio and restarts the session when it clearly changed. */
function checkLiveLanguage(): void {
  const current = engine;
  if (!current || !liveAuto || !lidReady || !sessionActive) return;
  const now = performance.now();
  if (now - liveLidAt < LID_CHECK_INTERVAL_MS) return;
  liveLidAt = now;
  const buffered = liveRingAudio();
  if (buffered.length < LID_MIN_SPEECH_SAMPLES) return;
  const detected = current.detectLanguage(buffered);
  const language = autoLanguage(detected);
  if (!language || language === liveSessionLanguage) {
    liveLanguageCandidate = '';
    liveLanguageStreak = 0;
    return;
  }
  if (now - liveLastSwitchAt < LIVE_SWITCH_MIN_INTERVAL_MS) return;
  liveLanguageStreak = liveLanguageCandidate === language ? liveLanguageStreak + 1 : 1;
  liveLanguageCandidate = language;
  const confidence = detected?.confidence ?? 0;
  if (liveLanguageStreak < LID_SWITCH_STREAK || confidence < LID_SWITCH_CONFIDENCE) return;
  current.discardSession();
  current.startSession(language);
  sessionActive = true;
  liveSessionLanguage = language;
  liveLanguageCandidate = '';
  liveLanguageStreak = 0;
  liveLastSwitchAt = now;
  post({ type: 'language', lang: language, confidence });
}

/** The last word on the language before the recording ends, so the saved transcript is labelled right. */
function reportLiveLanguage(): void {
  const current = engine;
  if (!current || !liveAuto || !lidReady) return;
  const buffered = liveRingAudio();
  if (buffered.length < LID_MIN_SPEECH_SAMPLES) return;
  const detected = current.detectLanguage(buffered);
  const language = autoLanguage(detected);
  if (!language || language === liveSessionLanguage) return;
  if ((detected?.confidence ?? 0) < LID_SWITCH_CONFIDENCE) return;
  liveSessionLanguage = language;
  post({ type: 'language', lang: language, confidence: detected?.confidence ?? 0 });
}

async function handleRequest(request: TinyAsrWorkerRequest): Promise<void> {
  switch (request.type) {
    case 'file': {
      if (request.audio.length === 0) throw new Error('فایل صوتی خالی است.');
      const current = await ensureEngine();
      if (request.auto) {
        await ensureModel(TINYASR_EN_FA_MODEL);
        await ensureLid();
        post({ type: 'status', message: 'در حال تشخیص زبان گفتار...' });
        const head = request.audio.subarray(0, Math.min(request.audio.length, FILE_LID_SAMPLES));
        const detected = current.detectLanguage(head, true);
        const language = detected ? autoLanguageCode(languageBase(detected.language)) : '';
        if (!language) {
          post({
            type: 'file-done',
            text: '',
            rtf: 0,
            lang: detected?.language ?? '',
            words: [],
          });
          return;
        }
        post({ type: 'language', lang: language, confidence: detected?.confidence ?? 0 });
        await transcribeAudio(request.audio, language);
        return;
      }
      await ensureModel(TINYASR_FA_MODEL);
      await transcribeAudio(request.audio, TINYASR_LANGUAGE);
      return;
    }
    case 'live-start': {
      const current = await ensureEngine();
      const auto = request.auto === true;
      await ensureModel(auto ? TINYASR_EN_FA_MODEL : TINYASR_FA_MODEL);
      liveStarted = true;
      liveAuto = auto;
      current.discardSession();
      resetLiveDetection();
      if (auto) {
        await ensureLid();
      } else {
        current.startSession(TINYASR_LANGUAGE);
        sessionActive = true;
      }
      post({ type: 'live-ready' });
      return;
    }
    case 'live-audio': {
      if (!engine || !liveStarted) throw new Error('نشست ضبط فعال نیست.');
      const current = engine;
      if (!sessionActive) {
        pushLiveAudio(request.audio);
        startLiveAutoSession();
        return;
      }
      const events = current.pushAudio(request.audio);
      if (events.length > 0) post({ type: 'events', events });
      if (liveAuto) {
        pushLiveAudio(request.audio);
        checkLiveLanguage();
      }
      return;
    }
    case 'live-stop': {
      liveStarted = false;
      if (engine && sessionActive) {
        sessionActive = false;
        const events = engine.finishSession();
        if (events.length > 0) post({ type: 'events', events });
      }
      reportLiveLanguage();
      resetLiveDetection();
      post({ type: 'live-stopped' });
      return;
    }
  }
}

let queue: Promise<void> = Promise.resolve();

scope.onmessage = (event: MessageEvent<TinyAsrWorkerRequest>) => {
  const request = event.data;
  queue = queue.then(
    () => handleRequest(request),
    () => handleRequest(request),
  ).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    post({ type: 'error', message });
  });
};
