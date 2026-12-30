import type { TinyTranslateWorkerRequest, TinyTranslateWorkerResponse } from '@/lib/translate/tinytranslateProtocol';

interface WasmExports {
  memory?: WebAssembly.Memory;
  [key: string]: any;
}

const SPIN = 2000;

let MEM: WebAssembly.Memory | null = null;
let H = 0;
let ctl: Int32Array | null = null;
let runTask: ((task: number, ctx: number, i: number) => void) | null = null;
let wasmExports: WasmExports | null = null;

function memoryBytes(): Uint8Array {
  if (!MEM) throw new Error('WASM memory is not initialized');
  return new Uint8Array(MEM.buffer);
}

function readCString(pointer: number): string {
  if (!pointer) return '';
  const bytes = memoryBytes();
  let end = pointer;
  while (bytes[end]) end++;
  return new TextDecoder().decode(bytes.slice(pointer, end));
}

function parallelFor(n: number, task: number, ctx: number): void {
  if (!ctl || !runTask) throw new Error('Threaded runtime is not initialized');
  ctl[1] = n;
  ctl[4] = task;
  ctl[5] = ctx;
  Atomics.store(ctl, 2, 0);
  Atomics.store(ctl, 3, 0);
  Atomics.add(ctl, 0, 1);
  Atomics.notify(ctl, 0);
  for (;;) {
    const i = Atomics.add(ctl, 2, 1);
    if (i >= n) break;
    runTask(task, ctx, i);
  }
  for (let k = 0, done = 0; (done = Atomics.load(ctl, 3)) < H; k++) {
    if (k > SPIN) Atomics.wait(ctl, 3, done, 1);
  }
}

async function instantiate(
  wasmBuffer: ArrayBuffer,
  mtBuffer: ArrayBuffer | null,
  threads: number,
  helper: string,
): Promise<WasmExports> {
  if (mtBuffer && threads > 1 && self.crossOriginIsolated && typeof SharedArrayBuffer === 'function') {
    const helpers: Worker[] = [];
    let source: string | null = null;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      MEM = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
      ctl = new Int32Array(new SharedArrayBuffer(64));
      const mod = new WebAssembly.Module(mtBuffer);
      const exports = new WebAssembly.Instance(mod, {
        env: { memory: MEM, parallel_for: parallelFor },
      }).exports as unknown as WasmExports;
      const task = exports.tinytranslate_web_task;
      if (typeof task !== 'function') throw new Error('not a threaded build');
      runTask = task as (task: number, ctx: number, i: number) => void;
      const STACK = 1 << 20;
      const alloc = exports.tinytranslate_alloc as (bytes: number) => number;
      source = URL.createObjectURL(new Blob([helper], { type: 'text/javascript' }));
      await new Promise<void>((resolve, reject) => {
        let up = 0;
        timeout = setTimeout(() => reject(new Error('helper startup timed out')), 10000);
        const tlsSize = exports.__tls_size as WebAssembly.Global;
        for (let k = 1; k < threads; k++) {
          const worker = new Worker(source as string);
          helpers.push(worker);
          worker.onerror = (event) => {
            event.preventDefault();
            reject(event);
          };
          worker.onmessage = () => {
            if (++up === threads - 1) resolve();
          };
          worker.postMessage({
            mod,
            name: 'tinytranslate',
            memory: MEM,
            ctl,
            top: alloc(STACK) + STACK,
            tls: alloc(Number(tlsSize.value)),
            spin: SPIN,
          });
        }
      });
      H = helpers.length;
      for (const worker of helpers) {
        worker.onerror = null;
        worker.onmessage = null;
      }
      return exports;
    } catch (error) {
      for (const worker of helpers) worker.terminate();
      runTask = null;
      console.warn('tinytranslate: using one thread', error);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      if (source) URL.revokeObjectURL(source);
    }
  }
  const exports = new WebAssembly.Instance(new WebAssembly.Module(wasmBuffer), {}).exports as unknown as WasmExports;
  MEM = exports.memory as WebAssembly.Memory;
  H = 0;
  return exports;
}

function runtime(): WasmExports {
  if (!wasmExports) throw new Error('tinytranslate runtime is not loaded');
  return wasmExports;
}

let corePtr = 0;
let trPtr = 0;
let activePair = '';
const langBufs: Record<string, Uint8Array> = {};
const inBufs: Record<string, Uint8Array> = {};
const outBufs: Record<string, Uint8Array> = {};

function put(bytes: Uint8Array): [number, number] {
  const x = runtime();
  const pointer = x.tinytranslate_alloc(bytes.length) as number;
  if (!pointer) throw new Error(`WASM allocation failed (${bytes.length} bytes)`);
  memoryBytes().set(bytes, pointer);
  return [pointer, bytes.length];
}

function free([pointer, length]: [number, number]): void {
  runtime().tinytranslate_dealloc(pointer, length);
}

function ensureCore(buffer: ArrayBuffer): number {
  if (corePtr) return 0;
  const x = runtime();
  const started = performance.now();
  const input = put(new Uint8Array(buffer));
  const errorPtr = x.tinytranslate_alloc(256) as number;
  memoryBytes()[errorPtr] = 0;
  const core = x.tinytranslate_core_load(input[0], input[1], errorPtr, 256) as number;
  free(input);
  const error = core ? '' : readCString(errorPtr);
  x.tinytranslate_dealloc(errorPtr, 256);
  if (!core) throw new Error(error || 'could not load core');
  corePtr = core;
  return performance.now() - started;
}

function ensurePair(src: string, tgt: string): number {
  const key = `${src}->${tgt}`;
  if (activePair === key && trPtr) return 0;
  if (!corePtr) throw new Error('core not loaded');
  const x = runtime();
  const sourceLang = langBufs[src];
  const sourceIn = inBufs[src];
  const targetLang = langBufs[tgt];
  const targetOut = outBufs[tgt];
  if (!sourceLang || !sourceIn || !targetLang || !targetOut) {
    throw new Error(`language packs missing for ${key}`);
  }
  const started = performance.now();
  if (trPtr) {
    x.tinytranslate_free(trPtr);
    trPtr = 0;
    activePair = '';
  }
  const a = put(sourceLang);
  const b = put(sourceIn);
  const c = put(targetLang);
  const d = put(targetOut);
  const errorPtr = x.tinytranslate_alloc(256) as number;
  memoryBytes()[errorPtr] = 0;
  const translator = x.tinytranslate_load(
    corePtr,
    a[0],
    a[1],
    b[0],
    b[1],
    c[0],
    c[1],
    d[0],
    d[1],
    errorPtr,
    256,
  ) as number;
  free(a);
  free(b);
  free(c);
  free(d);
  const error = translator ? '' : readCString(errorPtr);
  x.tinytranslate_dealloc(errorPtr, 256);
  if (!translator) throw new Error(error || `could not load ${key}`);
  if (H) {
    x.tinytranslate_set_parallel_for(translator, x.tinytranslate_web_parallel_for(), 0, H + 1);
  }
  trPtr = translator;
  activePair = key;
  return performance.now() - started;
}

async function handleInit(message: Extract<TinyTranslateWorkerRequest, { type: 'init' }>): Promise<void> {
  wasmExports = await instantiate(message.wasm, message.mt, message.threads, message.helper);
  postMessage({ type: 'ready', threads: H + 1 } satisfies TinyTranslateWorkerResponse);
}

function handleTranslate(message: Extract<TinyTranslateWorkerRequest, { type: 'translate' }>): void {
  const x = runtime();
  const loadMs = ensurePair(message.src, message.tgt);
  const utf8 = new TextEncoder().encode(message.text);
  const input = put(utf8);
  const started = performance.now();
  try {
    const stream = x.tinytranslate_stream_new(trPtr, input[0], input[1], 1, 4, message.ctrl || 0) as number;
    if (!stream) throw new Error('could not start translation stream');
    let last = '';
    let steps = 0;
    let firstMs = 0;
    let lastEmit = 0;
    try {
      for (;;) {
        const pointer = x.tinytranslate_stream_next(stream) as number;
        if (!pointer) break;
        const text = readCString(pointer);
        const now = performance.now();
        steps++;
        if (!firstMs) firstMs = now - started;
        if (text !== last) {
          last = text;
          if (steps === 1 || now - lastEmit >= 20) {
            lastEmit = now;
            postMessage({
              type: 'partial',
              id: message.id,
              text: last,
              steps,
              ms: now - started,
            } satisfies TinyTranslateWorkerResponse);
          }
        }
      }
    } finally {
      x.tinytranslate_stream_free(stream);
    }
    postMessage({
      type: 'done',
      id: message.id,
      text: last,
      ms: performance.now() - started,
      loadMs,
      firstMs,
      steps,
    } satisfies TinyTranslateWorkerResponse);
  } finally {
    free(input);
  }
}

async function handleMessage(message: TinyTranslateWorkerRequest): Promise<void> {
  try {
    switch (message.type) {
      case 'init':
        await handleInit(message);
        break;
      case 'core': {
        ensureCore(message.buf);
        postMessage({ type: 'core-loaded' } satisfies TinyTranslateWorkerResponse);
        break;
      }
      case 'pack': {
        const bytes = new Uint8Array(message.buf);
        if (message.kind === 'lang') langBufs[message.lang] = bytes;
        else if (message.kind === 'in') inBufs[message.lang] = bytes;
        else outBufs[message.lang] = bytes;
        postMessage({
          type: 'pack-loaded',
          kind: message.kind,
          lang: message.lang,
        } satisfies TinyTranslateWorkerResponse);
        break;
      }
      case 'translate':
        handleTranslate(message);
        break;
    }
  } catch (error) {
    const id = 'id' in message ? message.id : undefined;
    postMessage({
      type: 'error',
      id,
      message: error instanceof Error ? error.message : String(error),
    } satisfies TinyTranslateWorkerResponse);
  }
}

self.onmessage = (event: MessageEvent<TinyTranslateWorkerRequest>) => {
  void handleMessage(event.data);
};
