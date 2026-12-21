<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import TextFileInput from '@/components/TextFileInput.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import { historyStore } from '@/lib/history/historyStore'
import type { SpellcheckEntryState } from '@/lib/history/entryStates'
import { buildSpellReportText, checkSpelling, type SpellReport } from '@/lib/text/spellChecker'

const route = useRoute()
const input = ref('')
const report = ref<SpellReport | null>(null)
const analyzing = ref(false)
const errorMessage = ref('')
const savedId = ref<number | null>(null)

const icon = ['M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25']
const reportText = computed(() => (report.value ? buildSpellReportText(report.value) : ''))

async function analyze(): Promise<void> {
  errorMessage.value = ''
  if (!input.value.trim()) {
    errorMessage.value = 'متنی برای بررسی وارد کنید.'
    return
  }
  analyzing.value = true
  try {
    report.value = await checkSpelling(input.value)
    await saveHistory()
  } catch (error) {
    errorMessage.value = `بررسی ناموفق بود: ${error instanceof Error ? error.message : String(error)}`
  } finally {
    analyzing.value = false
  }
}

async function saveHistory(): Promise<void> {
  if (!report.value) return
  const state: SpellcheckEntryState = { input: input.value, report: reportText.value }
  const sourceName = input.value.trim().slice(0, 48) || 'متن بدون عنوان'
  try {
    if (savedId.value !== null) {
      await historyStore.update(savedId.value, { sourceName, outputs: ['spellcheck-report.txt'], stage: 'checked', state })
    } else {
      savedId.value = await historyStore.add({
        kind: 'spellcheck',
        sourceName,
        outputs: ['spellcheck-report.txt'],
        stage: 'checked',
        state,
      })
    }
  } catch (error) {
    errorMessage.value = `ذخیره در تاریخچه ناموفق بود: ${error instanceof Error ? error.message : String(error)}`
  }
}

async function applySuggestion(word: string, suggestion: string): Promise<void> {
  const pattern = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'u')
  if (!pattern.test(input.value)) return
  input.value = input.value.replace(pattern, suggestion)
  analyzing.value = true
  try {
    report.value = await checkSpelling(input.value)
    await saveHistory()
  } finally {
    analyzing.value = false
  }
}

function downloadReport(): void {
  if (!reportText.value) return
  const url = URL.createObjectURL(new Blob([reportText.value], { type: 'text/plain;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'spellcheck-report.txt'
  anchor.click()
  URL.revokeObjectURL(url)
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'spellcheck' || !entry.state) return
  const state = entry.state as unknown as SpellcheckEntryState
  input.value = state.input ?? ''
  savedId.value = entry.id
  if (input.value.trim()) {
    analyzing.value = true
    try {
      report.value = await checkSpelling(input.value)
    } catch (error) {
      errorMessage.value = error instanceof Error ? error.message : String(error)
    } finally {
      analyzing.value = false
    }
  }
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
</script>

<template>
  <PageStub
    title="غلط‌یاب املایی فارسی"
    description="بررسی املای واژه‌ها با دیکشنری لیلک و پیشنهاد اصلاح؛ بدون مدل زبانی و کاملاً روی دستگاه شما."
    :icon="icon"
    tile="tile-sky"
  >
    <ToolTabs kind="spellcheck" history-title="تاریخچه غلط‌یابی" source-label="متن">
      <ModelGate model-id="lilak">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <label for="spellcheck-input" class="label">متن برای بررسی</label>
            <TextFileInput @loaded="(payload) => (input = payload.text)" />
            <textarea
              id="spellcheck-input"
              v-model="input"
              dir="auto"
              rows="7"
              class="input min-h-40 resize-y leading-8"
              placeholder="متن فارسی خود را بنویسید تا واژه‌های مشکوک مشخص شوند..."
            />
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-primary" :disabled="analyzing" @click="analyze">
                {{ analyzing ? 'در حال بررسی...' : 'بررسی املا' }}
              </button>
              <button v-if="report" type="button" class="btn btn-secondary" @click="downloadReport">دانلود گزارش</button>
            </div>
          </section>

          <section v-if="report" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">نتیجه بررسی</h2>
              <div class="flex flex-wrap gap-1.5">
                <span class="badge badge-muted">{{ report.totalWords }} واژه</span>
                <span class="badge badge-muted">{{ report.uniqueWords }} یکتا</span>
                <span class="badge" :class="report.issues.length ? 'badge-amber' : ''">{{ report.issues.length }} مشکوک</span>
              </div>
            </div>

            <p v-if="report.issues.length === 0" class="callout callout-info text-sm">
              واژه مشکوکی پیدا نشد. املا متن با دیکشنری لیلک سازگار است.
            </p>

            <ul v-else class="divide-y divide-slate-200/80 dark:divide-white/5">
              <li v-for="issue in report.issues" :key="issue.word" class="space-y-2 py-3">
                <div class="flex flex-wrap items-center gap-2">
                  <span dir="auto" class="rounded-lg bg-amber-100 px-2 py-1 text-sm font-bold text-amber-900 dark:bg-amber-400/15 dark:text-amber-200">{{ issue.word }}</span>
                  <span class="text-xs text-slate-500 dark:text-slate-400">
                    {{ issue.suggestions.length ? 'پیشنهاد:' : 'پیشنهادی پیدا نشد' }}
                  </span>
                </div>
                <div v-if="issue.suggestions.length" class="flex flex-wrap gap-1.5">
                  <button
                    v-for="suggestion in issue.suggestions"
                    :key="suggestion"
                    type="button"
                    class="btn btn-secondary btn-sm"
                    :title="`جایگزینی با ${suggestion}`"
                    @click="applySuggestion(issue.word, suggestion)"
                  >
                    {{ suggestion }}
                  </button>
                </div>
              </li>
            </ul>
            <p class="text-[11px] leading-5 text-slate-500 dark:text-slate-400">
              با کلیک روی هر پیشنهاد، اولین نمونه آن واژه در متن جایگزین و متن دوباره بررسی می‌شود.
            </p>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
