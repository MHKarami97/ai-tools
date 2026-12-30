import { TINYTRANSLATE_CACHE_NAME } from './tinytranslateProtocol';

export interface CachedTinyTranslateAsset {
  readonly name: string;
  readonly size: number;
}

export async function listTinyTranslateCache(): Promise<CachedTinyTranslateAsset[]> {
  if (typeof caches === 'undefined') return [];

  try {
    if (!(await caches.has(TINYTRANSLATE_CACHE_NAME))) return [];
    const cache = await caches.open(TINYTRANSLATE_CACHE_NAME);
    const requests = await cache.keys();
    const assets: CachedTinyTranslateAsset[] = [];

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
    console.warn('Could not read TinyTranslate cache', error);
    return [];
  }
}

export async function clearTinyTranslateCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  await caches.delete(TINYTRANSLATE_CACHE_NAME);
}
