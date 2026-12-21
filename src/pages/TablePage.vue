<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { TableEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { triggerDownload } from '@/lib/image/anonymize'
import { loadImageCanvas } from '@/lib/image/detector'
import { openPdf, type PdfRenderSession } from '@/lib/pdf/pdfText'
import { buildCsv, buildXlsx, type ExportGrid } from '@/lib/table/export'
import {
  buildGrid,
  cropTable,
  detectTables,
  drawTables,
  recognizeStructure,
  type CropFrame,
  type GridCell,
  type GridResult,
  type TableDetection,
} from '@/lib/table/tables'

interface EditableCell extends GridCell {
  text: string
}

interface PageTables {
  page: number
  width: number
  height: number
  tables: TableDetection[]
}

const MAX_SIDE = 2000
const MAX_PAGES = 20

const route = useRoute()
const icon = [
  'M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5',
]

const fileName = ref('')
const hasSource = ref(false)
const busy = ref(false)
const errorMessage = ref('')
const savedId = ref<number | null>(null)
const isPdfInput = ref(false)
const pageCount = ref(1)
const currentPage = ref(1)
const processedPages = ref(0)
const detectionThreshold = ref(0.6)
const structureThreshold = ref(0.5)
const showDetections = ref(true)
const showGrid = ref(true)
const backendLabel = ref('')
const pages = ref<PageTables[]>([])
const selectedKey = ref('')
const grid = ref<GridResult | null>(null)
const cells = ref<EditableCell[]>([])
const cropFrame = ref<CropFrame | null>(null)
const structureCount = ref(0)
const copied = ref(false)
const canvasRef = ref<HTMLCanvasElement | null>(null)

let sourceBlob: Blob | null = null
let pdfSession: PdfRenderSession | null = null
let imageCanvas: HTMLCanvasElement | null = null
let currentPageCanvas: HTMLCanvasElement | null = null

const tableItems = computed(() =>
  pages.value.flatMap((entry) =>
    entry.tables.map((table, index) => ({
      page: entry.page,
      index,
      key: `${entry.page}:${index}`,
      table,
    })),
  ),
)
const visibleTableItems = computed(() =>
  tableItems.value.filter((item) => item.table.score >= detectionThreshold.value),
)
const selectedItem = computed(
  () => visibleTableItems.value.find((item) => item.key === selectedKey.value) ?? null,
)
const gridRows = computed(() => {
  if (!grid.value) return [] as EditableCell[][]
  const rows: EditableCell[][] = []
  for (let row = 0; row < grid.value.rows; row++) {
    rows.push(cells.value.filter((cell) => cell.row === row && !cell.merged).sort((a, b) => a.col - b.col))
  }
  return rows
})
const totalDetections = computed(() => tableItems.value.filter((item) => item.table.score >= detectionThreshold.value).length)
const canExport = computed(() => cells.value.length > 0)

function closeSource(): void {
  if (pdfSession) {
    void pdfSession.destroy()
    pdfSession = null
  }
  imageCanvas = null
  currentPageCanvas = null
}

async function pageCanvasFor(page: number): Promise<HTMLCanvasElement | null> {
  if (!isPdfInput.value) return imageCanvas
  if (!pdfSession) return null
  return pdfSession.renderPage(page, MAX_SIDE)
}

function drawPreview(): void {
  const current = pages.value.find((entry) => entry.page === currentPage.value)
  const item = selectedItem.value
  const samePage = item ? item.page === currentPage.value : false
  drawTables(
    canvasRef.value as HTMLCanvasElement,
    currentPageCanvas,
    current?.tables ?? [],
    samePage ? (item?.table ?? null) : null,
    samePage ? grid.value : null,
    samePage ? cropFrame.value : null,
    {
      threshold: detectionThreshold.value,
      showDetections: showDetections.value,
      showGrid: showGrid.value,
    },
  )
}

async function renderCurrentPage(): Promise<void> {
  const canvas = await pageCanvasFor(currentPage.value)
  if (!canvas) return
  currentPageCanvas = canvas
  await nextTick()
  drawPreview()
}

async function initSource(blob: Blob, name: string, pdf: boolean): Promise<void> {
  closeSource()
  sourceBlob = blob
  fileName.value = name
  isPdfInput.value = pdf
  pages.value = []
  selectedKey.value = ''
  grid.value = null
  cells.value = []
  cropFrame.value = null
  structureCount.value = 0
  backendLabel.value = ''
  savedId.value = null
  processedPages.value = 0

  if (pdf) {
    pdfSession = await openPdf(blob)
    pageCount.value = Math.min(pdfSession.numPages, MAX_PAGES)
    for (let page = 1; page <= pageCount.value; page++) {
      pages.value.push({ page, width: 0, height: 0, tables: [] })
    }
  } else {
    const loaded = await loadImageCanvas(blob, MAX_SIDE)
    imageCanvas = loaded.canvas
    pageCount.value = 1
    pages.value.push({ page: 1, width: loaded.width, height: loaded.height, tables: [] })
  }
  currentPage.value = 1
  hasSource.value = true
  await renderCurrentPage()
}

async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
  if (!isPdf && !file.type.startsWith('image/')) {
    errorMessage.value = 'فقط فایل تصویری (PNG، JPG، WebP) یا PDF پشتیبانی می‌شود.'
    return
  }
  errorMessage.value = ''
  busy.value = true
  try {
    await initSource(file, file.name, isPdf)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
    input.value = ''
  }
}

async function detectPage(page: number): Promise<void> {
  const entry = pages.value.find((item) => item.page === page)
  if (!entry) return
  const canvas = await pageCanvasFor(page)
  if (!canvas) throw new Error('صفحهٔ انتخاب‌شده در دسترس نیست.')
  entry.width = canvas.width
  entry.height = canvas.height
  const result = await detectTables(canvas, Math.min(0.95, detectionThreshold.value))
  entry.tables = result.tables
  backendLabel.value = result.backend === 'webgpu' ? 'کارت گرافیک' : 'پردازنده'
  if (page === currentPage.value) currentPageCanvas = canvas
}

async function detectCurrent(): Promise<void> {
  if (!hasSource.value) {
    errorMessage.value = 'ابتدا یک تصویر یا PDF انتخاب کنید.'
    return
  }
  errorMessage.value = ''
  busy.value = true
  try {
    await detectPage(currentPage.value)
    await renderCurrentPage()
    await saveHistory()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

async function detectAll(): Promise<void> {
  if (!hasSource.value) {
    errorMessage.value = 'ابتدا یک تصویر یا PDF انتخاب کنید.'
    return
  }
  errorMessage.value = ''
  busy.value = true
  processedPages.value = 0
  try {
    for (let page = 1; page <= pageCount.value; page++) {
      await detectPage(page)
      processedPages.value = page
    }
    await renderCurrentPage()
    await saveHistory()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

function previousCounts(): Map<string, string> {
  const map = new Map<string, string>()
  for (const cell of cells.value) map.set(`${cell.row}:${cell.col}`, cell.text)
  return map
}

async function extractSelected(): Promise<void> {
  const item = selectedItem.value
  if (!item) {
    errorMessage.value = 'ابتدا یک جدول را از فهرست انتخاب کنید.'
    return
  }
  errorMessage.value = ''
  busy.value = true
  try {
    if (currentPage.value !== item.page) currentPage.value = item.page
    const canvas = await pageCanvasFor(item.page)
    if (!canvas) throw new Error('صفحهٔ جدول در دسترس نیست.')
    currentPageCanvas = canvas
    const crop = cropTable(canvas, item.table)
    const result = await recognizeStructure(crop.canvas, structureThreshold.value)
    backendLabel.value = result.backend === 'webgpu' ? 'کارت گرافیک' : 'پردازنده'
    structureCount.value = result.items.length
    const built = buildGrid(result.items, crop.canvas.width, crop.canvas.height)
    const previous = previousCounts()
    if (!built) {
      grid.value = null
      cells.value = []
      cropFrame.value = null
      await renderCurrentPage()
      errorMessage.value = 'ساختار جدول (ردیف/ستون) تشخیص داده نشد؛ حد آستانه را پایین‌تر بیاورید یا جدول دیگری را انتخاب کنید.'
      return
    }
    grid.value = built
    cells.value = built.cells.map((cell) => ({
      ...cell,
      text: previous.get(`${cell.row}:${cell.col}`) ?? '',
    }))
    cropFrame.value = { x: crop.x, y: crop.y, rotated: crop.rotated, pageRect: crop.pageRect }
    await renderCurrentPage()
    await saveHistory()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

function selectTable(key: string): void {
  selectedKey.value = key
  void extractSelected()
}

async function goToPage(delta: number): Promise<void> {
  const next = currentPage.value + delta
  if (next < 1 || next > pageCount.value || busy.value) return
  currentPage.value = next
  await renderCurrentPage()
}

function buildExportGrid(): ExportGrid | null {
  if (!grid.value || !cells.value.length) return null
  return {
    rows: grid.value.rows,
    cols: grid.value.cols,
    cells: cells.value.map((cell) => ({
      row: cell.row,
      col: cell.col,
      rowSpan: cell.rowSpan,
      colSpan: cell.colSpan,
      merged: cell.merged,
      text: cell.text ?? '',
    })),
  }
}

function downloadCsv(): void {
  const exportGrid = buildExportGrid()
  if (!exportGrid) {
    errorMessage.value = 'ابتدا ساختار یک جدول را استخراج کنید.'
    return
  }
  triggerDownload(new Blob([buildCsv(exportGrid)], { type: 'text/csv;charset=utf-8' }), 'table.csv')
  void saveHistory()
}

function downloadXlsx(): void {
  const exportGrid = buildExportGrid()
  if (!exportGrid) {
    errorMessage.value = 'ابتدا ساختار یک جدول را استخراج کنید.'
    return
  }
  const sheetName = fileName.value.replace(/\.[^.]+$/, '').slice(0, 31) || 'جدول'
  triggerDownload(buildXlsx(exportGrid, sheetName), 'table.xlsx')
  void saveHistory()
}

async function copyCsv(): Promise<void> {
  const exportGrid = buildExportGrid()
  if (!exportGrid) {
    errorMessage.value = 'ابتدا ساختار یک جدول را استخراج کنید.'
    return
  }
  try {
    await navigator.clipboard.writeText(buildCsv(exportGrid))
    copied.value = true
    window.setTimeout(() => {
      copied.value = false
    }, 1600)
  } catch {
    errorMessage.value = 'دسترسی به حافظهٔ موقت مرورگر ممکن نشد.'
  }
}

function downloadJson(): void {
  if (!grid.value) {
    errorMessage.value = 'ابتدا ساختار یک جدول را استخراج کنید.'
    return
  }
  const payload = {
    fileName: fileName.value,
    backend: backendLabel.value,
    detectionThreshold: detectionThreshold.value,
    structureThreshold: structureThreshold.value,
    pages: pages.value.map((entry) => ({
      page: entry.page,
      width: entry.width,
      height: entry.height,
      tables: entry.tables.map((table) => ({
        label: table.label,
        score: Number(table.score.toFixed(4)),
        rotated: table.rotated,
        box: table.rect.map((value) => Math.round(value)),
      })),
    })),
    selectedTableKey: selectedKey.value,
    grid: {
      rows: grid.value.rows,
      cols: grid.value.cols,
      truncated: grid.value.truncated,
      headerRows: grid.value.headerRows,
      headerCols: grid.value.headerCols,
      cells: cells.value.map((cell) => ({
        row: cell.row,
        col: cell.col,
        rowSpan: cell.rowSpan,
        colSpan: cell.colSpan,
        merged: cell.merged,
        text: cell.text ?? '',
      })),
    },
  }
  triggerDownload(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
    'table.json',
  )
  void saveHistory()
}

async function saveHistory(): Promise<void> {
  if (!sourceBlob) return
  const state: TableEntryState = {
    fileName: fileName.value || 'سند',
    input: isPdfInput.value ? 'pdf' : 'image',
    pageCount: pageCount.value,
    currentPage: currentPage.value,
    detectionThreshold: detectionThreshold.value,
    structureThreshold: structureThreshold.value,
    showDetections: showDetections.value,
    showGrid: showGrid.value,
    backend: backendLabel.value,
    pages: pages.value.map((entry) => ({
      page: entry.page,
      width: entry.width,
      height: entry.height,
      tables: entry.tables.map((table) => ({
        labelIndex: table.labelIndex,
        label: table.label,
        labelFa: table.labelFa,
        score: table.score,
        rect: table.rect,
        rotated: table.rotated,
      })),
    })),
    selectedKey: selectedKey.value,
    structureCount: structureCount.value,
    grid: grid.value
      ? {
          rows: grid.value.rows,
          cols: grid.value.cols,
          truncated: grid.value.truncated,
          headerRows: grid.value.headerRows,
          headerCols: grid.value.headerCols,
          cells: cells.value.map((cell) => ({
            row: cell.row,
            col: cell.col,
            rowSpan: cell.rowSpan,
            colSpan: cell.colSpan,
            headerRow: cell.headerRow,
            headerCol: cell.headerCol,
            merged: cell.merged,
            rect: cell.rect,
            text: cell.text ?? '',
          })),
        }
      : null,
    crop: cropFrame.value
      ? {
          x: cropFrame.value.x,
          y: cropFrame.value.y,
          rotated: cropFrame.value.rotated,
          pageRect: cropFrame.value.pageRect,
        }
      : null,
  }
  const sourceName = (state.fileName || 'سند').slice(0, 48)
  const blobs = { source: sourceBlob }
  const outputs = ['table.csv', 'table.xlsx']
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName, outputs, stage: 'table-extracted', state }, blobs)
  } else {
    savedId.value = await historyStore.add(
      { kind: 'table-extract', sourceName, outputs, stage: 'table-extracted', state },
      blobs,
    )
  }
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'table-extract' || !entry.state) return
  const state = entry.state as unknown as TableEntryState
  const blob = await historyStore.getBlob(id, 'source')
  if (!blob) return
  busy.value = true
  try {
    detectionThreshold.value = state.detectionThreshold ?? 0.6
    structureThreshold.value = state.structureThreshold ?? 0.5
    showDetections.value = state.showDetections ?? true
    showGrid.value = state.showGrid ?? true
    await initSource(blob, state.fileName ?? 'سند', state.input === 'pdf')
    pageCount.value = Math.max(1, Math.min(state.pageCount ?? 1, MAX_PAGES))
    pages.value = pages.value.map((entry2) => {
      const stored = state.pages?.find((page) => page.page === entry2.page)
      return stored
        ? {
            page: entry2.page,
            width: stored.width,
            height: stored.height,
            tables: stored.tables.map((table) => ({
              labelIndex: table.labelIndex,
              label: table.label,
              labelFa: table.labelFa,
              score: table.score,
              rect: table.rect,
              rotated: table.rotated,
            })),
          }
        : entry2
    })
    backendLabel.value = state.backend ?? ''
    structureCount.value = state.structureCount ?? 0
    selectedKey.value = state.selectedKey ?? ''
    if (state.grid) {
      grid.value = {
        rows: state.grid.rows,
        cols: state.grid.cols,
        truncated: state.grid.truncated ?? false,
        headerRows: state.grid.headerRows ?? [],
        headerCols: state.grid.headerCols ?? [],
        cells: state.grid.cells.map((cell) => ({
          row: cell.row,
          col: cell.col,
          rowSpan: cell.rowSpan,
          colSpan: cell.colSpan,
          headerRow: cell.headerRow,
          headerCol: cell.headerCol,
          merged: cell.merged,
          rect: cell.rect,
        })),
      }
      cells.value = state.grid.cells.map((cell) => ({
        row: cell.row,
        col: cell.col,
        rowSpan: cell.rowSpan,
        colSpan: cell.colSpan,
        headerRow: cell.headerRow,
        headerCol: cell.headerCol,
        merged: cell.merged,
        rect: cell.rect,
        text: cell.text ?? '',
      }))
    }
    cropFrame.value = state.crop
      ? {
          x: state.crop.x,
          y: state.crop.y,
          rotated: state.crop.rotated,
          pageRect: state.crop.pageRect,
        }
      : null
    currentPage.value = Math.min(Math.max(1, state.currentPage ?? 1), pageCount.value)
    savedId.value = entry.id
    await renderCurrentPage()
  } catch {
    // Resume is best-effort: a missing source blob shows an empty editor.
  } finally {
    busy.value = false
  }
}

watch(() => route.query.resume, () => void loadFromQuery())
watch([detectionThreshold, showDetections, showGrid], () => drawPreview())
watch(currentPage, () => {
  if (!busy.value) void renderCurrentPage()
})
onMounted(() => void loadFromQuery())
onBeforeUnmount(() => closeSource())
</script>

<template>
  <PageStub
    title="تشخیص جدول و استخراج ساختار"
    description="جدول‌های موجود در تصویر یا سند را تشخیص دهید، سپس ردیف‌ها، ستون‌ها، سرستون‌ها و خانه‌های ادغام‌شده را استخراج کنید و خروجی اکسل یا CSV بگیرید؛ پردازش کاملاً محلی انجام می‌شود."
    :icon="icon"
    tile="tile-emerald"
  >
    <ToolTabs kind="table-extract" history-title="تاریخچه تشخیص جدول" source-label="سند">
      <ModelGate model-id="table-detection">
        <ModelGate model-id="table-structure">
          <div class="space-y-5">
            <section class="card space-y-4 p-5 sm:p-6">
              <label class="label" for="table-file">سند ورودی (تصویر یا PDF)</label>
              <input
                id="table-file"
                type="file"
                accept="image/*,application/pdf"
                class="file-input"
                @change="onFile"
              />
              <p class="field-hint">
                مدل تصویر را برای تشخیص جدول به ۸۰۰ پیکسل تغییر اندازه می‌دهد؛ جدولی که تمام کادر تصویر را پر کرده باشد ممکن است تشخیص داده نشود. برای PDF حداکثر {{ MAX_PAGES }} صفحه پردازش می‌شود.
              </p>

              <div class="grid gap-4 sm:grid-cols-2">
                <label class="space-y-2">
                  <span class="label">حد آستانهٔ تشخیص جدول: {{ Math.round(detectionThreshold * 100) }}٪</span>
                  <input
                    v-model.number="detectionThreshold"
                    type="range"
                    min="0.2"
                    max="0.9"
                    step="0.05"
                    class="w-full accent-emerald-600"
                  />
                </label>
                <label class="space-y-2">
                  <span class="label">حد آستانهٔ تشخیص ساختار: {{ Math.round(structureThreshold * 100) }}٪</span>
                  <input
                    v-model.number="structureThreshold"
                    type="range"
                    min="0.2"
                    max="0.9"
                    step="0.05"
                    class="w-full accent-emerald-600"
                  />
                </label>
              </div>

              <div class="flex flex-wrap gap-4">
                <label class="inline-flex items-center gap-2 text-sm">
                  <input v-model="showDetections" type="checkbox" class="h-4 w-4 accent-emerald-600" />
                  <span>نمایش کادر جدول‌ها</span>
                </label>
                <label class="inline-flex items-center gap-2 text-sm">
                  <input v-model="showGrid" type="checkbox" class="h-4 w-4 accent-emerald-600" />
                  <span>نمایش شبکهٔ استخراج‌شده</span>
                </label>
              </div>

              <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
              <p v-if="busy && pageCount > 1" class="field-hint">در حال پردازش صفحهٔ {{ processedPages }} از {{ pageCount }}…</p>

              <div class="flex flex-wrap gap-2">
                <button type="button" class="btn btn-primary" :disabled="busy || !hasSource" @click="detectCurrent">
                  {{ busy ? 'در حال پردازش...' : 'تشخیص جدول‌های صفحهٔ جاری' }}
                </button>
                <button
                  v-if="pageCount > 1"
                  type="button"
                  class="btn btn-secondary"
                  :disabled="busy || !hasSource"
                  @click="detectAll"
                >
                  تشخیص در همهٔ صفحات ({{ pageCount }})
                </button>
                <button
                  type="button"
                  class="btn btn-secondary"
                  :disabled="busy || !selectedItem"
                  @click="extractSelected"
                >
                  استخراج ساختار جدول انتخاب‌شده
                </button>
              </div>
            </section>

            <section v-if="hasSource" class="card space-y-4 p-5 sm:p-6">
              <div class="flex flex-wrap items-center gap-2">
                <span class="badge badge-muted">{{ fileName }}</span>
                <span v-if="pageCount > 1" class="badge badge-muted">صفحهٔ {{ currentPage }} از {{ pageCount }}</span>
                <span class="badge badge-muted">جدول‌های یافت‌شده: {{ totalDetections }}</span>
                <span v-if="backendLabel" class="badge badge-muted">{{ backendLabel }}</span>
              </div>

              <div v-if="pageCount > 1" class="flex flex-wrap items-center gap-2">
                <button type="button" class="btn btn-secondary btn-sm" :disabled="busy || currentPage <= 1" @click="goToPage(-1)">صفحهٔ قبل</button>
                <button type="button" class="btn btn-secondary btn-sm" :disabled="busy || currentPage >= pageCount" @click="goToPage(1)">صفحهٔ بعد</button>
              </div>

              <div class="overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-white/10 dark:bg-white/5">
                <canvas ref="canvasRef" class="mx-auto block h-auto max-h-[640px] w-auto max-w-full rounded-lg" />
              </div>
              <p v-if="!tableItems.length" class="field-hint">هنوز جدولی تشخیص داده نشده است؛ روی «تشخیص جدول‌های صفحهٔ جاری» بزنید.</p>
              <p v-else-if="!visibleTableItems.length" class="field-hint">با حد آستانهٔ فعلی جدولی باقی نمانده است.</p>

              <ul v-if="visibleTableItems.length" class="space-y-2">
                <li v-for="item in visibleTableItems" :key="item.key">
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-right text-sm transition"
                    :class="item.key === selectedKey
                      ? 'border-violet-500 bg-violet-50 dark:border-violet-400/60 dark:bg-violet-500/10'
                      : 'border-slate-200 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20'"
                    @click="selectTable(item.key)"
                  >
                    <span class="flex items-center gap-2">
                      <span class="inline-block h-2.5 w-2.5 rounded-full" :class="item.table.rotated ? 'bg-amber-500' : 'bg-emerald-500'" />
                      <span>{{ item.table.labelFa }}</span>
                      <span class="text-slate-500 dark:text-slate-400">صفحهٔ {{ item.page }}</span>
                    </span>
                    <span class="tabular-nums text-slate-500 dark:text-slate-400" dir="ltr">{{ Math.round(item.table.score * 100) }}٪</span>
                  </button>
                </li>
              </ul>
            </section>

            <section v-if="grid" class="card space-y-4 p-5 sm:p-6">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-base font-bold">جدول استخراج‌شده</h2>
                <div class="flex flex-wrap gap-2">
                  <span class="badge badge-muted">{{ grid.rows }} ردیف × {{ grid.cols }} ستون</span>
                  <span class="badge badge-muted">اجزای ساختاری: {{ structureCount }}</span>
                </div>
              </div>
              <p v-if="grid.truncated" class="callout callout-warn text-sm">
                تعداد ردیف‌ها یا ستون‌ها بیش از حد پشتیبانی بود و شبکه به ۳۲ ردیف/ستون محدود شد.
              </p>
              <p class="field-hint">
                متن خانه‌ها را مدل نمی‌خواند؛ هر خانه یک ورودی است که می‌توانید خودتان پر کنید یا متن را از ابزار تشخیص متن از تصویر بردارید. ستون‌ها و ردیف‌های سرصفحه با رنگ آبی مشخص شده‌اند.
              </p>

              <div class="overflow-auto">
                <table class="w-full border-collapse text-sm">
                  <tbody>
                    <tr v-for="(row, rowIndex) in gridRows" :key="rowIndex">
                      <td
                        v-for="cell in row"
                        :key="`${cell.row}-${cell.col}`"
                        :rowspan="cell.rowSpan"
                        :colspan="cell.colSpan"
                        class="border border-slate-300 p-0 align-top dark:border-white/15"
                        :class="cell.headerRow || cell.headerCol ? 'bg-sky-50 dark:bg-sky-500/10' : 'bg-white dark:bg-transparent'"
                      >
                        <input
                          v-model="cell.text"
                          type="text"
                          class="w-full bg-transparent px-2 py-1.5 text-sm outline-none focus:bg-sky-50 dark:focus:bg-sky-500/10"
                          :aria-label="`خانهٔ ردیف ${cell.row + 1} ستون ${cell.col + 1}`"
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div class="flex flex-wrap gap-2">
                <button type="button" class="btn btn-secondary btn-sm" :disabled="!canExport" @click="downloadCsv">دانلود CSV</button>
                <button type="button" class="btn btn-secondary btn-sm" :disabled="!canExport" @click="downloadXlsx">دانلود اکسل</button>
                <button type="button" class="btn btn-secondary btn-sm" :disabled="!canExport" @click="copyCsv">
                  {{ copied ? 'کپی شد' : 'کپی در حافظهٔ موقت' }}
                </button>
                <button type="button" class="btn btn-secondary btn-sm" @click="downloadJson">دانلود JSON</button>
              </div>
            </section>
          </div>
        </ModelGate>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
