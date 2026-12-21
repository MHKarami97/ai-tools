<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ImageCompare from '@/components/ImageCompare.vue'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { InpaintEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { canvasToBlob, triggerDownload } from '@/lib/image/anonymize'
import { loadImageCanvas } from '@/lib/image/detector'
import { inpaintImage } from '@/lib/image/lama'

interface Stroke {
  indices: number[]
  before: number
  after: number
}

const route = useRoute()
const icon = [
  'M9.53 16.122a3 3 0 00-5.78 1.128 2.25 2.25 0 01-2.4 2.245 4.5 4.5 0 008.4-2.245c0-.399-.078-.78-.22-1.128zm0 0a15.998 15.998 0 003.388-1.62m-5.043-.025a15.994 15.994 0 011.622-3.395m3.42 3.42a15.995 15.995 0 004.764-4.648l3.876-5.814a1.151 1.151 0 00-1.597-1.597L14.146 6.32a15.996 15.996 0 00-4.649 4.763m3.42 3.42a6.776 6.776 0 00-3.42-3.42',
]

const fileName = ref('')
const hasImage = ref(false)
const busy = ref(false)
const errorMessage = ref('')
const savedId = ref<number | null>(null)
const imageWidth = ref(0)
const imageHeight = ref(0)
const brushSize = ref(30)
const eraser = ref(false)
const tool = ref<'brush' | 'pan'>('brush')
const zoom = ref(1)
const previewUrl = ref('')
const resultUrl = ref('')
const resultBlob = ref<Blob | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const viewportRef = ref<HTMLDivElement | null>(null)
const undoStack = ref<Stroke[]>([])
const redoStack = ref<Stroke[]>([])

let sourceCanvas: HTMLCanvasElement | null = null
let sourceBlob: Blob | null = null
let maskCanvas: HTMLCanvasElement | null = null
let mask: Uint8Array | null = null
let painting = false
let panning = false
let lastPoint: { x: number; y: number } | null = null
let panStart: { x: number; y: number; left: number; top: number } | null = null
let activeStroke: { indices: number[]; before: number; after: number } | null = null
let activeStrokeSeen: Set<number> | null = null

const displayWidth = computed(() => Math.round(imageWidth.value * zoom.value))
const hasMask = computed(() => {
  void undoStack.value.length
  void redoStack.value.length
  if (!mask) return false
  for (let i = 0; i < mask.length; i++) if (mask[i] !== 0) return true
  return false
})

function revoke(url: string): void {
  if (url) URL.revokeObjectURL(url)
}

function makeMaskCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function rebuildMaskCanvas(): void {
  if (!maskCanvas || !mask) return
  const ctx = maskCanvas.getContext('2d')
  if (!ctx) return
  const image = ctx.createImageData(maskCanvas.width, maskCanvas.height)
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 0) continue
    const p = i * 4
    image.data[p] = 239
    image.data[p + 1] = 68
    image.data[p + 2] = 68
    image.data[p + 3] = 255
  }
  ctx.putImageData(image, 0, 0)
}

function drawPreview(): void {
  const canvas = canvasRef.value
  if (!canvas || !sourceCanvas) return
  canvas.width = sourceCanvas.width
  canvas.height = sourceCanvas.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.drawImage(sourceCanvas, 0, 0)
  if (maskCanvas) {
    ctx.globalAlpha = 0.55
    ctx.drawImage(maskCanvas, 0, 0)
    ctx.globalAlpha = 1
  }
}

function resetResult(): void {
  revoke(resultUrl.value)
  resultUrl.value = ''
  resultBlob.value = null
}

function fitZoom(): void {
  const viewport = viewportRef.value
  if (!viewport || !sourceCanvas) return
  const available = Math.max(160, viewport.clientWidth - 16)
  zoom.value = Math.max(0.1, Math.min(1, available / sourceCanvas.width))
}

function resetEditor(): void {
  undoStack.value = []
  redoStack.value = []
  mask = null
  maskCanvas = null
}

async function loadFile(file: Blob, name: string): Promise<void> {
  errorMessage.value = ''
  resetResult()
  resetEditor()
  const loaded = await loadImageCanvas(file)
  sourceCanvas = loaded.canvas
  sourceBlob = file
  fileName.value = name
  savedId.value = null
  imageWidth.value = loaded.width
  imageHeight.value = loaded.height
  mask = new Uint8Array(loaded.width * loaded.height)
  maskCanvas = makeMaskCanvas(loaded.width, loaded.height)
  revoke(previewUrl.value)
  previewUrl.value = URL.createObjectURL(file)
  hasImage.value = true
  await nextTick()
  fitZoom()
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

function eventToImage(event: PointerEvent): { x: number; y: number } | null {
  const canvas = canvasRef.value
  if (!canvas) return null
  const rect = canvas.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  return {
    x: ((event.clientX - rect.left) * canvas.width) / rect.width,
    y: ((event.clientY - rect.top) * canvas.height) / rect.height,
  }
}

function paintSegment(from: { x: number; y: number }, to: { x: number; y: number }): void {
  if (!mask || !sourceCanvas || !maskCanvas) return
  const width = sourceCanvas.width
  const height = sourceCanvas.height
  const radius = Math.max(1, brushSize.value / 2)
  const target = eraser.value ? 0 : 255
  const before = eraser.value ? 255 : 0
  const minX = Math.max(0, Math.floor(Math.min(from.x, to.x) - radius))
  const maxX = Math.min(width - 1, Math.ceil(Math.max(from.x, to.x) + radius))
  const minY = Math.max(0, Math.floor(Math.min(from.y, to.y) - radius))
  const maxY = Math.min(height - 1, Math.ceil(Math.max(from.y, to.y) + radius))
  const dx = to.x - from.x
  const dy = to.y - from.y
  const lengthSq = dx * dx + dy * dy
  const rSq = radius * radius

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5
      const py = y + 0.5
      let t = lengthSq > 0 ? ((px - from.x) * dx + (py - from.y) * dy) / lengthSq : 0
      t = Math.max(0, Math.min(1, t))
      const cx = from.x + t * dx
      const cy = from.y + t * dy
      const distSq = (px - cx) * (px - cx) + (py - cy) * (py - cy)
      if (distSq > rSq) continue
      const index = y * width + x
      if (mask[index] === target) continue
      mask[index] = target
      if (activeStroke && activeStrokeSeen && !activeStrokeSeen.has(index)) {
        activeStrokeSeen.add(index)
        activeStroke.indices.push(index)
      }
    }
  }

  const ctx = maskCanvas.getContext('2d')
  if (ctx) {
    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = brushSize.value
    ctx.strokeStyle = '#ef4444'
    if (eraser.value) ctx.globalCompositeOperation = 'destination-out'
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    ctx.stroke()
    ctx.restore()
  }
  drawPreview()
}

function onPointerDown(event: PointerEvent): void {
  if (!sourceCanvas || !mask) return
  if (tool.value === 'pan') {
    const viewport = viewportRef.value
    if (!viewport) return
    panning = true
    panStart = {
      x: event.clientX,
      y: event.clientY,
      left: viewport.scrollLeft,
      top: viewport.scrollTop,
    }
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    return
  }
  if (event.button !== 0 && event.pointerType === 'mouse') return
  const point = eventToImage(event)
  if (!point) return
  painting = true
  lastPoint = point
  activeStroke = { indices: [], before: eraser.value ? 255 : 0, after: eraser.value ? 0 : 255 }
  activeStrokeSeen = new Set<number>()
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  paintSegment(point, point)
}

function onPointerMove(event: PointerEvent): void {
  if (panning && panStart && viewportRef.value) {
    viewportRef.value.scrollLeft = panStart.left - (event.clientX - panStart.x)
    viewportRef.value.scrollTop = panStart.top - (event.clientY - panStart.y)
    return
  }
  if (!painting) return
  const point = eventToImage(event)
  if (!point) return
  if (lastPoint) paintSegment(lastPoint, point)
  lastPoint = point
}

function onPointerUp(event: PointerEvent): void {
  if (panning) {
    panning = false
    panStart = null
    return
  }
  if (!painting) return
  painting = false
  lastPoint = null
  try {
    ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
  } catch {
    // Pointer capture may already be released.
  }
  if (activeStroke && activeStroke.indices.length) {
    undoStack.value.push(activeStroke)
    redoStack.value = []
  }
  activeStroke = null
  activeStrokeSeen = null
  rebuildMaskCanvas()
  drawPreview()
}

function undo(): void {
  if (!mask || !undoStack.value.length) return
  const stroke = undoStack.value.pop()
  if (!stroke) return
  for (const index of stroke.indices) mask[index] = stroke.before
  redoStack.value.push(stroke)
  rebuildMaskCanvas()
  drawPreview()
}

function redo(): void {
  if (!mask || !redoStack.value.length) return
  const stroke = redoStack.value.pop()
  if (!stroke) return
  for (const index of stroke.indices) mask[index] = stroke.after
  undoStack.value.push(stroke)
  rebuildMaskCanvas()
  drawPreview()
}

function clearMask(): void {
  if (!mask) return
  const indices: number[] = []
  for (let i = 0; i < mask.length; i++) if (mask[i] !== 0) indices.push(i)
  if (!indices.length) return
  for (const index of indices) mask[index] = 0
  undoStack.value.push({ indices, before: 255, after: 0 })
  redoStack.value = []
  rebuildMaskCanvas()
  drawPreview()
}

function setZoom(value: number): void {
  zoom.value = Math.max(0.1, Math.min(3, Math.round(value * 100) / 100))
}

async function maskToBlob(): Promise<Blob | null> {
  if (!mask || !sourceCanvas) return null
  const canvas = makeMaskCanvas(sourceCanvas.width, sourceCanvas.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const image = ctx.createImageData(canvas.width, canvas.height)
  for (let i = 0; i < mask.length; i++) {
    const value = mask[i] ? 255 : 0
    const p = i * 4
    image.data[p] = value
    image.data[p + 1] = value
    image.data[p + 2] = value
    image.data[p + 3] = 255
  }
  ctx.putImageData(image, 0, 0)
  return canvasToBlob(canvas)
}

async function inpaint(): Promise<void> {
  errorMessage.value = ''
  if (!sourceCanvas || !mask) {
    errorMessage.value = 'ابتدا یک تصویر انتخاب کنید.'
    return
  }
  if (!hasMask.value) {
    errorMessage.value = 'ابتدا ناحیه‌ای را که می‌خواهید حذف شود با قلم مو رنگ کنید.'
    return
  }
  busy.value = true
  try {
    const result = await inpaintImage(sourceCanvas, mask.slice())
    const blob = await canvasToBlob(result.canvas)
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
  const state: InpaintEntryState = {
    fileName: fileName.value || 'تصویر',
    width: sourceCanvas.width,
    height: sourceCanvas.height,
    brushSize: brushSize.value,
  }
  const sourceName = state.fileName.slice(0, 48) || 'تصویر'
  const maskBlob = await maskToBlob()
  const blobs = { image: sourceBlob, mask: maskBlob, result: resultBlob.value }
  const outputs = ['inpainted.png']
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName, outputs, stage: 'inpainted', state }, blobs)
  } else {
    savedId.value = await historyStore.add(
      { kind: 'inpaint', sourceName, outputs, stage: 'inpainted', state },
      blobs,
    )
  }
}

function download(): void {
  if (resultBlob.value) triggerDownload(resultBlob.value, 'inpainted.png')
}

async function restoreMask(maskBlob: Blob): Promise<void> {
  if (!sourceCanvas || !mask || !maskCanvas) return
  const bitmap = await createImageBitmap(maskBlob, {
    resizeWidth: sourceCanvas.width,
    resizeHeight: sourceCanvas.height,
  })
  const temp = makeMaskCanvas(sourceCanvas.width, sourceCanvas.height)
  const ctx = temp.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    bitmap.close()
    return
  }
  ctx.drawImage(bitmap, 0, 0, temp.width, temp.height)
  bitmap.close()
  const data = ctx.getImageData(0, 0, temp.width, temp.height).data
  for (let i = 0; i < mask.length; i++) {
    mask[i] = data[i * 4] > 127 ? 255 : 0
  }
  rebuildMaskCanvas()
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'inpaint' || !entry.state) return
  const state = entry.state as unknown as InpaintEntryState
  const imgBlob = await historyStore.getBlob(id, 'image')
  const resBlob = await historyStore.getBlob(id, 'result')
  if (!imgBlob) return
  try {
    savedId.value = entry.id
    fileName.value = state.fileName ?? 'تصویر'
    brushSize.value = state.brushSize ?? 30
    const loaded = await loadImageCanvas(imgBlob, state.width || 2000)
    sourceCanvas = loaded.canvas
    sourceBlob = imgBlob
    imageWidth.value = loaded.width
    imageHeight.value = loaded.height
    resetEditor()
    mask = new Uint8Array(loaded.width * loaded.height)
    maskCanvas = makeMaskCanvas(loaded.width, loaded.height)
    revoke(previewUrl.value)
    previewUrl.value = URL.createObjectURL(imgBlob)
    hasImage.value = true
    await nextTick()
    fitZoom()
    const maskBlob = await historyStore.getBlob(id, 'mask')
    if (maskBlob) {
      try {
        await restoreMask(maskBlob)
      } catch {
        // A missing or unreadable mask still allows editing the image again.
      }
    }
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
onMounted(() => void loadFromQuery())
onBeforeUnmount(() => {
  revoke(previewUrl.value)
  revoke(resultUrl.value)
})
</script>

<template>
  <PageStub
    title="حذف شیء از تصویر (Inpainting)"
    description="شیء یا ناحیه ناخواسته را با قلم مو مشخص کنید تا مدل LaMa آن را با پس‌زمینه اطراف بازسازی کند؛ ابعاد و بخش‌های دیگر تصویر دست‌نخورده می‌مانند و پردازش کاملاً محلی است."
    :icon="icon"
    tile="tile-violet"
  >
    <ToolTabs kind="inpaint" history-title="تاریخچه حذف شیء از تصویر" source-label="تصویر">
      <ModelGate model-id="lama-int4-int8">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <label class="label" for="inpaint-file">تصویر ورودی (PNG، JPG، WebP)</label>
            <input id="inpaint-file" type="file" accept="image/*" class="file-input" @change="onFile" />
            <p class="field-hint">
              تصاویر بزرگ‌تر از ۲۰۰۰ پیکسل برای پردازش کوچک‌سازی می‌شوند. ناحیه انتخاب‌شده برای بازسازی به ۵۱۲×۵۱۲ تغییر اندازه می‌دهد و نتیجه فقط در همان ناحیه روی تصویر اصلی قرار می‌گیرد.
            </p>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
          </section>

          <section v-if="hasImage" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">ویرایشگر ماسک</h2>
              <div class="flex flex-wrap gap-2">
                <span class="badge badge-muted">{{ fileName }}</span>
                <span class="badge badge-muted" dir="ltr">{{ imageWidth }}×{{ imageHeight }}</span>
              </div>
            </div>

            <div class="flex flex-wrap items-end gap-4">
              <div class="space-y-1">
                <span class="label">ابزار</span>
                <div class="flex gap-2">
                  <button
                    type="button"
                    class="btn btn-sm"
                    :class="tool === 'brush' ? 'btn-primary' : 'btn-secondary'"
                    :aria-pressed="tool === 'brush'"
                    @click="tool = 'brush'"
                  >
                    قلم مو
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm"
                    :class="tool === 'pan' ? 'btn-primary' : 'btn-secondary'"
                    :aria-pressed="tool === 'pan'"
                    @click="tool = 'pan'"
                  >
                    جابه‌جایی
                  </button>
                </div>
              </div>

              <label class="min-w-[160px] flex-1 space-y-1">
                <span class="label">اندازه قلم مو: {{ brushSize }} پیکسل</span>
                <input v-model.number="brushSize" type="range" min="5" max="120" step="1" class="w-full accent-violet-600" />
              </label>

              <label class="inline-flex items-center gap-2 pb-1 text-sm">
                <input v-model="eraser" type="checkbox" class="h-4 w-4 accent-violet-600" />
                <span>پاک‌کن</span>
              </label>

              <div class="space-y-1">
                <span class="label">بازگردانی</span>
                <div class="flex gap-2">
                  <button type="button" class="btn btn-secondary btn-sm" :disabled="!undoStack.length" @click="undo">
                    واگرد
                  </button>
                  <button type="button" class="btn btn-secondary btn-sm" :disabled="!redoStack.length" @click="redo">
                    ازنو
                  </button>
                  <button type="button" class="btn btn-secondary btn-sm" :disabled="!hasMask" @click="clearMask">
                    پاک‌کردن ماسک
                  </button>
                </div>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-3">
              <span class="label">بزرگ‌نمایی: {{ Math.round(zoom * 100) }}٪</span>
              <input
                type="range"
                min="0.1"
                max="3"
                step="0.05"
                class="w-48 accent-violet-600"
                :value="zoom"
                aria-label="بزرگ‌نمایی ویرایشگر"
                @input="setZoom(Number(($event.target as HTMLInputElement).value))"
              />
              <button type="button" class="btn btn-secondary btn-sm" @click="setZoom(zoom - 0.25)">−</button>
              <button type="button" class="btn btn-secondary btn-sm" @click="setZoom(zoom + 0.25)">+</button>
              <button type="button" class="btn btn-secondary btn-sm" @click="fitZoom">تناسب با صفحه</button>
              <span class="field-hint">با ابزار «جابه‌جایی» یا اسکرول، تصویر بزرگ‌نمایی‌شده را ببینید.</span>
            </div>

            <div
              ref="viewportRef"
              class="max-h-[600px] overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-white/10 dark:bg-white/5"
            >
              <canvas
                ref="canvasRef"
                class="block touch-none rounded-lg"
                :class="tool === 'pan' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'"
                :style="{ width: `${displayWidth}px`, height: 'auto' }"
                @pointerdown="onPointerDown"
                @pointermove="onPointerMove"
                @pointerup="onPointerUp"
                @pointercancel="onPointerUp"
              />
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button type="button" class="btn btn-primary" :disabled="busy || !hasMask" @click="inpaint">
                {{ busy ? 'در حال بازسازی...' : 'حذف شیء و بازسازی پس‌زمینه' }}
              </button>
              <span class="field-hint">ناحیه قرمزرنگ حذف و با پس‌زمینه اطراف بازسازی می‌شود.</span>
            </div>
          </section>

          <section v-if="resultUrl" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">مقایسه قبل و بعد</h2>
              <button type="button" class="btn btn-secondary btn-sm" @click="download">دانلود تصویر PNG</button>
            </div>
            <ImageCompare :before="previewUrl" :after="resultUrl" :alt="fileName" />
            <p class="field-hint">ابعاد تصویر خروجی با تصویر اصلی یکسان است و فقط ناحیه ماسک‌شده تغییر کرده است.</p>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
