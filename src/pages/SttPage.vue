<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppSelect from '@/components/AppSelect.vue'
import ToolTabs from '@/components/ToolTabs.vue'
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
          ? `در حال دانلود مدل تشخیص گفتار (${Math.round(fraction * 100)}%)`
          : 'در حال دانلود مدل تشخیص گفتار...'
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
        return 'دسترسی به میکروفون داده نشد. لطفاً از تنظیمات سیستم اجازه دسترسی به میکروفون را فعال کنید.'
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
      statusMessage.value = 'تشخیص متن کامل شد.'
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
        result.device === 'webgpu' ? 'تشخیص روی کارت گرافیک کامل شد.' : 'تشخیص روی پردازنده کامل شد.'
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
  statusMessage.value = 'در حال آماده‌سازی موتور تشخیص گفتار...'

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
  <ToolTabs kind="stt" history-title="تاریخچه تبدیل ویس به متن" source-label="فایل صوتی">
    <div class="space-y-3">
      <header class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex items-start gap-3.5">
        <span class="icon-tile tile-sky mt-0.5">
          <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z"
            />
          </svg>
        </span>
        <div>
          <h1 class="page-title">تبدیل ویس به متن فارسی</h1>
          <p class="page-subtitle">
            ویس یا فایل صوتی خود را به متن قابل ویرایش تبدیل کنید یا به‌صورت زنده و هم‌زمان صحبت کنید تا متن نوشته شود. همه
            پردازش‌ها داخل سیستم و آفلاین انجام می‌شود و مدل فقط بار اول دانلود می‌شود.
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

    <section class="card mt-6 p-4 sm:p-6 lg:p-8">
      <div
        class="inline-flex w-full max-w-md rounded-2xl border border-slate-200/80 bg-slate-100/80 p-1.5 dark:border-white/10 dark:bg-white/5"
        role="tablist"
        aria-label="روش تبدیل"
      >
        <button
          type="button"
          role="tab"
          :aria-selected="mode === 'file'"
          :disabled="locked"
          class="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all disabled:opacity-50 sm:text-sm"
          :class="
            mode === 'file'
              ? 'bg-white text-emerald-700 shadow-md dark:bg-slate-800 dark:text-emerald-300'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
          "
          @click="selectMode('file')"
        >
          <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m.75 12l3 3m0 0l3-3m-3 3v-6m-1.5-9H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"
            />
          </svg>
          تبدیل فایل صوتی
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="mode === 'live'"
          :disabled="locked"
          class="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all disabled:opacity-50 sm:text-sm"
          :class="
            mode === 'live'
              ? 'bg-white text-emerald-700 shadow-md dark:bg-slate-800 dark:text-emerald-300'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
          "
          @click="selectMode('live')"
        >
          <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z"
            />
          </svg>
          ضبط زنده (دیکته)
        </button>
      </div>

      <div
        v-if="mode === 'file'"
        class="mt-5 grid gap-5 lg:grid-cols-5 lg:items-start"
      >
        <div class="space-y-4 lg:col-span-3">
          <div class="flex items-center gap-3">
            <span class="icon-tile tile-soft h-11 w-11 rounded-xl">
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M19.114 5.636a9 9 0 010 12.728M16.463 8.288a5.25 5.25 0 010 7.424M6.75 8.25l4.72-4.72a.75.75 0 011.28.53v15.88a.75.75 0 01-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.01 9.01 0 012.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75z"
                />
              </svg>
            </span>
            <div>
              <h2 class="text-base font-bold">فایل صوتی</h2>
              <p class="mt-0.5 text-xs leading-6 text-slate-500 dark:text-slate-400">
                یک فایل صوتی (مثل MP3، WAV، M4A، OGG یا FLAC) انتخاب کنید.
              </p>
            </div>
          </div>

          <input
            ref="fileInput"
            type="file"
            accept="audio/*,.m4a,.mp3,.wav,.ogg,.flac,.opus,.webm"
            :disabled="locked"
            aria-label="فایل صوتی"
            class="file-input"
            @change="onFileChange"
          />

          <p v-if="selectedFile" class="callout callout-info break-all">
            <span dir="auto" class="font-semibold">{{ selectedFile.name }}</span> · {{ formatBytes(selectedFile.size) }}
          </p>
          <p v-else-if="sourceName" class="text-sm text-slate-600 dark:text-slate-300">
            متن بازیابی‌شده از: <span dir="auto" class="font-semibold">{{ sourceName }}</span>
          </p>

          <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <button
              type="button"
              class="btn btn-primary w-full sm:w-auto"
              :disabled="!canStart"
              @click="startFile"
            >
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z"
                />
              </svg>
              {{ busy ? 'در حال تشخیص...' : 'تبدیل به متن' }}
            </button>
            <button v-if="busy" type="button" class="btn btn-secondary w-full sm:w-auto" @click="cancelFile">
              لغو
            </button>
          </div>

          <div v-if="busy" class="card-soft space-y-2 p-4" role="status" aria-live="polite">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="font-semibold text-slate-600 dark:text-slate-300">{{ statusMessage }}</span>
              <span class="text-slate-500">{{ progressPercent }}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-bar" :style="{ width: progressPercent + '%' }" />
            </div>
            <p v-if="windowProgress" class="field-hint">
              بخش {{ windowProgress.done }} از {{ windowProgress.total }}
            </p>
          </div>
        </div>

        <div class="card-soft space-y-4 p-4 sm:p-5 lg:col-span-2">
          <div class="block">
            <span class="label mb-1.5 block">مدل تشخیص گفتار</span>
            <AppSelect
              v-model="engine"
              aria-label="مدل تشخیص گفتار"
              :disabled="locked"
              :options="STT_ENGINES.map((option) => ({ value: option.id, label: option.label }))"
            />
          </div>

          <div v-if="engine === 'whisper'" class="grid gap-4 sm:grid-cols-2">
            <div class="block">
              <span class="label mb-1.5 block">حالت اجرا</span>
              <AppSelect
                v-model="profile"
                aria-label="حالت اجرا"
                :disabled="locked"
                :options="STT_EXECUTION_PROFILES.map((option) => ({ value: option.id, label: option.label }))"
              />
            </div>
            <div class="block">
              <span class="label mb-1.5 block">زبان</span>
              <AppSelect
                v-model="language"
                aria-label="زبان"
                :disabled="locked"
                :options="STT_LANGUAGES.map((option) => ({ value: option.code, label: option.label }))"
              />
            </div>
          </div>
          <p v-if="engine === 'whisper'" class="field-hint">
            این مدل برای زبان فارسی بهینه شده و دقت بالاتری دارد؛ روی دستگاه‌های ضعیف ممکن است کند باشد.
          </p>
          <p v-else class="field-hint">
            مدل سبک تشخیص گفتار فارسی (حدود ۳۶ مگابایت) بدون نیاز به کارت گرافیک اجرا می‌شود و برای دستگاه‌های ضعیف مناسب است. بار
            اول دانلود و سپس در سیستم ذخیره می‌شود.
          </p>
        </div>
      </div>

      <div v-else class="mt-5 space-y-4">
        <div class="flex items-center gap-3">
          <span class="icon-tile tile-soft h-11 w-11 rounded-xl">
            <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z"
              />
            </svg>
          </span>
          <div>
            <h2 class="text-base font-bold">ضبط زنده و دیکته</h2>
            <p class="mt-0.5 text-xs leading-6 text-slate-500 dark:text-slate-400">
              با میکروفون صحبت کنید تا متن هم‌زمان با صحبت شما نوشته شود. مدل سبک تشخیص گفتار فارسی (حدود ۳۶ مگابایت) بار
              اول دانلود و سپس در سیستم ذخیره می‌شود.
            </p>
          </div>
        </div>

        <div
          class="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-slate-50/80 p-4 dark:border-white/10 dark:bg-slate-950/40"
          aria-live="polite"
        >
          <div class="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span v-if="liveActive" class="inline-flex items-center gap-2 font-bold text-red-600 dark:text-red-400">
              <span class="h-2 w-2 animate-pulse rounded-full bg-red-500" aria-hidden="true" />
              در حال ضبط
            </span>
            <span v-else-if="!busy" class="text-slate-500">آماده ضبط</span>
            <span v-else class="text-slate-500">{{ statusMessage }}</span>
            <span v-if="liveActive || liveDurationSeconds > 0" class="badge badge-muted" dir="ltr">
              {{ formatDuration(liveDurationSeconds) }}
            </span>
          </div>
          <p
            v-if="liveTranscript"
            dir="auto"
            class="whitespace-pre-wrap text-base leading-9 text-slate-900 dark:text-slate-100"
          >
            {{ liveTranscript }}
          </p>
          <p v-else-if="liveActive" class="text-sm text-slate-500">در حال گوش دادن... صحبت کنید.</p>
          <p v-else class="text-sm leading-8 text-slate-500">
            برای شروع دیکته، دکمه «شروع ضبط زنده» را بزنید. متن هم‌زمان با صحبت شما اینجا نمایش داده می‌شود.
          </p>
          <p v-if="liveActive && statusMessage" class="mt-2 text-xs text-slate-500">
            {{ statusMessage }}
          </p>
        </div>

        <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <template v-if="liveActive">
            <button
              type="button"
              class="btn btn-primary w-full sm:w-auto"
              @click="stopLive"
            >
              توقف و تبدیل به متن
            </button>
            <button type="button" class="btn btn-secondary w-full sm:w-auto" @click="cancelLive">
              لغو ضبط
            </button>
          </template>
          <template v-else>
            <button
              type="button"
              class="btn btn-primary w-full sm:w-auto"
              :disabled="locked"
              @click="startLive"
            >
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z"
                />
              </svg>
              {{ liveStartLabel }}
            </button>
            <button v-if="busy" type="button" class="btn btn-secondary w-full sm:w-auto" @click="cancelLive">
              لغو
            </button>
          </template>
        </div>

        <div v-if="busy && mode === 'live'" class="card-soft space-y-2 p-4" role="status" aria-live="polite">
          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="font-semibold text-slate-600 dark:text-slate-300">{{ statusMessage }}</span>
            <span class="text-slate-500">{{ progressPercent }}%</span>
          </div>
          <div class="progress-track">
            <div class="progress-bar" :style="{ width: progressPercent + '%' }" />
          </div>
        </div>
      </div>
    </section>

    <p v-if="errorMessage" role="alert" class="callout callout-error">
      {{ errorMessage }}
    </p>

    <section v-if="resultText || outputName" class="card space-y-4 p-5 sm:p-6">
      <div class="flex flex-wrap items-center justify-between gap-2">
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
          <h2 class="text-base font-bold">متن تشخیص‌داده‌شده</h2>
        </div>
        <span v-if="durationSeconds !== null" class="badge badge-muted" dir="ltr">
          {{ formatDuration(durationSeconds) }}
        </span>
      </div>

      <textarea
        v-model="resultText"
        dir="auto"
        rows="8"
        aria-label="متن تشخیص‌داده‌شده"
        placeholder="متنی تشخیص داده نشد."
        class="input min-h-48 resize-y text-base leading-9"
      />

      <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <button
          type="button"
          class="btn btn-primary w-full sm:w-auto"
          :disabled="!hasResult"
          @click="copyText"
        >
          <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 01-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 011.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 00-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 01-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 00-3.375-3.375h-1.5a1.125 1.125 0 01-1.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H9.75"
            />
          </svg>
          {{ copied ? 'کپی شد' : 'کپی متن' }}
        </button>
        <button
          type="button"
          class="btn btn-secondary w-full sm:w-auto"
          :disabled="!hasResult"
          @click="downloadText"
        >
          <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3"
            />
          </svg>
          دانلود متن (TXT)
        </button>
        <button
          v-if="!busy"
          type="button"
          class="btn btn-ghost w-full sm:w-auto"
          :disabled="!hasResult"
          @click="saveEdits"
        >
          {{ saveButtonLabel }}
        </button>
      </div>
    </section>
    </div>
  </ToolTabs>
</template>
