<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { SemanticSearchEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { extractPdfText } from '@/lib/pdf/pdfText'
import {
  buildSemanticIndex,
  clearSemanticIndex,
  loadSemanticIndex,
  searchSemanticIndex,
  type SearchHit,
} from '@/lib/embeddings/semanticIndex'

const route = useRoute()
const documentsText = ref('')
const documentName = ref('متن چسبانده‌شده')
const indexInfo = ref('')
const query = ref('')
const topK = ref(5)
const results = ref<SearchHit[]>([])
const indexing = ref(false)
const searching = ref(false)
const progress = ref('')
const errorMessage = ref('')
const savedId = ref<number | null>(null)

const icon = [
  'M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z',
]

async function refreshIndexInfo(): Promise<void> {
  try {
    const data = await loadSemanticIndex()
    indexInfo.value = data
      ? `${data.chunks.length} قطعه از ${new Set(data.chunks.map((chunk) => chunk.source)).size} سند ذخیره شده است.`
      : 'هنوز ایندکسی ذخیره نشده است.'
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  }
}

async function onFiles(event: Event): Promise<void> {
  const files = Array.from((event.target as HTMLInputElement).files ?? [])
  if (!files.length) return
  const pieces: string[] = []
  for (const file of files) {
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf'
    if (!isPdf && !/\.(txt|md|markdown|csv|json|srt|vtt)$/i.test(file.name) && !file.type.startsWith('text/')) {
      errorMessage.value = `فرمت «${file.name}» برای استخراج متن پشتیبانی نمی‌شود (TXT/MD/CSV/JSON/SRT/VTT/PDF).`
      continue
    }
    if (isPdf) {
      progress.value = `در حال استخراج متن از «${file.name}»...`
      try {
        pieces.push(`### ${file.name}\n${await extractPdfText(file)}`)
      } catch (error) {
        errorMessage.value = `استخراج متن از «${file.name}» ناموفق بود: ${error instanceof Error ? error.message : String(error)}`
      } finally {
        progress.value = ''
      }
    } else {
      pieces.push(`### ${file.name}\n${await file.text()}`)
    }
  }
  documentsText.value = pieces.join('\n\n')
  documentName.value = files.map((file) => file.name).join('، ').slice(0, 80)
  if (!errorMessage.value) errorMessage.value = ''
}

async function buildIndex(): Promise<void> {
  errorMessage.value = ''
  if (!documentsText.value.trim()) {
    errorMessage.value = 'متن یا فایل متنی برای ایندکس‌سازی وارد کنید.'
    return
  }
  indexing.value = true
  progress.value = ''
  try {
    const documents = parseDocuments()
    const data = await buildSemanticIndex(documents, (done, total) => {
      progress.value = `در حال بردارسازی قطعه ${done} از ${total}...`
    })
    indexInfo.value = `${data.chunks.length} قطعه از ${documents.length} سند ذخیره شد.`
    progress.value = ''
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    indexing.value = false
  }
}

function parseDocuments(): Array<{ source: string; text: string }> {
  const raw = documentsText.value
  const headings = [...raw.matchAll(/^###\s+(.+)$/gm)]
  if (headings.length > 1) {
    return headings.map((match, index) => ({
      source: (match[1] ?? documentName.value).trim(),
      text: raw.slice((match.index ?? 0) + match[0].length, headings[index + 1]?.index ?? raw.length).trim(),
    }))
  }
  return [{ source: documentName.value || 'سند', text: raw }]
}

async function clearIndex(): Promise<void> {
  if (!window.confirm('ایندکس معنایی ذخیره‌شده حذف شود؟')) return
  await clearSemanticIndex()
  await refreshIndexInfo()
}

async function search(): Promise<void> {
  errorMessage.value = ''
  if (!query.value.trim()) {
    errorMessage.value = 'عبارت جستجو را وارد کنید.'
    return
  }
  searching.value = true
  try {
    results.value = await searchSemanticIndex(query.value, topK.value)
    await saveHistory()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    searching.value = false
  }
}

async function saveHistory(): Promise<void> {
  const state: SemanticSearchEntryState = { query: query.value, results: results.value }
  const outputs = ['semantic-search.txt']
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName: query.value.trim().slice(0, 48), outputs, stage: 'searched', state })
  } else {
    savedId.value = await historyStore.add({
      kind: 'semsearch',
      sourceName: query.value.trim().slice(0, 48) || 'جستجو',
      outputs,
      stage: 'searched',
      state,
    })
  }
}

function downloadResults(): void {
  const text = results.value.map((hit, index) => `${index + 1}. [${hit.score.toFixed(3)}] ${hit.source}\n${hit.text}`).join('\n\n')
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'semantic-search.txt'
  anchor.click()
  URL.revokeObjectURL(url)
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'semsearch' || !entry.state) return
  const state = entry.state as unknown as SemanticSearchEntryState
  query.value = state.query ?? ''
  results.value = [...(state.results ?? [])]
  savedId.value = entry.id
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => {
  void refreshIndexInfo()
  void loadFromQuery()
})
</script>

<template>
  <PageStub
    title="جستجوی معنایی فارسی"
    description="ایندکس معنایی اسناد خود را کاملاً محلی بسازید و بر اساس معنا جستجو کنید؛ بدون ارسال متن به سرور."
    :icon="icon"
    tile="tile-sky"
  >
    <ToolTabs kind="semsearch" history-title="تاریخچه جستجوی معنایی" source-label="عبارت">
      <ModelGate model-id="multilingual-e5-small">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">۱. ساخت ایندکس معنایی</h2>
              <span class="badge badge-muted">{{ indexInfo }}</span>
            </div>
            <label class="label" for="semsearch-file">افزودن فایل متنی یا PDF (TXT، MD، CSV، JSON، SRT، VTT، PDF)</label>
            <input id="semsearch-file" type="file" multiple accept=".txt,.md,.markdown,.csv,.json,.srt,.vtt,.pdf,text/*,application/pdf" class="file-input" @change="onFiles" />
            <p class="field-hint">متن فایل‌های متنی و PDF به‌صورت محلی روی دستگاه شما استخراج می‌شود. برای PDFهای اسکن‌شده از ابزار تشخیص متن از تصویر استفاده کنید.</p>
            <label class="label" for="semsearch-docs">یا متن اسناد را جای‌گذاری کنید (هر سند را با یک خط «### نام سند» جدا کنید)</label>
            <textarea id="semsearch-docs" v-model="documentsText" dir="auto" rows="7" class="input min-h-40 resize-y leading-8" placeholder="### سند اول&#10;متن سند...&#10;&#10;### سند دوم&#10;متن سند" />
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" class="btn btn-primary" :disabled="indexing" @click="buildIndex">
                {{ indexing ? 'در حال ساخت ایندکس...' : 'ساخت / به‌روزرسانی ایندکس' }}
              </button>
              <button type="button" class="btn btn-danger btn-sm" @click="clearIndex">حذف ایندکس</button>
              <span v-if="progress" class="text-xs text-slate-500 dark:text-slate-400">{{ progress }}</span>
            </div>
          </section>

          <section class="card space-y-4 p-5 sm:p-6">
            <h2 class="text-base font-bold">۲. جستجو</h2>
            <div class="flex flex-col gap-2 sm:flex-row">
              <input v-model="query" type="search" dir="auto" class="input flex-1" placeholder="چه چیزی می‌خواهید پیدا کنید؟" @keyup.enter="search" />
              <select v-model.number="topK" class="input sm:w-32" aria-label="تعداد نتایج">
                <option :value="3">۳ نتیجه</option>
                <option :value="5">۵ نتیجه</option>
                <option :value="10">۱۰ نتیجه</option>
              </select>
              <button type="button" class="btn btn-primary" :disabled="searching" @click="search">
                {{ searching ? 'در حال جستجو...' : 'جستجو' }}
              </button>
            </div>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
          </section>

          <section v-if="results.length" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">نتایج</h2>
              <button type="button" class="btn btn-secondary btn-sm" @click="downloadResults">دانلود نتایج</button>
            </div>
            <ol class="space-y-3">
              <li v-for="(hit, index) in results" :key="index" class="card-soft space-y-2 p-4">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="badge badge-muted">{{ hit.source }}</span>
                  <span class="badge" dir="ltr">{{ (hit.score * 100).toFixed(1) }}%</span>
                </div>
                <p dir="auto" class="text-sm leading-8 text-slate-700 dark:text-slate-200">{{ hit.text }}</p>
                <div class="progress-track"><div class="progress-bar" :style="{ width: Math.max(0, Math.min(100, hit.score * 100)) + '%' }" /></div>
              </li>
            </ol>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
