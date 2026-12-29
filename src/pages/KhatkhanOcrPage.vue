<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { KhatkhanEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { KhatkhanOcrClient } from '@/lib/ocr/khatkhan/client'
import type { KhatkhanLine, KhatkhanResult } from '@/lib/ocr/khatkhan/types'
import { renderPdfPages } from '@/lib/pdf/pdfText'

const client = new KhatkhanOcrClient()
const route = useRoute()
const MAX_SIDE = 2560
const MAX_PDF_PAGES = 20
const MODEL_LABEL = 'Khatkhan v1.0'
const CLEAN_COLOR = '#10b981'
const REVIEW_COLOR = '#b45309'

const fileName = ref('')
const busy = ref(false)
const errorMessage = ref('')
const result = ref<KhatkhanResult | null>(null)
const savedId = ref<number | null>(null)
const copied = ref(false)
const canvasRef = ref<HTMLCanvasElement | null>(null)

let sourceImage: { data: Uint8ClampedArray; width: number; height: number } | null = null
let sourceData: ImageData | null = null
let sourceBlob: Blob | null = null
let pdfBlobs: Blob[] | null = null
let previewLineCount = 0

const icon = ['M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z']

const wordCount = computed(() => (result.value ? result.value.text.trim().split(/\s+/).filter(Boolean).length : 0))
const lineCount = computed(() => result.value?.lines.length ?? 0)
const reviewLines = computed(() => (result.value ? result.value.lines.filter((line) => line.unsure.length > 0) : []))

interface MarkedPiece {
  text: string
  flagged: boolean
}

/** Splits a line into plain and flagged pieces so uncertain spans can be highlighted. */
function pieces(line: KhatkhanLine): MarkedPiece[] {
  const spans = line.unsure.filter(([start, end]) => end > start && start < line.text.length)
  if (!spans.length) return [{ text: line.text, flagged: false }]
  const out: MarkedPiece[] = []
  let cursor = 0
  for (const [start, end] of spans) {
    const from = Math.max(cursor, Math.min(start, line.text.length))
    const to = Math.min(line.text.length, Math.max(from, end))
    if (from > cursor) out.push({ text: line.text.slice(cursor, from), flagged: false })
    if (to > from) out.push({ text: line.text.slice(from, to), flagged: true })
    cursor = to
  }
  if (cursor < line.text.length) out.push({ text: line.text.slice(cursor), flagged: false })
  return out
}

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
  const lines = previewLineCount > 0 ? result.value.lines.slice(0, previewLineCount) : result.value.lines
  for (const line of lines) {
    ctx.strokeStyle = line.unsure.length > 0 ? REVIEW_COLOR : CLEAN_COLOR
    const [x0, y0, x1, y1] = line.box
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0)
  }
}

async function loadFile(file: Blob, name: string, updateName = true): Promise<void> {
  errorMessage.value = ''
  result.value = null
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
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
    errorMessage.value = 'ابتدا یک تصویر یا PDF انتخاب کنید.'
    return
  }
  busy.value = true
  try {
    let recognition: KhatkhanResult
    if (pdfBlobs && pdfBlobs.length > 0) {
      const texts: string[] = []
      const lines: KhatkhanLine[] = []
      let first: KhatkhanResult | null = null
      for (let index = 0; index < pdfBlobs.length; index++) {
        await loadFile(pdfBlobs[index]!, fileName.value, false)
        if (!sourceImage) throw new Error('پردازش صفحه PDF ممکن نشد.')
        const pageResult = await client.recognize(sourceImage)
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
        width: first.width,
        height: first.height,
      }
      if (!sourceData) await loadFile(pdfBlobs[0]!, fileName.value, false)
    } else {
      previewLineCount = 0
      recognition = await client.recognize(sourceImage)
    }
    result.value = recognition
    renderPreview()
    if (!recognition.text.trim()) {
      errorMessage.value = 'متنی تشخیص داده نشد. کیفیت تصویر یا زاویهٔ اسکن را بررسی کنید.'
    }
    await saveHistory(recognition)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

async function saveHistory(recognition: KhatkhanResult): Promise<void> {
  const state: KhatkhanEntryState = {
    fileName: fileName.value || 'ورودی',
    width: recognition.width,
    height: recognition.height,
    text: recognition.text,
    lines: recognition.lines,
  }
  const outputs = ['khatkhan.txt', 'khatkhan.json']
  const blobs = {
    image: sourceBlob,
    txt: new Blob([recognition.text], { type: 'text/plain;charset=utf-8' }),
    json: new Blob([JSON.stringify({ text: recognition.text, lines: recognition.lines }, null, 2)], { type: 'application/json' }),
  }
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName: state.fileName.slice(0, 48), outputs, stage: 'recognized', state }, blobs)
  } else {
    savedId.value = await historyStore.add(
      { kind: 'khatkhan-ocr', sourceName: state.fileName.slice(0, 48) || 'ورودی', outputs, stage: 'recognized', state },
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
  if (result.value) download('khatkhan.txt', result.value.text, 'text/plain;charset=utf-8')
}

function downloadJson(): void {
  if (!result.value) return
  download('khatkhan.json', JSON.stringify({ text: result.value.text, lines: result.value.lines }, null, 2), 'application/json')
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'khatkhan-ocr' || !entry.state) return
  const state = entry.state as unknown as KhatkhanEntryState
  savedId.value = entry.id
  fileName.value = state.fileName ?? 'ورودی'
  const lines: KhatkhanLine[] = [...(state.lines ?? [])]
  result.value = {
    text: state.text ?? '',
    lines,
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
    title="تشخیص متن فارسی از PDF و تصویر (خطخوان)"
    description="استخراج متن چاپی فارسی از فایل PDF و تصویر با مدل خطخوان؛ پردازش کاملاً محلی روی دستگاه شما انجام می‌شود."
    :icon="icon"
    tile="tile-sky"
  >
    <ToolTabs kind="khatkhan-ocr" history-title="تاریخچه تشخیص متن فارسی (خطخوان)" source-label="ورودی">
      <ModelGate model-id="khatkhan-ocr">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <label class="label" for="khatkhan-file">فایل PDF یا تصویر ورودی (PDF، PNG، JPG، WebP)</label>
            <input id="khatkhan-file" type="file" accept="application/pdf,.pdf,image/*" class="file-input" @change="onFile" />
            <p class="field-hint">
              در PDF حداکثر {{ MAX_PDF_PAGES }} صفحهٔ اول به تصویر تبدیل و صفحه به صفحه پردازش می‌شود. تصاویر بزرگ‌تر از
              {{ MAX_SIDE }} پیکسل کوچک‌سازی می‌شوند.
            </p>

            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
            <button type="button" class="btn btn-primary" :disabled="busy || !fileName" @click="recognize">
              {{ busy ? 'در حال تشخیص متن...' : 'تشخیص متن' }}
            </button>
            <p v-if="busy" class="callout text-xs leading-6">
              پردازش روی پردازنده انجام می‌شود و برای هر صفحه چند ثانیه طول می‌کشد؛ لطفاً صفحه را نبندید.
            </p>
          </section>

          <section v-if="fileName" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">پیش‌نمایش ورودی</h2>
              <span class="badge badge-muted">{{ fileName }}</span>
            </div>
            <div class="overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-white/10 dark:bg-white/5">
              <canvas ref="canvasRef" class="mx-auto block max-h-[460px] w-auto max-w-full rounded-lg" />
            </div>
            <p v-if="result" class="field-hint">کادر سبز: خط مطمئن · کادر نارنجی: خط نیازمند بازبینی.</p>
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
              <span v-if="reviewLines.length" class="badge badge-amber">{{ reviewLines.length }} خط نیازمند بازبینی</span>
              <span class="badge badge-muted" dir="ltr">{{ MODEL_LABEL }}</span>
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

          <section v-if="reviewLines.length" class="card space-y-3 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">خطوط نیازمند بازبینی</h2>
              <span class="badge badge-amber">{{ reviewLines.length }} خط</span>
            </div>
            <p class="field-hint">
              بخش‌های نشانه‌گذاری‌شده را مدل مطمئن ندانسته است؛ متن خروجی دست‌نخورده می‌ماند.
            </p>
            <ul class="max-h-72 space-y-2 overflow-auto text-sm leading-8">
              <li
                v-for="(line, index) in reviewLines"
                :key="index"
                class="rounded-lg border border-amber-200/70 bg-amber-50/60 px-3 py-2 dark:border-amber-400/20 dark:bg-amber-400/10"
              >
                <span dir="auto">
                  <template v-for="(piece, pieceIndex) in pieces(line)" :key="pieceIndex">
                    <mark
                      v-if="piece.flagged"
                      style="background: var(--sp-warn-bg); color: var(--sp-warn-text)"
                      class="rounded"
                    >{{ piece.text }}</mark>
                    <span v-else>{{ piece.text }}</span>
                  </template>
                </span>
              </li>
            </ul>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
