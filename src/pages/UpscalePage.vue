<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { UpscaleEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { upscaleImage } from '@/lib/image/esrgan'

const route = useRoute()
const MAX_SIDE = 640

const fileName = ref('')
const sourceUrl = ref('')
const resultUrl = ref('')
const info = ref('')
const progress = ref('')
const busy = ref(false)
const errorMessage = ref('')
const savedId = ref<number | null>(null)

const icon = ['M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15']

function revoke(url: string): void {
  if (url) URL.revokeObjectURL(url)
}

function onSelect(event: Event): void {
  const selected = (event.target as HTMLInputElement).files?.[0] ?? null
  if (!selected) return
  if (!selected.type.startsWith('image/')) {
    errorMessage.value = 'فایل انتخابی باید تصویر باشد.'
    return
  }
  revoke(sourceUrl.value)
  revoke(resultUrl.value)
  sourceUrl.value = URL.createObjectURL(selected)
  resultUrl.value = ''
  info.value = ''
  progress.value = ''
  errorMessage.value = ''
  savedId.value = null
  fileName.value = selected.name
}

async function run(): Promise<void> {
  const input = document.getElementById('upscale-file') as HTMLInputElement | null
  const file = input?.files?.[0]
  if (!file) {
    errorMessage.value = 'ابتدا یک تصویر انتخاب کنید.'
    return
  }
  errorMessage.value = ''
  info.value = ''
  progress.value = ''
  busy.value = true
  try {
    const bitmap = await createImageBitmap(file)
    const scaleDown = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scaleDown))
    const height = Math.max(1, Math.round(bitmap.height * scaleDown))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('امکان پردازش تصویر در این مرورگر وجود ندارد.')
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    const imageData = ctx.getImageData(0, 0, width, height)

    const result = await upscaleImage(
      { data: imageData.data, width, height },
      {
        onProgress: (done, total) => {
          progress.value = `پردازش کاشی ${done} از ${total}`
        },
      },
    )

    const outCanvas = document.createElement('canvas')
    outCanvas.width = result.width
    outCanvas.height = result.height
    const outCtx = outCanvas.getContext('2d')
    if (!outCtx) throw new Error('امکان ساخت خروجی تصویر وجود ندارد.')
    outCtx.putImageData(new ImageData(result.data, result.width, result.height), 0, 0)
    const blob = await new Promise<Blob>((resolve, reject) => {
      outCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error('ساخت فایل PNG ممکن نشد.'))), 'image/png')
    })

    revoke(resultUrl.value)
    resultUrl.value = URL.createObjectURL(blob)
    info.value = `${width}×${height} → ${result.width}×${result.height} · بزرگ‌نمایی ${result.scale} برابر · ${result.backend.toUpperCase()}`
    const state: UpscaleEntryState = { fileName: file.name, width: result.width, height: result.height, scale: result.scale }
    if (savedId.value !== null) {
      await historyStore.update(savedId.value, { sourceName: file.name, outputs: ['upscaled.png'], stage: 'upscaled', state }, { result: blob })
    } else {
      savedId.value = await historyStore.add(
        { kind: 'upscale', sourceName: file.name, outputs: ['upscaled.png'], stage: 'upscaled', state },
        { result: blob },
      )
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
    progress.value = ''
  }
}

function download(): void {
  if (!resultUrl.value) return
  const anchor = document.createElement('a')
  anchor.href = resultUrl.value
  anchor.download = 'upscaled.png'
  anchor.click()
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'upscale') return
  const blob = await historyStore.getBlob(id, 'result')
  if (!blob) return
  const state = entry.state as unknown as UpscaleEntryState | undefined
  revoke(resultUrl.value)
  resultUrl.value = URL.createObjectURL(blob)
  savedId.value = entry.id
  fileName.value = state?.fileName ?? entry.sourceName
  info.value = state ? `نتیجه ذخیره‌شده در تاریخچه · ${state.width}×${state.height}` : 'نتیجه ذخیره‌شده در تاریخچه'
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
onBeforeUnmount(() => {
  revoke(sourceUrl.value)
  revoke(resultUrl.value)
})
</script>

<template>
  <PageStub
    title="بزرگ‌نمایی تصویر (Real-ESRGAN)"
    description="بزرگ‌نمایی ۴ برابری تصویر با مدل Real-ESRGAN و پردازش کاشی‌کاری‌شده؛ کاملاً محلی روی دستگاه شما."
    :icon="icon"
    tile="tile-emerald"
  >
    <ToolTabs kind="upscale" history-title="تاریخچه بزرگ‌نمایی تصویر" source-label="تصویر">
      <ModelGate model-id="real-esrgan">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <label class="label" for="upscale-file">انتخاب تصویر (PNG، JPG، WebP)</label>
            <input id="upscale-file" type="file" accept="image/*" class="file-input" @change="onSelect" />
            <p class="field-hint">
              تصویر روی دستگاه شما پردازش می‌شود و هیچ فایلی آپلود نمی‌شود. تصاویر بزرگ‌تر از ۶۴۰ پیکسل کوچک‌سازی می‌شوند؛ خروجی ۴ برابر بزرگ‌تر خواهد بود.
            </p>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
            <p v-if="busy" class="callout text-xs leading-6">{{ progress || 'در حال بارگذاری و پردازش تصویر...' }} — لطفاً صفحه را نبندید.</p>
            <button type="button" class="btn btn-primary" :disabled="!fileName || busy" @click="run">
              {{ busy ? 'در حال بزرگ‌نمایی...' : 'بزرگ‌نمایی ۴ برابر' }}
            </button>
          </section>

          <div v-if="sourceUrl || resultUrl" class="grid gap-4 md:grid-cols-2">
            <section v-if="sourceUrl" class="card space-y-3 p-4 sm:p-5">
              <h2 class="text-sm font-bold">تصویر اصلی</h2>
              <img :src="sourceUrl" alt="پیش‌نمایش تصویر ورودی" class="max-h-96 w-full rounded-2xl object-contain" />
            </section>
            <section v-if="resultUrl" class="card space-y-3 p-4 sm:p-5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-sm font-bold">تصویر بزرگ‌نمایی‌شده</h2>
                <button type="button" class="btn btn-secondary btn-sm" @click="download">دانلود PNG</button>
              </div>
              <div class="flex min-h-40 items-center justify-center rounded-2xl bg-slate-50 p-2 dark:bg-white/5">
                <img :src="resultUrl" alt="پیش‌نمایش تصویر بزرگ‌نمایی‌شده" class="max-h-96 w-full object-contain" />
              </div>
              <p v-if="info" class="text-xs text-slate-500 dark:text-slate-400" dir="auto">{{ info }}</p>
            </section>
          </div>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
