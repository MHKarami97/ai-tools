<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import HistoryList from '@/components/HistoryList.vue'
import { decodeToMono } from '@/lib/audio/resample'
import { formatBytes } from '@/lib/format'
import type { SttEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { baseName, downloadBlob } from '@/lib/splitter/client'
import {
  STT_EXECUTION_PROFILES,
  STT_LANGUAGES,
  STT_MODEL_ID,
  STT_SAMPLE_RATE,
  type ExecutionProfile,
} from '@/lib/stt/protocol'
import { STT_CANCELLED_MESSAGE, SttClient, type SttProgress } from '@/lib/stt/client'
import { requestPersistentStorage } from '@/lib/storageEstimate'
import { performanceLog } from '@/lib/system/performanceLog'

const DEFAULT_PROFILE: ExecutionProfile = 'balanced'
const DEFAULT_LANGUAGE = 'persian'
const MODEL_WEIGHT = 0.35
const COPY_RESET_MS = 1800

const route = useRoute()
const router = useRouter()
const client = new SttClient()

const fileInput = ref<HTMLInputElement | null>(null)
const selectedFile = ref<File | null>(null)
const sourceName = ref('')
const fileBytes = ref(0)
const durationSeconds = ref<number | null>(null)
const profile = ref<ExecutionProfile>(DEFAULT_PROFILE)
const language = ref<string | null>(DEFAULT_LANGUAGE)

const busy = ref(false)
const statusMessage = ref('')
const progressFraction = ref(0)
const windowProgress = ref<{ done: number; total: number } | null>(null)

const resultText = ref('')
const outputName = ref('')
const copied = ref(false)
const errorMessage = ref('')

let currentEntryId: number | null = null
let copiedTimer: ReturnType<typeof setTimeout> | null = null
let resumeSequence = 0

const canStart = computed(() => selectedFile.value !== null && !busy.value)
const hasResult = computed(() => resultText.value.trim().length > 0)
const progressPercent = computed(() => Math.round(Math.min(1, Math.max(0, progressFraction.value)) * 100))
const saveButtonLabel = computed(() => (currentEntryId === null ? 'ذخیره در تاریخچه' : 'ذخیره تغییرات'))

client.onProgress = (progress: SttProgress) => {
  switch (progress.kind) {
    case 'model': {
      const fraction = progress.total > 0 ? Math.min(1, progress.loaded / progress.total) : 0
      progressFraction.value = MODEL_WEIGHT * fraction
      statusMessage.value = `در حال دانلود مدل (${Math.round(fraction * 100)}%)`
      break
    }
    case 'decode': {
      const fraction = progress.total > 0 ? Math.min(1, progress.done / progress.total) : 0
      progressFraction.value = MODEL_WEIGHT + (1 - MODEL_WEIGHT) * fraction
      windowProgress.value = { done: progress.done, total: progress.total }
      break
    }
    case 'status':
      statusMessage.value = progress.message
      break
  }
}

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${minutes}:${String(rest).padStart(2, '0')}`
}

function clearCopied(): void {
  copied.value = false
  if (copiedTimer !== null) {
    clearTimeout(copiedTimer)
    copiedTimer = null
  }
}

function isExecutionProfile(value: unknown): value is ExecutionProfile {
  return STT_EXECUTION_PROFILES.some((option) => option.id === value)
}

function resetResult(): void {
  resultText.value = ''
  outputName.value = ''
  durationSeconds.value = null
  currentEntryId = null
  clearCopied()
}

function clearFileInput(): void {
  if (fileInput.value) fileInput.value.value = ''
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] ?? null
  errorMessage.value = ''
  resetResult()
  selectedFile.value = file
  sourceName.value = file?.name ?? ''
  fileBytes.value = file?.size ?? 0
  if (route.query.resume !== undefined) {
    void router.replace({ query: {} })
  }
}

async function start(): Promise<void> {
  const file = selectedFile.value
  if (!file || busy.value) return

  errorMessage.value = ''
  resetResult()
  busy.value = true
  statusMessage.value = 'در حال خواندن فایل صوتی...'
  progressFraction.value = 0
  windowProgress.value = null

  const startedAt = performance.now()
  try {
    await requestPersistentStorage()
    let audio: Float32Array
    try {
      audio = await decodeToMono(file, STT_SAMPLE_RATE)
    } catch (error) {
      console.error(error)
      throw new Error('خواندن فایل صوتی ممکن نشد. قالب فایل پشتیبانی نمی‌شود.')
    }

    const seconds = audio.length / STT_SAMPLE_RATE
    const result = await client.transcribe({
      audio,
      sampleRate: STT_SAMPLE_RATE,
      modelId: STT_MODEL_ID,
      language: language.value,
      profile: profile.value,
    })
    performanceLog.record('stt', seconds, performance.now() - startedAt)

    durationSeconds.value = seconds
    resultText.value = result.text
    outputName.value = `${baseName(file.name)}-transcript.txt`
    progressFraction.value = 1
    windowProgress.value = null
    statusMessage.value = result.device === 'webgpu' ? 'تشخیص با WebGPU کامل شد.' : 'تشخیص با WASM کامل شد.'
    await saveHistory(file.name, result.text)
  } catch (error) {
    windowProgress.value = null
    if (error instanceof Error && error.message === STT_CANCELLED_MESSAGE) {
      statusMessage.value = 'تشخیص لغو شد.'
    } else {
      console.error(error)
      errorMessage.value = error instanceof Error ? error.message : String(error)
      statusMessage.value = ''
    }
  } finally {
    busy.value = false
  }
}

function cancel(): void {
  if (!busy.value) return
  client.cancel()
}

async function saveHistory(source: string, text: string): Promise<void> {
  try {
    await requestPersistentStorage()
    const state: SttEntryState = {
      text,
      profile: profile.value,
      language: language.value,
      modelId: STT_MODEL_ID,
      outputName: outputName.value,
      sourceName: source,
      fileBytes: fileBytes.value,
      durationSeconds: durationSeconds.value,
    }
    const summary = {
      sourceName: source,
      outputs: [outputName.value],
      stage: 'transcribed' as const,
      state,
    }
    if (currentEntryId === null) {
      currentEntryId = await historyStore.add({ kind: 'stt', ...summary })
    } else {
      await historyStore.update(currentEntryId, summary)
    }
    await router.replace({ query: { resume: String(currentEntryId) } })
  } catch (error) {
    console.error('History save failed', error)
  }
}

async function saveEdits(): Promise<void> {
  if (busy.value || !hasResult.value) return
  errorMessage.value = ''
  const name = outputName.value || `${baseName(sourceName.value || 'transcript')}-transcript.txt`
  outputName.value = name
  await saveHistory(sourceName.value || 'ویس', resultText.value.trim())
}

async function resumeEntry(id: number): Promise<void> {
  if (id === currentEntryId || busy.value) return
  const sequence = ++resumeSequence
  errorMessage.value = ''
  try {
    const entry = await historyStore.get(id)
    if (sequence !== resumeSequence) return
    const state = entry?.state as Partial<SttEntryState> | null | undefined
    if (!entry || entry.kind !== 'stt' || !state || typeof state.text !== 'string') {
      throw new Error('این مورد قابل ادامه نیست.')
    }

    resetResult()
    selectedFile.value = null
    clearFileInput()
    sourceName.value = typeof state.sourceName === 'string' && state.sourceName ? state.sourceName : entry.sourceName
    fileBytes.value = typeof state.fileBytes === 'number' ? state.fileBytes : 0
    durationSeconds.value = typeof state.durationSeconds === 'number' ? state.durationSeconds : null
    resultText.value = state.text
    outputName.value =
      typeof state.outputName === 'string' && state.outputName ? state.outputName : (entry.outputs[0] ?? 'transcript.txt')
    profile.value = isExecutionProfile(state.profile) ? state.profile : DEFAULT_PROFILE
    const savedLanguage = state.language
    language.value =
      savedLanguage === null || (typeof savedLanguage === 'string' && STT_LANGUAGES.some((option) => option.code === savedLanguage))
        ? savedLanguage
        : DEFAULT_LANGUAGE
    currentEntryId = id
  } catch (error) {
    if (sequence !== resumeSequence) return
    console.error(error)
    errorMessage.value = error instanceof Error ? error.message : String(error)
  }
}

async function copyText(): Promise<void> {
  if (!hasResult.value) return
  errorMessage.value = ''
  try {
    await navigator.clipboard.writeText(resultText.value)
    copied.value = true
    if (copiedTimer !== null) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copied.value = false
      copiedTimer = null
    }, COPY_RESET_MS)
  } catch (error) {
    console.error(error)
    errorMessage.value = 'کپی متن ناموفق بود.'
  }
}

function downloadText(): void {
  if (!hasResult.value) return
  const blob = new Blob([resultText.value], { type: 'text/plain;charset=utf-8' })
  downloadBlob(blob, outputName.value || 'transcript.txt')
}

watch(
  () => route.query.resume,
  (value) => {
    const id = Number(value)
    if (Number.isInteger(id) && id > 0) void resumeEntry(id)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  clearCopied()
  client.terminate()
})
</script>

<template>
  <section class="space-y-6 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
    <header>
      <h1 class="text-2xl font-bold">تبدیل ویس به متن فارسی</h1>
      <p class="mt-1 text-sm text-slate-600 dark:text-slate-400">
        ویس یا فایل صوتی خود را به متن قابل ویرایش تبدیل کنید. همه پردازش‌ها داخل مرورگر و آفلاین انجام می‌شود و مدل فقط بار اول دانلود می‌شود.
      </p>
    </header>

    <div class="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
      <h2 class="font-semibold">مدل</h2>
      <p class="text-sm text-slate-600 dark:text-slate-400">
        مدل <span dir="ltr">Whisper Large v3 Turbo Persian</span> (نسخه ONNX برای مرورگر). حجم دانلود مدل حدود ۵۶۰ تا ۷۶۰ مگابایت با WebGPU و حدود ۱ گیگابایت با WASM است و در حافظه مرورگر کش می‌شود.
      </p>
      <p class="text-xs text-slate-500 dark:text-slate-400">
        اجرای این مدل به حافظه و پردازش قابل توجهی نیاز دارد. اگر WebGPU در دسترس نباشد یا کار نکند، به‌صورت خودکار با WASM اجرا می‌شود.
      </p>
    </div>

    <div class="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
      <h2 class="font-semibold">فایل صوتی</h2>
      <p class="text-sm text-slate-600 dark:text-slate-400">
        یک فایل صوتی (مثل MP3، WAV، M4A، OGG یا FLAC) انتخاب کنید.
      </p>
      <input
        ref="fileInput"
        type="file"
        accept="audio/*,.m4a,.mp3,.wav,.ogg,.flac,.opus,.webm"
        :disabled="busy"
        aria-label="فایل صوتی"
        class="block w-full text-sm file:me-3 file:rounded-lg file:border-0 file:bg-emerald-600 file:px-3 file:py-1.5 file:text-white disabled:opacity-50"
        @change="onFileChange"
      />
      <p v-if="selectedFile" class="text-sm text-emerald-700 dark:text-emerald-400">
        <span dir="auto">{{ selectedFile.name }}</span> · {{ formatBytes(selectedFile.size) }}
      </p>
      <p v-else-if="sourceName" class="text-sm text-slate-600 dark:text-slate-400">
        متن بازیابی‌شده از: <span dir="auto">{{ sourceName }}</span>
      </p>

      <div class="grid gap-3 sm:grid-cols-2">
        <label class="block text-sm">
          حالت اجرا
          <select
            v-model="profile"
            :disabled="busy"
            class="mt-1 w-full rounded-lg border border-slate-300 bg-transparent p-2 dark:border-slate-700"
          >
            <option v-for="option in STT_EXECUTION_PROFILES" :key="option.id" :value="option.id">
              {{ option.label }}
            </option>
          </select>
        </label>
        <label class="block text-sm">
          زبان
          <select
            v-model="language"
            :disabled="busy"
            class="mt-1 w-full rounded-lg border border-slate-300 bg-transparent p-2 dark:border-slate-700"
          >
            <option v-for="option in STT_LANGUAGES" :key="option.label" :value="option.code">
              {{ option.label }}
            </option>
          </select>
        </label>
      </div>
      <p class="text-xs text-slate-500 dark:text-slate-400">
        این مدل برای زبان فارسی بهینه شده است.
      </p>

      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="rounded-lg bg-emerald-600 px-4 py-2 text-sm text-white disabled:opacity-50"
          :disabled="!canStart"
          @click="start"
        >
          {{ busy ? 'در حال تشخیص...' : 'تبدیل به متن' }}
        </button>
        <button
          v-if="busy"
          type="button"
          class="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700"
          @click="cancel"
        >
          لغو
        </button>
      </div>

      <div v-if="busy" class="space-y-1" role="status" aria-live="polite">
        <div class="h-2 overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
          <div class="h-full bg-emerald-600 transition-all" :style="{ width: progressPercent + '%' }" />
        </div>
        <p class="text-xs text-slate-500">{{ statusMessage }} · {{ progressPercent }}%</p>
        <p v-if="windowProgress" class="text-xs text-slate-500">
          بخش {{ windowProgress.done }} از {{ windowProgress.total }}
        </p>
      </div>
    </div>

    <p v-if="errorMessage" role="alert" class="rounded-lg bg-red-100 px-3 py-2 text-sm text-red-800">
      {{ errorMessage }}
    </p>

    <div
      v-if="resultText || outputName"
      class="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-semibold">متن تشخیص‌داده‌شده</h2>
        <span v-if="durationSeconds !== null" class="text-xs text-slate-500" dir="ltr">
          {{ formatDuration(durationSeconds) }}
        </span>
      </div>
      <textarea
        v-model="resultText"
        dir="auto"
        rows="8"
        aria-label="متن تشخیص‌داده‌شده"
        placeholder="متنی تشخیص داده نشد."
        class="w-full rounded-lg border border-slate-300 bg-transparent p-3 dark:border-slate-700"
      />
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
          :disabled="!hasResult"
          @click="copyText"
        >
          {{ copied ? 'کپی شد' : 'کپی متن' }}
        </button>
        <button
          type="button"
          class="rounded-lg border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-slate-700"
          :disabled="!hasResult"
          @click="downloadText"
        >
          دانلود متن (TXT)
        </button>
        <button
          v-if="!busy"
          type="button"
          class="rounded-lg border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-slate-700"
          :disabled="!hasResult"
          @click="saveEdits"
        >
          {{ saveButtonLabel }}
        </button>
      </div>
    </div>
  </section>

  <HistoryList kind="stt" title="تاریخچه تبدیل ویس به متن" source-label="فایل صوتی" />
</template>
