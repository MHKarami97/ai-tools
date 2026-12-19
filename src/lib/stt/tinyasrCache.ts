import { TINYASR_CACHE_NAME } from './tinyasrProtocol';

export interface CachedTinyAsrAsset {
  readonly name: string;
  readonly size: number;
}

export async function listTinyAsrCache(): Promise<CachedTinyAsrAsset[]> {
  if (typeof caches === 'undefined') return [];

  try {
    if (!(await caches.has(TINYASR_CACHE_NAME))) return [];
    const cache = await caches.open(TINYASR_CACHE_NAME);
    const requests = await cache.keys();
    const assets: CachedTinyAsrAsset[] = [];

    for (const request of requests) {
      const response = await cache.match(request);
      if (!response) continue;
      const buffer = await response.arrayBuffer();
      const path = new URL(request.url).pathname;
      const name = decodeURIComponent(path.split('/').pop() || request.url);
      assets.push({ name, size: buffer.byteLength });
    }

    return assets;
  } catch (error) {
    console.warn('Could not read TinyASR cache', error);
    return [];
  }
}

export async function clearTinyAsrCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  await caches.delete(TINYASR_CACHE_NAME);
}
