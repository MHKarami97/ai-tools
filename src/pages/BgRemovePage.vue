<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import { historyStore } from '@/lib/history/historyStore'
import { removeBackground } from '@/lib/image/rmbg'

const route = useRoute()
const file = ref<File | null>(null)
const sourceUrl = ref('')
const resultUrl = ref('')
const resultBlob = ref<Blob | null>(null)
const info = ref('')
const busy = ref(false)
const errorMessage = ref('')
const savedId = ref<number | null>(null)

const icon = ['M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z']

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
  resultBlob.value = null
  info.value = ''
  errorMessage.value = ''
  savedId.value = null
}

async function run(): Promise<void> {
  if (!file.value) return
  errorMessage.value = ''
  busy.value = true
  try {
    const result = await removeBackground(file.value)
    revoke(resultUrl.value)
    resultBlob.value = result.blob
    resultUrl.value = URL.createObjectURL(result.blob)
    info.value = `${result.width}×${result.height} · پردازش ${result.backend.toUpperCase()}`
    const state = { fileName: file.value.name, width: result.width, height: result.height, backend: result.backend }
    if (savedId.value !== null) {
      await historyStore.update(savedId.value, { sourceName: file.value.name, outputs: ['background-removed.png'], stage: 'bg-removed', state }, { result: result.blob })
    } else {
      savedId.value = await historyStore.add(
        { kind: 'bgremove', sourceName: file.value.name, outputs: ['background-removed.png'], stage: 'bg-removed', state },
        { result: result.blob },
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
  anchor.download = 'background-removed.png'
  anchor.click()
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'bgremove') return
  const blob = await historyStore.getBlob(id, 'result')
  if (!blob) return
  revoke(resultUrl.value)
  resultBlob.value = blob
  resultUrl.value = URL.createObjectURL(blob)
  info.value = `نتیجه ذخیره‌شده در تاریخچه${entry.state?.backend ? ` · ${String(entry.state.backend).toUpperCase()}` : ''}`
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
    title="حذف پس‌زمینه تصویر"
    description="حذف خودکار پس‌زمینه عکس و خروجی PNG شفاف با مدل RMBG-1.4؛ پردازش کامل روی دستگاه."
    :icon="icon"
    tile="tile-violet"
  >
    <ToolTabs kind="bgremove" history-title="تاریخچه حذف پس‌زمینه" source-label="تصویر">
      <ModelGate model-id="rmbg-1.4">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <label class="label" for="bgremove-file">انتخاب تصویر</label>
            <input id="bgremove-file" type="file" accept="image/*" class="file-input" @change="onSelect" />
            <p class="field-hint">تصویر روی دستگاه شما پردازش می‌شود و هیچ فایلی آپلود نمی‌شود. مدل ورودی را به ۱۰۲۴×۱۰۲۴ تغییر اندازه می‌دهد و ماسک را روی تصویر اصلی اعمال می‌کند.</p>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
            <button type="button" class="btn btn-primary" :disabled="!file || busy" @click="run">
              {{ busy ? 'در حال حذف پس‌زمینه...' : 'حذف پس‌زمینه' }}
            </button>
          </section>

          <div v-if="sourceUrl || resultUrl" class="grid gap-4 md:grid-cols-2">
            <section v-if="sourceUrl" class="card space-y-3 p-4 sm:p-5">
              <h2 class="text-sm font-bold">تصویر اصلی</h2>
              <img :src="sourceUrl" alt="پیش‌نمایش تصویر ورودی" class="max-h-96 w-full rounded-2xl object-contain" />
            </section>
            <section v-if="resultUrl" class="card space-y-3 p-4 sm:p-5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-sm font-bold">تصویر بدون پس‌زمینه</h2>
                <button type="button" class="btn btn-secondary btn-sm" @click="download">دانلود PNG</button>
              </div>
              <div class="checkerboard flex min-h-40 items-center justify-center rounded-2xl p-2">
                <img :src="resultUrl" alt="پیش‌نمایش تصویر بدون پس‌زمینه" class="max-h-96 w-full object-contain" />
              </div>
              <p v-if="info" class="text-xs text-slate-500 dark:text-slate-400" dir="auto">{{ info }}</p>
            </section>
          </div>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>

<style scoped>
.checkerboard {
  background-color: #e2e8f0;
  background-image: linear-gradient(45deg, #cbd5e1 25%, transparent 25%), linear-gradient(-45deg, #cbd5e1 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #cbd5e1 75%), linear-gradient(-45deg, transparent 75%, #cbd5e1 75%);
  background-size: 20px 20px;
  background-position: 0 0, 0 10px, 10px -10px, -10px 0;
}
</style>
