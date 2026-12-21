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

const MODEL_ID = 'head-detector'
const MODEL_FILE = 'onnx/model_quantized.onnx'
const LABELS = ['head'] as const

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
const mode = ref<AnonymizeMode>('blur')
const detected = ref(true)
const detections = ref<Detection[]>([])
const previewUrl = ref('')
const resultUrl = ref('')
const resultBlob = ref<Blob | null>(null)
const previewCanvasRef = ref<HTMLCanvasElement | null>(null)

let sourceCanvas: HTMLCanvasElement | null = null
let sourceBlob: Blob | null = null

const visibleDetections = computed(() =>
  detected.value ? detections.value.filter((item) => item.score >= threshold.value) : [],
)
const strengthLabel = computed(() =>
  mode.value === 'blur' ? `${strength.value} پیکسل` : `${Math.max(2, Math.round(strength.value))} پیکسل`,
)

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
    ctx.strokeStyle = '#0ea5e9'
    ctx.strokeRect(x, y, w, h)
    const text = `سر ${Math.round(item.score * 100)}٪`
    const textWidth = ctx.measureText(text).width
    const labelY = y > fontSize * 1.5 ? y - fontSize * 1.5 : y
    ctx.fillStyle = '#0ea5e9'
    ctx.fillRect(x, labelY, textWidth + fontSize * 0.8, fontSize * 1.5)
    ctx.fillStyle = '#ffffff'
    ctx.fillText(text, x + fontSize * 0.4, labelY + fontSize * 0.2)
  }
}

function resetResult(): void {
  revoke(resultUrl.value)
  resultUrl.value = ''
  resultBlob.value = null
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

async function applyAnonymize(): Promise<void> {
  errorMessage.value = ''
  if (!sourceCanvas) {
    errorMessage.value = 'ابتدا یک تصویر انتخاب کنید.'
    return
  }
  if (!visibleDetections.value.length) {
    errorMessage.value = 'هیچ سر یا ناحیه‌ای برای ناشناس‌سازی پیدا نشد؛ حداقل اطمینان را کم کنید یا تشخیص را دوباره اجرا کنید.'
    return
  }
  busy.value = true
  try {
    const canvas = anonymizeRegions(
      sourceCanvas,
      visibleDetections.value.map((item) => ({
        x: item.box[0],
        y: item.box[1],
        width: item.box[2],
        height: item.box[3],
      })),
      mode.value,
      strength.value,
    )
    const blob = await canvasToBlob(canvas)
    resetResult()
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
    detected: { head: detected.value },
    blurred: { head: true },
    mode: mode.value,
  }
  const sourceName = state.fileName.slice(0, 48) || 'تصویر'
  const blobs = { image: sourceBlob, result: resultBlob.value }
  const outputs = ['anonymized.png']
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName, outputs, stage: 'head-anonymized', state }, blobs)
  } else {
    savedId.value = await historyStore.add(
      { kind: 'head-anonymize', sourceName, outputs, stage: 'head-anonymized', state },
      blobs,
    )
  }
}

function download(): void {
  if (resultBlob.value) triggerDownload(resultBlob.value, 'anonymized.png')
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'head-anonymize' || !entry.state) return
  const state = entry.state as unknown as DetectionEntryState
  const imgBlob = await historyStore.getBlob(id, 'image')
  const resBlob = await historyStore.getBlob(id, 'result')
  if (!imgBlob) return
  try {
    savedId.value = entry.id
    fileName.value = state.fileName ?? 'تصویر'
    threshold.value = state.threshold ?? 0.4
    strength.value = state.strength ?? 18
    mode.value = state.mode === 'pixelate' ? 'pixelate' : 'blur'
    if (state.detected && typeof state.detected.head === 'boolean') detected.value = state.detected.head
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
    title="تشخیص سر و ناشناس‌سازی"
    description="سر افراد را از هر زاویه (چهره، نیم‌رخ یا پشت سر) تشخیص دهید و با محو یا پیکسلی‌کردن ناشناس کنید؛ پردازش کاملاً محلی انجام می‌شود."
    :icon="icon"
    tile="tile-sky"
  >
    <ToolTabs kind="head-anonymize" history-title="تاریخچه تشخیص سر و ناشناس‌سازی" source-label="تصویر">
      <ModelGate model-id="head-detector">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <label class="label" for="head-anonymize-file">تصویر ورودی (PNG، JPG، WebP)</label>
            <input id="head-anonymize-file" type="file" accept="image/*" class="file-input" @change="onFile" />
            <p class="field-hint">
              تصاویر بزرگ‌تر از ۲۰۰۰ پیکسل برای پردازش کوچک‌سازی می‌شوند. مدل تصویر را برای تشخیص به ۶۴۰×۶۴۰ تغییر اندازه می‌دهد؛ سرهای بسیار کوچک یا شلوغ ممکن است تشخیص داده نشوند.
            </p>

            <div class="grid gap-4 sm:grid-cols-2">
              <div class="space-y-2">
                <span class="label">روش ناشناس‌سازی</span>
                <div class="flex flex-wrap gap-4">
                  <label class="inline-flex items-center gap-2 text-sm">
                    <input v-model="mode" type="radio" value="blur" class="h-4 w-4 accent-sky-600" />
                    <span>محو (Blur)</span>
                  </label>
                  <label class="inline-flex items-center gap-2 text-sm">
                    <input v-model="mode" type="radio" value="pixelate" class="h-4 w-4 accent-sky-600" />
                    <span>پیکسلی (Pixelate)</span>
                  </label>
                </div>
              </div>
              <label class="inline-flex items-center gap-2 self-end pb-1 text-sm">
                <input v-model="detected" type="checkbox" class="h-4 w-4 accent-sky-600" />
                <span>نمایش کادرهای تشخیص</span>
              </label>
            </div>

            <div class="grid gap-4 sm:grid-cols-2">
              <label class="space-y-2">
                <span class="label">حداقل اطمینان: {{ Math.round(threshold * 100) }}٪</span>
                <input v-model.number="threshold" type="range" min="0.1" max="0.9" step="0.05" class="w-full accent-sky-600" />
              </label>
              <label class="space-y-2">
                <span class="label">{{ mode === 'blur' ? 'شدت محو' : 'اندازه سلول پیکسلی' }}: {{ strengthLabel }}</span>
                <input v-model.number="strength" type="range" min="2" max="48" step="1" class="w-full accent-sky-600" />
              </label>
            </div>

            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>

            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-primary" :disabled="busy || !hasImage" @click="detect">
                {{ busy ? 'در حال پردازش...' : detections.length ? 'تشخیص دوباره' : 'تشخیص سر' }}
              </button>
              <button type="button" class="btn btn-secondary" :disabled="busy || !hasImage || !visibleDetections.length" @click="applyAnonymize">
                اعمال ناشناس‌سازی
              </button>
            </div>
          </section>

          <section v-if="hasImage" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">پیش‌نمایش تشخیص</h2>
              <div class="flex flex-wrap gap-2">
                <span class="badge badge-muted">{{ fileName }}</span>
                <span class="badge badge-muted">سر: {{ visibleDetections.length }}</span>
              </div>
            </div>
            <div class="overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-white/10 dark:bg-white/5">
              <canvas ref="previewCanvasRef" class="mx-auto block h-auto max-h-[540px] w-auto max-w-full rounded-lg" />
            </div>
            <p v-if="!detections.length" class="field-hint">برای مشاهده کادرها روی «تشخیص سر» بزنید.</p>
            <p v-else-if="!visibleDetections.length" class="field-hint">با حداقل اطمینان فعلی موردی پیدا نشد.</p>
          </section>

          <section v-if="resultUrl" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">مقایسه قبل و بعد</h2>
              <button type="button" class="btn btn-secondary btn-sm" @click="download">دانلود تصویر ناشناس‌شده PNG</button>
            </div>
            <ImageCompare :before="previewUrl" :after="resultUrl" :alt="fileName" />
            <p class="field-hint">پس از تغییر روش، شدت یا حداقل اطمینان، دوباره «اعمال ناشناس‌سازی» را بزنید تا نتیجه به‌روز شود.</p>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
