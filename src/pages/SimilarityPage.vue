<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import TextFileInput from '@/components/TextFileInput.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { SimilarityEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { cosineSimilarity, embedTexts } from '@/lib/embeddings/e5'

const route = useRoute()
const textA = ref('')
const textB = ref('')
const score = ref<number | null>(null)
const busy = ref(false)
const errorMessage = ref('')
const savedId = ref<number | null>(null)

const icon = ['M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5']
const percent = computed(() => (score.value === null ? 0 : Math.max(0, Math.min(100, score.value * 100))))
const verdict = computed(() => {
  if (score.value === null) return ''
  if (score.value >= 0.85) return 'بسیار مشابه'
  if (score.value >= 0.72) return 'مشابه'
  if (score.value >= 0.55) return 'نسبتاً مرتبط'
  return 'متفاوت'
})

async function compare(): Promise<void> {
  errorMessage.value = ''
  if (!textA.value.trim() || !textB.value.trim()) {
    errorMessage.value = 'هر دو متن را وارد کنید.'
    return
  }
  busy.value = true
  try {
    const [a, b] = await embedTexts([textA.value, textB.value], 'passage')
    score.value = Math.max(-1, Math.min(1, cosineSimilarity(a, b)))
    const state: SimilarityEntryState = { textA: textA.value, textB: textB.value, score: score.value }
    if (savedId.value !== null) {
      await historyStore.update(savedId.value, { sourceName: textA.value.trim().slice(0, 48), outputs: ['similarity.txt'], stage: 'compared', state })
    } else {
      savedId.value = await historyStore.add({
        kind: 'similarity',
        sourceName: textA.value.trim().slice(0, 48) || 'مقایسه',
        outputs: ['similarity.txt'],
        stage: 'compared',
        state,
      })
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

function download(): void {
  if (score.value === null) return
  const text = `شباهت معنایی: ${percent.value.toFixed(1)}٪ (${verdict.value})\n\nمتن اول:\n${textA.value}\n\nمتن دوم:\n${textB.value}\n`
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'similarity.txt'
  anchor.click()
  URL.revokeObjectURL(url)
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'similarity' || !entry.state) return
  const state = entry.state as unknown as SimilarityEntryState
  textA.value = state.textA ?? ''
  textB.value = state.textB ?? ''
  score.value = typeof state.score === 'number' ? state.score : null
  savedId.value = entry.id
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
</script>

<template>
  <PageStub
    title="شباهت معنایی متن"
    description="سنجش میزان نزدیکی معنایی دو متن فارسی با مدل embedding مشترک E5؛ کاملاً محلی."
    :icon="icon"
    tile="tile-violet"
  >
    <ToolTabs kind="similarity" history-title="تاریخچه شباهت معنایی" source-label="متن">
      <ModelGate model-id="multilingual-e5-small">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <div class="grid gap-4 md:grid-cols-2">
              <div class="space-y-3">
                <label class="space-y-1.5">
                  <span class="label">متن اول</span>
                  <textarea v-model="textA" dir="auto" rows="6" class="input min-h-36 resize-y leading-8" placeholder="متن اول..." />
                </label>
                <TextFileInput label="بارگذاری متن اول از فایل یا PDF" @loaded="(payload) => (textA = payload.text)" />
              </div>
              <div class="space-y-3">
                <label class="space-y-1.5">
                  <span class="label">متن دوم</span>
                  <textarea v-model="textB" dir="auto" rows="6" class="input min-h-36 resize-y leading-8" placeholder="متن دوم..." />
                </label>
                <TextFileInput label="بارگذاری متن دوم از فایل یا PDF" @loaded="(payload) => (textB = payload.text)" />
              </div>
            </div>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
            <button type="button" class="btn btn-primary" :disabled="busy" @click="compare">
              {{ busy ? 'در حال محاسبه...' : 'محاسبه شباهت' }}
            </button>
          </section>

          <section v-if="score !== null" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">نتیجه</h2>
              <button type="button" class="btn btn-secondary btn-sm" @click="download">دانلود گزارش</button>
            </div>
            <div class="flex items-end justify-between gap-3">
              <span class="text-3xl font-black text-emerald-700 dark:text-emerald-300" dir="ltr">{{ percent.toFixed(1) }}٪</span>
              <span class="badge">{{ verdict }}</span>
            </div>
            <div class="progress-track"><div class="progress-bar" :style="{ width: percent + '%' }" /></div>
            <p class="text-xs leading-6 text-slate-500 dark:text-slate-400">
              عدد نمایش‌داده‌شده کسینوس شباهت بردارهای معنایی (بین ۰ تا ۱) است؛ امتیاز بالاتر از ۰٫۸۵ نشان‌دهنده هم‌معنایی بسیار نزدیک است.
            </p>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
