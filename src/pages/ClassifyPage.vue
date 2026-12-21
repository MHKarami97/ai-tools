<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import TextFileInput from '@/components/TextFileInput.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { ClassificationEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { cosineSimilarity, embedTexts } from '@/lib/embeddings/e5'

const route = useRoute()
const text = ref('')
const labelsText = ref('ورزش\nسیاست\nفناوری\nسلامت')
const scores = ref<Array<{ label: string; score: number }>>([])
const busy = ref(false)
const errorMessage = ref('')
const savedId = ref<number | null>(null)

const icon = ['M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z']

function softmax(values: number[]): number[] {
  if (!values.length) return []
  const max = Math.max(...values)
  const exps = values.map((value) => Math.exp((value - max) * 12))
  const sum = exps.reduce((a, b) => a + b, 0) || 1
  return exps.map((value) => value / sum)
}

async function classify(): Promise<void> {
  errorMessage.value = ''
  if (!text.value.trim()) {
    errorMessage.value = 'متنی را برای دسته‌بندی وارد کنید.'
    return
  }
  const labels = labelsText.value
    .split(/\n|,|،/)
    .map((label) => label.trim())
    .filter(Boolean)
  if (labels.length < 2) {
    errorMessage.value = 'حداقل دو برچسب دسته‌بندی (هر کدام در یک خط) وارد کنید.'
    return
  }
  busy.value = true
  try {
    const [textVector, ...labelVectors] = await embedTexts([text.value, ...labels], 'passage')
    const rawScores = labelVectors.map((vector) => cosineSimilarity(textVector, vector))
    const probabilities = softmax(rawScores)
    const ranked = labels
      .map((label, index) => ({ label, score: probabilities[index] * 100, raw: rawScores[index] }))
      .sort((a, b) => b.raw - a.raw)
      .map(({ label, score }) => ({ label, score }))
    scores.value = ranked
    const state: ClassificationEntryState = { text: text.value, labels, scores: ranked }
    if (savedId.value !== null) {
      await historyStore.update(savedId.value, { sourceName: text.value.trim().slice(0, 48), outputs: ['classification.txt'], stage: 'classified', state })
    } else {
      savedId.value = await historyStore.add({
        kind: 'classify',
        sourceName: text.value.trim().slice(0, 48) || 'دسته‌بندی',
        outputs: ['classification.txt'],
        stage: 'classified',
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
  const lines = scores.value.map((item, index) => `${index + 1}. ${item.label}: ${item.score.toFixed(1)}٪`)
  const content = `متن:\n${text.value}\n\nنتیجه دسته‌بندی:\n${lines.join('\n')}\n`
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'classification.txt'
  anchor.click()
  URL.revokeObjectURL(url)
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'classify' || !entry.state) return
  const state = entry.state as unknown as ClassificationEntryState
  text.value = state.text ?? ''
  labelsText.value = (state.labels ?? []).join('\n')
  scores.value = [...(state.scores ?? [])]
  savedId.value = entry.id
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
</script>

<template>
  <PageStub
    title="دسته‌بندی متن بدون نمونه"
    description="متن خود را با برچسب‌های دلخواه دسته‌بندی کنید؛ بدون آموزش مدل و کاملاً محلی با شباهت معنایی E5."
    :icon="icon"
    tile="tile-amber"
  >
    <ToolTabs kind="classify" history-title="تاریخچه دسته‌بندی متن" source-label="متن">
      <ModelGate model-id="multilingual-e5-small">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <div class="grid gap-4 md:grid-cols-2">
              <label class="space-y-1.5">
                <span class="label">متن</span>
                <textarea v-model="text" dir="auto" rows="6" class="input min-h-36 resize-y leading-8" placeholder="متن مورد نظر..." />
              </label>
              <label class="space-y-1.5">
                <span class="label">برچسب‌ها (هر کدام در یک خط)</span>
                <textarea v-model="labelsText" dir="auto" rows="6" class="input min-h-36 resize-y leading-8" placeholder="ورزش&#10;سیاست&#10;فناوری" />
              </label>
            </div>
            <TextFileInput label="بارگذاری متن از فایل یا PDF" @loaded="(payload) => (text = payload.text)" />
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
            <button type="button" class="btn btn-primary" :disabled="busy" @click="classify">
              {{ busy ? 'در حال دسته‌بندی...' : 'دسته‌بندی' }}
            </button>
          </section>

          <section v-if="scores.length" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">نتیجه</h2>
              <button type="button" class="btn btn-secondary btn-sm" @click="download">دانلود نتیجه</button>
            </div>
            <ol class="space-y-3">
              <li v-for="item in scores" :key="item.label" class="card-soft space-y-2 p-4">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-bold">{{ item.label }}</span>
                  <span class="badge" dir="ltr">{{ item.score.toFixed(1) }}٪</span>
                </div>
                <div class="progress-track"><div class="progress-bar" :style="{ width: Math.max(0, Math.min(100, item.score)) + '%' }" /></div>
              </li>
            </ol>
            <p class="text-xs leading-6 text-slate-500 dark:text-slate-400">
              نتیجه بر پایه شباهت معنایی متن با هر برچسب و نرمال‌سازی softmax محاسبه می‌شود؛ برای نتایج دقیق‌تر از برچسب‌ها و توضیحات روشن استفاده کنید.
            </p>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
