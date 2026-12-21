<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import TextFileInput from '@/components/TextFileInput.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { LlmEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { QwenClient } from '@/lib/llm/qwenClient'

const client = new QwenClient()
const route = useRoute()

const MAX_INPUT_CHARS = 3000
const text = ref('')
const style = ref<'simple' | 'formal' | 'creative'>('simple')
const output = ref('')
const busy = ref(false)
const errorMessage = ref('')
const copied = ref(false)
const savedId = ref<number | null>(null)

const icon = ['M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125']

const styleSpec: Record<string, { label: string; prompt: string }> = {
  simple: {
    label: 'ساده و روان',
    prompt: 'متن زیر را به زبانی ساده، روان و قابل فهم بازنویسی کن؛ معنا را حفظ کن و جملات را کوتاه‌تر کن.',
  },
  formal: {
    label: 'رسمی و اداری',
    prompt: 'متن زیر را به زبان رسمی، اداری و محترمانه بازنویسی کن و ساختار آن را منظم کن.',
  },
  creative: {
    label: 'جذاب و خلاقانه',
    prompt: 'متن زیر را با لحنی جذاب‌تر و خلاقانه‌تر بازنویسی کن؛ پیام اصلی را حفظ کن.',
  },
}

function currentInput(): string {
  return text.value.length > MAX_INPUT_CHARS ? text.value.slice(0, MAX_INPUT_CHARS) : text.value
}

async function rewrite(): Promise<void> {
  errorMessage.value = ''
  copied.value = false
  if (!text.value.trim()) {
    errorMessage.value = 'متنی برای بازنویسی وارد کنید.'
    return
  }
  busy.value = true
  try {
    const spec = styleSpec[style.value]
    const result = await client.generate({
      system: 'تو یک ویراستار حرفه‌ای فارسی هستی. فقط نسخهٔ بازنویسی‌شدهٔ متن را بنویس؛ توضیح اضافه نده.',
      user: `${spec.prompt}\n\nمتن:\n${currentInput()}`,
      maxNewTokens: 420,
    })
    if (!result.text) throw new Error('مدل خروجی متنی تولید نکرد.')
    output.value = result.text
    await saveHistory()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

async function saveHistory(): Promise<void> {
  const state: LlmEntryState = { input: text.value, output: output.value, option: style.value }
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName: text.value.trim().slice(0, 48), outputs: ['rewrite.txt'], stage: 'rewritten', state })
  } else {
    savedId.value = await historyStore.add({
      kind: 'rewrite',
      sourceName: text.value.trim().slice(0, 48) || 'بازنویسی',
      outputs: ['rewrite.txt'],
      stage: 'rewritten',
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
  anchor.download = 'rewrite.txt'
  anchor.click()
  URL.revokeObjectURL(url)
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'rewrite' || !entry.state) return
  const state = entry.state as unknown as LlmEntryState
  text.value = state.input ?? ''
  output.value = state.output ?? ''
  if (state.option && state.option in styleSpec) style.value = state.option as typeof style.value
  savedId.value = entry.id
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
onBeforeUnmount(() => void client.terminate())
</script>

<template>
  <PageStub
    title="بازنویسی و ساده‌سازی متن"
    description="بازنویسی متن فارسی با لحن ساده، رسمی یا خلاقانه؛ کاملاً محلی و بدون ارسال داده به سرور."
    :icon="icon"
    tile="tile-violet"
  >
    <ToolTabs kind="rewrite" history-title="تاریخچه بازنویسی" source-label="متن">
      <ModelGate model-id="qwen2.5-0.5b-instruct">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <TextFileInput @loaded="(payload) => (text = payload.text.slice(0, MAX_INPUT_CHARS))" />
            <label class="space-y-1.5" for="rewrite-text">
              <span class="label">متن اصلی (حداکثر {{ MAX_INPUT_CHARS }} نویسه)</span>
              <textarea id="rewrite-text" v-model="text" dir="auto" rows="8" :maxlength="MAX_INPUT_CHARS" class="input min-h-44 resize-y leading-8" placeholder="متن خود را اینجا بنویسید" />
            </label>
            <div class="flex flex-wrap items-end gap-3">
              <label class="min-w-52 flex-1 space-y-1.5">
                <span class="label">سبک بازنویسی</span>
                <select v-model="style" class="input">
                  <option v-for="(spec, key) in styleSpec" :key="key" :value="key">{{ spec.label }}</option>
                </select>
              </label>
              <button type="button" class="btn btn-primary" :disabled="busy" @click="rewrite">
                {{ busy ? 'در حال بازنویسی...' : 'بازنویسی کن' }}
              </button>
            </div>
            <p v-if="busy" class="callout text-xs leading-6">اجرای مدل روی پردازنده ممکن است زمان‌بر باشد؛ لطفاً تا پایان کار صبر کنید و صفحه را نبندید.</p>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
          </section>

          <section v-if="output" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">متن بازنویسی‌شده</h2>
              <div class="flex gap-2">
                <button type="button" class="btn btn-secondary btn-sm" @click="copyOutput">{{ copied ? 'کپی شد' : 'کپی' }}</button>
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
