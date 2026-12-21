<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import AppSelect from '@/components/AppSelect.vue'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { PoseEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { canvasToBlob, triggerDownload } from '@/lib/image/anonymize'
import { loadImageCanvas } from '@/lib/image/detector'
import {
  POSE_MODEL_IDS,
  drawPose,
  estimatePose,
  type DrawOptions,
  type PoseMode,
  type PosePerson,
  type PoseResult,
} from '@/lib/pose/movenet'
import { createRepCounter, type RepCounter, type RepExercise, type RepPhase } from '@/lib/pose/reps'

const route = useRoute()
const MAX_SIDE = 1600

const icon = [
  'M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z',
]

const EXERCISE_LABELS: Readonly<Record<RepExercise, string>> = {
  squat: 'اسکوات',
  pushup: 'شنا',
  curl: 'جلوبازو',
  'jumping-jack': 'پرش جَک',
}
const EXERCISE_OPTIONS = (Object.keys(EXERCISE_LABELS) as RepExercise[]).map((value) => ({
  value,
  label: EXERCISE_LABELS[value],
}))
const PHASE_LABELS: Readonly<Record<RepPhase, string>> = {
  ready: 'آماده',
  bent: 'پایین',
  extended: 'بالا',
  open: 'باز',
  closed: 'بسته',
  unknown: 'نامشخص',
}

const fileName = ref('')
const hasImage = ref(false)
const busy = ref(false)
const cameraActive = ref(false)
const errorMessage = ref('')
const savedId = ref<number | null>(null)
const mode = ref<PoseMode>('single')
const threshold = ref(0.3)
const showKeypoints = ref(true)
const showConnections = ref(true)
const showBoxes = ref(true)
const repEnabled = ref(false)
const exercise = ref<RepExercise>('squat')
const repState = ref<{ phase: RepPhase; count: number; ready: boolean }>({
  phase: 'ready',
  count: 0,
  ready: false,
})
const personCount = ref(0)
const backendLabel = ref('')
const result = ref<PoseResult | null>(null)
const previewUrl = ref('')
const resultUrl = ref('')
const resultBlob = ref<Blob | null>(null)
const viewCanvasRef = ref<HTMLCanvasElement | null>(null)
const videoRef = ref<HTMLVideoElement | null>(null)

let sourceCanvas: HTMLCanvasElement | null = null
let sourceBlob: Blob | null = null
let cameraStream: MediaStream | null = null
let frameHandle = 0
let lastFrameAt = 0
let processing = false
let counter: RepCounter = createRepCounter(exercise.value)

const activeModelId = computed(() => POSE_MODEL_IDS[mode.value])
const drawOptions = computed<DrawOptions>(() => ({
  threshold: threshold.value,
  showKeypoints: showKeypoints.value,
  showConnections: showConnections.value,
  showBoxes: showBoxes.value,
}))
const canProcess = computed(() => hasImage.value || cameraActive.value)

function revoke(url: string): void {
  if (url) URL.revokeObjectURL(url)
}

function renderPreview(): void {
  const canvas = viewCanvasRef.value
  if (!canvas || !result.value) return
  drawPose(canvas, result.value, drawOptions.value, sourceCanvas ?? undefined)
}

async function buildResultBlob(): Promise<Blob | null> {
  if (!result.value) return null
  const canvas = document.createElement('canvas')
  drawPose(canvas, result.value, drawOptions.value, sourceCanvas ?? undefined)
  return canvasToBlob(canvas)
}

function resetResult(): void {
  revoke(resultUrl.value)
  resultUrl.value = ''
  resultBlob.value = null
}

async function runEstimate(source: HTMLCanvasElement): Promise<void> {
  const pose = await estimatePose(source, mode.value, threshold.value)
  result.value = pose
  personCount.value = pose.persons.length
  backendLabel.value = pose.backend === 'webgpu' ? 'کارت گرافیک' : 'پردازنده'
  if (repEnabled.value) {
    repState.value = counter.update(pose.persons[0] ?? null, threshold.value)
  }
  const canvas = viewCanvasRef.value
  if (!canvas) return
  await nextTick()
  renderPreview()
}

async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!file.type.startsWith('image/')) {
    errorMessage.value = 'فقط فایل تصویری (PNG، JPG، WebP) پشتیبانی می‌شود.'
    return
  }
  errorMessage.value = ''
  stopCamera()
  busy.value = true
  try {
    const loaded = await loadImageCanvas(file, MAX_SIDE)
    sourceCanvas = loaded.canvas
    sourceBlob = file
    fileName.value = file.name
    hasImage.value = true
    savedId.value = null
    result.value = null
    personCount.value = 0
    resetResult()
    revoke(previewUrl.value)
    previewUrl.value = URL.createObjectURL(file)
    counter = createRepCounter(exercise.value)
    repState.value = { phase: 'ready', count: 0, ready: false }
    await nextTick()
    const canvas = viewCanvasRef.value
    if (canvas) {
      canvas.width = sourceCanvas.width
      canvas.height = sourceCanvas.height
      const ctx = canvas.getContext('2d')
      ctx?.drawImage(sourceCanvas, 0, 0)
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

async function processCurrent(): Promise<void> {
  errorMessage.value = ''
  if (cameraActive.value) {
    captureFrame()
    return
  }
  if (!sourceCanvas) {
    errorMessage.value = 'ابتدا یک تصویر انتخاب کنید.'
    return
  }
  busy.value = true
  try {
    await runEstimate(sourceCanvas)
    await saveHistory()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

function captureFrame(): HTMLCanvasElement | null {
  const video = videoRef.value
  if (!video || video.readyState < 2 || !video.videoWidth) return null
  const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight))
  const width = Math.max(1, Math.round(video.videoWidth * scale))
  const height = Math.max(1, Math.round(video.videoHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(video, 0, 0, width, height)
  sourceCanvas = canvas
  return canvas
}

function scheduleFrame(): void {
  if (!cameraActive.value) return
  frameHandle = requestAnimationFrame(() => {
    if (!cameraActive.value) return
    const now = performance.now()
    if (!processing && now - lastFrameAt >= 320) {
      lastFrameAt = now
      const frame = captureFrame()
      if (frame) {
        processing = true
        void runEstimate(frame)
          .catch((error: unknown) => {
            errorMessage.value = error instanceof Error ? error.message : String(error)
            stopCamera()
          })
          .finally(() => {
            processing = false
          })
      }
    }
    scheduleFrame()
  })
}

async function startCamera(): Promise<void> {
  errorMessage.value = ''
  if (!navigator.mediaDevices?.getUserMedia) {
    errorMessage.value = 'دوربین در این مرورگر پشتیبانی نمی‌شود.'
    return
  }
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    })
    const video = videoRef.value
    if (!video) throw new Error('عنصر ویدیو در دسترس نیست.')
    video.srcObject = cameraStream
    await video.play()
    cameraActive.value = true
    hasImage.value = false
    savedId.value = null
    result.value = null
    personCount.value = 0
    counter = createRepCounter(exercise.value)
    repState.value = { phase: 'ready', count: 0, ready: false }
    scheduleFrame()
  } catch (error) {
    cameraStream?.getTracks().forEach((track) => track.stop())
    cameraStream = null
    errorMessage.value = error instanceof Error ? error.message : String(error)
  }
}

function stopCamera(): void {
  cameraActive.value = false
  if (frameHandle) cancelAnimationFrame(frameHandle)
  frameHandle = 0
  processing = false
  cameraStream?.getTracks().forEach((track) => track.stop())
  cameraStream = null
  const video = videoRef.value
  if (video) video.srcObject = null
}

async function saveHistory(): Promise<void> {
  if (!result.value || !sourceCanvas) return
  const blob = await buildResultBlob()
  if (!blob) return
  resultBlob.value = blob
  revoke(resultUrl.value)
  resultUrl.value = URL.createObjectURL(blob)
  const state: PoseEntryState = {
    fileName: fileName.value || (cameraActive.value ? 'دوربین' : 'تصویر'),
    width: sourceCanvas.width,
    height: sourceCanvas.height,
    mode: mode.value,
    threshold: threshold.value,
    showKeypoints: showKeypoints.value,
    showConnections: showConnections.value,
    showBoxes: showBoxes.value,
    personCount: result.value.persons.length,
    exercise: exercise.value,
    repCount: repState.value.count,
    persons: result.value.persons.map((person) => ({
      keypoints: person.keypoints.map((point) => ({ x: point.x, y: point.y, score: point.score })),
      box: person.box,
      score: person.score,
    })),
  }
  const sourceName = state.fileName.slice(0, 48) || 'تصویر'
  const blobs = { image: sourceBlob, result: blob }
  const outputs = ['pose.png']
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName, outputs, stage: 'pose-estimated', state }, blobs)
  } else {
    savedId.value = await historyStore.add(
      { kind: 'pose', sourceName, outputs, stage: 'pose-estimated', state },
      blobs,
    )
  }
}

async function exportResult(): Promise<void> {
  errorMessage.value = ''
  if (!result.value) {
    errorMessage.value = 'ابتدا وضعیت بدن را تشخیص دهید.'
    return
  }
  try {
    await saveHistory()
    if (resultBlob.value) triggerDownload(resultBlob.value, 'pose.png')
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  }
}

function resetCounter(): void {
  counter.reset()
  repState.value = { phase: 'ready', count: 0, ready: false }
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'pose' || !entry.state) return
  const state = entry.state as unknown as PoseEntryState
  const imgBlob = await historyStore.getBlob(id, 'image')
  const resBlob = await historyStore.getBlob(id, 'result')
  try {
    savedId.value = entry.id
    stopCamera()
    fileName.value = state.fileName ?? 'تصویر'
    mode.value = state.mode === 'multi' ? 'multi' : 'single'
    threshold.value = state.threshold ?? 0.3
    showKeypoints.value = state.showKeypoints ?? true
    showConnections.value = state.showConnections ?? true
    showBoxes.value = state.showBoxes ?? true
    exercise.value = state.exercise ?? 'squat'
    counter = createRepCounter(exercise.value)
    repState.value = { phase: 'ready', count: state.repCount ?? 0, ready: false }
    if (imgBlob) {
      const loaded = await loadImageCanvas(imgBlob, state.width || MAX_SIDE)
      sourceCanvas = loaded.canvas
      sourceBlob = imgBlob
      hasImage.value = true
      revoke(previewUrl.value)
      previewUrl.value = URL.createObjectURL(imgBlob)
    }
    const persons = state.persons ?? []
    if (sourceCanvas && persons.length) {
      result.value = {
        persons: persons.map((person) => ({
          keypoints: person.keypoints.map((point) => ({ ...point })),
          box: person.box,
          score: person.score,
        })) as PosePerson[],
        width: state.width || sourceCanvas.width,
        height: state.height || sourceCanvas.height,
        backend: 'wasm',
      }
      personCount.value = persons.length
    }
    await nextTick()
    renderPreview()
    if (resBlob) {
      resultBlob.value = resBlob
      revoke(resultUrl.value)
      resultUrl.value = URL.createObjectURL(resBlob)
    }
  } catch {
    // Optional media in a history entry may be missing; the rest of the state still loads.
  }
}

watch(() => route.query.resume, () => void loadFromQuery())
watch(exercise, (value) => {
  counter = createRepCounter(value)
  repState.value = { phase: 'ready', count: 0, ready: false }
})
watch([threshold, showKeypoints, showConnections, showBoxes], () => renderPreview())
watch(mode, () => {
  result.value = null
  personCount.value = 0
  resultBlob.value = null
  revoke(resultUrl.value)
  resultUrl.value = ''
  const canvas = viewCanvasRef.value
  if (canvas && sourceCanvas) {
    canvas.width = sourceCanvas.width
    canvas.height = sourceCanvas.height
    canvas.getContext('2d')?.drawImage(sourceCanvas, 0, 0)
  }
})

onMounted(() => void loadFromQuery())
onBeforeUnmount(() => {
  stopCamera()
  revoke(previewUrl.value)
  revoke(resultUrl.value)
})
</script>

<template>
  <PageStub
    title="تشخیص وضعیت بدن و شمارش حرکت"
    description="مفاصل و اسکلت بدن را در تصویر یا دوربین تشخیص دهید، حالت تک‌نفره و چندنفره را انتخاب کنید و با اطمینان کافی، تکرار حرکت ورزشی را بشمارید؛ پردازش کاملاً محلی انجام می‌شود."
    :icon="icon"
    tile="tile-amber"
  >
    <ToolTabs kind="pose" history-title="تاریخچه تشخیص وضعیت بدن" source-label="تصویر">
      <ModelGate :key="activeModelId" :model-id="activeModelId">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <div class="grid gap-4 sm:grid-cols-2">
              <div class="space-y-2">
                <span class="label">حالت تشخیص</span>
                <div class="flex flex-wrap gap-3">
                  <label class="inline-flex items-center gap-2 text-sm">
                    <input v-model="mode" type="radio" value="single" class="h-4 w-4 accent-amber-600" />
                    <span>تک‌نفره (دقیق‌تر)</span>
                  </label>
                  <label class="inline-flex items-center gap-2 text-sm">
                    <input v-model="mode" type="radio" value="multi" class="h-4 w-4 accent-amber-600" />
                    <span>چندنفره</span>
                  </label>
                </div>
              </div>
              <label class="space-y-2">
                <span class="label">حداقل اطمینان: {{ Math.round(threshold * 100) }}٪</span>
                <input v-model.number="threshold" type="range" min="0.1" max="0.9" step="0.05" class="w-full accent-amber-600" />
              </label>
            </div>

            <div class="flex flex-wrap gap-4">
              <label class="inline-flex items-center gap-2 text-sm">
                <input v-model="showKeypoints" type="checkbox" class="h-4 w-4 accent-amber-600" />
                <span>نمایش مفاصل</span>
              </label>
              <label class="inline-flex items-center gap-2 text-sm">
                <input v-model="showConnections" type="checkbox" class="h-4 w-4 accent-amber-600" />
                <span>نمایش اسکلت</span>
              </label>
              <label class="inline-flex items-center gap-2 text-sm">
                <input v-model="showBoxes" type="checkbox" class="h-4 w-4 accent-amber-600" />
                <span>نمایش کادر (چندنفره)</span>
              </label>
            </div>

            <div class="space-y-2">
              <label class="label" for="pose-file">تصویر ورودی (PNG، JPG، WebP)</label>
              <input id="pose-file" type="file" accept="image/*" class="file-input" @change="onFile" />
              <p class="field-hint">
                ورودی مدل به ۱۹۲×۱۹۲ با حفظ نسبت تصویر تغییر اندازه می‌دهد؛ افراد بسیار دور یا کوچک ممکن است تشخیص داده نشوند. حالت چندنفره حداکثر ۶ نفر را پیدا می‌کند.
              </p>
            </div>

            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>

            <div class="flex flex-wrap gap-2">
              <button v-if="!cameraActive" type="button" class="btn btn-secondary" :disabled="busy" @click="startCamera">
                شروع دوربین
              </button>
              <button v-else type="button" class="btn btn-secondary" @click="stopCamera">توقف دوربین</button>
              <button type="button" class="btn btn-primary" :disabled="busy || !canProcess" @click="processCurrent">
                {{ busy ? 'در حال پردازش...' : cameraActive ? 'ثبت یک فریم' : 'تشخیص وضعیت بدن' }}
              </button>
              <button type="button" class="btn btn-secondary" :disabled="!result" @click="exportResult">
                ذخیره و دانلود PNG
              </button>
            </div>
          </section>

          <section class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">شمارش تکرار حرکت</h2>
              <label class="inline-flex items-center gap-2 text-sm">
                <input v-model="repEnabled" type="checkbox" class="h-4 w-4 accent-amber-600" />
                <span>فعال باشد</span>
              </label>
            </div>
            <div class="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <label class="space-y-2">
                <span class="label">حرکت ورزشی</span>
                <AppSelect v-model="exercise" :options="EXERCISE_OPTIONS" aria-label="انتخاب حرکت ورزشی" />
              </label>
              <div class="flex flex-wrap items-center gap-3">
                <span class="badge badge-muted">تکرار: {{ repState.count }}</span>
                <span class="badge badge-muted">وضعیت: {{ PHASE_LABELS[repState.phase] }}</span>
                <button type="button" class="btn btn-secondary btn-sm" @click="resetCounter">بازنشانی شمارنده</button>
              </div>
            </div>
            <p v-if="repEnabled && !repState.ready" class="field-hint">
              برای شمارش دقیق، هر سه مفصل لازم باید مطمئن تشخیص داده شوند؛ تا وقتی اطمینان کافی نباشد شمارنده تغییری نمی‌کند.
            </p>
            <p class="field-hint">
              شمارش تنها پس از تغییر وضعیت پایدار و بازگشت کامل حرکت انجام می‌شود؛ در حالت تک‌فریم فقط یک مرحله شمرده می‌شود، برای شمارش واقعی از دوربین استفاده کنید.
            </p>
          </section>

          <section v-if="canProcess" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">نتیجه تشخیص</h2>
              <div class="flex flex-wrap gap-2">
                <span class="badge badge-muted">افراد: {{ personCount }}</span>
                <span v-if="backendLabel" class="badge badge-muted">{{ backendLabel }}</span>
                <span v-if="fileName" class="badge badge-muted">{{ fileName }}</span>
              </div>
            </div>
            <video ref="videoRef" class="hidden" playsinline muted />
            <div class="overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-white/10 dark:bg-white/5">
              <canvas ref="viewCanvasRef" class="mx-auto block h-auto max-h-[560px] w-auto max-w-full rounded-lg" />
            </div>
            <p v-if="!result" class="field-hint">برای مشاهده اسکلت روی «تشخیص وضعیت بدن» بزنید.</p>
            <p v-else-if="!result.persons.length" class="field-hint">با حداقل اطمینان فعلی فردی پیدا نشد.</p>
          </section>

          <section v-if="resultUrl" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">خروجی ذخیره‌شده</h2>
              <button type="button" class="btn btn-secondary btn-sm" @click="exportResult">دانلود pose.png</button>
            </div>
            <div class="overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-white/10 dark:bg-white/5">
              <img :src="resultUrl" alt="خروجی تشخیص وضعیت بدن" class="mx-auto block h-auto max-h-[420px] w-auto max-w-full rounded-lg" />
            </div>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
