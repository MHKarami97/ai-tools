<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { SegmentationEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { SlimSamClient } from '@/lib/image/slimsamClient'
import type { SamInputImage, SamPoint } from '@/lib/image/slimsamTypes'

const client = new SlimSamClient()
const route = useRoute()
const MAX_SIDE = 1280
const MAX_POINTS = 16

const fileName = ref('')
const busy = ref(false)
const errorMessage = ref('')
const pointMode = ref<'positive' | 'negative'>('positive')
const points = ref<SamPoint[]>([])
const masks = ref<Uint8Array[]>([])
const scores = ref<number[]>([])
const selectedIndex = ref(0)
const savedId = ref<number | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)

let sourceData: ImageData | null = null
let sourceImage: SamInputImage | null = null
let imageBlob: Blob | null = null

const icon = ['M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z']
const selectedScore = computed(() => scores.value[selectedIndex.value] ?? 0)
const selectedPercent = computed(() => Math.round(Math.max(0, Math.min(1, selectedScore.value)) * 100))

function clearResult(): void {
  masks.value = []
  scores.value = []
  selectedIndex.value = 0
}

function renderPreview(): void {
  const canvas = canvasRef.value
  if (!canvas || !sourceData) return
  const w = sourceData.width
  const h = sourceData.height
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const out = new ImageData(new Uint8ClampedArray(sourceData.data), w, h)
  const mask = masks.value[selectedIndex.value]
  if (mask) {
    const d = out.data
    for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
      if (mask[i] > 127) {
        d[j] = Math.round(d[j] * 0.45 + 16 * 0.55)
        d[j + 1] = Math.round(d[j + 1] * 0.45 + 185 * 0.55)
        d[j + 2] = Math.round(d[j + 2] * 0.45 + 129 * 0.55)
      }
    }
  }
  ctx.putImageData(out, 0, 0)
  const r = Math.max(4, Math.round(Math.max(w, h) / 160))
  for (const p of points.value) {
    ctx.beginPath()
    if (p.label === 1) {
      ctx.fillStyle = '#10b981'
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = Math.max(1.5, r * 0.35)
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    } else {
      ctx.strokeStyle = '#ef4444'
      ctx.lineWidth = Math.max(2, r * 0.5)
      ctx.moveTo(p.x - r, p.y - r)
      ctx.lineTo(p.x + r, p.y + r)
      ctx.moveTo(p.x + r, p.y - r)
      ctx.lineTo(p.x - r, p.y + r)
      ctx.stroke()
    }
  }
}

async function loadFile(file: Blob, name: string): Promise<void> {
  errorMessage.value = ''
  clearResult()
  points.value = []
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    bitmap.close()
    throw new Error('امکان پردازش تصویر در این مرورگر وجود ندارد.')
  }
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  const imgData = ctx.getImageData(0, 0, width, height)
  sourceData = imgData
  sourceImage = { data: new Uint8ClampedArray(imgData.data), width, height }
  imageBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!imageBlob) imageBlob = file
  fileName.value = name
  savedId.value = null
  renderPreview()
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

function onCanvasClick(event: MouseEvent): void {
  if (busy.value || !sourceImage || !canvasRef.value) return
  if (points.value.length >= MAX_POINTS) {
    errorMessage.value = `حداکثر ${MAX_POINTS} نقطه پشتیبانی می‌شود؛ ابتدا نقطه‌ای را حذف کنید.`
    return
  }
  errorMessage.value = ''
  const rect = canvasRef.value.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const x = Math.max(0, Math.min(sourceImage.width - 1, ((event.clientX - rect.left) / rect.width) * sourceImage.width))
  const y = Math.max(0, Math.min(sourceImage.height - 1, ((event.clientY - rect.top) / rect.height) * sourceImage.height))
  points.value = [
    ...points.value,
    {
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      label: pointMode.value === 'positive' ? 1 : 0,
    },
  ]
  clearResult()
  renderPreview()
}

function removePoint(index: number): void {
  points.value = points.value.filter((_, i) => i !== index)
  clearResult()
  renderPreview()
}

function clearPoints(): void {
  points.value = []
  clearResult()
  renderPreview()
}

function maskToBlob(mask: Uint8Array, width: number, height: number): Promise<Blob | null> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.resolve(null)
  const img = ctx.createImageData(width, height)
  const d = img.data
  for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
    const value = mask[i] > 127 ? 255 : 0
    d[j] = value
    d[j + 1] = value
    d[j + 2] = value
    d[j + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}

function cutoutBlob(mask: Uint8Array, width: number, height: number): Promise<Blob | null> {
  if (!sourceData) return Promise.resolve(null)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.resolve(null)
  const img = new ImageData(new Uint8ClampedArray(sourceData.data), width, height)
  const d = img.data
  for (let i = 0, j = 3; i < mask.length; i++, j += 4) {
    d[j] = mask[i] > 127 ? 255 : 0
  }
  ctx.putImageData(img, 0, 0)
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}

function triggerDownload(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}

async function segment(): Promise<void> {
  errorMessage.value = ''
  if (!sourceImage) {
    errorMessage.value = 'ابتدا یک تصویر انتخاب کنید.'
    return
  }
  if (!points.value.length) {
    errorMessage.value = 'حداقل یک نقطه روی تصویر انتخاب کنید.'
    return
  }
  busy.value = true
  try {
    const result = await client.segment(sourceImage, points.value.map((p) => ({ ...p })))
    masks.value = result.masks
    scores.value = result.scores
    let best = 0
    result.scores.forEach((score, index) => {
      if (score > result.scores[best]) best = index
    })
    selectedIndex.value = best
    renderPreview()
    await saveHistory()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

async function saveHistory(): Promise<void> {
  if (!sourceImage) return
  const mask = masks.value[selectedIndex.value]
  if (!mask) return
  const state: SegmentationEntryState = {
    fileName: fileName.value || 'تصویر',
    width: sourceImage.width,
    height: sourceImage.height,
    points: points.value.map((p) => ({ x: p.x, y: p.y, label: p.label })),
    score: selectedScore.value,
  }
  const maskBlob = await maskToBlob(mask, sourceImage.width, sourceImage.height)
  const outputs = ['mask.png', 'cutout.png']
  const blobs = { image: imageBlob, mask: maskBlob }
  const sourceName = state.fileName.slice(0, 48) || 'تصویر'
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName, outputs, stage: 'segmented', state }, blobs)
  } else {
    savedId.value = await historyStore.add(
      { kind: 'segment', sourceName, outputs, stage: 'segmented', state },
      blobs,
    )
  }
}

async function selectCandidate(index: number): Promise<void> {
  if (index === selectedIndex.value || !masks.value[index]) return
  selectedIndex.value = index
  renderPreview()
  if (savedId.value !== null) await saveHistory().catch(() => undefined)
}

async function downloadMask(): Promise<void> {
  if (!sourceImage) return
  const mask = masks.value[selectedIndex.value]
  if (!mask) return
  const blob = await maskToBlob(mask, sourceImage.width, sourceImage.height)
  if (blob) triggerDownload(blob, 'mask.png')
}

async function downloadCutout(): Promise<void> {
  if (!sourceImage) return
  const mask = masks.value[selectedIndex.value]
  if (!mask) return
  const blob = await cutoutBlob(mask, sourceImage.width, sourceImage.height)
  if (blob) triggerDownload(blob, 'cutout.png')
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'segment' || !entry.state) return
  const state = entry.state as unknown as SegmentationEntryState
  savedId.value = entry.id
  fileName.value = state.fileName ?? 'تصویر'
  points.value = (state.points ?? []).map((p) => ({ x: p.x, y: p.y, label: p.label === 1 ? 1 : 0 }))
  const imgBlob = await historyStore.getBlob(id, 'image')
  const maskBlob = await historyStore.getBlob(id, 'mask')
  if (!imgBlob || !state.width || !state.height) return
  try {
    const bitmap = await createImageBitmap(imgBlob, { resizeWidth: state.width, resizeHeight: state.height })
    const canvas = document.createElement('canvas')
    canvas.width = state.width
    canvas.height = state.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) {
      bitmap.close()
      return
    }
    ctx.drawImage(bitmap, 0, 0, state.width, state.height)
    bitmap.close()
    const imgData = ctx.getImageData(0, 0, state.width, state.height)
    sourceData = imgData
    sourceImage = { data: new Uint8ClampedArray(imgData.data), width: state.width, height: state.height }
    imageBlob = imgBlob
    if (maskBlob) {
      const mbitmap = await createImageBitmap(maskBlob, { resizeWidth: state.width, resizeHeight: state.height })
      const mc = document.createElement('canvas')
      mc.width = state.width
      mc.height = state.height
      const mctx = mc.getContext('2d', { willReadFrequently: true })
      if (mctx) {
        mctx.drawImage(mbitmap, 0, 0, state.width, state.height)
        const md = mctx.getImageData(0, 0, state.width, state.height).data
        const mask = new Uint8Array(state.width * state.height)
        for (let i = 0, j = 0; i < mask.length; i++, j += 4) mask[i] = md[j] > 127 ? 255 : 0
        masks.value = [mask]
        scores.value = [state.score ?? 0]
        selectedIndex.value = 0
      }
      mbitmap.close()
    }
    renderPreview()
  } catch {
    // Preview image is optional when resuming a history entry.
  }
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
onBeforeUnmount(() => void client.terminate())
</script>

<template>
  <PageStub
    title="جداسازی اشیا با کلیک (SAM)"
    description="با کلیک روی شیء موردنظر، دقیقاً همان ناحیه را جداسازی کنید و ماسک یا تصویر بدون پس‌زمینه بگیرید؛ پردازش کاملاً محلی روی دستگاه شما انجام می‌شود."
    :icon="icon"
    tile="tile-violet"
  >
    <ToolTabs kind="segment" history-title="تاریخچه جداسازی اشیا" source-label="تصویر">
      <ModelGate model-id="slimsam-77">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <label class="label" for="segment-file">تصویر ورودی (PNG، JPG، WebP)</label>
            <input id="segment-file" type="file" accept="image/*" class="file-input" @change="onFile" />
            <p class="field-hint">
              تصاویر بزرگ‌تر از ۱۲۸۰ پیکسل کوچک‌سازی می‌شوند. پس از بارگذاری، روی شیء کلیک کنید تا نقطه مثبت (سبز) و برای حذف ناحیه اضافی از نقطه منفی (قرمز) استفاده کنید.
            </p>

            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="btn btn-sm"
                :class="pointMode === 'positive' ? 'btn-primary' : 'btn-secondary'"
                @click="pointMode = 'positive'"
              >
                نقطه مثبت (روی شیء)
              </button>
              <button
                type="button"
                class="btn btn-sm"
                :class="pointMode === 'negative' ? 'btn-primary' : 'btn-secondary'"
                @click="pointMode = 'negative'"
              >
                نقطه منفی (پس‌زمینه)
              </button>
            </div>

            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>

            <div class="flex flex-wrap items-center gap-2">
              <button type="button" class="btn btn-primary" :disabled="busy || !fileName || points.length === 0" @click="segment">
                {{ busy ? 'در حال جداسازی...' : 'جداسازی شیء' }}
              </button>
              <button type="button" class="btn btn-secondary" :disabled="busy || points.length === 0" @click="clearPoints">
                پاک کردن نقاط
              </button>
            </div>
            <p v-if="busy" class="callout text-xs leading-6">
              رمزگذاری تصویر روی CPU ممکن است ۵ تا ۲۰ ثانیه طول بکشد؛ لطفاً صفحه را نبندید.
            </p>
          </section>

          <section v-if="fileName" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">پیش‌نمایش تصویر</h2>
              <div class="flex flex-wrap gap-2">
                <span class="badge badge-muted">{{ fileName }}</span>
                <span class="badge badge-muted">{{ points.length }} نقطه</span>
              </div>
            </div>
            <div class="overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-white/10 dark:bg-white/5">
              <canvas
                ref="canvasRef"
                class="mx-auto block max-h-[540px] w-auto max-w-full cursor-crosshair touch-none rounded-lg"
                @click="onCanvasClick"
              />
            </div>
            <div v-if="points.length" class="flex flex-wrap gap-2">
              <span
                v-for="(point, index) in points"
                :key="`${index}-${point.x}-${point.y}-${point.label}`"
                class="badge"
                :class="point.label === 1 ? 'badge-muted text-emerald-600 dark:text-emerald-400' : 'badge-muted text-rose-600 dark:text-rose-400'"
              >
                <span dir="ltr">{{ point.label === 1 ? 'مثبت' : 'منفی' }} ({{ Math.round(point.x) }}, {{ Math.round(point.y) }})</span>
                <button type="button" class="ms-1 font-bold" :aria-label="`حذف نقطه ${index + 1}`" @click="removePoint(index)">×</button>
              </span>
            </div>
          </section>

          <section v-if="masks.length > 0" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">نتیجه جداسازی</h2>
              <span class="badge badge-muted">اطمینان: {{ selectedPercent }}٪</span>
            </div>
            <div v-if="masks.length > 1" class="flex flex-wrap gap-2">
              <button
                v-for="(_, index) in masks"
                :key="index"
                type="button"
                class="btn btn-sm"
                :class="index === selectedIndex ? 'btn-primary' : 'btn-secondary'"
                @click="selectCandidate(index)"
              >
                گزینه {{ index + 1 }} — {{ Math.round(Math.max(0, Math.min(1, scores[index] ?? 0)) * 100) }}٪
              </button>
            </div>
            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-secondary btn-sm" @click="downloadMask">دانلود ماسک PNG</button>
              <button type="button" class="btn btn-secondary btn-sm" @click="downloadCutout">دانلود تصویر جداشده PNG</button>
            </div>
            <p class="field-hint">اگر نتیجه دقیق نبود، نقطه منفی اضافه کنید یا نقطه‌ها را تغییر دهید و دوباره جداسازی را اجرا کنید.</p>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
