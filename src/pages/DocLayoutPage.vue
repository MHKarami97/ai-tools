<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { DocLayoutEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { triggerDownload } from '@/lib/image/anonymize'
import { loadImageCanvas } from '@/lib/image/detector'
import {
  analyzeLayout,
  drawLayout,
  labelColor,
  layoutJson,
  LAYOUT_LABELS,
  type LayoutDetection,
} from '@/lib/doclayout/layout'
import { openPdf, type PdfRenderSession } from '@/lib/pdf/pdfText'

const MODEL_ID = 'pp-doclayout-v3'
const MAX_SIDE = 2000
const MAX_PAGES = 20
/** Every box above this score is stored, so the threshold slider can re-filter live. */
const MIN_THRESHOLD = 0.2

interface PageEntry {
  page: number
  width: number
  height: number
  detections: LayoutDetection[]
}

const route = useRoute()
const icon = [
  'M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z',
]

const fileName = ref('')
const hasSource = ref(false)
const busy = ref(false)
const errorMessage = ref('')
const savedId = ref<number | null>(null)
const isPdfInput = ref(false)
const pageCount = ref(0)
const currentPage = ref(1)
const processedPages = ref(0)
const threshold = ref(0.5)
const showLabels = ref(true)
const showConfidence = ref(true)
const showOrder = ref(false)
const hiddenLabels = ref<Record<number, boolean>>({})
const backendLabel = ref('')
const pages = ref<PageEntry[]>([])
const canvasRef = ref<HTMLCanvasElement | null>(null)

let sourceBlob: Blob | null = null
let pdfSession: PdfRenderSession | null = null
let imageCanvas: HTMLCanvasElement | null = null
let pageCanvas: HTMLCanvasElement | null = null

const hiddenSet = computed<ReadonlySet<number>>(() => {
  const set = new Set<number>()
  for (const [key, value] of Object.entries(hiddenLabels.value)) {
    if (value) set.add(Number(key))
  }
  return set
})

const currentEntry = computed(() => pages.value.find((item) => item.page === currentPage.value) ?? null)

const visibleDetections = computed(() =>
  (currentEntry.value?.detections ?? []).filter(
    (item) => item.score >= threshold.value && !hiddenSet.value.has(item.labelIndex),
  ),
)

const labelStats = computed(() => {
  const counts = new Map<number, number>()
  for (const page of pages.value) {
    for (const item of page.detections) {
      if (item.score < threshold.value) continue
      counts.set(item.labelIndex, (counts.get(item.labelIndex) ?? 0) + 1)
    }
  }
  return LAYOUT_LABELS.map((meta, index) => ({ index, ...meta, count: counts.get(index) ?? 0 })).filter(
    (item) => item.count > 0,
  )
})

const totalDetections = computed(() =>
  pages.value.reduce(
    (sum, page) => sum + page.detections.filter((item) => item.score >= threshold.value).length,
    0,
  ),
)

const hasResult = computed(() => totalDetections.value > 0)

function revoke(url: string): void {
  if (url) URL.revokeObjectURL(url)
}

function toggleLabel(index: number): void {
  hiddenLabels.value = { ...hiddenLabels.value, [index]: !hiddenLabels.value[index] }
}

function drawPreview(): void {
  const canvas = canvasRef.value
  if (!canvas || !pageCanvas) return
  drawLayout(canvas, pageCanvas, currentEntry.value?.detections ?? [], {
    threshold: threshold.value,
    hiddenLabels: hiddenSet.value,
    showLabels: showLabels.value,
    showConfidence: showConfidence.value,
    showOrder: showOrder.value,
  })
}

async function renderCurrentPage(): Promise<void> {
  if (imageCanvas) {
    pageCanvas = imageCanvas
    return
  }
  if (!pdfSession) return
  const canvas = await pdfSession.renderPage(currentPage.value, MAX_SIDE)
  pageCanvas = canvas
  const entry = pages.value.find((item) => item.page === currentPage.value)
  if (entry) {
    entry.width = canvas.width
    entry.height = canvas.height
  }
}

async function closeSource(): Promise<void> {
  if (pdfSession) {
    const session = pdfSession
    pdfSession = null
    await session.destroy()
  }
  imageCanvas = null
  pageCanvas = null
}

async function initSource(blob: Blob, name: string, pdf: boolean): Promise<void> {
  await closeSource()
  sourceBlob = blob
  fileName.value = name
  isPdfInput.value = pdf
  savedId.value = null
  processedPages.value = 0
  backendLabel.value = ''
  hiddenLabels.value = {}
  if (pdf) {
    pdfSession = await openPdf(blob)
    pageCount.value = Math.min(pdfSession.numPages, MAX_PAGES)
    pages.value = Array.from({ length: pageCount.value }, (_, index) => ({
      page: index + 1,
      width: 0,
      height: 0,
      detections: [],
    }))
  } else {
    const loaded = await loadImageCanvas(blob, MAX_SIDE)
    imageCanvas = loaded.canvas
    pageCount.value = 1
    pages.value = [
      { page: 1, width: loaded.width, height: loaded.height, detections: [] },
    ]
  }
  currentPage.value = 1
  hasSource.value = true
  await nextTick()
  await renderCurrentPage()
  drawPreview()
}

async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
  if (!pdf && !file.type.startsWith('image/')) {
    errorMessage.value = 'فقط تصویر (PNG، JPG، WebP) یا فایل PDF پشتیبانی می‌شود.'
    return
  }
  busy.value = true
  errorMessage.value = ''
  try {
    await initSource(file, file.name, pdf)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
    input.value = ''
  }
}

async function analyzePage(page: number): Promise<void> {
  const entry = pages.value.find((item) => item.page === page)
  if (!entry) return
  let canvas: HTMLCanvasElement | null = null
  if (imageCanvas && page === 1) canvas = imageCanvas
  else if (pdfSession) canvas = await pdfSession.renderPage(page, MAX_SIDE)
  if (!canvas) return
  const result = await analyzeLayout(canvas, MIN_THRESHOLD)
  entry.width = result.width
  entry.height = result.height
  entry.detections = result.detections
  backendLabel.value = result.backend === 'webgpu' ? 'کارت گرافیک' : 'پردازنده'
  if (page === currentPage.value) pageCanvas = canvas
}

async function analyzeCurrent(): Promise<void> {
  if (!hasSource.value) {
    errorMessage.value = 'ابتدا یک تصویر یا فایل PDF انتخاب کنید.'
    return
  }
  busy.value = true
  errorMessage.value = ''
  try {
    await analyzePage(currentPage.value)
    await renderCurrentPage()
    drawPreview()
    await saveHistory()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

async function analyzeAll(): Promise<void> {
  if (!hasSource.value) {
    errorMessage.value = 'ابتدا یک تصویر یا فایل PDF انتخاب کنید.'
    return
  }
  busy.value = true
  errorMessage.value = ''
  processedPages.value = 0
  try {
    for (let page = 1; page <= pageCount.value; page++) {
      await analyzePage(page)
      processedPages.value = page
    }
    await renderCurrentPage()
    drawPreview()
    await saveHistory()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

async function goToPage(delta: number): Promise<void> {
  if (busy.value) return
  const next = Math.max(1, Math.min(pageCount.value, currentPage.value + delta))
  if (next === currentPage.value) return
  currentPage.value = next
  await renderCurrentPage()
  drawPreview()
}

async function exportJson(): Promise<void> {
  if (!hasSource.value) {
    errorMessage.value = 'ابتدا یک تصویر یا فایل PDF انتخاب کنید.'
    return
  }
  try {
    const json = layoutJson(fileName.value || 'سند', pages.value, {
      threshold: threshold.value,
      hiddenLabels: hiddenSet.value,
      showLabels: showLabels.value,
      showConfidence: showConfidence.value,
      showOrder: showOrder.value,
      backend: backendLabel.value,
    })
    const blob = new Blob([json], { type: 'application/json' })
    triggerDownload(blob, 'layout.json')
    await saveHistory()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  }
}

async function saveHistory(): Promise<void> {
  if (!sourceBlob) return
  const state: DocLayoutEntryState = {
    fileName: fileName.value || 'سند',
    input: isPdfInput.value ? 'pdf' : 'image',
    pageCount: pageCount.value,
    currentPage: currentPage.value,
    threshold: threshold.value,
    showLabels: showLabels.value,
    showConfidence: showConfidence.value,
    showOrder: showOrder.value,
    hiddenLabels: Object.fromEntries(
      Object.entries(hiddenLabels.value).filter(([, value]) => value),
    ),
    backend: backendLabel.value,
    pages: pages.value.map((page) => ({
      page: page.page,
      width: page.width,
      height: page.height,
      detections: page.detections.map((item) => ({
        labelIndex: item.labelIndex,
        score: item.score,
        box: [item.box[0], item.box[1], item.box[2], item.box[3]],
        readOrder: item.readOrder,
      })),
    })),
  }
  const sourceName = state.fileName.slice(0, 48) || 'سند'
  const outputs = ['layout.json']
  const blobs = { source: sourceBlob }
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName, outputs, stage: 'layout-analyzed', state }, blobs)
  } else {
    savedId.value = await historyStore.add(
      { kind: 'doc-layout', sourceName, outputs, stage: 'layout-analyzed', state },
      blobs,
    )
  }
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'doc-layout' || !entry.state) return
  const state = entry.state as unknown as DocLayoutEntryState
  const blob = await historyStore.getBlob(id, 'source')
  if (!blob) return
  try {
    busy.value = true
    savedId.value = entry.id
    threshold.value = state.threshold ?? 0.5
    showLabels.value = state.showLabels ?? true
    showConfidence.value = state.showConfidence ?? true
    showOrder.value = state.showOrder ?? false
    hiddenLabels.value = state.hiddenLabels ?? {}
    await initSource(blob, state.fileName ?? 'سند', state.input === 'pdf')
    for (const page of state.pages ?? []) {
      const target = pages.value.find((item) => item.page === page.page)
      if (!target) continue
      target.width = page.width
      target.height = page.height
      target.detections = page.detections.map((item) => ({
        labelIndex: item.labelIndex,
        label: LAYOUT_LABELS[item.labelIndex]?.en ?? '',
        labelFa: LAYOUT_LABELS[item.labelIndex]?.fa ?? '',
        score: item.score,
        box: [item.box[0], item.box[1], item.box[2], item.box[3]],
        readOrder: item.readOrder,
      }))
    }
    backendLabel.value = state.backend ?? ''
    const page = Math.max(1, Math.min(pageCount.value, state.currentPage ?? 1))
    currentPage.value = page
    await renderCurrentPage()
    drawPreview()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

watch(() => route.query.resume, () => void loadFromQuery())
watch([threshold, showLabels, showConfidence, showOrder], () => drawPreview())
watch(hiddenLabels, () => drawPreview(), { deep: true })
onMounted(() => void loadFromQuery())
onBeforeUnmount(() => void closeSource())
</script>

<template>
  <PageStub
    title="تحلیل چیدمان سند"
    description="ساختار صفحهٔ سند را تشخیص دهید: عنوان، متن، تصویر، جدول، سرصفحه، فرمول و… همراه با کادر، دسته‌بندی، میزان اطمینان و ترتیب خواندن؛ همهٔ پردازش‌ها محلی انجام می‌شود."
    :icon="icon"
    tile="tile-sky"
  >
    <ToolTabs kind="doc-layout" history-title="تاریخچه تحلیل چیدمان سند" source-label="سند">
      <ModelGate model-id="pp-doclayout-v3">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <label class="label" for="layout-file">سند ورودی (تصویر PNG/JPG/WebP یا فایل PDF)</label>
            <input
              id="layout-file"
              type="file"
              accept="image/*,application/pdf"
              class="file-input"
              @change="onFile"
            />
            <p class="field-hint">
              هر صفحه برای تشخیص به ۸۰۰×۸۰۰ تغییر اندازه می‌دهد و کادرها دوباره به اندازهٔ اصلی نگاشت می‌شوند؛ به همین دلیل متن‌های بسیار ریز ممکن است ادغام شوند. برای PDF حداکثر {{ MAX_PAGES }} صفحه پردازش می‌شود و هر صفحه چند ثانیه طول می‌کشد.
            </p>

            <div class="grid gap-4 sm:grid-cols-2">
              <label class="space-y-2">
                <span class="label">حداقل اطمینان: {{ Math.round(threshold * 100) }}٪</span>
                <input v-model.number="threshold" type="range" min="0.2" max="0.9" step="0.05" class="w-full accent-sky-600" />
              </label>
              <div class="space-y-2">
                <span class="label">نمایش روی تصویر</span>
                <div class="flex flex-wrap gap-3">
                  <label class="inline-flex items-center gap-2 text-sm">
                    <input v-model="showLabels" type="checkbox" class="h-4 w-4 accent-sky-600" />
                    <span>نام دسته</span>
                  </label>
                  <label class="inline-flex items-center gap-2 text-sm">
                    <input v-model="showConfidence" type="checkbox" class="h-4 w-4 accent-sky-600" />
                    <span>میزان اطمینان</span>
                  </label>
                  <label class="inline-flex items-center gap-2 text-sm">
                    <input v-model="showOrder" type="checkbox" class="h-4 w-4 accent-sky-600" />
                    <span>ترتیب خواندن</span>
                  </label>
                </div>
              </div>
            </div>

            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
            <p v-if="busy && pageCount > 1" class="field-hint">
              در حال پردازش صفحه {{ processedPages }} از {{ pageCount }}…
            </p>

            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-primary" :disabled="busy || !hasSource" @click="analyzeCurrent">
                {{ busy ? 'در حال پردازش…' : 'تحلیل صفحهٔ جاری' }}
              </button>
              <button type="button" class="btn btn-secondary" :disabled="busy || !hasSource" @click="analyzeAll">
                تحلیل همهٔ صفحات ({{ pageCount }})
              </button>
              <button type="button" class="btn btn-secondary" :disabled="busy || !hasResult" @click="exportJson">
                خروجی JSON
              </button>
            </div>
          </section>

          <section v-if="pageCount > 1" class="card space-y-3 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">صفحه‌ها</h2>
              <div class="flex items-center gap-2">
                <button type="button" class="btn btn-secondary btn-sm" :disabled="busy || currentPage <= 1" @click="goToPage(-1)">
                  صفحهٔ قبل
                </button>
                <span class="badge badge-muted">صفحهٔ {{ currentPage }} از {{ pageCount }}</span>
                <button type="button" class="btn btn-secondary btn-sm" :disabled="busy || currentPage >= pageCount" @click="goToPage(1)">
                  صفحهٔ بعد
                </button>
              </div>
            </div>
          </section>

          <section v-if="hasSource && labelStats.length" class="card space-y-3 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">دسته‌بندی‌ها</h2>
              <span class="field-hint">برای پنهان‌کردن هر دسته روی آن بزنید. کل کادرها: {{ totalDetections }}</span>
            </div>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="item in labelStats"
                :key="item.index"
                type="button"
                class="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition"
                :class="hiddenLabels[item.index] ? 'border-slate-200 opacity-50 line-through dark:border-white/10' : 'border-slate-200 dark:border-white/10'"
                @click="toggleLabel(item.index)"
              >
                <span class="h-2.5 w-2.5 rounded-full" :style="{ backgroundColor: labelColor(item.index) }" />
                <span>{{ item.fa }}</span>
                <span class="tabular-nums text-slate-500 dark:text-slate-400">{{ item.count }}</span>
              </button>
            </div>
          </section>

          <section v-if="hasSource" class="space-y-4">
            <div class="card flex flex-wrap items-center justify-between gap-2 p-4">
              <h2 class="text-base font-bold">پیش‌نمایش</h2>
              <div class="flex flex-wrap gap-2">
                <span class="badge badge-muted">{{ fileName }}</span>
                <span class="badge badge-muted">صفحهٔ {{ currentPage }}</span>
                <span class="badge badge-muted">کادرهای نمایش‌داده‌شده: {{ visibleDetections.length }}</span>
                <span v-if="backendLabel" class="badge badge-muted">{{ backendLabel }}</span>
              </div>
            </div>
            <div class="overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-white/10 dark:bg-white/5">
              <canvas ref="canvasRef" class="mx-auto block h-auto max-h-[680px] w-auto max-w-full rounded-lg" />
            </div>
            <p v-if="!currentEntry || !currentEntry.detections.length" class="field-hint">
              برای مشاهدهٔ کادرها روی «تحلیل صفحهٔ جاری» یا «تحلیل همهٔ صفحات» بزنید.
            </p>
            <div v-else class="card max-h-72 space-y-1 overflow-auto p-4 text-xs">
              <div
                v-for="(item, index) in visibleDetections"
                :key="`${index}-${item.box[0]}`"
                class="flex flex-wrap items-center gap-2 border-b border-slate-100 py-1 last:border-0 dark:border-white/5"
              >
                <span class="h-2.5 w-2.5 shrink-0 rounded-full" :style="{ backgroundColor: labelColor(item.labelIndex) }" />
                <span class="font-semibold">{{ item.labelFa }}</span>
                <span class="tabular-nums text-slate-500 dark:text-slate-400" dir="ltr">
                  {{ Math.round(item.score * 100) }}٪
                </span>
                <span class="tabular-nums text-slate-500 dark:text-slate-400" dir="ltr">
                  x{{ Math.round(item.box[0]) }} y{{ Math.round(item.box[1]) }} w{{ Math.round(item.box[2]) }} h{{ Math.round(item.box[3]) }}
                </span>
                <span v-if="item.readOrder !== null" class="tabular-nums text-slate-400" dir="ltr">#{{ Math.round(item.readOrder) }}</span>
              </div>
            </div>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
