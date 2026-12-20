import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

export interface StoredModelFile {
  readonly key: string
  readonly modelId: string
  readonly path: string
  readonly blob: Blob
  readonly size: number
}

interface ModelsDb extends DBSchema {
  files: {
    key: string
    value: StoredModelFile
    indexes: { 'by-model': string }
  }
}

const DB_NAME = 'ai-tools-models'
const DB_VERSION = 1
const FILES = 'files'

let dbPromise: Promise<IDBPDatabase<ModelsDb>> | null = null

function open(): Promise<IDBPDatabase<ModelsDb>> {
  dbPromise ??= openDB<ModelsDb>(DB_NAME, DB_VERSION, {
    upgrade(database) {
      const files = database.createObjectStore(FILES, { keyPath: 'key' })
      files.createIndex('by-model', 'modelId')
    },
  })
  return dbPromise
}

function fileKey(modelId: string, path: string): string {
  return `${modelId}:${path}`
}

export async function putModelFile(modelId: string, path: string, blob: Blob): Promise<void> {
  const database = await open()
  await database.put(FILES, {
    key: fileKey(modelId, path),
    modelId,
    path,
    blob,
    size: blob.size,
  })
}

export async function getModelFile(modelId: string, path: string): Promise<StoredModelFile | undefined> {
  const database = await open()
  return database.get(FILES, fileKey(modelId, path))
}

export async function listModelFiles(modelId: string): Promise<StoredModelFile[]> {
  const database = await open()
  return database.getAllFromIndex(FILES, 'by-model', modelId)
}

export async function deleteModelFiles(modelId: string): Promise<void> {
  const database = await open()
  const tx = database.transaction(FILES, 'readwrite')
  const keys = await tx.store.index('by-model').getAllKeys(modelId)
  await Promise.all(keys.map((key) => tx.store.delete(key)))
  await tx.done
}
