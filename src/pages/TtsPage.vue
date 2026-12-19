<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppSelect from '@/components/AppSelect.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import { encodeMp3 } from '@/lib/audio/mp3Client'
import { decodeToMono } from '@/lib/audio/resample'
import { encodeWav } from '@/lib/audio/wav'
import { formatBytes } from '@/lib/format'
import type { TtsEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { requestPersistentStorage } from '@/lib/storageEstimate'
import { TtsClient } from '@/lib/tts/client'
import { MAX_PACE, MAX_TEXT_CHARS, MIN_PACE } from '@/lib/tts/limits'
import {
  allModelsCached,
  clearTtsModels,
  downloadModel,
  type DownloadProgress,
} from '@/lib/tts/modelDownloader'
import type { SynthesisMode } from '@/workers/protocol'
import { performanceLog } from '@/lib/system/performanceLog'

const SAMPLE_RATE = 24000
const VOICE_ID = 'custom'
const VOICE_NAME_KEY = 'tts-voice-name'
const MP3_KBPS = 96
const SOURCE_PREVIEW_CHARS = 60

const client = new TtsClient()
let engineReady = false
let voiceRegistered = false
let abortController: AbortController | null = null

const text = ref('سلام دنیا')
const mode = ref<SynthesisMode>('split')
const pace = ref(1)
const modelsReady = ref<boolean | null>(null)
const downloading = ref(false)
const download = ref<DownloadProgress | null>(null)
const hasVoice = ref(false)
const voiceName = ref('')
const busy = ref(false)
const task = ref<{ label: string; fraction: number } | null>(null)
const taskPercent = computed(() => Math.round((task.value?.fraction ?? 0) * 100))

const wavUrl = ref<string | null>(null)
const mp3Url = ref<string | null>(null)
const wavSize = ref(0)
const mp3Size = ref(0)
const outputName = ref('')
const errorMessage = ref('')
const processingVoice = ref(false)

function setTask(label: string, fraction: number): void {
  task.value = { label, fraction: Math.min(1, Math.max(0, fraction)) }
}

const canSynthesize = computed(
  () => modelsReady.value === true && hasVoice.value && text.value.trim().length > 0 && !busy.value &&!processingVoice.value,
)
const downloadPercent = computed(() => Math.round((download.value?.fraction ?? 0) * 100))
const playerUrl = computed(() => mp3Url.value ?? wavUrl.value)
const wavName = computed(() => outputName.value.replace(/\.mp3$/, '.wav'))

function revokeOutputs(): void {
  if (wavUrl.value) URL.revokeObjectURL(wavUrl.value)
  if (mp3Url.value) URL.revokeObjectURL(mp3Url.value)
  wavUrl.value = null
  mp3Url.value = null
}

async function tryEncodeMp3(samples: Float32Array): Promise<Blob | null> {
  try {
    return await encodeMp3([samples], SAMPLE_RATE, MP3_KBPS)
  } catch (error) {
    console.error(error)
    return null
  }
}

function timestampName(): string {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
}

async function guarded(action: () => Promise<void>): Promise<void> {
  errorMessage.value = ''
  busy.value = true
  try {
    await action()
  } catch (error) {
    console.error(error)
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

async function ensureEngine(onProgress?: (done: number, total: number) => void): Promise<void> {
  if (!engineReady) {
    await client.init(onProgress)
    engineReady = true
  }
  if (!voiceRegistered && hasVoice.value) {
    await client.restoreVoice(VOICE_ID)
    voiceRegistered = true
  }
}

async function startDownload(): Promise<void> {
  errorMessage.value = ''
  downloading.value = true
  abortController = new AbortController()
  try {
    await requestPersistentStorage()
    await downloadModel((state) => {
      download.value = state
    }, abortController.signal)
    modelsReady.value = await allModelsCached()
  } catch (error) {
    console.error(error)
    const aborted = error instanceof DOMException && error.name === 'AbortError'
    if (!aborted) errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    downloading.value = false
    abortController = null
  }
}

function cancelDownload(): void {
  abortController?.abort()
}

async function removeModels(): Promise<void> {
  if (!window.confirm('مدل‌های دانلودشده حذف شوند؟')) return
  client.terminate()
  engineReady = false
  voiceRegistered = false
  await clearTtsModels()
  modelsReady.value = false
  download.value = null
}

function onVoiceChange(event: Event): void {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  void guarded(async () => {
    processingVoice.value = true
    try {
      setTask('خواندن فایل صوتی', 0.05)
      const samples = await decodeToMono(file, SAMPLE_RATE)
      await ensureEngine((done, total) =>
        setTask(`بارگذاری مدل‌ها (${done} از ${total})`, 0.1 + 0.7 * (done / total)),
      )
      setTask('تحلیل صدای مرجع', 0.85)
      await client.registerVoice(VOICE_ID, samples)
      voiceRegistered = true
      hasVoice.value = true
      voiceName.value = file.name
      localStorage.setItem(VOICE_NAME_KEY, file.name)
    } finally {
      processingVoice.value = false
      task.value = null
    }
  })
}

function synthesize(): void {
  void guarded(async () => {
    try {
      const needsLoad = !engineReady
      const base = needsLoad ? 0.3 : 0
      if (needsLoad) {
        await ensureEngine((done, total) => setTask(`بارگذاری مدل‌ها (${done} از ${total})`, 0.3 * (done / total)))
      }
      const startedAt = performance.now()
      setTask('ساخت گفتار', base)
      const result = await client.synthesizeText(text.value.trim(), VOICE_ID, mode.value, pace.value, (done, total) =>
        setTask('ساخت گفتار', base + (1 - base) * 0.95 * (done / total)),
      )
      performanceLog.record('tts', result.audio.length / SAMPLE_RATE, performance.now() - startedAt)

      setTask('فشرده‌سازی MP3', 0.97)
      const wav = encodeWav([result.audio], SAMPLE_RATE)
      const mp3 = await tryEncodeMp3(result.audio)

      revokeOutputs()
      wavUrl.value = URL.createObjectURL(wav)
      wavSize.value = wav.size
      mp3Url.value = mp3 ? URL.createObjectURL(mp3) : null
      mp3Size.value = mp3?.size ?? 0
      outputName.value = `tts-${timestampName()}.${mp3 ? 'mp3' : 'wav'}`

      await saveHistory(wav, mp3)
    } finally {
      task.value = null
    }
  })
}

const route = useRoute()
const router = useRouter()
let currentEntryId: number | null = null

async function saveHistory(wav: Blob, mp3: Blob | null): Promise<void> {
  try {
    await requestPersistentStorage()
    const state: TtsEntryState = { text: text.value.trim(), mode: mode.value, pace: pace.value }
    const id = await historyStore.add(
      {
        kind: 'tts',
        sourceName: text.value.trim().slice(0, SOURCE_PREVIEW_CHARS),
        outputs: [outputName.value],
        stage: 'synthesized',
        state,
      },
      { wav, mp3 },
    )
    currentEntryId = id
    await router.replace({ query: { resume: String(id) } })
  } catch (error) {
    console.error('History save failed', error)
  }
}

async function resumeEntry(id: number): Promise<void> {
  if (id === currentEntryId || busy.value) return
  await guarded(async () => {
    const entry = await historyStore.get(id)
    const state = entry?.state as TtsEntryState | null | undefined
    if (!entry || entry.kind !== 'tts' || !state) throw new Error('این مورد قابل ادامه نیست.')
    const [wav, mp3] = await Promise.all([historyStore.getBlob(id, 'wav'), historyStore.getBlob(id, 'mp3')])
    revokeOutputs()
    text.value = state.text
    mode.value = state.mode
    pace.value = state.pace
    wavUrl.value = wav ? URL.createObjectURL(wav) : null
    mp3Url.value = mp3 ? URL.createObjectURL(mp3) : null
    wavSize.value = wav?.size ?? 0
    mp3Size.value = mp3?.size ?? 0
    outputName.value = entry.outputs[0] ?? ''
    currentEntryId = id
  })
}

watch(
  () => route.query.resume,
  (value) => {
    const id = Number(value)
    if (Number.isInteger(id) && id > 0) void resumeEntry(id)
  },
  { immediate: true },
)

onMounted(async () => {
  modelsReady.value = await allModelsCached()
  hasVoice.value = await client.hasSavedVoice(VOICE_ID)
  voiceName.value = localStorage.getItem(VOICE_NAME_KEY) ?? ''
})

onBeforeUnmount(() => {
  abortController?.abort()
  client.terminate()
  revokeOutputs()
})
</script>

<template>
  <ToolTabs kind="tts" history-title="تاریخچه تبدیل متن به گفتار" source-label="متن">
    <div class="space-y-3">
      <header class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex items-start gap-3.5">
        <span class="icon-tile tile-emerald mt-0.5">
          <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M19.114 5.636a9 9 0 010 12.728M16.463 8.288a5.25 5.25 0 010 7.424M6.75 8.25l4.72-4.72a.75.75 0 011.28.53v15.88a.75.75 0 01-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.01 9.01 0 012.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75z"
            />
          </svg>
        </span>
        <div>
          <h1 class="page-title">تبدیل متن به گفتار فارسی</h1>
          <p class="page-subtitle">
            همه پردازش‌ها داخل سیستم و آفلاین انجام می‌شود. مدل فقط بار اول دانلود می‌شود.
          </p>
        </div>
      </div>
      <span class="badge w-fit shrink-0">
        <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z"
          />
        </svg>
        پردازش محلی
      </span>
    </header>

    <div class="mt-6 grid gap-4 lg:grid-cols-5 lg:items-start lg:gap-6">
      <div class="space-y-4 lg:col-span-2">
        <section class="card p-5 sm:p-6">
          <div class="flex items-start gap-3">
            <span class="icon-tile tile-soft h-11 w-11 rounded-xl">
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 0v3.75m-16.5-3.75v3.75m16.5 0v3.75C20.25 16.153 16.556 18 12 18s-8.25-1.847-8.25-4.125v-3.75m16.5 0c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125"
                />
              </svg>
            </span>
            <div>
              <h2 class="text-base font-bold">مدل هوش مصنوعی</h2>
              <p class="mt-0.5 text-xs leading-6 text-slate-500 dark:text-slate-400">
                فقط یک‌بار دانلود می‌شود و در سیستم می‌ماند.
              </p>
            </div>
          </div>

          <div class="mt-4 space-y-3 text-sm">
            <p v-if="modelsReady === null" class="text-slate-500">در حال بررسی کش...</p>
            <template v-else-if="!modelsReady">
              <p class="leading-7 text-slate-600 dark:text-slate-300">
                مدل حدود ۵۰۰ مگابایت است. اتصال Wi-Fi و فضای خالی کافی لازم است.
              </p>
              <div v-if="downloading && download" class="space-y-2">
                <div class="progress-track">
                  <div class="progress-bar" :style="{ width: downloadPercent + '%' }" />
                </div>
                <p class="field-hint break-all" dir="ltr">
                  {{ downloadPercent }}% · {{ download.filesDone + 1 }}/{{ download.fileCount }} · {{ download.fileName }} ·
                  {{ formatBytes(download.downloadedBytes) }} · {{ formatBytes(download.bytesPerSecond) }}/s
                </p>
              </div>
              <button v-if="!downloading" type="button" class="btn btn-primary w-full" @click="startDownload">
                <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3"
                  />
                </svg>
                دانلود مدل
              </button>
              <button v-else type="button" class="btn btn-secondary w-full" @click="cancelDownload">لغو</button>
            </template>
            <p v-else class="callout callout-info flex items-center gap-2">
              <svg class="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
              </svg>
              مدل‌ها آماده استفاده هستند.
            </p>
          </div>
        </section>

        <section class="card p-5 sm:p-6">
          <div class="flex items-start gap-3">
            <span class="icon-tile tile-violet h-11 w-11 rounded-xl">
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z"
                />
              </svg>
            </span>
            <div>
              <h2 class="text-base font-bold">صدای مرجع</h2>
              <p class="mt-0.5 text-xs leading-6 text-slate-500 dark:text-slate-400">
                مدل صدای شما را از روی یک نمونه کوتاه تقلید می‌کند.
              </p>
            </div>
          </div>

          <p class="mt-4 text-sm leading-7 text-slate-600 dark:text-slate-300">
            یک فایل صوتی کوتاه (حدود ۵ ثانیه، بدون موسیقی) انتخاب کنید. مدل صدای شما را تقلید می‌کند.
          </p>
          <input
            type="file"
            accept="audio/*"
            aria-label="فایل صدای مرجع"
            :disabled="modelsReady !== true || busy"
            class="file-input mt-3"
            @change="onVoiceChange"
          />
          <p v-if="processingVoice" class="callout callout-warn mt-3">
            در حال پردازش صدای مرجع… لطفا صبر کنید تا کامل شود.
          </p>
          <p v-if="hasVoice" class="callout callout-info mt-3 break-all">
            صدای ذخیره‌شده: <span dir="ltr">{{ voiceName || VOICE_ID }}</span>
          </p>
        </section>
      </div>

      <div class="space-y-4 lg:col-span-3">
        <section class="card p-5 sm:p-6">
          <div class="flex items-start gap-3">
            <span class="icon-tile tile-sky h-11 w-11 rounded-xl">
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"
                />
              </svg>
            </span>
            <div>
              <h2 class="text-base font-bold">متن</h2>
              <p class="mt-0.5 text-xs leading-6 text-slate-500 dark:text-slate-400">
                متن فارسی خود را وارد کنید تا به گفتار تبدیل شود.
              </p>
            </div>
          </div>

          <textarea
            v-model="text"
            :disabled="processingVoice"
            dir="auto"
            rows="6"
            :maxlength="MAX_TEXT_CHARS"
            aria-label="متن"
            class="input mt-4 min-h-36 resize-y leading-8"
          />

          <div class="mt-4 grid gap-4 sm:grid-cols-2">
            <div class="block">
              <span class="label mb-1.5 block">حالت</span>
              <AppSelect
                v-model="mode"
                aria-label="حالت"
                :options="[
                  { value: 'split', label: 'جداسازی عبارت‌ها' },
                  { value: 'pack', label: 'بسته‌بندی فشرده' },
                ]"
                :disabled="processingVoice"
              />
            </div>
            <label class="block">
              <span class="label mb-1.5 flex items-center justify-between gap-2">
                سرعت
                <span class="badge">{{ pace.toFixed(2) }}</span>
              </span>
              <input
                v-model.number="pace"
                type="range"
                :min="MIN_PACE"
                :max="MAX_PACE"
                step="0.05"
                class="mt-3 h-2 w-full cursor-pointer"
              />
            </label>
          </div>

          <button
            type="button"
            class="btn btn-primary mt-5 w-full sm:w-auto"
            :disabled="!canSynthesize || processingVoice"
            @click="synthesize"
          >
            <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z"
              />
            </svg>
            {{ busy ? 'در حال پردازش...' : 'ساخت گفتار' }}
          </button>

          <div v-if="task" class="mt-4 space-y-2" role="status" aria-live="polite">
            <div class="progress-track">
              <div class="progress-bar" :style="{ width: taskPercent + '%' }" />
            </div>
            <p class="field-hint">{{ task.label }} · {{ taskPercent }}%</p>
          </div>
        </section>

        <p v-if="errorMessage" role="alert" class="callout callout-error">
          {{ errorMessage }}
        </p>

        <section v-if="playerUrl" class="card space-y-4 p-5 sm:p-6">
          <div class="flex items-center gap-3">
            <span class="icon-tile tile-emerald h-11 w-11 rounded-xl">
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
            </span>
            <div>
              <h2 class="text-base font-bold">خروجی صوتی آماده است</h2>
              <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">فایل خروجی را پخش یا دانلود کنید.</p>
            </div>
          </div>
          <audio :src="playerUrl" controls class="audio-player" />
          <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <a v-if="mp3Url" :href="mp3Url" :download="outputName" class="btn btn-primary w-full sm:w-auto">
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3"
                />
              </svg>
              دانلود MP3 ({{ formatBytes(mp3Size) }})
            </a>
            <a v-if="wavUrl" :href="wavUrl" :download="wavName" class="btn btn-secondary w-full sm:w-auto">
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3"
                />
              </svg>
              دانلود WAV ({{ formatBytes(wavSize) }})
            </a>
          </div>
        </section>
      </div>
    </div>
    </div>
  </ToolTabs>
</template>
