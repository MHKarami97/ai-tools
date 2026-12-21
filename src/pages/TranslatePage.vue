<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import TextFileInput from '@/components/TextFileInput.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { TranslationEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { NllbClient } from '@/lib/llm/nllbClient'

const client = new NllbClient()
const route = useRoute()

const MAX_INPUT_CHARS = 3000

const languages = [
  { code: 'pes_Arab', label: 'فارسی' },
  { code: 'eng_Latn', label: 'انگلیسی' },
  { code: 'arb_Arab', label: 'عربی' },
  { code: 'tur_Latn', label: 'ترکی استانبولی' },
  { code: 'fra_Latn', label: 'فرانسوی' },
  { code: 'deu_Latn', label: 'آلمانی' },
  { code: 'spa_Latn', label: 'اسپانیایی' },
  { code: 'ita_Latn', label: 'ایتالیایی' },
  { code: 'rus_Cyrl', label: 'روسی' },
  { code: 'zho_Hans', label: 'چینی ساده‌شده' },
  { code: 'jpn_Jpan', label: 'ژاپنی' },
  { code: 'kor_Hang', label: 'کره‌ای' },
  { code: 'hin_Deva', label: 'هندی' },
  { code: 'urd_Arab', label: 'اردو' },
  { code: 'ckb_Arab', label: 'کردی سورانی' },
] as const

const text = ref('')
const sourceLang = ref('eng_Latn')
const targetLang = ref('pes_Arab')
const output = ref('')
const busy = ref(false)
const progress = ref('')
const errorMessage = ref('')
const copied = ref(false)
const savedId = ref<number | null>(null)

const icon = [
  'm10.5 21 5.25-11.25L21 21m-9-3h7.5M3 5.25A2.25 2.25 0 0 1 5.25 3h4.5A2.25 2.25 0 0 1 12 5.25v4.5A2.25 2.25 0 0 1 9.75 12h-4.5A2.25 2.25 0 0 1 3 9.75v-4.5Z',
]

const sourceLabel = computed(() => languages.find((item) => item.code === sourceLang.value)?.label ?? sourceLang.value)
const targetLabel = computed(() => languages.find((item) => item.code === targetLang.value)?.label ?? targetLang.value)

function currentInput(): string {
  return text.value.length > MAX_INPUT_CHARS ? text.value.slice(0, MAX_INPUT_CHARS) : text.value
}

function swapLanguages(): void {
  if (busy.value) return
  const previousSource = sourceLang.value
  sourceLang.value = targetLang.value
  targetLang.value = previousSource
  if (output.value.trim()) {
    const previousText = text.value
    text.value = output.value.slice(0, MAX_INPUT_CHARS)
    output.value = previousText
  }
}

async function translate(): Promise<void> {
  errorMessage.value = ''
  copied.value = false
  if (!text.value.trim()) {
    errorMessage.value = 'متنی برای ترجمه وارد کنید.'
    return
  }
  if (sourceLang.value === targetLang.value) {
    errorMessage.value = 'زبان مبدأ و مقصد نباید یکسان باشند.'
    return
  }
  busy.value = true
  progress.value = ''
  try {
    const result = await client.translate(
      {
        text: currentInput(),
        sourceLang: sourceLang.value,
        targetLang: targetLang.value,
      },
      (stage) => {
        progress.value = stage
      },
    )
    if (!result.text) throw new Error('مدل خروجی متنی تولید نکرد.')
    output.value = result.text
    await saveHistory()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
    progress.value = ''
  }
}

async function saveHistory(): Promise<void> {
  const state: TranslationEntryState = {
    input: text.value,
    output: output.value,
    sourceLang: sourceLang.value,
    targetLang: targetLang.value,
  }
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, {
      sourceName: text.value.trim().slice(0, 48),
      outputs: ['translation.txt'],
      stage: 'translated',
      state,
    })
  } else {
    savedId.value = await historyStore.add({
      kind: 'translate',
      sourceName: text.value.trim().slice(0, 48) || 'ترجمه',
      outputs: ['translation.txt'],
      stage: 'translated',
      state,
    })
  }
}

async function copyOutput(): Promise<void> {
  await navigator.clipboard.writeText(output.value)
  copied.value = true
  window.setTimeout(() => (copied.value = false), 1600)
}

function download(): void {
  const url = URL.createObjectURL(new Blob([output.value], { type: 'text/plain;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'translation.txt'
  anchor.click()
  URL.revokeObjectURL(url)
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'translate' || !entry.state) return
  const state = entry.state as unknown as TranslationEntryState
  text.value = state.input ?? ''
  output.value = state.output ?? ''
  if (languages.some((item) => item.code === state.sourceLang)) sourceLang.value = state.sourceLang
  if (languages.some((item) => item.code === state.targetLang)) targetLang.value = state.targetLang
  savedId.value = entry.id
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
onBeforeUnmount(() => void client.terminate())
</script>

<template>
  <PageStub
    title="ترجمه متن (NLLB-200)"
    description="ترجمه محلی متن بین زبان‌ها از جمله فارسی و انگلیسی با مدل NLLB-200؛ متن شما به سرور ارسال نمی‌شود."
    :icon="icon"
    tile="tile-emerald"
  >
    <ToolTabs kind="translate" history-title="تاریخچه ترجمه" source-label="متن">
      <ModelGate model-id="nllb-200-distilled-600m">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <div class="grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
              <label class="space-y-1.5">
                <span class="label">زبان مبدأ</span>
                <select v-model="sourceLang" class="input" :disabled="busy">
                  <option v-for="language in languages" :key="language.code" :value="language.code">
                    {{ language.label }}
                  </option>
                </select>
              </label>
              <button
                type="button"
                class="btn btn-secondary btn-sm sm:mb-1"
                :disabled="busy"
                aria-label="جابه‌جایی زبان مبدأ و مقصد"
                @click="swapLanguages"
              >
                ⇄ جابه‌جایی
              </button>
              <label class="space-y-1.5">
                <span class="label">زبان مقصد</span>
                <select v-model="targetLang" class="input" :disabled="busy">
                  <option v-for="language in languages" :key="language.code" :value="language.code">
                    {{ language.label }}
                  </option>
                </select>
              </label>
            </div>
            <TextFileInput @loaded="(payload) => (text = payload.text.slice(0, MAX_INPUT_CHARS))" />
            <label class="space-y-1.5" for="translate-text">
              <span class="label">متن اصلی (حداکثر {{ MAX_INPUT_CHARS }} نویسه)</span>
              <textarea
                id="translate-text"
                v-model="text"
                dir="auto"
                rows="8"
                :maxlength="MAX_INPUT_CHARS"
                class="input min-h-44 resize-y leading-8"
                placeholder="متن خود را اینجا جای‌گذاری کنید..."
              />
            </label>
            <div class="flex flex-wrap items-center gap-3">
              <button type="button" class="btn btn-primary" :disabled="busy" @click="translate">
                {{ busy ? 'در حال ترجمه...' : 'ترجمه کن' }}
              </button>
              <span class="text-xs text-slate-500 dark:text-slate-400">
                {{ sourceLabel }} ← {{ targetLabel }}
              </span>
            </div>
            <p v-if="busy" class="callout text-xs leading-6">
              {{ progress || 'در حال آماده‌سازی مدل...' }} اجرای مدل روی CPU ممکن است زمان‌بر باشد؛ لطفاً صفحه را نبندید.
            </p>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
          </section>

          <section v-if="output" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">ترجمه ({{ targetLabel }})</h2>
              <div class="flex gap-2">
                <button type="button" class="btn btn-secondary btn-sm" @click="copyOutput">
                  {{ copied ? 'کپی شد' : 'کپی' }}
                </button>
                <button type="button" class="btn btn-secondary btn-sm" @click="download">دانلود TXT</button>
              </div>
            </div>
            <p dir="auto" class="whitespace-pre-wrap text-sm leading-8 text-slate-700 dark:text-slate-200">{{ output }}</p>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
