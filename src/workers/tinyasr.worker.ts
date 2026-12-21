import {
  TINYASR_CACHE_NAME,
  TINYASR_LANGUAGE,
  TINYASR_MODEL_FILE,
  TINYASR_MODEL_PACKED_FILE,
  TINYASR_MODEL_PARTS,
  TINYASR_SAMPLE_RATE,
  wordsToText,
  type TinyAsrEvent,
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
  if (file === TINYASR_MODEL_PACKED_FILE) return TINYASR_MODEL_PARTS;
  return [{ file, bytes: 0 }];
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
    let response: Response;
    try {
      response = await fetch(assetUrl(part.file));
    } catch {
      throw new Error(`دریافت فایل ${part.file} ناموفق بود. اتصال اینترنت را بررسی کنید.`);
    }
    if (!response.ok) {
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
      options.onProgress?.(previousPartsLoaded + partLoaded, total || observedTotal);
    };

    options.onProgress?.(previousPartsLoaded, total || observedTotal);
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
    previousPartsLoaded += partLoaded;
  }

  const buffer = concatChunks(collected, observedTotal);
  if (cache) {
    try {
      const headers: HeadersInit = { 'Content-Type': 'application/octet-stream' };
      await cache.put(cacheKey, new Response(buffer.slice(0), { headers }));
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
let modelReady = false;
let modelInit: Promise<void> | null = null;
let vadData: ArrayBuffer | null = null;
let paraData: ArrayBuffer | null = null;
let sessionActive = false;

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

async function ensureModel(): Promise<void> {
  if (modelReady) return;
  if (modelInit) return modelInit;

  modelInit = (async () => {
    const current = await ensureEngine();
    let lastPostAt = 0;
    const gz = await fetchAsset(`${TINYASR_MODEL_FILE}.gz`, {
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
    current.loadModel(modelData, vadData, paraData, TINYASR_MODEL_FILE);
    vadData = null;
    paraData = null;
    modelReady = true;
  })();

  try {
    await modelInit;
  } catch (error) {
    modelInit = null;
    throw error;
  }
}

async function handleRequest(request: TinyAsrWorkerRequest): Promise<void> {
  switch (request.type) {
    case 'file': {
      if (request.audio.length === 0) throw new Error('فایل صوتی خالی است.');
      const current = await ensureEngine();
      await ensureModel();
      post({ type: 'status', message: 'در حال تشخیص گفتار...' });

      const totalSeconds = request.audio.length / TINYASR_SAMPLE_RATE;
      const startedAt = performance.now();
      const words: TinyAsrWord[] = [];
      const lang = current.transcribeFile(
        request.audio,
        TINYASR_LANGUAGE,
        (committed) => {
          words.push(...committed);
        },
        (done) => post({ type: 'progress', done }),
      );
      const elapsedSeconds = (performance.now() - startedAt) / 1000;
      const rtf = totalSeconds > 0 ? elapsedSeconds / totalSeconds : 0;
      post({
        type: 'file-done',
        text: wordsToText(words),
        rtf,
        lang: lang || TINYASR_LANGUAGE,
        words,
      });
      return;
    }
    case 'live-start': {
      const current = await ensureEngine();
      await ensureModel();
      current.discardSession();
      current.startSession(TINYASR_LANGUAGE);
      sessionActive = true;
      post({ type: 'live-ready' });
      return;
    }
    case 'live-audio': {
      if (!engine || !sessionActive) throw new Error('نشست ضبط فعال نیست.');
      const events = engine.pushAudio(request.audio);
      if (events.length > 0) post({ type: 'events', events });
      return;
    }
    case 'live-stop': {
      if (engine && sessionActive) {
        sessionActive = false;
        const events = engine.finishSession();
        if (events.length > 0) post({ type: 'events', events });
      }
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
