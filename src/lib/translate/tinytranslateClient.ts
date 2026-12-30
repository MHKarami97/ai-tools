import {
  packsForPair,
  TINYTRANSLATE_ASSET_BASE,
  TINYTRANSLATE_CACHE_NAME,
  TINYTRANSLATE_CORE_FILE,
  TINYTRANSLATE_HELPER_SOURCE,
  TINYTRANSLATE_LANGUAGES,
  TINYTRANSLATE_REMOTE_BASE,
  type TinyTranslateWorkerRequest,
  type TinyTranslateWorkerResponse,
} from './tinytranslateProtocol';

export interface TinyTranslateProgress {
  readonly kind: 'status' | 'download';
  readonly message?: string;
  readonly file?: string;
  readonly label?: string;
  readonly loaded?: number;
  readonly total?: number;
}

export interface TinyTranslateResult {
  readonly text: string;
  readonly ms: number;
  readonly loadMs: number;
  readonly firstMs: number;
  readonly steps: number;
}

export interface TinyTranslateRequest {
  readonly text: string;
  readonly source: string;
  readonly target: string;
  readonly ctrl?: number;
  readonly onPartial?: (text: string) => void;
  readonly onProgress?: (progress: TinyTranslateProgress) => void;
}

interface ActiveTranslation {
  readonly id: number;
  readonly resolve: (result: TinyTranslateResult) => void;
  readonly reject: (error: Error) => void;
  readonly onPartial?: (text: string) => void;
}

interface PendingLoad {
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
}

function languageLabel(code: string): string {
  return TINYTRANSLATE_LANGUAGES.find((language) => language.code === code)?.label ?? code;
}

async function fetchWasm(fileName: string): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(`${TINYTRANSLATE_ASSET_BASE}${fileName}`);
    if (!response.ok) return null;
    const buffer = await response.arrayBuffer();
    if (!WebAssembly.validate(buffer)) return null;
    return buffer;
  } catch {
    return null;
  }
}

async function pickWasm(baseName: string): Promise<ArrayBuffer | null> {
  return (
    (await fetchWasm(`${baseName}-relaxed.wasm`)) ??
    (await fetchWasm(`${baseName}.wasm`)) ??
    (await fetchWasm(`${baseName}-scalar.wasm`))
  );
}

async function gunzip(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return buffer;
  return new Response(
    new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip')),
  ).arrayBuffer();
}

async function fetchModelFile(
  file: string,
  label: string,
  onProgress?: (progress: TinyTranslateProgress) => void,
): Promise<ArrayBuffer> {
  const url = `${TINYTRANSLATE_REMOTE_BASE}${file}`;
  let cache: Cache | null = null;
  try {
    if (typeof caches !== 'undefined') cache = await caches.open(TINYTRANSLATE_CACHE_NAME);
  } catch {
    cache = null;
  }

  let raw: ArrayBuffer | null = null;
  const cached = cache ? await cache.match(url) : undefined;
  if (cached) {
    raw = await cached.arrayBuffer();
  } else {
    onProgress?.({ kind: 'download', file, label, loaded: 0, total: 0 });
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`دریافت «${label}» ناموفق بود (HTTP ${response.status}).`);
    }
    const total = Number(response.headers.get('content-length')) || 0;
    if (!response.body) {
      raw = await response.arrayBuffer();
      onProgress?.({ kind: 'download', file, label, loaded: raw.byteLength, total: total || raw.byteLength });
      if (cache) {
        await cache.put(
          url,
          new Response(raw.slice(0), { headers: { 'content-type': 'application/octet-stream' } }),
        );
      }
    } else {
      const reader = response.body.getReader();
      const chunks: BlobPart[] = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value as unknown as BlobPart);
          loaded += value.byteLength;
          onProgress?.({ kind: 'download', file, label, loaded, total: total || loaded });
        }
      }
      const blob = new Blob(chunks, { type: 'application/octet-stream' });
      raw = await blob.arrayBuffer();
      if (cache) {
        await cache.put(
          url,
          new Response(blob, { headers: { 'content-type': 'application/octet-stream' } }),
        );
      }
    }
  }
  return gunzip(raw);
}

export class TinyTranslateClient {
  onError: ((message: string) => void) | null = null;

  private worker: Worker | null = null;
  private initPromise: Promise<void> | null = null;
  private initResolve: (() => void) | null = null;
  private initReject: ((error: Error) => void) | null = null;
  private ready = false;
  private loaded = new Set<string>();
  private pendingLoad: PendingLoad | null = null;
  private active: ActiveTranslation | null = null;
  private nextId = 0;

  async translate(request: TinyTranslateRequest): Promise<TinyTranslateResult> {
    if (!request.text.trim()) {
      throw new Error('متنی برای ترجمه وارد نشده است.');
    }
    if (request.source === request.target) {
      return { text: request.text, ms: 0, loadMs: 0, firstMs: 0, steps: 0 };
    }
    if (this.active) {
      throw new Error('ترجمه قبلی هنوز تمام نشده است.');
    }

    await this.ensureWorker(request.onProgress);
    await this.ensureModels(request.source, request.target, request.onProgress);

    const worker = this.worker;
    if (!worker) throw new Error('موتور ترجمه در دسترس نیست.');
    request.onProgress?.({ kind: 'status', message: 'در حال ترجمه...' });

    const id = ++this.nextId;
    return new Promise<TinyTranslateResult>((resolve, reject) => {
      this.active = { id, resolve, reject, onPartial: request.onPartial };
      const message: TinyTranslateWorkerRequest = {
        type: 'translate',
        id,
        src: request.source,
        tgt: request.target,
        text: request.text,
        ctrl: request.ctrl ?? 0,
      };
      worker.postMessage(message);
    });
  }

  terminate(): void {
    this.cancelActive('ترجمه لغو شد.');
    this.failInit(new Error('ترجمه لغو شد.'));
    this.failLoad(new Error('ترجمه لغو شد.'));
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.loaded.clear();
    this.initPromise = null;
  }

  private ensureWorker(onProgress?: (progress: TinyTranslateProgress) => void): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      onProgress?.({ kind: 'status', message: 'در حال آماده‌سازی موتور ترجمه...' });
      const threads =
        self.crossOriginIsolated && typeof SharedArrayBuffer === 'function'
          ? Math.min(6, navigator.hardwareConcurrency || 1)
          : 1;
      const [wasm, mt] = await Promise.all([
        pickWasm('tinytranslate'),
        threads > 1 ? pickWasm('tinytranslate-mt') : Promise.resolve(null),
      ]);
      if (!wasm) {
        throw new Error('فایل‌های موتور TinyTranslate در دسترس نیستند.');
      }
      const worker = new Worker(new URL('../../workers/tinytranslate.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker = worker;
      worker.onmessage = (event: MessageEvent<TinyTranslateWorkerResponse>) => {
        this.handleMessage(event.data);
      };
      worker.onerror = (event) => {
        const error = new Error(event.message || 'خطا در موتور ترجمه رخ داد.');
        this.failInit(error);
        this.failLoad(error);
        this.failActive(error);
        this.onError?.(error.message);
      };
      await new Promise<void>((resolve, reject) => {
        this.initResolve = resolve;
        this.initReject = reject;
        const message: TinyTranslateWorkerRequest = {
          type: 'init',
          wasm,
          mt,
          threads,
          helper: TINYTRANSLATE_HELPER_SOURCE,
        };
        worker.postMessage(message, mt ? [wasm, mt] : [wasm]);
      });
    })().catch((error) => {
      this.initPromise = null;
      throw error;
    });
    return this.initPromise;
  }

  private async ensureModels(
    source: string,
    target: string,
    onProgress?: (progress: TinyTranslateProgress) => void,
  ): Promise<void> {
    if (!this.loaded.has('core')) {
      const buffer = await fetchModelFile(TINYTRANSLATE_CORE_FILE, 'هستهٔ مدل', onProgress);
      await this.sendCore(buffer);
    }
    for (const pack of packsForPair(source, target)) {
      const key = `${pack.kind}:${pack.lang}`;
      if (this.loaded.has(key)) continue;
      const label = `${languageLabel(pack.lang)} (${pack.kind === 'lang' ? 'واژگان' : pack.kind === 'in' ? 'ورودی' : 'خروجی'})`;
      const buffer = await fetchModelFile(pack.file, label, onProgress);
      await this.sendPack(pack.kind, pack.lang, buffer);
    }
  }

  private sendCore(buffer: ArrayBuffer): Promise<void> {
    const worker = this.worker;
    if (!worker) return Promise.reject(new Error('موتور ترجمه در دسترس نیست.'));
    return new Promise<void>((resolve, reject) => {
      this.pendingLoad = {
        resolve: () => {
          this.loaded.add('core');
          resolve();
        },
        reject,
      };
      const message: TinyTranslateWorkerRequest = { type: 'core', buf: buffer };
      worker.postMessage(message, [buffer]);
    });
  }

  private sendPack(kind: 'lang' | 'in' | 'out', lang: string, buffer: ArrayBuffer): Promise<void> {
    const worker = this.worker;
    if (!worker) return Promise.reject(new Error('موتور ترجمه در دسترس نیست.'));
    return new Promise<void>((resolve, reject) => {
      this.pendingLoad = {
        resolve: () => {
          this.loaded.add(`${kind}:${lang}`);
          resolve();
        },
        reject,
      };
      const message: TinyTranslateWorkerRequest = { type: 'pack', kind, lang, buf: buffer };
      worker.postMessage(message, [buffer]);
    });
  }

  private handleMessage(message: TinyTranslateWorkerResponse): void {
    switch (message.type) {
      case 'ready':
        this.ready = true;
        this.initResolve?.();
        this.initResolve = null;
        this.initReject = null;
        break;
      case 'core-loaded':
        this.pendingLoad?.resolve();
        this.pendingLoad = null;
        break;
      case 'pack-loaded':
        this.pendingLoad?.resolve();
        this.pendingLoad = null;
        break;
      case 'partial': {
        const active = this.active;
        if (active && active.id === message.id) active.onPartial?.(message.text);
        break;
      }
      case 'done': {
        const active = this.active;
        if (!active || active.id !== message.id) return;
        this.active = null;
        active.resolve({
          text: message.text,
          ms: message.ms,
          loadMs: message.loadMs,
          firstMs: message.firstMs,
          steps: message.steps,
        });
        break;
      }
      case 'error': {
        const error = new Error(message.message);
        if (message.id !== undefined) {
          const active = this.active;
          if (active && active.id === message.id) {
            this.active = null;
            active.reject(error);
          }
        } else if (!this.ready) {
          this.failInit(error);
        } else {
          this.failLoad(error);
        }
        break;
      }
    }
  }

  private failInit(error: Error): void {
    const reject = this.initReject;
    this.initReject = null;
    this.initResolve = null;
    this.initPromise = null;
    this.ready = false;
    reject?.(error);
  }

  private failLoad(error: Error): void {
    const pending = this.pendingLoad;
    this.pendingLoad = null;
    pending?.reject(error);
  }

  private failActive(error: Error): void {
    this.cancelActive(error.message);
  }

  private cancelActive(message: string): void {
    const active = this.active;
    this.active = null;
    active?.reject(new Error(message));
  }
}
