import { computed } from 'vue'
import { modelManager } from './manager'
import type { ModelSnapshot } from './types'

export function useModel(modelId: string) {
  const snapshot = modelManager.useSnapshot(modelId)
  const hasFiles = computed(() => {
    const state = snapshot.value.state
    return state === 'downloaded' || state === 'ready' || state === 'loading'
  })
  return {
    snapshot,
    hasFiles,
    download: () => modelManager.download(modelId),
    pause: () => modelManager.pause(modelId),
    resume: () => modelManager.resume(modelId),
    retry: () => modelManager.retry(modelId),
    remove: () => modelManager.delete(modelId),
    load: <T>(
      loader: (context: {
        bytes(path: string): Promise<Uint8Array>
        blob(path: string): Promise<Blob>
        text(path: string): Promise<string>
        modelId: string
      }) => Promise<{ value: T; backend: 'webgpu' | 'wasm' }>,
    ) => modelManager.load(modelId, loader),
    release: () => modelManager.release(modelId),
  }
}

export function stateLabel(state: ModelSnapshot['state']): string {
  switch (state) {
    case 'not-downloaded':
      return 'دانلود نشده'
    case 'downloading':
      return 'در حال دانلود'
    case 'paused':
      return 'متوقف‌شده'
    case 'downloaded':
      return 'دانلودشده'
    case 'loading':
      return 'در حال بارگذاری'
    case 'ready':
      return 'آماده'
    case 'error':
      return 'خطا'
  }
}
