<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import AppSelect from '@/components/AppSelect.vue'
import AudioFileInput from '@/components/AudioFileInput.vue'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import TextFileInput from '@/components/TextFileInput.vue'
import TinyAvaSpeech from '@/components/TinyAvaSpeech.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import { encodeWav } from '@/lib/audio/wav'
import { formatBytes } from '@/lib/format'
import type { TinyTranslateEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { MicrophoneCapture } from '@/lib/stt/microphone'
import { requestPersistentStorage } from '@/lib/storageEstimate'
import { TinyAsrClient, TINYASR_CANCELLED_MESSAGE } from '@/lib/stt/tinyasrClient'
import type { TinyAsrEvent, TinyAsrWord } from '@/lib/stt/tinyasrProtocol'
import type { TinyAsrProgress } from '@/lib/stt/tinyasrClient'
import { wordsToText } from '@/lib/stt/tinyasrProtocol'
import { TinyAvaClient } from '@/lib/tts/tinyAvaClient'
import { TINY_AVA_VOICE_OPTIONS } from '@/lib/tts/tinyAvaVoices'
import { TinyTranslateClient, type TinyTranslateProgress } from '@/lib/translate/tinytranslateClient'
import {
  buildTinyTranslateCtrl,
  languageLabel,
  TINYTRANSLATE_LANGUAGES,
  TINYTRANSLATE_VARIANTS,
} from '@/lib/translate/tinytranslateProtocol'
import type { TinyAvaVoice } from '@/workers/tinyAva.worker'

const route = useRoute()
const translateClient = new TinyTranslateClient()
const tinyLiveClient = new TinyAsrClient()
const tinySpeechClient = new TinyAvaClient()

const MAX_INPUT_CHARS = 4000
const LIVE_SPEAK_IDLE_MS = 500

const languageOptions = TINYTRANSLATE_LANGUAGES.map((language) => ({
  value: language.code,
  label: language.label,
  badge: language.code.toUpperCase(),
}))
const voiceOptions = TINY_AVA_VOICE_OPTIONS.map((item) => ({ value: item.id, label: item.label }))
const FORMALITY_OPTIONS = [
  { value: 0, label: 'خودکار' },
  { value: 2, label: 'غیررسمی' },
  { value: 4, label: 'رسمی' },
  { value: 8, label: 'جمع مخاطب' },
] as const
const SPEAKER_OPTIONS = [
  { value: 0, label: 'خودکار' },
  { value: 1, label: 'زن' },
  { value: 32, label: 'مرد' },
] as const
const LISTENER_OPTIONS = [
  { value: 0, label: 'خودکار' },
  { value: 16, label: 'زن' },
  { value: 64, label: 'مرد' },
] as const

const icon = [
  'm10.5 21 5.25-11.25L21 21m-9-3h7.5M3 5.25A2.25 2.25 0 0 1 5.25 3h4.5A2.25 2.25 0 0 1 12 5.25v4.5A2.25 2.25 0 0 1 9.75 12h-4.5A2.25 2.25 0 0 1 3 9.75v-4.5Z',
]

type Mode = 'text' | 'live'
type SpeechLang = 'fa' | 'en'
type SpeechTarget = { text: string; lang: SpeechLang; source: Mode }

const mode = ref<Mode>('live')
const sourceLang = ref('en')
const targetLang = ref('fa')
const formality = ref(0)
const speaker = ref(0)
const listener = ref(0)
const variant = ref(0)
const text = ref('')
const output = ref('')
const busy = ref(false)
const audioBusy = ref(false)
const progressLabel = ref('')
const downloadInfo = ref<{ label: string; loaded: number; total: number } | null>(null)
const errorMessage = ref('')
const copied = ref(false)
const savedId = ref<number | null>(null)
const speech = ref<SpeechTarget | null>(null)

const liveSourceLang = ref<SpeechLang>('fa')
const liveTargetLang = ref('en')
const liveActive = ref(false)
const liveStarting = ref(false)
const liveTranscript = ref('')
const liveOutput = ref('')
const liveStatus = ref('')
const liveCopied = ref(false)
const liveSpeakEnabled = ref(false)
const liveSpeaking = ref(false)
const liveSpeakStatus = ref('')
const liveSpeakVoice = ref<TinyAvaVoice>('en_f2')

const liveWords = ref<TinyAsrWord[]>([])
const liveOpenWords = ref<TinyAsrWord[]>([])
const liveTailWords = ref<TinyAsrWord[]>([])
let liveCapture: MicrophoneCapture | null = null
let liveToken = 0
let liveDebounce: number | null = null
let liveTranslateQueued = false
let liveTranslateInFlight = false
let liveTranslationPromise: Promise<void> | null = null
let liveStableSource = ''
let liveStableTranslation = ''
let liveLastPending = ''
let spokenLength = 0
let liveSpeakTimer: number | null = null
let liveAudio: HTMLAudioElement | null = null
let liveAudioFinish: (() => void) | null = null

const targetVariants = computed(() => TINYTRANSLATE_VARIANTS[targetLang.value] ?? [])
const variantOptions = computed(() =>
  targetVariants.value.map((item) => ({ value: item.id, label: item.label })),
)
const liveSourceLabel = computed(() => languageLabel(liveSourceLang.value))
const liveTargetLabel = computed(() => languageLabel(liveTargetLang.value))
const liveTargetOptions = computed(() =>
  languageOptions.filter((option) => option.value !== liveSourceLang.value),
)
const liveTranscriptText = computed(() =>
  wordsToText([...liveWords.value, ...liveOpenWords.value, ...liveTailWords.value]),
)

const textSpeechLang = computed<SpeechLang | null>(() =>
  targetLang.value === 'fa' || targetLang.value === 'en' ? (targetLang.value as SpeechLang) : null,
)
const liveSpeechLang = computed<SpeechLang | null>(() =>
  liveTargetLang.value === 'fa' || liveTargetLang.value === 'en' ? (liveTargetLang.value as SpeechLang) : null,
)
const speechForText = computed(() => speech.value?.source === 'text')
const speechForLive = computed(() => speech.value?.source === 'live')
const speechText = computed(() => speech.value?.text ?? '')
const speechLang = computed<SpeechLang>(() => speech.value?.lang ?? 'fa')

function openSpeech(text: string, lang: SpeechLang, source: Mode): void {
  if (!text.trim()) return
  speech.value = { text, lang, source }
}

function closeSpeech(): void {
  speech.value = null
}

function currentInput(): string {
  return text.value.length > MAX_INPUT_CHARS ? text.value.slice(0, MAX_INPUT_CHARS) : text.value
}

function onAudioLoaded(payload: { text: string; lang: string; name: string }): void {
  text.value = payload.text
  output.value = ''
  copied.value = false
  errorMessage.value = ''
  if (payload.lang === 'fa' || payload.lang === 'en') {
    sourceLang.value = payload.lang
    onLanguageChange('source')
  }
}

function applyProgress(progress: TinyTranslateProgress): void {
  if (progress.kind === 'download') {
    if (!progress.file) return
    progressLabel.value = `دریافت ${progress.label ?? progress.file}`
    downloadInfo.value = {
      label: progress.label ?? progress.file,
      loaded: progress.loaded ?? 0,
      total: progress.total ?? 0,
    }
  } else {
    progressLabel.value = progress.message ?? ''
    downloadInfo.value = null
  }
}

function onLanguageChange(which: 'source' | 'target'): void {
  if (which === 'source' && sourceLang.value === targetLang.value) {
    targetLang.value = sourceLang.value === 'en' ? 'fa' : 'en'
  } else if (which === 'target' && sourceLang.value === targetLang.value) {
    sourceLang.value = targetLang.value === 'en' ? 'fa' : 'en'
  }
  variant.value = 0
}

function selectLanguage(which: 'source' | 'target', value: string | number | null): void {
  if (typeof value !== 'string') return
  if (which === 'source') sourceLang.value = value
  else targetLang.value = value
  onLanguageChange(which)
}

function swapLanguages(): void {
  if (busy.value) return
  const previousSource = sourceLang.value
  sourceLang.value = targetLang.value
  targetLang.value = previousSource
  variant.value = 0
  if (output.value.trim()) {
    const previousText = text.value
    text.value = output.value.slice(0, MAX_INPUT_CHARS)
    output.value = previousText
  }
}

async function translate(): Promise<void> {
  errorMessage.value = ''
  copied.value = false
  if (!text.value.trim()) {
    errorMessage.value = 'متنی برای ترجمه وارد نشده است.'
    return
  }
  if (sourceLang.value === targetLang.value) {
    errorMessage.value = 'زبان مبدأ و مقصد نباید یکسان باشد.'
    return
  }
  busy.value = true
  progressLabel.value = ''
  downloadInfo.value = null
  output.value = ''
  try {
    await requestPersistentStorage()
    const ctrl = buildTinyTranslateCtrl({
      formality: formality.value,
      speaker: speaker.value,
      listener: listener.value,
      variant: variant.value,
    })
    const result = await translateClient.translate({
      text: currentInput(),
      source: sourceLang.value,
      target: targetLang.value,
      ctrl,
      onPartial: (partial) => {
        output.value = partial
      },
      onProgress: applyProgress,
    })
    if (!result.text) throw new Error('متنی از ترجمه دریافت نشد.')
    output.value = result.text
    await saveHistory(currentInput(), result.text, sourceLang.value, targetLang.value, 'text')
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
    progressLabel.value = ''
    downloadInfo.value = null
  }
}

async function saveHistory(
  input: string,
  translated: string,
  source: string,
  target: string,
  entryMode: Mode,
): Promise<void> {
  const state: TinyTranslateEntryState = {
    input,
    output: translated,
    sourceLang: source,
    targetLang: target,
    mode: entryMode,
  }
  const summary = {
    sourceName: input.trim().slice(0, 48) || 'ترجمه',
    outputs: ['translation.txt'],
    stage: 'translated' as const,
    state,
  }
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, summary)
  } else {
    savedId.value = await historyStore.add({ kind: 'tinytranslate', ...summary })
  }
}

async function copyOutput(value: string, flag: 'text' | 'live'): Promise<void> {
  if (!value) return
  await navigator.clipboard.writeText(value)
  if (flag === 'text') {
    copied.value = true
    window.setTimeout(() => (copied.value = false), 1600)
  } else {
    liveCopied.value = true
    window.setTimeout(() => (liveCopied.value = false), 1600)
  }
}

function download(value: string, name = 'translation.txt'): void {
  const url = URL.createObjectURL(new Blob([value], { type: 'text/plain;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}

function normalizeLiveLanguage(lang: string): SpeechLang | null {
  const base = lang.toLowerCase().split('-')[0]
  if (base === 'en') return 'en'
  if (base === 'fa') return 'fa'
  return null
}

function setLiveSourceLang(lang: string): boolean {
  const next = normalizeLiveLanguage(lang)
  if (!next || next === liveSourceLang.value) return false
  liveSourceLang.value = next
  if (liveTargetLang.value === next) {
    liveTargetLang.value = next === 'en' ? 'fa' : 'en'
  }
  return true
}

function applyLiveEvents(events: readonly TinyAsrEvent[], reset: boolean): boolean {
  let words = reset ? [] : [...liveWords.value]
  let open = reset ? [] : [...liveOpenWords.value]
  let tail = reset ? [] : [...liveTailWords.value]
  let sourceChanged = false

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
        if (setLiveSourceLang(event.lang)) sourceChanged = true
        break
    }
  }

  liveWords.value = words
  liveOpenWords.value = open
  liveTailWords.value = tail
  return sourceChanged
}

function resetLiveTranscript(): void {
  liveWords.value = []
  liveOpenWords.value = []
  liveTailWords.value = []
  liveTranscript.value = ''
}

function applyLiveAsrProgress(progress: TinyAsrProgress): void {
  if (progress.kind === 'status') {
    liveStatus.value = progress.message
    downloadInfo.value = null
  } else if (progress.kind === 'model') {
    liveStatus.value = 'در حال آماده‌سازی مدل تبدیل گفتار به متن...'
    downloadInfo.value = {
      label: 'مدل تشخیص گفتار',
      loaded: progress.loaded,
      total: progress.total,
    }
  }
}

tinyLiveClient.onProgress = (progress) => {
  if (mode.value === 'live' && (liveActive.value || liveStarting.value)) applyLiveAsrProgress(progress)
}

tinyLiveClient.onLanguage = (lang: string) => {
  if (mode.value !== 'live') return
  setLiveSourceLang(lang)
}

tinyLiveClient.onEvents = (events, reset) => {
  const sourceChanged = applyLiveEvents(events, reset)
  if (reset || sourceChanged) resetLiveTranslationState()
  scheduleLiveTranslation()
  scheduleLiveSpeech()
}

tinyLiveClient.onError = (message: string) => {
  if (mode.value !== 'live') return
  liveToken += 1
  liveActive.value = false
  liveStarting.value = false
  clearLiveDebounce()
  clearLiveSpeakTimer()
  stopLiveAudio()
  void stopMicrophone()
  tinyLiveClient.terminate()
  errorMessage.value = message
  liveStatus.value = ''
}

function clearLiveDebounce(): void {
  if (liveDebounce !== null) {
    window.clearTimeout(liveDebounce)
    liveDebounce = null
  }
}

function scheduleLiveTranslation(): void {
  if (!liveActive.value) return
  clearLiveDebounce()
  liveDebounce = window.setTimeout(() => {
    liveDebounce = null
    void runLiveTranslation()
  }, 700)
}

function resetLiveTranslationState(): void {
  liveStableSource = ''
  liveStableTranslation = ''
  liveLastPending = ''
  spokenLength = 0
  clearLiveSpeakTimer()
  stopLiveAudio()
  liveOutput.value = ''
}

function liveTextChunks(): { committed: string; pending: string } {
  return {
    committed: wordsToText(liveWords.value).trim(),
    pending: wordsToText([...liveOpenWords.value, ...liveTailWords.value]).trim(),
  }
}

function clearLiveSpeakTimer(): void {
  if (liveSpeakTimer !== null) {
    window.clearTimeout(liveSpeakTimer)
    liveSpeakTimer = null
  }
}

function stopLiveAudio(): void {
  const finish = liveAudioFinish
  liveAudioFinish = null
  const audio = liveAudio
  liveAudio = null
  if (audio) {
    audio.onended = null
    audio.onerror = null
    audio.pause()
  }
  if (finish) finish()
}

function scheduleLiveSpeech(): void {
  clearLiveSpeakTimer()
  if (!liveSpeakEnabled.value || !liveActive.value || !liveSpeechLang.value) return
  liveSpeakTimer = window.setTimeout(() => {
    liveSpeakTimer = null
    void speakLivePending()
  }, LIVE_SPEAK_IDLE_MS)
}

async function speakLivePending(): Promise<void> {
  if (!liveSpeakEnabled.value || !liveActive.value || liveSpeaking.value) return
  const lang = liveSpeechLang.value
  if (!lang) return
  const pending = liveStableTranslation.slice(spokenLength).trim()
  if (!pending) return
  let spoken = false
  liveSpeaking.value = true
  liveSpeakStatus.value = 'در حال ساخت گفتار ترجمه...'
  try {
    const result = await tinySpeechClient.synthesize({
      text: pending,
      voice: liveSpeakVoice.value,
      speed: 1,
      pitchShift: 0,
      pitchRange: 1.05,
    })
    spokenLength = liveStableTranslation.length
    const url = URL.createObjectURL(encodeWav([result.samples], result.sampleRate))
    liveSpeakStatus.value = 'در حال پخش ترجمه...'
    await new Promise<void>((resolve) => {
      const audio = new Audio(url)
      liveAudio = audio
      let done = false
      const finish = (): void => {
        if (done) return
        done = true
        if (liveAudio === audio) liveAudio = null
        if (liveAudioFinish === finish) liveAudioFinish = null
        URL.revokeObjectURL(url)
        resolve()
      }
      liveAudioFinish = finish
      audio.onended = finish
      audio.onerror = finish
      void audio.play().catch(finish)
    })
    spoken = true
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    liveSpeaking.value = false
    liveSpeakStatus.value = ''
  }
  if (spoken && liveActive.value) scheduleLiveSpeech()
}

async function runLiveTranslation(): Promise<void> {
  if (!liveActive.value) return
  if (liveTranslateInFlight) {
    liveTranslateQueued = true
    return
  }
  const { committed, pending } = liveTextChunks()
  if (!committed && !pending) return
  if (committed === liveStableSource && pending === liveLastPending) {
    if (liveActive.value) liveStatus.value = 'در حال شنیدن...'
    return
  }
  liveTranslateInFlight = true
  liveStatus.value = 'در حال ترجمه...'
  liveTranslationPromise = (async () => {
    try {
      if (committed !== liveStableSource) {
        if (committed.startsWith(liveStableSource)) {
          const delta = committed.slice(liveStableSource.length).trim()
          if (delta) {
            const result = await translateClient.translate({
              text: delta,
              source: liveSourceLang.value,
              target: liveTargetLang.value,
              ctrl: 0,
              onProgress: applyProgress,
            })
            liveStableTranslation = `${liveStableTranslation} ${result.text}`.trim()
          }
        } else {
          const result = await translateClient.translate({
            text: committed,
            source: liveSourceLang.value,
            target: liveTargetLang.value,
            ctrl: 0,
            onProgress: applyProgress,
          })
          liveStableTranslation = result.text.trim()
        }
        liveStableSource = committed
      }

      let pendingTranslation = ''
      if (pending) {
        const result = await translateClient.translate({
          text: pending,
          source: liveSourceLang.value,
          target: liveTargetLang.value,
          ctrl: 0,
          onPartial: (partial) => {
            liveOutput.value = `${liveStableTranslation} ${partial}`.trim()
          },
          onProgress: applyProgress,
        })
        pendingTranslation = result.text
      }

      liveLastPending = pending
      liveOutput.value = `${liveStableTranslation} ${pendingTranslation}`.trim()
      scheduleLiveSpeech()
      if (liveActive.value) liveStatus.value = 'در حال شنیدن...'
    } catch (error) {
      if (liveActive.value) {
        errorMessage.value = error instanceof Error ? error.message : String(error)
      }
    } finally {
      liveTranslateInFlight = false
      progressLabel.value = ''
      downloadInfo.value = null
    }
  })()
  await liveTranslationPromise
  if (liveTranslateQueued && liveActive.value) {
    liveTranslateQueued = false
    await runLiveTranslation()
  }
}

async function stopMicrophone(): Promise<void> {
  const capture = liveCapture
  liveCapture = null
  if (capture) await capture.stop().catch(() => undefined)
}

async function startLive(): Promise<void> {
  if (liveActive.value || liveStarting.value) return
  errorMessage.value = ''
  liveSourceLang.value = 'fa'
  if (liveTargetLang.value === liveSourceLang.value) liveTargetLang.value = 'en'
  resetLiveTranscript()
  resetLiveTranslationState()
  liveTranslateQueued = false
  liveStatus.value = 'در حال آماده‌سازی تبدیل گفتار به متن...'
  const token = ++liveToken
  liveStarting.value = true

  try {
    await requestPersistentStorage()
    await tinyLiveClient.startLive({ auto: true })
    if (token !== liveToken) return
    liveStatus.value = 'در حال آماده‌سازی میکروفون...'
    const capture = new MicrophoneCapture()
    liveCapture = capture
    await capture.start({
      onChunk: (chunk) => {
        if (token !== liveToken || liveSpeaking.value) return
        tinyLiveClient.pushAudio(chunk)
      },
      onNotice: (message) => {
        if (token === liveToken && liveActive.value) liveStatus.value = message
      },
    })
    if (token !== liveToken) {
      await capture.stop()
      return
    }
    liveActive.value = true
    liveStarting.value = false
    liveStatus.value = 'در حال شنیدن...'
  } catch (error) {
    if (token !== liveToken) return
    liveStarting.value = false
    liveActive.value = false
    await stopMicrophone()
    tinyLiveClient.terminate()
    if (!(error instanceof Error && error.message === TINYASR_CANCELLED_MESSAGE)) {
      errorMessage.value = error instanceof Error ? error.message : String(error)
    }
    liveStatus.value = ''
  }
}

async function stopLive(): Promise<void> {
  if (!liveActive.value) return
  const token = liveToken
  liveActive.value = false
  clearLiveDebounce()
  clearLiveSpeakTimer()
  stopLiveAudio()
  liveStatus.value = 'در حال پردازش گفتار پایانی...'
  await stopMicrophone()

  try {
    await tinyLiveClient.stopLive()
    if (token !== liveToken) return
    if (liveTranslationPromise) await liveTranslationPromise
    liveTranslateQueued = false
    const transcript = liveTranscriptText.value.trim()
    liveTranscript.value = transcript
    if (!transcript) {
      liveStatus.value = 'گفتاری شناسایی نشد.'
      return
    }
    if (transcript !== liveStableSource) {
      const extendsStable = transcript.startsWith(liveStableSource)
      const missing = extendsStable ? transcript.slice(liveStableSource.length).trim() : transcript
      if (missing) {
        liveStatus.value = 'در حال ترجمه...'
        const result = await translateClient.translate({
          text: missing,
          source: liveSourceLang.value,
          target: liveTargetLang.value,
          ctrl: 0,
          onPartial: (partial) => {
            liveOutput.value = `${liveStableTranslation} ${partial}`.trim()
          },
          onProgress: applyProgress,
        })
        liveStableTranslation = extendsStable
          ? `${liveStableTranslation} ${result.text}`.trim()
          : result.text.trim()
      }
      liveStableSource = transcript
      liveLastPending = ''
    }
    liveOutput.value = liveStableTranslation || liveOutput.value
    await saveHistory(transcript, liveOutput.value, liveSourceLang.value, liveTargetLang.value, 'live')
    liveStatus.value = 'گفتار و ترجمه ذخیره شد.'
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
    liveStatus.value = ''
  } finally {
    progressLabel.value = ''
    downloadInfo.value = null
  }
}

function cancelLive(): void {
  liveToken += 1
  liveActive.value = false
  liveStarting.value = false
  clearLiveDebounce()
  clearLiveSpeakTimer()
  stopLiveAudio()
  void stopMicrophone()
  tinyLiveClient.cancel()
  resetLiveTranscript()
  resetLiveTranslationState()
  liveStatus.value = 'گفتار زنده لغو شد.'
}

function onLiveTargetChange(): void {
  resetLiveTranslationState()
  if (liveActive.value && liveTranscriptText.value.trim()) scheduleLiveTranslation()
}

function selectLiveTargetLang(value: string | number | null): void {
  if (typeof value !== 'string' || value === liveSourceLang.value) return
  liveTargetLang.value = value
  onLiveTargetChange()
}

function switchMode(next: Mode): void {
  if (busy.value || audioBusy.value || liveStarting.value || liveActive.value) return
  mode.value = next
  errorMessage.value = ''
  progressLabel.value = ''
  downloadInfo.value = null
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'tinytranslate' || !entry.state) return
  const state = entry.state as unknown as TinyTranslateEntryState
  const sameLanguage = (code: string) => TINYTRANSLATE_LANGUAGES.some((language) => language.code === code)
  savedId.value = entry.id
  if (state.mode === 'live') {
    mode.value = 'live'
    if (sameLanguage(state.targetLang)) liveTargetLang.value = state.targetLang
    liveTranscript.value = state.input ?? ''
    liveOutput.value = state.output ?? ''
    liveStableSource = ''
    liveStableTranslation = state.output ?? ''
    liveLastPending = ''
  } else {
    mode.value = 'text'
    text.value = state.input ?? ''
    output.value = state.output ?? ''
    if (sameLanguage(state.sourceLang)) sourceLang.value = state.sourceLang
    if (sameLanguage(state.targetLang)) targetLang.value = state.targetLang
  }
}

watch(() => route.query.resume, () => void loadFromQuery())
watch([output, liveOutput, targetLang, liveTargetLang, mode], () => {
  if (speech.value) speech.value = null
})
watch(liveSpeakEnabled, (enabled) => {
  if (enabled) scheduleLiveSpeech()
  else {
    clearLiveSpeakTimer()
    stopLiveAudio()
  }
})
watch(liveSpeechLang, (lang) => {
  if (lang) liveSpeakVoice.value = lang === 'en' ? 'en_f2' : 'parisa'
})
onMounted(() => void loadFromQuery())
onBeforeUnmount(() => {
  liveToken += 1
  clearLiveDebounce()
  clearLiveSpeakTimer()
  stopLiveAudio()
  void stopMicrophone()
  tinyLiveClient.terminate()
  tinySpeechClient.terminate()
  translateClient.terminate()
})
</script>

<template>
  <PageStub
    title="ترجمه متن"
    description="ترجمه محلی متن و گفتار بین ۸۲ زبان؛ بارگذاری فایل صوتی و گفتار زنده با تشخیص خودکار فارسی و انگلیسی و خواندن ترجمه به فارسی یا انگلیسی"
    :icon="icon"
    tile="tile-sky"
  >
    <ToolTabs kind="tinytranslate" history-title="تاریخچه ترجمه متن" source-label="متن">
      <div class="space-y-5">
        <div
          class="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200/80 bg-slate-100/80 p-1.5 dark:border-white/10 dark:bg-white/5"
          role="tablist"
          aria-label="حالت ترجمه"
        >
          <button
            type="button"
            role="tab"
            :aria-selected="mode === 'text'"
            class="inline-flex min-h-11 items-center justify-center rounded-xl px-3 py-2 text-xs font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 sm:text-sm"
            :class="
              mode === 'text'
                ? 'bg-white text-emerald-700 shadow-md shadow-slate-900/5 dark:bg-slate-800 dark:text-emerald-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            "
            :disabled="busy || audioBusy || liveActive || liveStarting"
            @click="switchMode('text')"
          >
            ترجمه متن
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="mode === 'live'"
            class="inline-flex min-h-11 items-center justify-center rounded-xl px-3 py-2 text-xs font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 sm:text-sm"
            :class="
              mode === 'live'
                ? 'bg-white text-emerald-700 shadow-md shadow-slate-900/5 dark:bg-slate-800 dark:text-emerald-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            "
            :disabled="busy || audioBusy || liveActive || liveStarting"
            @click="switchMode('live')"
          >
            گفتار زنده
          </button>
        </div>

        <template v-if="mode === 'text'">
          <section class="card space-y-4 p-5 sm:p-6">
            <div class="grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
              <div class="space-y-1.5">
                <span class="label">زبان مبدأ</span>
                <AppSelect
                  :model-value="sourceLang"
                  :options="languageOptions"
                  :disabled="busy"
                  searchable
                  search-placeholder="جستجوی زبان..."
                  empty-text="زبانی یافت نشد"
                  aria-label="زبان مبدأ"
                  @update:model-value="(value) => selectLanguage('source', value)"
                />
              </div>
              <button
                type="button"
                class="btn btn-secondary btn-sm sm:mb-1"
                :disabled="busy"
                aria-label="جابه‌جایی زبان مبدأ و مقصد"
                @click="swapLanguages"
              >
                ↔ جابه‌جایی
              </button>
              <div class="space-y-1.5">
                <span class="label">زبان مقصد</span>
                <AppSelect
                  :model-value="targetLang"
                  :options="languageOptions"
                  :disabled="busy"
                  searchable
                  search-placeholder="جستجوی زبان..."
                  empty-text="زبانی یافت نشد"
                  aria-label="زبان مقصد"
                  @update:model-value="(value) => selectLanguage('target', value)"
                />
              </div>
            </div>

            <div class="grid gap-3 sm:grid-cols-3">
              <div class="space-y-1.5">
                <span class="label">لحن</span>
                <AppSelect
                  v-model="formality"
                  :options="FORMALITY_OPTIONS"
                  :disabled="busy"
                  aria-label="لحن"
                />
              </div>
              <div class="space-y-1.5">
                <span class="label">جنسیت گوینده</span>
                <AppSelect
                  v-model="speaker"
                  :options="SPEAKER_OPTIONS"
                  :disabled="busy"
                  aria-label="جنسیت گوینده"
                />
              </div>
              <div class="space-y-1.5">
                <span class="label">جنسیت مخاطب</span>
                <AppSelect
                  v-model="listener"
                  :options="LISTENER_OPTIONS"
                  :disabled="busy"
                  aria-label="جنسیت مخاطب"
                />
              </div>
            </div>

            <div v-if="targetVariants.length" class="space-y-1.5">
              <span class="label">گونهٔ زبان مقصد</span>
              <AppSelect
                v-model="variant"
                :options="variantOptions"
                :disabled="busy"
                aria-label="گونهٔ زبان مقصد"
              />
            </div>

            <div class="grid gap-4 lg:grid-cols-2">
              <TextFileInput @loaded="(payload) => (text = payload.text.slice(0, MAX_INPUT_CHARS))" />
              <AudioFileInput
                :max-chars="MAX_INPUT_CHARS"
                :disabled="busy"
                @loaded="onAudioLoaded"
                @busy="audioBusy = $event"
              />
            </div>
            <label class="space-y-1.5" for="tinytranslate-text">
              <span class="label">متن ورودی (حداکثر {{ MAX_INPUT_CHARS }} کاراکتر)</span>
              <textarea
                id="tinytranslate-text"
                v-model="text"
                dir="auto"
                rows="8"
                :maxlength="MAX_INPUT_CHARS"
                class="input min-h-44 resize-y leading-8"
                placeholder="متن موردنظر را وارد کنید یا فایل متنی یا صوتی بارگذاری کنید"
                :disabled="busy || audioBusy"
              />
            </label>
            <div class="flex flex-wrap items-center gap-3 pt-2">
              <button type="button" class="btn btn-primary" :disabled="busy || audioBusy" @click="translate">
                {{ busy ? 'در حال ترجمه...' : 'ترجمه کن' }}
              </button>
              <span class="text-xs text-slate-500 dark:text-slate-400">
                {{ languageLabel(sourceLang) }} ← {{ languageLabel(targetLang) }}
              </span>
            </div>

            <div v-if="busy || progressLabel" class="callout space-y-2 text-xs leading-6">
              <p>{{ progressLabel || 'در حال پردازش...' }}</p>
              <div v-if="downloadInfo" class="space-y-1">
                <div class="flex items-center justify-between gap-2 text-[11px]">
                  <span class="truncate">{{ downloadInfo.label }}</span>
                  <span dir="ltr">
                    {{ formatBytes(downloadInfo.loaded) }} / {{ formatBytes(downloadInfo.total || downloadInfo.loaded) }}
                  </span>
                </div>
                <div class="progress-track">
                  <div
                    class="progress-bar"
                    :style="{
                      width:
                        (downloadInfo.total > 0
                          ? Math.min(100, Math.round((downloadInfo.loaded / downloadInfo.total) * 100))
                          : 0) + '%',
                    }"
                  />
                </div>
              </div>
              <p class="text-slate-500 dark:text-slate-400">
                بار اول هر جفت زبان حدود ۴۵ مگابایت دانلود می‌شود و برای اجراهای بعدی در حافظهٔ مرورگر می‌ماند.
              </p>
            </div>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
          </section>

          <section v-if="output" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">ترجمه ({{ languageLabel(targetLang) }})</h2>
              <div class="flex flex-wrap gap-2">
                <button type="button" class="btn btn-secondary btn-sm" @click="copyOutput(output, 'text')">
                  {{ copied ? 'کپی شد' : 'کپی' }}
                </button>
                <button type="button" class="btn btn-secondary btn-sm" @click="download(output)">دانلود TXT</button>
                <button
                  v-if="textSpeechLang && !speechForText"
                  type="button"
                  class="btn btn-secondary btn-sm"
                  @click="openSpeech(output, textSpeechLang, 'text')"
                >
                  تبدیل به گفتار
                </button>
              </div>
            </div>
            <p dir="auto" class="whitespace-pre-wrap text-sm leading-8 text-slate-700 dark:text-slate-200">
              {{ output }}
            </p>
            <div v-if="speechForText" class="space-y-3 border-t border-slate-200/80 pt-4 dark:border-white/10">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h3 class="text-sm font-bold">تبدیل متن به گفتار</h3>
                <button type="button" class="btn btn-ghost btn-sm" @click="closeSpeech">بستن</button>
              </div>
              <ModelGate model-id="tiny-ava">
                <TinyAvaSpeech :text="speechText" :lang="speechLang" />
              </ModelGate>
            </div>
          </section>
        </template>

        <template v-else>
          <section class="card space-y-4 p-5 sm:p-6">
            <div class="grid gap-3 sm:grid-cols-[1fr_1fr] sm:items-end">
              <div class="space-y-1.5">
                <span class="label">زبان گفتار (ورودی)</span>
                <div class="input flex items-center gap-2 text-slate-600 dark:text-slate-300">
                  <span>{{ liveSourceLabel }} — تشخیص خودکار گفتار</span>
                  <span class="badge badge-muted">{{ liveSourceLang.toUpperCase() }}</span>
                </div>
              </div>
              <div class="space-y-1.5">
                <span class="label">زبان مقصد ترجمه</span>
                <AppSelect
                  :model-value="liveTargetLang"
                  :options="liveTargetOptions"
                  :disabled="liveActive || liveStarting"
                  searchable
                  search-placeholder="جستجوی زبان..."
                  empty-text="زبانی یافت نشد"
                  aria-label="زبان مقصد ترجمه"
                  @update:model-value="selectLiveTargetLang"
                />
              </div>
            </div>
            <p class="text-xs leading-6 text-slate-500 dark:text-slate-400">
              در این حالت گفتار فارسی یا انگلیسی به‌صورت خودکار تشخیص داده می‌شود، به متن تبدیل و سپس به زبان مقصد
              ترجمه می‌شود. مدل گفتار و جفت زبان انتخاب‌شده در اولین استفاده به‌صورت محلی آماده می‌شوند.
            </p>
            <div class="flex flex-wrap items-center gap-2">
              <button
                v-if="!liveActive && !liveStarting"
                type="button"
                class="btn btn-primary"
                @click="startLive"
              >
                شروع گفتار زنده
              </button>
              <button
                v-if="liveStarting"
                type="button"
                class="btn btn-secondary"
                :disabled="true"
              >
                در حال آماده‌سازی...
              </button>
              <button v-if="liveActive" type="button" class="btn btn-primary" @click="stopLive">
                پایان و ذخیره
              </button>
              <button
                v-if="liveActive || liveStarting"
                type="button"
                class="btn btn-secondary"
                @click="cancelLive"
              >
                لغو
              </button>
              <span v-if="liveStatus" class="text-xs text-slate-500 dark:text-slate-400">{{ liveStatus }}</span>
            </div>
            <div v-if="downloadInfo" class="callout space-y-2 text-xs leading-6">
              <p>{{ progressLabel }}</p>
              <div class="space-y-1">
                <div class="flex items-center justify-between gap-2 text-[11px]">
                  <span class="truncate">{{ downloadInfo.label }}</span>
                  <span dir="ltr">
                    {{ formatBytes(downloadInfo.loaded) }} / {{ formatBytes(downloadInfo.total || downloadInfo.loaded) }}
                  </span>
                </div>
                <div class="progress-track">
                  <div
                    class="progress-bar"
                    :style="{
                      width:
                        (downloadInfo.total > 0
                          ? Math.min(100, Math.round((downloadInfo.loaded / downloadInfo.total) * 100))
                          : 0) + '%',
                    }"
                  />
                </div>
              </div>
            </div>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
          </section>

          <div class="grid gap-4 sm:grid-cols-2">
            <section class="card space-y-3 p-5 sm:p-6">
              <div class="flex items-center justify-between gap-2">
                <h2 class="text-base font-bold">متن گفتار ({{ liveSourceLabel }})</h2>
                <span v-if="liveActive" class="badge badge-muted">زنده</span>
              </div>
              <p
                dir="auto"
                class="min-h-28 whitespace-pre-wrap text-sm leading-8 text-slate-700 dark:text-slate-200"
              >
                {{ liveTranscriptText || 'هنوز گفتاری تشخیص داده نشده است.' }}
              </p>
            </section>
            <section class="card space-y-3 p-5 sm:p-6">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-base font-bold">ترجمه ({{ liveTargetLabel }})</h2>
                <div class="flex flex-wrap gap-2">
                  <button
                    type="button"
                    class="btn btn-secondary btn-sm"
                    :disabled="!liveOutput"
                    @click="copyOutput(liveOutput, 'live')"
                  >
                    {{ liveCopied ? 'کپی شد' : 'کپی' }}
                  </button>
                  <button
                    type="button"
                    class="btn btn-secondary btn-sm"
                    :disabled="!liveOutput"
                    @click="download(liveOutput, 'live-translation.txt')"
                  >
                    دانلود TXT
                  </button>
                  <button
                    v-if="liveSpeechLang && !liveActive && liveOutput && !speechForLive"
                    type="button"
                    class="btn btn-secondary btn-sm"
                    @click="openSpeech(liveOutput, liveSpeechLang, 'live')"
                  >
                    تبدیل به گفتار
                  </button>
                </div>
              </div>
              <p
                dir="auto"
                class="min-h-28 whitespace-pre-wrap text-sm leading-8 text-slate-700 dark:text-slate-200"
              >
                {{ liveOutput || 'ترجمهٔ گفتار اینجا نمایش داده می‌شود.' }}
              </p>
            </section>
          </div>

          <ModelGate model-id="tiny-ava">
            <div class="card space-y-3 p-5 sm:p-6">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-base font-bold">پخش هم‌زمان ترجمه به گفتار</h2>
                <span v-if="liveSpeakStatus" class="text-xs text-slate-500 dark:text-slate-400">
                  {{ liveSpeakStatus }}
                </span>
              </div>
              <div class="block space-y-1.5">
                <span class="label">صدای پخش ترجمه</span>
                <AppSelect
                  v-model="liveSpeakVoice"
                  :options="voiceOptions"
                  :disabled="!liveSpeechLang || liveSpeaking"
                  searchable
                  search-placeholder="جستجوی صدا..."
                  empty-text="صدایی یافت نشد"
                  aria-label="صدای پخش ترجمه"
                />
              </div>
              <label
                class="flex items-center justify-between gap-3 rounded-xl border border-slate-200/70 bg-slate-50/70 px-3 py-2.5 text-sm font-medium text-slate-700 transition-colors dark:border-white/10 dark:bg-white/5 dark:text-slate-200"
              >
                <span>خواندن خودکار ترجمه پس از نیم ثانیه سکوت</span>
                <span class="relative inline-flex shrink-0">
                  <input
                    v-model="liveSpeakEnabled"
                    type="checkbox"
                    class="peer sr-only"
                    :disabled="!liveSpeechLang || liveSpeaking"
                  />
                  <span
                    class="h-6 w-11 rounded-full bg-slate-300 transition-colors peer-checked:bg-emerald-600 peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-500 peer-focus-visible:ring-offset-2 peer-disabled:opacity-50 dark:bg-slate-600 dark:ring-offset-slate-900"
                  />
                  <span
                    class="pointer-events-none absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5"
                  />
                </span>
              </label>
              <p v-if="liveSpeechLang" class="text-xs leading-6 text-slate-500 dark:text-slate-400">
                بخش تازهٔ ترجمه به‌صورت محلی خوانده می‌شود و هنگام پخش، تشخیص گفتار موقتاً غیرفعال می‌ماند تا هم‌زمانی
                پیش نیاید.
              </p>
              <p v-else class="text-xs leading-6 text-slate-500 dark:text-slate-400">
                این گزینه فقط برای زبان مقصد فارسی یا انگلیسی قابل استفاده است.
              </p>
            </div>
          </ModelGate>

          <div v-if="speechForLive" class="card space-y-3 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">تبدیل متن به گفتار</h2>
              <button type="button" class="btn btn-ghost btn-sm" @click="closeSpeech">بستن</button>
            </div>
            <ModelGate model-id="tiny-ava">
              <TinyAvaSpeech :text="speechText" :lang="speechLang" />
            </ModelGate>
          </div>
        </template>
      </div>
    </ToolTabs>
  </PageStub>
</template>
