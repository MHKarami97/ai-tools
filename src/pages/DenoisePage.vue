<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import { DeepFilterClient } from '@/lib/audio/deepfilterClient'
import { decodeToMono } from '@/lib/audio/resample'
import { encodeWav } from '@/lib/audio/wav'
import type { DenoiseEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'

const client = new DeepFilterClient()
const route = useRoute()
const MAX_DURATION = 180

const fileName = ref('')
const duration = ref(0)
const busy = ref(false)
const progress = ref('')
const errorMessage = ref('')
const outputUrl = ref('')
const savedId = ref<number | null>(null)

const icon = ['M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z']
const hasResult = computed(() => Boolean(outputUrl.value))

function formatTime(seconds: number): string {
  const total = Math.max(0, seconds)
  const m = Math.floor(total / 60)
  const s = Math.floor(total % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function revokeOutput(): void {
  if (outputUrl.value) URL.revokeObjectURL(outputUrl.value)
  outputUrl.value = ''
}

function onSelect(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  errorMessage.value = ''
  if (!file) return
  if (!file.type.startsWith('audio/') && !/\.(mp3|wav|ogg|m4a|flac|webm)$/i.test(file.name)) {
    errorMessage.value = 'فایل انتخابی باید صوتی باشد (MP3، WAV، OGG، M4A، FLAC یا WebM).'
    return
  }
  fileName.value = file.name
  duration.value = 0
  progress.value = ''
  savedId.value = null
  revokeOutput()
}

function download(): void {
  if (!outputUrl.value) return
  const anchor = document.createElement('a')
  anchor.href = outputUrl.value
  anchor.download = 'denoised.wav'
  anchor.click()
}

async function saveHistory(wav: Blob): Promise<void> {
  const state: DenoiseEntryState = {
    fileName: fileName.value || 'صدا',
    duration: duration.value,
  }
  const outputs = ['denoised.wav']
  const sourceName = state.fileName.slice(0, 48) || 'صدا'
  const blobs = { result: wav }
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName, outputs, stage: 'denoised', state }, blobs)
  } else {
    savedId.value = await historyStore.add(
      { kind: 'denoise', sourceName, outputs, stage: 'denoised', state },
      blobs,
    )
  }
}

async function run(): Promise<void> {
  const input = document.getElementById('denoise-file') as HTMLInputElement | null
  const file = input?.files?.[0]
  if (!file) {
    errorMessage.value = 'ابتدا یک فایل صوتی انتخاب کنید.'
    return
  }
  errorMessage.value = ''
  progress.value = 'در حال رمزگشایی فایل صوتی...'
  busy.value = true
  try {
    const audio = await decodeToMono(file, 48000)
    const audioDuration = audio.length / 48000
    if (audioDuration > MAX_DURATION) {
      throw new Error('حداکثر طول مجاز فایل صوتی ۳ دقیقه است.')
    }
    const result = await client.denoise(audio, (stage) => {
      progress.value = stage
    })
    const wav = encodeWav([result], 48000)
    revokeOutput()
    outputUrl.value = URL.createObjectURL(wav)
    duration.value = audioDuration
    progress.value = ''
    await saveHistory(wav)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
    progress.value = ''
  } finally {
    busy.value = false
  }
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'denoise' || !entry.state) return
  const state = entry.state as unknown as DenoiseEntryState
  savedId.value = entry.id
  fileName.value = state.fileName ?? 'صدا'
  duration.value = state.duration ?? 0
  errorMessage.value = ''
  progress.value = ''
  const blob = await historyStore.getBlob(id, 'result')
  revokeOutput()
  if (blob) outputUrl.value = URL.createObjectURL(blob)
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
onBeforeUnmount(() => {
  revokeOutput()
  void client.terminate()
})
</script>

<template>
  <PageStub
    title="حذف نویز صدا (DeepFilterNet3)"
    description="کاهش نویز پس‌زمینه و واضح‌سازی گفتار در فایل صوتی با مدل DeepFilterNet3؛ پردازش کاملاً محلی روی دستگاه شما انجام می‌شود."
    :icon="icon"
    tile="tile-sky"
  >
    <ToolTabs kind="denoise" history-title="تاریخچه حذف نویز صدا" source-label="فایل صوتی">
      <ModelGate model-id="deepfilter3">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <label class="label" for="denoise-file">فایل صوتی ورودی</label>
            <input id="denoise-file" type="file" accept="audio/*" class="file-input" @change="onSelect" />
            <p class="field-hint">
              فایل‌های MP3، WAV، OGG، M4A، FLAC و WebM تا حداکثر ۳ دقیقه پشتیبانی می‌شوند. صدا در مرورگر به ۴۸ کیلوهرتز تک‌کاناله تبدیل می‌شود.
            </p>
            <p v-if="progress" class="callout text-xs leading-6">{{ progress }}</p>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
            <button type="button" class="btn btn-primary" :disabled="busy || !fileName" @click="run">
              {{ busy ? 'در حال حذف نویز...' : 'حذف نویز صدا' }}
            </button>
            <p v-if="busy" class="callout text-xs leading-6">پردازش روی CPU ممکن است برای فایل‌های طولانی چند دقیقه طول بکشد؛ لطفاً صفحه را نبندید.</p>
          </section>

          <section v-if="hasResult" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">صدای تمیزشده</h2>
              <button type="button" class="btn btn-secondary btn-sm" @click="download">دانلود WAV</button>
            </div>
            <div class="flex flex-wrap gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span class="badge badge-muted">{{ formatTime(duration) }}</span>
              <span class="badge badge-muted">{{ fileName }}</span>
              <span class="badge badge-muted">۴۸ کیلوهرتز تک‌کاناله</span>
            </div>
            <audio :src="outputUrl" controls class="audio-player w-full" />
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
