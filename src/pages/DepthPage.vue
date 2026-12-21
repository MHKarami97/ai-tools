<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import { historyStore } from '@/lib/history/historyStore'
import { estimateDepth } from '@/lib/image/depth'

const route = useRoute()
const file = ref<File | null>(null)
const sourceUrl = ref('')
const resultUrl = ref('')
const info = ref('')
const busy = ref(false)
const errorMessage = ref('')
const savedId = ref<number | null>(null)

const icon = [
  'M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z',
  'M15 12a3 3 0 11-6 0 3 3 0 016 0z',
]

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
  file.value = selected
  sourceUrl.value = URL.createObjectURL(selected)
  resultUrl.value = ''
  info.value = ''
  errorMessage.value = ''
  savedId.value = null
}

async function run(): Promise<void> {
  if (!file.value) return
  errorMessage.value = ''
  busy.value = true
  try {
    const result = await estimateDepth(file.value)
    revoke(resultUrl.value)
    resultUrl.value = result.depthUrl
    info.value = `پردازش ${result.backend.toUpperCase()} · روشن‌تر = نزدیک‌تر`
    const state = { fileName: file.value.name, width: result.width, height: result.height, backend: result.backend }
    if (savedId.value !== null) {
      await historyStore.update(savedId.value, { sourceName: file.value.name, outputs: ['depth-map.png'], stage: 'depth-estimated', state }, { result: result.depthBlob })
    } else {
      savedId.value = await historyStore.add(
        { kind: 'depth', sourceName: file.value.name, outputs: ['depth-map.png'], stage: 'depth-estimated', state },
        { result: result.depthBlob },
      )
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

function download(): void {
  if (!resultUrl.value) return
  const anchor = document.createElement('a')
  anchor.href = resultUrl.value
  anchor.download = 'depth-map.png'
  anchor.click()
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'depth') return
  const blob = await historyStore.getBlob(id, 'result')
  if (!blob) return
  revoke(resultUrl.value)
  resultUrl.value = URL.createObjectURL(blob)
  info.value = 'نقشه عمق ذخیره‌شده در تاریخچه'
  savedId.value = entry.id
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
    title="تخمین عمق تصویر"
    description="تخمین فاصله اشیا از دوربین و ساخت نقشه عمق با Depth Anything V2 Small؛ کاملاً محلی."
    :icon="icon"
    tile="tile-amber"
  >
    <ToolTabs kind="depth" history-title="تاریخچه تخمین عمق" source-label="تصویر">
      <ModelGate model-id="depth-anything-v2-small">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <label class="label" for="depth-file">انتخاب تصویر</label>
            <input id="depth-file" type="file" accept="image/*" class="file-input" @change="onSelect" />
            <p class="field-hint">تصویر به ۵۱۸×۵۱۸ تغییر اندازه داده می‌شود. در نقشه عمق، رنگ‌های روشن‌تر (زرد) نزدیک‌تر و رنگ‌های تیره‌تر دورتر هستند.</p>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
            <button type="button" class="btn btn-primary" :disabled="!file || busy" @click="run">
              {{ busy ? 'در حال پردازش...' : 'ساخت نقشه عمق' }}
            </button>
          </section>

          <div v-if="sourceUrl || resultUrl" class="grid gap-4 md:grid-cols-2">
            <section v-if="sourceUrl" class="card space-y-3 p-4 sm:p-5">
              <h2 class="text-sm font-bold">تصویر اصلی</h2>
              <img :src="sourceUrl" alt="پیش‌نمایش تصویر ورودی" class="max-h-96 w-full rounded-2xl object-contain" />
            </section>
            <section v-if="resultUrl" class="card space-y-3 p-4 sm:p-5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-sm font-bold">نقشه عمق</h2>
                <button type="button" class="btn btn-secondary btn-sm" @click="download">دانلود PNG</button>
              </div>
              <img :src="resultUrl" alt="نقشه عمق تصویر" class="max-h-96 w-full rounded-2xl object-contain" />
              <p v-if="info" class="text-xs text-slate-500 dark:text-slate-400">{{ info }}</p>
            </section>
          </div>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
