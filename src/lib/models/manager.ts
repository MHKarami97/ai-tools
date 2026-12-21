import { computed, ref } from 'vue'
import { MODEL_DEFINITIONS, getModelDefinition } from './definitions'
import { deleteModelFiles, getModelFile, listModelFiles, putModelFile, type StoredModelFile } from './storage'
import type { LoadedModel, ModelDefinition, ModelFile, ModelProgress, ModelSnapshot, ModelState } from './types'

class PauseSignal extends Error {
  constructor() {
    super('paused')
    this.name = 'PauseSignal'
  }
}

interface RuntimeEntry {
  state: ModelState
  progress: ModelProgress | null
  downloadedBytes: number
  error: string | null
}

interface ActiveDownload {
  controller: AbortController
  promise: Promise<void>
  pauseRequested: boolean
}

interface ActiveLoad {
  promise: Promise<LoadedModel>
}

export function resolveModelFileUrl(definition: ModelDefinition, file: ModelFile): string {
  if (file.url) return file.url
  if (file.path.startsWith('/')) {
    return new URL(`${import.meta.env.BASE_URL}${file.path.slice(1)}`, self.location.href).href
  }
  if (!definition.repo) throw new Error(`برای مدل «${definition.id}» مخزن تعیین نشده است.`)
  return `https://huggingface.co/${definition.repo}/resolve/main/${file.path}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class ModelManager {
  readonly version = ref(0)
  private readonly runtime = new Map<string, RuntimeEntry>()
  private readonly downloads = new Map<string, ActiveDownload>()
  private readonly loads = new Map<string, ActiveLoad>()
  private readonly loaded = new Map<string, LoadedModel>()
  private readonly readyWaiters = new Map<string, Array<() => void>>()
  private initialized = false

  readonly snapshots = computed<readonly ModelSnapshot[]>(() => {
    void this.version.value
    return MODEL_DEFINITIONS.map((definition) => this.snapshotOf(definition))
  })

  async init(): Promise<void> {
    if (this.initialized) return
    this.initialized = true
    await Promise.all(
      MODEL_DEFINITIONS.map(async (definition) => {
        const files = await listModelFiles(definition.id)
        const downloadedBytes = files.reduce((sum, file) => sum + file.size, 0)
        const complete = await this.hasAllRequiredFiles(definition)
        this.runtime.set(definition.id, {
          state: complete ? 'downloaded' : files.length > 0 ? 'paused' : 'not-downloaded',
          progress: null,
          downloadedBytes,
          error: null,
        })
        this.bump()
      }),
    )
  }

  snapshot(modelId: string): ModelSnapshot {
    return this.snapshotOf(getModelDefinition(modelId))
  }

  /** Reactive snapshot for a single model (recomputes on version changes). */
  useSnapshot(modelId: string) {
    return computed(() => {
      void this.version.value
      return this.snapshot(modelId)
    })
  }

  async isReady(modelId: string): Promise<boolean> {
    return this.loaded.has(modelId) && this.entry(modelId).state === 'ready'
  }

  async download(modelId: string): Promise<void> {
    await this.init()
    getModelDefinition(modelId)
    const active = this.downloads.get(modelId)
    if (active) return active.promise
    if (await this.hasAllRequiredFiles(getModelDefinition(modelId))) {
      const entry = this.entry(modelId)
      if (entry.state !== 'ready' && entry.state !== 'loading') entry.state = 'downloaded'
      this.bump()
      return
    }
    const controller = new AbortController()
    const record: ActiveDownload = { controller, promise: Promise.resolve(), pauseRequested: false }
    record.promise = this.runDownload(modelId, controller, record).finally(() => {
      this.downloads.delete(modelId)
    })
    this.downloads.set(modelId, record)
    return record.promise
  }

  pause(modelId: string): void {
    const active = this.downloads.get(modelId)
    if (!active) return
    active.pauseRequested = true
    active.controller.abort()
  }

  async resume(modelId: string): Promise<void> {
    await this.download(modelId)
  }

  async retry(modelId: string): Promise<void> {
    const entry = this.entry(modelId)
    entry.error = null
    entry.state = 'not-downloaded'
    this.bump()
    await this.download(modelId)
  }

  async delete(modelId: string): Promise<void> {
    const definition = getModelDefinition(modelId)
    if (!definition.deletable) throw new Error('این مدل قابل حذف نیست.')
    const active = this.downloads.get(modelId)
    if (active) {
      active.pauseRequested = true
      active.controller.abort()
      await active.promise.catch(() => undefined)
    }
    this.release(modelId)
    await deleteModelFiles(modelId)
    this.runtime.set(modelId, {
      state: 'not-downloaded',
      progress: null,
      downloadedBytes: 0,
      error: null,
    })
    this.bump()
  }

  async getFileBlob(modelId: string, path: string): Promise<Blob> {
    const stored = await getModelFile(modelId, path)
    if (!stored) throw new Error(`فایل «${path}» از مدل «${modelId}» دانلود نشده است.`)
    return stored.blob
  }

  async getFileBytes(modelId: string, path: string): Promise<Uint8Array> {
    const blob = await this.getFileBlob(modelId, path)
    return new Uint8Array(await blob.arrayBuffer())
  }

  async getFileText(modelId: string, path: string): Promise<string> {
    const blob = await this.getFileBlob(modelId, path)
    return blob.text()
  }

  /**
   * Single-flight load. The loader receives a helper that returns cached blobs.
   * If the model files are missing, it throws a clear error.
   */
  async load<T>(
    modelId: string,
    loader: (context: {
      bytes(path: string): Promise<Uint8Array>
      blob(path: string): Promise<Blob>
      text(path: string): Promise<string>
      modelId: string
    }) => Promise<{ value: T; backend: LoadedModel['backend'] }>,
  ): Promise<LoadedModel<T>> {
    await this.init()
    const existing = this.loads.get(modelId)
    if (existing) return (await existing.promise) as LoadedModel<T>
    const loaded = this.loaded.get(modelId)
    if (loaded) return loaded as LoadedModel<T>
    const definition = getModelDefinition(modelId)
    if (!(await this.hasAllRequiredFiles(definition))) {
      throw new Error(`ابتدا مدل «${definition.name}» را دانلود کنید.`)
    }
    const entry = this.entry(modelId)
    entry.state = 'loading'
    entry.error = null
    this.bump()
    const promise = (async () => {
      try {
        const result = await loader({
          bytes: (path) => this.getFileBytes(modelId, path),
          blob: (path) => this.getFileBlob(modelId, path),
          text: (path) => this.getFileText(modelId, path),
          modelId,
        })
        const value: LoadedModel = { value: result.value, backend: result.backend }
        this.loaded.set(modelId, value)
        entry.state = 'ready'
        entry.progress = null
        this.bump()
        this.flushWaiters(modelId)
        return value
      } catch (error) {
        entry.state = 'error'
        entry.error = messageOf(error)
        this.bump()
        throw error
      } finally {
        this.loads.delete(modelId)
      }
    })()
    this.loads.set(modelId, { promise })
    return promise as Promise<LoadedModel<T>>
  }

  /** Resolves once the model is ready (used by pages opened from history). */
  async whenReady(modelId: string): Promise<void> {
    await this.init()
    if (this.entry(modelId).state === 'ready') return
    await this.download(modelId)
    // Loading happens lazily inside the tool; nothing else to wait for here.
  }

  release(modelId: string): void {
    const loaded = this.loaded.get(modelId)
    if (loaded) {
      const disposable = loaded.value as { dispose?: () => void | Promise<void> }
      void disposable?.dispose?.()
      this.loaded.delete(modelId)
    }
    const entry = this.runtime.get(modelId)
    if (entry && entry.state === 'ready') {
      entry.state = 'downloaded'
      this.bump()
    }
  }

  releaseAll(): void {
    for (const modelId of [...this.loaded.keys()]) this.release(modelId)
  }

  private async runDownload(
    modelId: string,
    controller: AbortController,
    record: ActiveDownload,
  ): Promise<void> {
    const definition = getModelDefinition(modelId)
    const entry = this.entry(modelId)
    entry.state = 'downloading'
    entry.error = null
    const existing = await listModelFiles(modelId)
    const storedByPath = new Map(existing.map((file) => [file.path, file]))
    const total = definition.files.reduce((sum, file) => sum + (file.size ?? storedByPath.get(file.path)?.size ?? 0), 0)
    let completed = 0
    for (const file of existing) {
      if (definition.files.some((candidate) => candidate.path === file.path)) completed += file.size
    }
    this.setProgress(entry, completed, total, '')
    try {
      for (const file of definition.files) {
        if (controller.signal.aborted) throw new PauseSignal()
        const stored = storedByPath.get(file.path)
        if (stored && (!file.size || stored.size === file.size)) continue
        const url = resolveModelFileUrl(definition, file)
        let response: Response
        try {
          response = await fetch(url, { signal: controller.signal })
        } catch (error) {
          if (controller.signal.aborted) throw new PauseSignal()
          throw new Error(`دانلود «${file.path}» ناموفق بود: ${messageOf(error)}`)
        }
        if (!response.ok) throw new Error(`دانلود «${file.path}» با خطای HTTP ${response.status} متوقف شد.`)
        const contentType = response.headers.get('content-type') ?? ''
        if (contentType.includes('text/html')) {
          throw new Error(`فایل «${file.path}» به‌جای مدل، صفحه HTML برگرداند.`)
        }
        const declared = Number(response.headers.get('content-length')) || file.size || 0
        const blob = await this.readResponse(response, controller, (loaded) => {
          this.setProgress(entry, completed + loaded, Math.max(total, completed + declared), file.path)
        })
        if (file.size && blob.size !== file.size) {
          throw new Error(
            `بررسی یکپارچگی «${file.path}» ناموفق بود (انتظار ${file.size} بایت، دریافت ${blob.size} بایت).`,
          )
        }
        await putModelFile(modelId, file.path, blob)
        completed += blob.size
        this.setProgress(entry, completed, Math.max(total, completed), file.path)
      }
      if (!(await this.hasAllRequiredFiles(definition))) {
        throw new Error('برخی از فایل‌های مدل پس از دانلود در دسترس نیستند.')
      }
      entry.state = 'downloaded'
      entry.progress = null
      entry.error = null
      entry.downloadedBytes = completed
      this.bump()
    } catch (error) {
      if (error instanceof PauseSignal || record.pauseRequested) {
        entry.state = 'paused'
        entry.progress = null
        entry.error = null
      } else {
        entry.state = 'error'
        entry.error = messageOf(error)
      }
      entry.downloadedBytes = (await listModelFiles(modelId)).reduce((sum, file) => sum + file.size, 0)
      this.bump()
      if (entry.state === 'error') throw error
    }
  }

  private async readResponse(
    response: Response,
    controller: AbortController,
    onProgress: (loaded: number) => void,
  ): Promise<Blob> {
    if (!response.body) {
      const blob = await response.blob()
      onProgress(blob.size)
      return blob
    }
    const reader = response.body.getReader()
    const chunks: BlobPart[] = []
    let loaded = 0
    try {
      for (;;) {
        if (controller.signal.aborted) {
          await reader.cancel().catch(() => undefined)
          throw new PauseSignal()
        }
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          chunks.push(value as unknown as BlobPart)
          loaded += value.byteLength
          onProgress(loaded)
        }
      }
    } catch (error) {
      if (controller.signal.aborted || error instanceof PauseSignal) throw new PauseSignal()
      throw error
    }
    return new Blob(chunks)
  }

  private async hasAllRequiredFiles(definition: ModelDefinition): Promise<boolean> {
    const files = await listModelFiles(definition.id)
    const byPath = new Map(files.map((file) => [file.path, file]))
    return definition.files.every((file) => {
      if (file.optional) return true
      const stored = byPath.get(file.path)
      if (!stored) return false
      return !file.size || stored.size === file.size
    })
  }

  private entry(modelId: string): RuntimeEntry {
    let entry = this.runtime.get(modelId)
    if (!entry) {
      entry = { state: 'not-downloaded', progress: null, downloadedBytes: 0, error: null }
      this.runtime.set(modelId, entry)
    }
    return entry
  }

  private snapshotOf(definition: ModelDefinition): ModelSnapshot {
    const entry = this.entry(definition.id)
    return {
      definition,
      state: entry.state,
      progress: entry.progress,
      downloadedBytes: entry.downloadedBytes,
      error: entry.error,
    }
  }

  private setProgress(entry: RuntimeEntry, loaded: number, total: number, file: string): void {
    const safeTotal = total > 0 ? total : loaded
    entry.progress = {
      loaded,
      total: safeTotal,
      percent: safeTotal > 0 ? Math.min(100, Math.round((loaded / safeTotal) * 100)) : 0,
      file,
    }
    entry.downloadedBytes = loaded
    this.bump()
  }

  private flushWaiters(modelId: string): void {
    const waiters = this.readyWaiters.get(modelId) ?? []
    this.readyWaiters.delete(modelId)
    waiters.forEach((resolve) => resolve())
  }

  private bump(): void {
    this.version.value += 1
  }
}

export const modelManager = new ModelManager()
export type { StoredModelFile }
