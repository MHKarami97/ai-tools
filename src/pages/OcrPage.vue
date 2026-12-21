<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { OcrEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { BinaOcrClient } from '@/lib/ocr/binaClient'
import type { OcrLine, OcrRecognitionResult } from '@/lib/ocr/types'
import { renderPdfPages } from '@/lib/pdf/pdfText'

const client = new BinaOcrClient()
const route = useRoute()
const MAX_SIDE = 2000

const fileName = ref('')
const busy = ref(false)
const single = ref(false)
const errorMessage = ref('')
const result = ref<OcrRecognitionResult | null>(null)
const savedId = ref<number | null>(null)
const copied = ref(false)
const canvasRef = ref<HTMLCanvasElement | null>(null)

let sourceImage: { data: Uint8ClampedArray; width: number; height: number } | null = null
let sourceData: ImageData | null = null
let sourceBlob: Blob | null = null
let pdfBlobs: Blob[] | null = null
let previewLineCount = 0
const MAX_PDF_PAGES = 20

const icon = ['M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h10.5m4.5 0h.008v.008H18v-.008z']
const wordCount = computed(() => (result.value ? result.value.text.trim().split(/\s+/).filter(Boolean).length : 0))
const lineCount = computed(() => result.value?.lines.length ?? 0)

function renderPreview(): void {
  const canvas = canvasRef.value
  if (!canvas || !sourceData) return
  canvas.width = sourceData.width
  canvas.height = sourceData.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.putImageData(sourceData, 0, 0)
  if (!result.value) return
  ctx.lineWidth = Math.max(2, Math.round(sourceData.width / 320))
  ctx.strokeStyle = '#10b981'
  const lines = previewLineCount > 0 ? result.value.lines.slice(0, previewLineCount) : result.value.lines
  for (const line of lines) {
    const [x0, y0, x1, y1] = line.box
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0)
  }
}

async function loadFile(file: Blob, name: string, updateName = true): Promise<void> {
  errorMessage.value = ''
  result.value = null
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('امکان پردازش تصویر در این مرورگر وجود ندارد.')
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  const imageData = ctx.getImageData(0, 0, width, height)
  sourceData = imageData
  sourceImage = { data: new Uint8ClampedArray(imageData.data), width, height }
  sourceBlob = file
  if (updateName) fileName.value = name
  renderPreview()
}

async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf'
  if (!isPdf && !file.type.startsWith('image/')) {
    errorMessage.value = 'فقط فایل تصویری (PNG، JPG، WebP) یا PDF پشتیبانی می‌شود.'
    return
  }
  busy.value = true
  try {
    pdfBlobs = null
    previewLineCount = 0
    if (isPdf) {
      const pages: Blob[] = []
      await renderPdfPages(file, { maxPages: MAX_PDF_PAGES, maxSide: MAX_SIDE }, async (page) => {
        pages.push(page.blob)
      })
      if (!pages.length) throw new Error('صفحه‌ای در PDF پیدا نشد.')
      pdfBlobs = pages
      await loadFile(pages[0]!, file.name, false)
      fileName.value = `${file.name} (${pages.length} صفحه)`
    } else {
      await loadFile(file, file.name)
    }
    savedId.value = null
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

async function recognize(): Promise<void> {
  errorMessage.value = ''
  copied.value = false
  if (!sourceImage) {
    errorMessage.value = 'ابتدا یک تصویر انتخاب کنید.'
    return
  }
  busy.value = true
  try {
    let recognition: OcrRecognitionResult
    if (pdfBlobs && pdfBlobs.length > 0) {
      const texts: string[] = []
      const lines: OcrLine[] = []
      let first: OcrRecognitionResult | null = null
      for (let index = 0; index < pdfBlobs.length; index++) {
        await loadFile(pdfBlobs[index]!, fileName.value, false)
        if (!sourceImage) throw new Error('پردازش صفحه PDF ممکن نشد.')
        const pageResult = await client.recognize(sourceImage, single.value)
        if (index === 0) {
          first = pageResult
          previewLineCount = pageResult.lines.length
        }
        if (pageResult.text.trim()) texts.push(pageResult.text.trim())
        lines.push(...pageResult.lines)
      }
      if (!first) throw new Error('صفحه‌ای در PDF پیدا نشد.')
      recognition = {
        text: texts.join('\n\n'),
        lines,
        detector: first.detector,
        width: first.width,
        height: first.height,
      }
      if (!sourceData) await loadFile(pdfBlobs[0]!, fileName.value, false)
    } else {
      previewLineCount = 0
      recognition = await client.recognize(sourceImage, single.value)
    }
    result.value = recognition
    renderPreview()
    if (!recognition.text.trim()) {
      errorMessage.value = 'متنی در تصویر تشخیص داده نشد. کیفیت تصویر یا حالت تشخیص را بررسی کنید.'
    }
    await saveHistory(recognition)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

async function saveHistory(recognition: OcrRecognitionResult): Promise<void> {
  const state: OcrEntryState = {
    fileName: fileName.value || 'تصویر',
    width: recognition.width,
    height: recognition.height,
    text: recognition.text,
    lines: recognition.lines,
    detector: recognition.detector,
  }
  const outputs = ['ocr.txt', 'ocr.json']
  const blobs = {
    image: sourceBlob,
    txt: new Blob([recognition.text], { type: 'text/plain;charset=utf-8' }),
    json: new Blob([JSON.stringify({ text: recognition.text, lines: recognition.lines }, null, 2)], { type: 'application/json' }),
  }
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName: state.fileName.slice(0, 48), outputs, stage: 'recognized', state }, blobs)
  } else {
    savedId.value = await historyStore.add(
      { kind: 'ocr', sourceName: state.fileName.slice(0, 48) || 'تصویر', outputs, stage: 'recognized', state },
      blobs,
    )
  }
}

async function copyText(): Promise<void> {
  if (!result.value) return
  await navigator.clipboard.writeText(result.value.text)
  copied.value = true
  window.setTimeout(() => (copied.value = false), 1600)
}

function download(name: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}

function downloadTxt(): void {
  if (result.value) download('ocr.txt', result.value.text, 'text/plain;charset=utf-8')
}

function downloadJson(): void {
  if (!result.value) return
  download('ocr.json', JSON.stringify({ text: result.value.text, lines: result.value.lines }, null, 2), 'application/json')
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'ocr' || !entry.state) return
  const state = entry.state as unknown as OcrEntryState
  savedId.value = entry.id
  fileName.value = state.fileName ?? 'تصویر'
  const lines: OcrLine[] = [...(state.lines ?? [])]
  result.value = {
    text: state.text ?? '',
    lines,
    detector: state.detector ?? '',
    width: state.width ?? 0,
    height: state.height ?? 0,
  }
  try {
    const blob = await historyStore.getBlob(id, 'image')
    if (blob && state.width && state.height) {
      const bitmap = await createImageBitmap(blob, { resizeWidth: state.width, resizeHeight: state.height })
      const canvas = document.createElement('canvas')
      canvas.width = state.width
      canvas.height = state.height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0)
        bitmap.close()
        sourceData = ctx.getImageData(0, 0, state.width, state.height)
        sourceImage = { data: new Uint8ClampedArray(sourceData.data), width: state.width, height: state.height }
        sourceBlob = blob
        renderPreview()
      }
    }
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
    title="تشخیص متن فارسی از تصویر (OCR)"
    description="استخراج متن چاپی فارسی از تصویر با مدل Bina 0.4 Microscopy؛ پردازش کاملاً محلی روی دستگاه شما انجام می‌شود."
    :icon="icon"
    tile="tile-sky"
  >
    <ToolTabs kind="ocr" history-title="تاریخچه تشخیص متن (OCR)" source-label="تصویر">
      <ModelGate model-id="bina-ocr">
        <div class="space-y-5">
          <p class="callout text-xs leading-6">
            <strong>هشدار مجوز:</strong> مدل Bina 0.4 Microscopy تحت مجوز CC BY-NC 4.0 (غیرتجاری) منتشر شده است؛ استفاده تجاری از این ابزار مجاز نیست و استفاده از آن نیازمند تأیید پروژه است.
          </p>

          <section class="card space-y-4 p-5 sm:p-6">
            <label class="label" for="ocr-file">تصویر یا PDF ورودی (PNG، JPG، WebP، PDF)</label>
            <input id="ocr-file" type="file" accept="image/*,application/pdf,.pdf" class="file-input" @change="onFile" />
            <p class="field-hint">در PDF حداکثر {{ MAX_PDF_PAGES }} صفحه اول به تصویر تبدیل و به‌صورت محلی پردازش می‌شود. تصاویر بزرگ‌تر از ۲۰۰۰ پیکسل کوچک‌سازی می‌شوند.</p>

            <label class="flex items-center gap-2 text-sm">
              <input v-model="single" type="checkbox" class="checkbox" />
              <span>حالت سریع (فقط تشخیص‌دهنده اصلی؛ برای جدول‌ها و دست‌نویس دقت کمتری دارد)</span>
            </label>

            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
            <button type="button" class="btn btn-primary" :disabled="busy || !fileName" @click="recognize">
              {{ busy ? 'در حال تشخیص متن...' : 'تشخیص متن' }}
            </button>
            <p v-if="busy" class="callout text-xs leading-6">تشخیص متن روی CPU ممکن است چند ثانیه تا چند دقیقه طول بکشد؛ لطفاً صفحه را نبندید.</p>
          </section>

          <section v-if="fileName" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">پیش‌نمایش تصویر</h2>
              <span class="badge badge-muted">{{ fileName }}</span>
            </div>
            <div class="overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-white/10 dark:bg-white/5">
              <canvas ref="canvasRef" class="mx-auto block max-h-[460px] w-auto max-w-full rounded-lg" />
            </div>
          </section>

          <section v-if="result" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">متن تشخیص‌داده‌شده</h2>
              <div class="flex flex-wrap gap-2">
                <button type="button" class="btn btn-secondary btn-sm" :disabled="!result.text" @click="copyText">{{ copied ? 'کپی شد' : 'کپی متن' }}</button>
                <button type="button" class="btn btn-secondary btn-sm" :disabled="!result.text" @click="downloadTxt">دانلود TXT</button>
                <button type="button" class="btn btn-secondary btn-sm" :disabled="!result.text" @click="downloadJson">دانلود JSON</button>
              </div>
            </div>
            <div class="flex flex-wrap gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span class="badge badge-muted">{{ lineCount }} خط</span>
              <span class="badge badge-muted">{{ wordCount }} کلمه</span>
              <span v-if="result.detector" class="badge badge-muted" dir="ltr">{{ result.detector }}</span>
            </div>
            <textarea
              v-if="result.text"
              :value="result.text"
              dir="auto"
              readonly
              rows="12"
              class="input min-h-56 resize-y leading-8"
              aria-label="متن تشخیص‌داده‌شده"
            />
            <p v-else class="text-sm text-slate-500 dark:text-slate-400">متنی تشخیص داده نشد.</p>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
