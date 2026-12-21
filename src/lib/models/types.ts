export type ModelState =
  | 'not-downloaded'
  | 'downloading'
  | 'paused'
  | 'downloaded'
  | 'loading'
  | 'ready'
  | 'error'

export type ModelBackend = 'webgpu' | 'wasm'

export interface ModelLicense {
  readonly name: string
  readonly url: string
  readonly commercial: boolean
  readonly note?: string
}

export interface ModelFile {
  /** Path inside the model repository. Local assets start with `/`. */
  readonly path: string
  /** Exact byte size when known. Used for integrity checks. */
  readonly size?: number
  readonly optional?: boolean
  /** Absolute download URL overriding `repo` when a file lives in another repository. */
  readonly url?: string
}

export interface ModelToolRef {
  readonly name: string
  readonly label: string
}

export interface ModelDefinition {
  readonly id: string
  readonly name: string
  readonly nameEn: string
  readonly description: string
  readonly version: string
  /** Hugging Face repository; omitted for local assets shipped with the site. */
  readonly repo?: string
  readonly files: readonly ModelFile[]
  readonly approxSize: number
  readonly license: ModelLicense
  readonly hideLicense?: boolean
  readonly backends: readonly ModelBackend[]
  readonly hardware: string
  readonly tools: readonly ModelToolRef[]
  readonly deletable: boolean
  readonly integrity: 'size' | 'none'
}

export interface ModelProgress {
  readonly loaded: number
  readonly total: number
  readonly percent: number
  readonly file: string
}

export interface ModelSnapshot {
  readonly definition: ModelDefinition
  readonly state: ModelState
  readonly progress: ModelProgress | null
  readonly downloadedBytes: number
  readonly error: string | null
}

export interface LoadedModel<T = unknown> {
  readonly value: T
  readonly backend: ModelBackend
}
