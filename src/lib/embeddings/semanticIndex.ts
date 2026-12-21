import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { cosineSimilarity, embedTexts } from './e5'

export interface IndexChunk {
  readonly source: string
  readonly text: string
  readonly vector: Float32Array
}

export interface SemanticIndexData {
  readonly chunks: readonly IndexChunk[]
  readonly updatedAt: number
}

export interface SearchHit {
  readonly source: string
  readonly text: string
  readonly score: number
}

interface SemanticDb extends DBSchema {
  index: { key: string; value: { id: string; data: SemanticIndexData } }
}

const DB_NAME = 'ai-tools-semantic-index'
const STORE = 'index'
const KEY = 'default'
const CHUNK_SIZE = 600
const CHUNK_OVERLAP = 100

let dbPromise: Promise<IDBPDatabase<SemanticDb>> | null = null

function open(): Promise<IDBPDatabase<SemanticDb>> {
  dbPromise ??= openDB<SemanticDb>(DB_NAME, 1, {
    upgrade(database) {
      database.createObjectStore(STORE, { keyPath: 'id' })
    },
  })
  return dbPromise
}

export function chunkText(source: string, text: string): Array<{ source: string; text: string }> {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const chunks: Array<{ source: string; text: string }> = []
  let buffer = ''
  const flush = (): void => {
    const value = buffer.trim()
    if (value) chunks.push({ source, text: value })
    buffer = ''
  }
  for (const paragraph of paragraphs) {
    if (paragraph.length > CHUNK_SIZE) {
      flush()
      for (let start = 0; start < paragraph.length; start += CHUNK_SIZE - CHUNK_OVERLAP) {
        const piece = paragraph.slice(start, start + CHUNK_SIZE).trim()
        if (piece) chunks.push({ source, text: piece })
        if (start + CHUNK_SIZE >= paragraph.length) break
      }
    } else if ((buffer + ' ' + paragraph).trim().length > CHUNK_SIZE) {
      const carry = buffer.slice(-CHUNK_OVERLAP)
      flush()
      buffer = `${carry} ${paragraph}`.trim()
    } else {
      buffer = `${buffer} ${paragraph}`.trim()
    }
  }
  flush()
  return chunks
}

export async function loadSemanticIndex(): Promise<SemanticIndexData | null> {
  const database = await open()
  const record = await database.get(STORE, KEY)
  return record?.data ?? null
}

export async function clearSemanticIndex(): Promise<void> {
  const database = await open()
  await database.delete(STORE, KEY)
}

export async function buildSemanticIndex(
  documents: ReadonlyArray<{ source: string; text: string }>,
  onProgress?: (done: number, total: number) => void,
): Promise<SemanticIndexData> {
  const pieces = documents.flatMap((doc) => chunkText(doc.source, doc.text))
  if (!pieces.length) throw new Error('هیچ متنی برای ایندکس‌سازی پیدا نشد.')
  const vectors: Float32Array[] = []
  for (let i = 0; i < pieces.length; i += 8) {
    const batch = pieces.slice(i, i + 8)
    const embedded = await embedTexts(batch.map((piece) => piece.text), 'passage')
    vectors.push(...embedded)
    onProgress?.(Math.min(pieces.length, i + batch.length), pieces.length)
  }
  const data: SemanticIndexData = {
    chunks: pieces.map((piece, index) => ({ ...piece, vector: vectors[index] })),
    updatedAt: Date.now(),
  }
  const database = await open()
  await database.put(STORE, { id: KEY, data })
  return data
}

export async function searchSemanticIndex(query: string, topK = 5): Promise<SearchHit[]> {
  const data = await loadSemanticIndex()
  if (!data || data.chunks.length === 0) throw new Error('ابتدا یک ایندکس بسازید یا متن اضافه کنید.')
  const [queryVector] = await embedTexts([query], 'query')
  return data.chunks
    .map((chunk) => ({ source: chunk.source, text: chunk.text, score: cosineSimilarity(queryVector, chunk.vector) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, topK))
}
