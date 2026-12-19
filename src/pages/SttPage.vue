<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import HistoryList from '@/components/HistoryList.vue'
import { decodeToMono } from '@/lib/audio/resample'
import { formatBytes } from '@/lib/format'
import type { SttEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { baseName, downloadBlob } from '@/lib/splitter/client'
import { MicrophoneCapture } from '@/lib/stt/microphone'
import {
  STT_ENGINES,
  STT_EXECUTION_PROFILES,
  STT_LANGUAGES,
  STT_MODEL_ID,
  STT_SAMPLE_RATE,
  type ExecutionProfile,
  type SttEngine,
  type SttMode,
} from '@/lib/stt/protocol'
import { STT_CANCELLED_MESSAGE, SttClient, type SttProgress } from '@/lib/stt/client'
import {
  TINYASR_CANCELLED_MESSAGE,
  TinyAsrClient,
  type TinyAsrProgress,
} from '@/lib/stt/tinyasrClient'
import {
  TINYASR_LANGUAGE,
  TINYASR_MODEL_ID,
  wordsToText,
  type TinyAsrEvent,
  type TinyAsrWord,
} from '@/lib/stt/tinyasrProtocol'
import { requestPersistentStorage } from '@/lib/storageEstimate'
import { performanceLog } from '@/lib/system/performanceLog'

const DEFAULT_PROFILE: ExecutionProfile = 'balanced'
const DEFAULT_LANGUAGE = 'persian'
const DEFAULT_ENGINE: SttEngine = 'tinyasr'
const MODEL_WEIGHT = 0.35
const TINYASR_MODEL_WEIGHT = 0.2
const COPY_RESET_MS = 1800
const LIVE_SOURCE_NAME = 'ضبط زنده'
const LIVE_OUTPUT_NAME = 'live-transcript.txt'

const route = useRoute()
const router = useRouter()
const whisperClient = new SttClient()
const tinyFileClient = new TinyAsrClient()
const tinyLiveClient = new TinyAsrClient()

const mode = ref<SttMode>('file')
const engine = ref<SttEngine>(DEFAULT_ENGINE)

const fileInput = ref<HTMLInputElement | null>(null)
const selectedFile = ref<File | null>(null)
const sourceName = ref('')
const fileBytes = ref(0)
const durationSeconds = ref<number | null>(null)
const profile = ref<ExecutionProfile>(DEFAULT_PROFILE)
const language = ref<string | null>(DEFAULT_LANGUAGE)

const busy = ref(false)
const liveActive = ref(false)
const livePhase = ref<'idle' | 'starting' | 'stopping'>('idle')
const statusMessage = ref('')
const progressFraction = ref(0)
const windowProgress = ref<{ done: number; total: number } | null>(null)

const liveWords = ref<TinyAsrWord[]>([])
const liveOpenWords = ref<TinyAsrWord[]>([])
const liveTailWords = ref<TinyAsrWord[]>([])
const liveDurationSeconds = ref(0)

const resultText = ref('')
const outputName = ref('')
const copied = ref(false)
const errorMessage = ref('')
const resultEngine = ref<SttEngine>(DEFAULT_ENGINE)
const resultMode = ref<SttMode>('file')

let currentEntryId: number | null = null
let copiedTimer: ReturnType<typeof setTimeout> | null = null
let resumeSequence = 0
let liveCapture: MicrophoneCapture | null = null
let liveSampleCount = 0
let liveToken = 0

const locked = computed(() => busy.value || liveActive.value)
const canStart = computed(() => selectedFile.value !== null && !locked.value)
const hasResult = computed(() => resultText.value.trim().length > 0)
const progressPercent = computed(() => Math.round(Math.min(1, Math.max(0, progressFraction.value)) * 100))
const saveButtonLabel = computed(() => (currentEntryId === null ? 'ذخیره در تاریخچه' : 'ذخیره تغییرات'))
const liveStartLabel = computed(() => {
  if (livePhase.value === 'starting') return 'در حال آماده‌سازی...'
  if (livePhase.value === 'stopping') return 'در حال نهایی‌سازی...'
  return 'شروع ضبط زنده'
})
const liveTranscript = computed(() =>
  wordsToText([...liveWords.value, ...liveOpenWords.value, ...liveTailWords.value]),
)

whisperClient.onProgress = (progress: SttProgress) => {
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

function applyTinyProgress(progress: TinyAsrProgress, allowDecode: boolean): void {
  switch (progress.kind) {
    case 'model': {
      const fraction = progress.total > 0 ? Math.min(1, progress.loaded / progress.total) : 0
      progressFraction.value = TINYASR_MODEL_WEIGHT * fraction
      statusMessage.value =
        progress.total > 0
          ? `در حال دانلود مدل TinyASR (${Math.round(fraction * 100)}%)`
          : 'در حال دانلود مدل TinyASR...'
      break
    }
    case 'decode': {
      if (!allowDecode) return
      const fraction = Math.min(1, Math.max(0, progress.done))
      progressFraction.value = TINYASR_MODEL_WEIGHT + (1 - TINYASR_MODEL_WEIGHT) * fraction
      statusMessage.value = 'در حال تشخیص گفتار...'
      break
    }
    case 'status':
      statusMessage.value = progress.message
      break
  }
}

tinyFileClient.onProgress = (progress: TinyAsrProgress) => applyTinyProgress(progress, true)
tinyLiveClient.onProgress = (progress: TinyAsrProgress) => {
  if (mode.value === 'live' && busy.value) applyTinyProgress(progress, false)
}

function applyLiveEvents(events: readonly TinyAsrEvent[], reset: boolean): void {
  let words = reset ? [] : [...liveWords.value]
  let open = reset ? [] : [...liveOpenWords.value]
  let tail = reset ? [] : [...liveTailWords.value]

  for (const event of events) {
    switch (event.type) {
      case 'commit':
        words = [...words, ...event.words]
        open = []
        tail = []
        break
      case 'replace':
        words = [...event.words]
        open = []
        tail = []
        break
      case 'partial':
        open = [...event.open]
        tail = [...event.tail]
        break
      case 'language':
        break
    }
  }

  liveWords.value = words
  liveOpenWords.value = open
  liveTailWords.value = tail
}

tinyLiveClient.onEvents = (events, reset) => {
  applyLiveEvents(events, reset)
}

tinyLiveClient.onError = (message: string) => {
  if (mode.value === 'live' && (liveActive.value || busy.value)) {
    liveToken += 1
    liveActive.value = false
    livePhase.value = 'idle'
    busy.value = false
    progressFraction.value = 0
    windowProgress.value = null
    void stopMicrophone()
    tinyLiveClient.terminate()
    errorMessage.value = message
    statusMessage.value = ''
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

function isCancelled(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message === STT_CANCELLED_MESSAGE || error.message === TINYASR_CANCELLED_MESSAGE)
  )
}

function describeMicrophoneError(error: unknown): string {
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return 'دسترسی به میکروفون داده نشد. لطفاً از تنظیمات مرورگر اجازه دسترسی به میکروفون را فعال کنید.'
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return 'میکروفونی در دستگاه پیدا نشد.'
      case 'NotReadableError':
      case 'TrackStartError':
        return 'میکروفون در دسترس نیست یا توسط برنامه دیگری استفاده می‌شود.'
      case 'SecurityError':
        return 'استفاده از میکروفون در این محیط امن ممکن نیست.'
      case 'AbortError':
        return 'راه‌اندازی میکروفون لغو شد.'
    }
  }
  if (error instanceof Error && error.message) return error.message
  return 'راه‌اندازی میکروفون ممکن نشد.'
}

function resetResult(): void {
  resultText.value = ''
  outputName.value = ''
  durationSeconds.value = null
  currentEntryId = null
  clearCopied()
}

function resetLiveTranscript(): void {
  liveWords.value = []
  liveOpenWords.value = []
  liveTailWords.value = []
  liveDurationSeconds.value = 0
  liveSampleCount = 0
}

async function stopMicrophone(): Promise<void> {
  const capture = liveCapture
  liveCapture = null
  if (capture) await capture.stop()
}

function clearFileInput(): void {
  if (fileInput.value) fileInput.value.value = ''
}

function selectMode(next: SttMode): void {
  if (locked.value || mode.value === next) return
  mode.value = next
  errorMessage.value = ''
  statusMessage.value = ''
  progressFraction.value = 0
  windowProgress.value = null
  resetLiveTranscript()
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

async function startFile(): Promise<void> {
  const file = selectedFile.value
  if (!file || locked.value) return

  errorMessage.value = ''
  resetResult()
  const chosenEngine = engine.value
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
    let text = ''

    if (chosenEngine === 'tinyasr') {
      progressFraction.value = 0
      const result = await tinyFileClient.transcribeFile(audio)
      text = result.text
      statusMessage.value = 'تشخیص با TinyASR کامل شد.'
    } else {
      const result = await whisperClient.transcribe({
        audio,
        sampleRate: STT_SAMPLE_RATE,
        modelId: STT_MODEL_ID,
        language: language.value,
        profile: profile.value,
      })
      text = result.text
      statusMessage.value =
        result.device === 'webgpu' ? 'تشخیص با WebGPU کامل شد.' : 'تشخیص با WASM کامل شد.'
    }

    performanceLog.record('stt', seconds, performance.now() - startedAt)

    durationSeconds.value = seconds
    resultText.value = text
    outputName.value = `${baseName(file.name)}-transcript.txt`
    progressFraction.value = 1
    windowProgress.value = null
    resultEngine.value = chosenEngine
    resultMode.value = 'file'
    await saveHistory(file.name, text)
  } catch (error) {
    windowProgress.value = null
    if (isCancelled(error)) {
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

function cancelFile(): void {
  if (!busy.value || mode.value !== 'file') return
  whisperClient.cancel()
  tinyFileClient.cancel()
}

async function startLive(): Promise<void> {
  if (locked.value) return

  errorMessage.value = ''
  resetResult()
  resetLiveTranscript()
  const token = ++liveToken
  livePhase.value = 'starting'
  busy.value = true
  progressFraction.value = 0
  windowProgress.value = null
  statusMessage.value = 'در حال آماده‌سازی موتور TinyASR...'

  try {
    await requestPersistentStorage()
    await tinyLiveClient.startLive()
    if (token !== liveToken) return

    progressFraction.value = 1
    statusMessage.value = 'در حال فعال‌سازی میکروفون...'
    const capture = new MicrophoneCapture()
    liveCapture = capture
    await capture.start({
      onChunk: (chunk) => {
        if (token !== liveToken) return
        liveSampleCount += chunk.length
        liveDurationSeconds.value = liveSampleCount / STT_SAMPLE_RATE
        tinyLiveClient.pushAudio(chunk)
      },
      onNotice: (message) => {
        if (token === liveToken && liveActive.value) statusMessage.value = message
      },
    })
    if (token !== liveToken) {
      await capture.stop()
      return
    }

    liveActive.value = true
    busy.value = false
    livePhase.value = 'idle'
    statusMessage.value = ''
  } catch (error) {
    if (token !== liveToken) return
    livePhase.value = 'idle'
    liveActive.value = false
    busy.value = false
    await stopMicrophone()
    tinyLiveClient.terminate()
    if (isCancelled(error)) {
      statusMessage.value = 'ضبط زنده لغو شد.'
    } else {
      console.error(error)
      errorMessage.value = describeMicrophoneError(error)
      statusMessage.value = ''
    }
  }
}

async function stopLive(): Promise<void> {
  if (!liveActive.value) return
  const token = liveToken
  liveActive.value = false
  livePhase.value = 'stopping'
  busy.value = true
  statusMessage.value = 'در حال نهایی‌سازی متن...'

  await stopMicrophone()
  try {
    await tinyLiveClient.stopLive()
    if (token !== liveToken) return

    const text = liveTranscript.value.trim()
    durationSeconds.value = liveDurationSeconds.value
    if (text) {
      sourceName.value = LIVE_SOURCE_NAME
      fileBytes.value = 0
      resultText.value = text
      outputName.value = LIVE_OUTPUT_NAME
      resultEngine.value = 'tinyasr'
      resultMode.value = 'live'
      statusMessage.value = 'ضبط زنده کامل شد.'
      await saveHistory(LIVE_SOURCE_NAME, text)
    } else {
      statusMessage.value = 'متنی تشخیص داده نشد.'
    }
  } catch (error) {
    if (token !== liveToken) return
    if (isCancelled(error)) {
      statusMessage.value = 'ضبط زنده لغو شد.'
    } else {
      console.error(error)
      errorMessage.value = describeMicrophoneError(error)
      statusMessage.value = ''
    }
  } finally {
    if (token === liveToken) {
      busy.value = false
      livePhase.value = 'idle'
    }
  }
}

function cancelLive(): void {
  if (!liveActive.value && livePhase.value === 'idle') return
  liveToken += 1
  liveActive.value = false
  livePhase.value = 'idle'
  busy.value = false
  progressFraction.value = 0
  windowProgress.value = null
  void stopMicrophone()
  tinyLiveClient.cancel()
  resetLiveTranscript()
  statusMessage.value = 'ضبط زنده لغو شد.'
}

async function saveHistory(source: string, text: string): Promise<void> {
  try {
    await requestPersistentStorage()
    const savedEngine = resultEngine.value
    const state: SttEntryState = {
      text,
      profile: profile.value,
      language: savedEngine === 'tinyasr' ? TINYASR_LANGUAGE : language.value,
      modelId: savedEngine === 'tinyasr' ? TINYASR_MODEL_ID : STT_MODEL_ID,
      outputName: outputName.value,
      sourceName: source,
      fileBytes: fileBytes.value,
      durationSeconds: durationSeconds.value,
      engine: savedEngine,
      mode: resultMode.value,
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
  if (locked.value || !hasResult.value) return
  errorMessage.value = ''
  const name = outputName.value || `${baseName(sourceName.value || 'transcript')}-transcript.txt`
  outputName.value = name
  await saveHistory(sourceName.value || 'ویس', resultText.value.trim())
}

async function resumeEntry(id: number): Promise<void> {
  if (id === currentEntryId || locked.value) return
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
    resetLiveTranscript()
    selectedFile.value = null
    clearFileInput()
    sourceName.value =
      typeof state.sourceName === 'string' && state.sourceName ? state.sourceName : entry.sourceName
    fileBytes.value = typeof state.fileBytes === 'number' ? state.fileBytes : 0
    durationSeconds.value = typeof state.durationSeconds === 'number' ? state.durationSeconds : null
    resultText.value = state.text
    outputName.value =
      typeof state.outputName === 'string' && state.outputName
        ? state.outputName
        : (entry.outputs[0] ?? 'transcript.txt')
    profile.value = isExecutionProfile(state.profile) ? state.profile : DEFAULT_PROFILE
    const savedLanguage = state.language
    language.value =
      savedLanguage === null ||
      (typeof savedLanguage === 'string' && STT_LANGUAGES.some((option) => option.code === savedLanguage))
        ? savedLanguage
        : DEFAULT_LANGUAGE

    const resolvedEngine: SttEngine =
      state.engine === 'tinyasr'
        ? 'tinyasr'
        : state.engine === 'whisper'
          ? 'whisper'
          : state.modelId === TINYASR_MODEL_ID
            ? 'tinyasr'
            : 'whisper'
    const resolvedMode: SttMode =
      resolvedEngine === 'tinyasr' && state.mode === 'live' ? 'live' : 'file'

    engine.value = resolvedEngine
    mode.value = resolvedMode
    resultEngine.value = resolvedEngine
    resultMode.value = resolvedMode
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
  liveToken += 1
  clearCopied()
  whisperClient.terminate()
  tinyFileClient.terminate()
  tinyLiveClient.terminate()
  void stopMicrophone()
})
</script>

<template>
  <section class="space-y-6 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
    <header>
      <h1 class="text-2xl font-bold">تبدیل ویس به متن فارسی</h1>
      <p class="mt-1 text-sm text-slate-600 dark:text-slate-400">
        ویس یا فایل صوتی خود را به متن قابل ویرایش تبدیل کنید یا به‌صورت زنده و هم‌زمان صحبت کنید تا متن نوشته شود. همه پردازش‌ها داخل سیستم و آفلاین انجام می‌شود و مدل فقط بار اول دانلود می‌شود.
      </p>
    </header>

    <div class="flex flex-wrap gap-2" role="tablist" aria-label="روش تبدیل">
      <button
        type="button"
        role="tab"
        :aria-selected="mode === 'file'"
        :disabled="locked"
        class="rounded-lg px-4 py-2 text-sm font-medium transition disabled:opacity-50"
        :class="
          mode === 'file'
            ? 'bg-emerald-600 text-white'
            : 'border border-slate-300 dark:border-slate-700'
        "
        @click="selectMode('file')"
      >
        تبدیل فایل صوتی
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="mode === 'live'"
        :disabled="locked"
        class="rounded-lg px-4 py-2 text-sm font-medium transition disabled:opacity-50"
        :class="
          mode === 'live'
            ? 'bg-emerald-600 text-white'
            : 'border border-slate-300 dark:border-slate-700'
        "
        @click="selectMode('live')"
      >
        ضبط زنده (دیکته)
      </button>
    </div>

    <div
      v-if="mode === 'file'"
      class="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800"
    >
      <h2 class="font-semibold">فایل صوتی</h2>
      <p class="text-sm text-slate-600 dark:text-slate-400">
        یک فایل صوتی (مثل MP3، WAV، M4A، OGG یا FLAC) انتخاب کنید.
      </p>
      <input
        ref="fileInput"
        type="file"
        accept="audio/*,.m4a,.mp3,.wav,.ogg,.flac,.opus,.webm"
        :disabled="locked"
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

      <label class="block text-sm">
        مدل تشخیص گفتار
        <select
          v-model="engine"
          :disabled="locked"
          class="mt-1 w-full rounded-lg border border-slate-300 bg-transparent p-2 dark:border-slate-700"
        >
          <option v-for="option in STT_ENGINES" :key="option.id" :value="option.id">
            {{ option.label }}
          </option>
        </select>
      </label>

      <div v-if="engine === 'whisper'" class="grid gap-3 sm:grid-cols-2">
        <label class="block text-sm">
          حالت اجرا
          <select
            v-model="profile"
            :disabled="locked"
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
            :disabled="locked"
            class="mt-1 w-full rounded-lg border border-slate-300 bg-transparent p-2 dark:border-slate-700"
          >
            <option v-for="option in STT_LANGUAGES" :key="option.label" :value="option.code">
              {{ option.label }}
            </option>
          </select>
        </label>
      </div>
      <p v-if="engine === 'whisper'" class="text-xs text-slate-500 dark:text-slate-400">
        این مدل برای زبان فارسی بهینه شده و دقت بالاتری دارد؛ روی دستگاه‌های ضعیف ممکن است کند باشد.
      </p>
      <p v-else class="text-xs text-slate-500 dark:text-slate-400">
        مدل سبک TinyASR فارسی (حدود ۳۶ مگابایت) بدون نیاز به WebGPU اجرا می‌شود و برای دستگاه‌های ضعیف مناسب است. بار اول دانلود و سپس در مرورگر ذخیره می‌شود.
      </p>

      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="rounded-lg bg-emerald-600 px-4 py-2 text-sm text-white disabled:opacity-50"
          :disabled="!canStart"
          @click="startFile"
        >
          {{ busy ? 'در حال تشخیص...' : 'تبدیل به متن' }}
        </button>
        <button
          v-if="busy"
          type="button"
          class="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700"
          @click="cancelFile"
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

    <div v-else class="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
      <h2 class="font-semibold">ضبط زنده و دیکته</h2>
      <p class="text-sm text-slate-600 dark:text-slate-400">
        با میکروفون صحبت کنید تا متن هم‌زمان با صحبت شما نوشته شود. مدل سبک TinyASR فارسی (حدود ۳۶ مگابایت) بار اول دانلود و سپس در مرورگر ذخیره می‌شود.
      </p>

      <div
        class="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-950/40"
        aria-live="polite"
      >
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span v-if="liveActive" class="inline-flex items-center gap-2 font-medium text-red-600 dark:text-red-400">
            <span class="h-2 w-2 animate-pulse rounded-full bg-red-600" aria-hidden="true" />
            در حال ضبط
          </span>
          <span v-else-if="!busy" class="text-slate-500">آماده ضبط</span>
          <span v-else class="text-slate-500">{{ statusMessage }}</span>
          <span v-if="liveActive || liveDurationSeconds > 0" class="text-slate-500" dir="ltr">
            {{ formatDuration(liveDurationSeconds) }}
          </span>
        </div>
        <p
          v-if="liveTranscript"
          dir="auto"
          class="whitespace-pre-wrap leading-8 text-slate-900 dark:text-slate-100"
        >
          {{ liveTranscript }}
        </p>
        <p v-else-if="liveActive" class="text-sm text-slate-500">
          در حال گوش دادن... صحبت کنید.
        </p>
        <p v-else class="text-sm text-slate-500">
          برای شروع دیکته، دکمه «شروع ضبط زنده» را بزنید. متن هم‌زمان با صحبت شما اینجا نمایش داده می‌شود.
        </p>
        <p v-if="liveActive && statusMessage" class="mt-2 text-xs text-slate-500">
          {{ statusMessage }}
        </p>
      </div>

      <div class="flex flex-wrap gap-2">
        <template v-if="liveActive">
          <button
            type="button"
            class="rounded-lg bg-red-600 px-4 py-2 text-sm text-white disabled:opacity-50"
            @click="stopLive"
          >
            توقف و تبدیل به متن
          </button>
          <button
            type="button"
            class="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700"
            @click="cancelLive"
          >
            لغو ضبط
          </button>
        </template>
        <template v-else>
          <button
            type="button"
            class="rounded-lg bg-emerald-600 px-4 py-2 text-sm text-white disabled:opacity-50"
            :disabled="locked"
            @click="startLive"
          >
            {{ liveStartLabel }}
          </button>
          <button
            v-if="busy"
            type="button"
            class="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700"
            @click="cancelLive"
          >
            لغو
          </button>
        </template>
      </div>

      <div v-if="busy && mode === 'live'" class="space-y-1" role="status" aria-live="polite">
        <div class="h-2 overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
          <div class="h-full bg-emerald-600 transition-all" :style="{ width: progressPercent + '%' }" />
        </div>
        <p class="text-xs text-slate-500">{{ statusMessage }} · {{ progressPercent }}%</p>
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
