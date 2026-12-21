<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import { diarizeAudio } from '@/lib/audio/diarization'
import { decodeToMono } from '@/lib/audio/resample'
import type { DiarizationEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'

const route = useRoute()
const MAX_DURATION = 1200

const fileName = ref('')
const busy = ref(false)
const progress = ref('')
const errorMessage = ref('')
const savedId = ref<number | null>(null)
const copied = ref(false)
const duration = ref(0)
const speakerCount = ref(0)
const segments = ref<DiarizationEntryState['segments']>([])

const icon = ['M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z']

const hasResult = computed(() => segments.value.length > 0)
const speakers = computed(() => {
  const bySpeaker = new Map<number, Array<{ start: number; end: number }>>()
  for (const seg of segments.value) {
    const list = bySpeaker.get(seg.speaker) ?? []
    list.push({ start: seg.start, end: seg.end })
    bySpeaker.set(seg.speaker, list)
  }
  return [...bySpeaker.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([speaker, spans]) => ({
      speaker,
      spans,
      total: spans.reduce((sum, s) => sum + (s.end - s.start), 0),
    }))
})

function formatTime(seconds: number): string {
  const total = Math.max(0, seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = s.toFixed(2).padStart(5, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`
}

function srtTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000))
  const h = Math.floor(ms / 3600000)
  const m = Math.floor((ms % 3600000) / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  const r = ms % 1000
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(r).padStart(3, '0')}`
}

function buildTxt(): string {
  return segments.value
    .map((seg) => `[${formatTime(seg.start)} - ${formatTime(seg.end)}] گوینده ${seg.speaker}`)
    .join('\n')
}

function buildSrt(): string {
  return segments.value
    .map(
      (seg, index) =>
        `${index + 1}\n${srtTime(seg.start)} --> ${srtTime(seg.end)}\nگوینده ${seg.speaker}\n`,
    )
    .join('\n')
}

function buildJson(): string {
  return JSON.stringify(
    {
      fileName: fileName.value,
      duration: duration.value,
      speakerCount: speakerCount.value,
      segments: segments.value,
    },
    null,
    2,
  )
}

function percent(time: number): number {
  if (!duration.value) return 0
  return Math.max(0, Math.min(100, (time / duration.value) * 100))
}

function download(name: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}

async function copyText(): Promise<void> {
  if (!hasResult.value) return
  await navigator.clipboard.writeText(buildTxt())
  copied.value = true
  window.setTimeout(() => (copied.value = false), 1600)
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
  segments.value = []
  duration.value = 0
  speakerCount.value = 0
  progress.value = ''
  savedId.value = null
}

async function saveHistory(): Promise<void> {
  const state: DiarizationEntryState = {
    fileName: fileName.value || 'صدا',
    duration: duration.value,
    speakerCount: speakerCount.value,
    segments: segments.value,
  }
  const outputs = ['diarization.txt', 'diarization.json', 'diarization.srt']
  const sourceName = state.fileName.slice(0, 48) || 'صدا'
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName, outputs, stage: 'diarized', state })
  } else {
    savedId.value = await historyStore.add({
      kind: 'diarize',
      sourceName,
      outputs,
      stage: 'diarized',
      state,
    })
  }
}

async function run(): Promise<void> {
  const input = document.getElementById('diarize-file') as HTMLInputElement | null
  const file = input?.files?.[0]
  if (!file) {
    errorMessage.value = 'ابتدا یک فایل صوتی انتخاب کنید.'
    return
  }
  errorMessage.value = ''
  copied.value = false
  progress.value = 'در حال رمزگشایی فایل صوتی...'
  busy.value = true
  try {
    const audio = await decodeToMono(file, 16000)
    const audioDuration = audio.length / 16000
    if (audioDuration > MAX_DURATION) {
      throw new Error('حداکثر طول مجاز فایل صوتی ۲۰ دقیقه است.')
    }
    const result = await diarizeAudio(audio, 16000, {
      onProgress: (done, total) => {
        progress.value = `پردازش بخش ${done} از ${total}`
      },
    })
    duration.value = result.duration
    speakerCount.value = result.speakerCount
    segments.value = result.segments
    progress.value = ''
    if (!result.segments.length) {
      errorMessage.value = 'گفتاری در فایل صوتی تشخیص داده نشد.'
    }
    await saveHistory()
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
  if (!entry || entry.kind !== 'diarize' || !entry.state) return
  const state = entry.state as unknown as DiarizationEntryState
  savedId.value = entry.id
  fileName.value = state.fileName ?? 'صدا'
  duration.value = state.duration ?? 0
  speakerCount.value = state.speakerCount ?? 0
  segments.value = [...(state.segments ?? [])]
  errorMessage.value = ''
  progress.value = ''
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
</script>

<template>
  <PageStub
    title="جداسازی گویندگان در فایل صوتی"
    description="تشخیص بخش‌های گفتار و تفکیک گویندگان در فایل صوتی با مدل Pyannote Segmentation؛ پردازش کاملاً محلی روی دستگاه شما انجام می‌شود."
    :icon="icon"
    tile="tile-amber"
  >
    <ToolTabs kind="diarize" history-title="تاریخچه جداسازی گویندگان" source-label="فایل صوتی">
      <ModelGate model-id="pyannote-segmentation-3">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <label class="label" for="diarize-file">فایل صوتی ورودی</label>
            <input id="diarize-file" type="file" accept="audio/*" class="file-input" @change="onSelect" />
            <p class="field-hint">
              فایل‌های MP3، WAV، OGG، M4A، FLAC و WebM تا حداکثر ۲۰ دقیقه پشتیبانی می‌شوند. صدا در مرورگر به ۱۶ کیلوهرتز تک‌کاناله تبدیل می‌شود.
            </p>
            <p v-if="progress" class="callout text-xs leading-6">{{ progress }}</p>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
            <button type="button" class="btn btn-primary" :disabled="busy || !fileName" @click="run">
              {{ busy ? 'در حال جداسازی گویندگان...' : 'جداسازی گویندگان' }}
            </button>
            <p v-if="busy" class="callout text-xs leading-6">پردازش روی CPU ممکن است برای فایل‌های طولانی چند دقیقه طول بکشد؛ لطفاً صفحه را نبندید.</p>
          </section>

          <section v-if="hasResult" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">نتیجه جداسازی</h2>
              <div class="flex flex-wrap gap-2">
                <button type="button" class="btn btn-secondary btn-sm" @click="copyText">{{ copied ? 'کپی شد' : 'کپی متن' }}</button>
                <button type="button" class="btn btn-secondary btn-sm" @click="download('diarization.txt', buildTxt(), 'text/plain;charset=utf-8')">دانلود TXT</button>
                <button type="button" class="btn btn-secondary btn-sm" @click="download('diarization.srt', buildSrt(), 'text/plain;charset=utf-8')">دانلود SRT</button>
                <button type="button" class="btn btn-secondary btn-sm" @click="download('diarization.json', buildJson(), 'application/json')">دانلود JSON</button>
              </div>
            </div>
            <div class="flex flex-wrap gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span class="badge badge-muted">{{ speakerCount }} گوینده</span>
              <span class="badge badge-muted">{{ segments.length }} قطعه</span>
              <span class="badge badge-muted">{{ formatTime(duration) }}</span>
              <span class="badge badge-muted">{{ fileName }}</span>
            </div>

            <div class="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-white/10 dark:bg-white/5">
              <div v-for="sp in speakers" :key="sp.speaker" class="space-y-1.5">
                <div class="flex items-center justify-between text-xs">
                  <span class="font-bold">گوینده {{ sp.speaker }}</span>
                  <span class="text-slate-500 dark:text-slate-400">{{ formatTime(sp.total) }}</span>
                </div>
                <div class="relative h-6 overflow-hidden rounded-lg bg-slate-200 dark:bg-white/10">
                  <div
                    v-for="(span, index) in sp.spans"
                    :key="index"
                    class="absolute inset-y-0 rounded bg-sky-500/80 dark:bg-sky-400/80"
                    :style="{ left: percent(span.start) + '%', width: Math.max(0.4, percent(span.end) - percent(span.start)) + '%' }"
                  />
                </div>
              </div>
            </div>

            <ol class="max-h-80 space-y-1 overflow-auto text-sm leading-7">
              <li v-for="(seg, index) in segments" :key="index" class="flex flex-wrap gap-2">
                <span class="badge badge-muted shrink-0" dir="ltr">{{ formatTime(seg.start) }} - {{ formatTime(seg.end) }}</span>
                <span>گوینده {{ seg.speaker }}</span>
              </li>
            </ol>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
