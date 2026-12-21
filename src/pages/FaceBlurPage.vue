<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ImageCompare from '@/components/ImageCompare.vue'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { DetectionEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { anonymizeRegions, canvasToBlob, triggerDownload, type AnonymizeMode } from '@/lib/image/anonymize'
import { detectObjects, loadImageCanvas, type Detection } from '@/lib/image/detector'

type Category = 'face' | 'hand' | 'person'

const MODEL_ID = 'face-hand-person-detector'
const MODEL_FILE = 'onnx/model_quantized.onnx'
const LABELS = ['face', 'hand', 'person'] as const
const CATEGORY_LABELS: Record<Category, string> = {
  face: 'چهره',
  hand: 'دست',
  person: 'انسان',
}
const CATEGORY_COLORS: Record<Category, string> = {
  face: '#10b981',
  hand: '#0ea5e9',
  person: '#8b5cf6',
}

const route = useRoute()
const icon = [
  'M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z',
]

const fileName = ref('')
const hasImage = ref(false)
const busy = ref(false)
const errorMessage = ref('')
const savedId = ref<number | null>(null)
const threshold = ref(0.4)
const strength = ref(18)
const detected = ref<Record<Category, boolean>>({ face: true, hand: true, person: true })
const blurred = ref<Record<Category, boolean>>({ face: true, hand: false, person: false })
const detections = ref<Detection[]>([])
const previewUrl = ref('')
const resultUrl = ref('')
const resultBlob = ref<Blob | null>(null)
const previewCanvasRef = ref<HTMLCanvasElement | null>(null)

let sourceCanvas: HTMLCanvasElement | null = null
let sourceBlob: Blob | null = null
let resultCanvas: HTMLCanvasElement | null = null

const visibleDetections = computed(() =>
  detections.value.filter(
    (item) => item.score >= threshold.value && detected.value[item.label as Category],
  ),
)
const blurDetections = computed(() =>
  visibleDetections.value.filter((item) => blurred.value[item.label as Category]),
)
const categoryCounts = computed(() => {
  const counts: Record<Category, number> = { face: 0, hand: 0, person: 0 }
  for (const item of visibleDetections.value) counts[item.label as Category]++
  return counts
})

function revoke(url: string): void {
  if (url) URL.revokeObjectURL(url)
}

function drawPreview(): void {
  const canvas = previewCanvasRef.value
  if (!canvas || !sourceCanvas) return
  canvas.width = sourceCanvas.width
  canvas.height = sourceCanvas.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.drawImage(sourceCanvas, 0, 0)
  const lineWidth = Math.max(2, Math.round(sourceCanvas.width / 360))
  const fontSize = Math.max(13, Math.round(sourceCanvas.width / 42))
  ctx.lineWidth = lineWidth
  ctx.font = `600 ${fontSize}px sans-serif`
  ctx.textBaseline = 'top'
  for (const item of visibleDetections.value) {
    const [x, y, w, h] = item.box
    const color = CATEGORY_COLORS[item.label as Category] ?? '#10b981'
    ctx.strokeStyle = color
    ctx.strokeRect(x, y, w, h)
    const text = `${CATEGORY_LABELS[item.label as Category] ?? item.label} ${Math.round(item.score * 100)}٪`
    const textWidth = ctx.measureText(text).width
    const labelY = y > fontSize * 1.5 ? y - fontSize * 1.5 : y
    ctx.fillStyle = color
    ctx.fillRect(x, labelY, textWidth + fontSize * 0.8, fontSize * 1.5)
    ctx.fillStyle = '#ffffff'
    ctx.fillText(text, x + fontSize * 0.4, labelY + fontSize * 0.2)
  }
}

function resetResult(): void {
  revoke(resultUrl.value)
  resultUrl.value = ''
  resultBlob.value = null
  resultCanvas = null
}

async function loadFile(file: Blob, name: string): Promise<void> {
  errorMessage.value = ''
  resetResult()
  detections.value = []
  const loaded = await loadImageCanvas(file)
  sourceCanvas = loaded.canvas
  sourceBlob = file
  fileName.value = name
  savedId.value = null
  revoke(previewUrl.value)
  previewUrl.value = URL.createObjectURL(file)
  hasImage.value = true
  await nextTick()
  drawPreview()
}

async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (!file.type.startsWith('image/')) {
    errorMessage.value = 'فقط فایل تصویری (PNG، JPG، WebP) پشتیبانی می‌شود.'
    return
  }
  busy.value = true
  try {
    await loadFile(file, file.name)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
    input.value = ''
  }
}

async function detect(): Promise<void> {
  errorMessage.value = ''
  if (!sourceCanvas) {
    errorMessage.value = 'ابتدا یک تصویر انتخاب کنید.'
    return
  }
  busy.value = true
  try {
    const result = await detectObjects(sourceCanvas, {
      modelId: MODEL_ID,
      filePath: MODEL_FILE,
      labels: LABELS,
      threshold: 0.05,
    })
    detections.value = result.detections
    drawPreview()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

async function applyBlur(): Promise<void> {
  errorMessage.value = ''
  if (!sourceCanvas) {
    errorMessage.value = 'ابتدا یک تصویر انتخاب کنید.'
    return
  }
  if (!blurDetections.value.length) {
    errorMessage.value = 'هیچ ناحیه‌ای برای محو انتخاب نشده است؛ دسته‌بندی‌های محو را فعال کنید.'
    return
  }
  busy.value = true
  try {
    const canvas = anonymizeRegions(
      sourceCanvas,
      blurDetections.value.map((item) => ({
        x: item.box[0],
        y: item.box[1],
        width: item.box[2],
        height: item.box[3],
      })),
      'blur',
      strength.value,
    )
    const blob = await canvasToBlob(canvas)
    resetResult()
    resultCanvas = canvas
    resultBlob.value = blob
    resultUrl.value = URL.createObjectURL(blob)
    await saveHistory()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

async function saveHistory(): Promise<void> {
  if (!sourceCanvas || !resultBlob.value) return
  const state: DetectionEntryState = {
    fileName: fileName.value || 'تصویر',
    width: sourceCanvas.width,
    height: sourceCanvas.height,
    detections: detections.value.map((item) => ({
      label: item.label,
      score: item.score,
      box: item.box,
    })),
    threshold: threshold.value,
    strength: strength.value,
    detected: { ...detected.value },
    blurred: { ...blurred.value },
    mode: 'blur',
  }
  const sourceName = state.fileName.slice(0, 48) || 'تصویر'
  const blobs = { image: sourceBlob, result: resultBlob.value }
  const outputs = ['blurred.png']
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName, outputs, stage: 'face-blurred', state }, blobs)
  } else {
    savedId.value = await historyStore.add(
      { kind: 'face-blur', sourceName, outputs, stage: 'face-blurred', state },
      blobs,
    )
  }
}

function download(): void {
  if (resultBlob.value) triggerDownload(resultBlob.value, 'blurred.png')
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'face-blur' || !entry.state) return
  const state = entry.state as unknown as DetectionEntryState
  const imgBlob = await historyStore.getBlob(id, 'image')
  const resBlob = await historyStore.getBlob(id, 'result')
  if (!imgBlob) return
  try {
    savedId.value = entry.id
    fileName.value = state.fileName ?? 'تصویر'
    threshold.value = state.threshold ?? 0.4
    strength.value = state.strength ?? 18
    if (state.detected) detected.value = { ...detected.value, ...state.detected }
    if (state.blurred) blurred.value = { ...blurred.value, ...state.blurred }
    detections.value = (state.detections ?? []).map((item) => ({
      label: item.label,
      score: item.score,
      box: item.box,
    }))
    const loaded = await loadImageCanvas(imgBlob, state.width || 2000)
    sourceCanvas = loaded.canvas
    sourceBlob = imgBlob
    revoke(previewUrl.value)
    previewUrl.value = URL.createObjectURL(imgBlob)
    hasImage.value = true
    await nextTick()
    drawPreview()
    if (resBlob) {
      resetResult()
      resultBlob.value = resBlob
      resultUrl.value = URL.createObjectURL(resBlob)
    }
  } catch {
    // Preview image is optional when resuming a history entry.
  }
}

watch(() => route.query.resume, () => void loadFromQuery())
watch(visibleDetections, () => drawPreview())
onMounted(() => void loadFromQuery())
onBeforeUnmount(() => {
  revoke(previewUrl.value)
  revoke(resultUrl.value)
})
</script>

<template>
  <PageStub
    title="تشخیص چهره، دست و انسان + محو چهره"
    description="چهره‌ها، دست‌ها و انسان‌های تصویر را تشخیص دهید، کادر و میزان اطمینان هرکدام را ببینید و چهره‌ها یا نواحی دلخواه را محو کنید؛ پردازش کاملاً محلی انجام می‌شود."
    :icon="icon"
    tile="tile-emerald"
  >
    <ToolTabs kind="face-blur" history-title="تاریخچه تشخیص و محو چهره" source-label="تصویر">
      <ModelGate model-id="face-hand-person-detector">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <label class="label" for="face-blur-file">تصویر ورودی (PNG، JPG، WebP)</label>
            <input id="face-blur-file" type="file" accept="image/*" class="file-input" @change="onFile" />
            <p class="field-hint">
              تصاویر بزرگ‌تر از ۲۰۰۰ پیکسل برای پردازش کوچک‌سازی می‌شوند. مدل تصویر را برای تشخیص به ۶۴۰×۶۴۰ تغییر اندازه می‌دهد؛ چهره‌ها و دست‌های بسیار کوچک ممکن است تشخیص داده نشوند.
            </p>

            <div class="grid gap-4 sm:grid-cols-2">
              <div class="space-y-2">
                <span class="label">دسته‌های تشخیص</span>
                <div class="flex flex-wrap gap-3">
                  <label v-for="category in (['face', 'hand', 'person'] as const)" :key="category" class="inline-flex items-center gap-2 text-sm">
                    <input v-model="detected[category]" type="checkbox" class="h-4 w-4 accent-emerald-600" />
                    <span>{{ CATEGORY_LABELS[category] }}</span>
                  </label>
                </div>
              </div>
              <div class="space-y-2">
                <span class="label">دسته‌های محو</span>
                <div class="flex flex-wrap gap-3">
                  <label v-for="category in (['face', 'hand', 'person'] as const)" :key="category" class="inline-flex items-center gap-2 text-sm">
                    <input v-model="blurred[category]" type="checkbox" class="h-4 w-4 accent-emerald-600" />
                    <span>محو {{ CATEGORY_LABELS[category] }}</span>
                  </label>
                </div>
              </div>
            </div>

            <div class="grid gap-4 sm:grid-cols-2">
              <label class="space-y-2">
                <span class="label">حداقل اطمینان: {{ Math.round(threshold * 100) }}٪</span>
                <input v-model.number="threshold" type="range" min="0.1" max="0.9" step="0.05" class="w-full accent-emerald-600" />
              </label>
              <label class="space-y-2">
                <span class="label">شدت محو: {{ strength }} پیکسل</span>
                <input v-model.number="strength" type="range" min="2" max="48" step="1" class="w-full accent-emerald-600" />
              </label>
            </div>

            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>

            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-primary" :disabled="busy || !hasImage" @click="detect">
                {{ busy ? 'در حال پردازش...' : detections.length ? 'تشخیص دوباره' : 'تشخیص چهره، دست و انسان' }}
              </button>
              <button type="button" class="btn btn-secondary" :disabled="busy || !hasImage || !blurDetections.length" @click="applyBlur">
                اعمال محو
              </button>
            </div>
          </section>

          <section v-if="hasImage" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">پیش‌نمایش تشخیص</h2>
              <div class="flex flex-wrap gap-2">
                <span class="badge badge-muted">{{ fileName }}</span>
                <span v-for="category in (['face', 'hand', 'person'] as const)" :key="category" class="badge badge-muted">
                  {{ CATEGORY_LABELS[category] }}: {{ categoryCounts[category] }}
                </span>
              </div>
            </div>
            <div class="overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-white/10 dark:bg-white/5">
              <canvas ref="previewCanvasRef" class="mx-auto block h-auto max-h-[540px] w-auto max-w-full rounded-lg" />
            </div>
            <p v-if="!detections.length" class="field-hint">برای مشاهده کادرها روی «تشخیص چهره، دست و انسان» بزنید.</p>
            <p v-else-if="!visibleDetections.length" class="field-hint">با حداقل اطمینان فعلی و دسته‌های انتخاب‌شده موردی پیدا نشد.</p>
          </section>

          <section v-if="resultUrl" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">مقایسه قبل و بعد</h2>
              <button type="button" class="btn btn-secondary btn-sm" @click="download">دانلود تصویر محوشده PNG</button>
            </div>
            <ImageCompare :before="previewUrl" :after="resultUrl" :alt="fileName" />
            <p class="field-hint">پس از تغییر شدت محو یا دسته‌ها، دوباره «اعمال محو» را بزنید تا نتیجه به‌روز شود.</p>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
