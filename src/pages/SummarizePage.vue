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
const mode = ref<'short' | 'medium' | 'bullets'>('medium')
const output = ref('')
const busy = ref(false)
const errorMessage = ref('')
const copied = ref(false)
const savedId = ref<number | null>(null)

const icon = ['M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25H12']

const modeSpec: Record<string, { label: string; prompt: string; maxTokens: number }> = {
  short: {
    label: 'کوتاه (۲ تا ۳ جمله)',
    prompt: 'متن زیر را در حداکثر دو تا سه جمله به فارسی روان خلاصه کن.',
    maxTokens: 140,
  },
  medium: {
    label: 'متوسط (یک پاراگراف)',
    prompt: 'متن زیر را در یک پاراگراف منسجم و روان به فارسی خلاصه کن.',
    maxTokens: 240,
  },
  bullets: {
    label: 'نکات کلیدی (فهرست)',
    prompt: 'نکات کلیدی متن زیر را به صورت فهرست کوتاه و دقیق به فارسی بنویس.',
    maxTokens: 280,
  },
}

function currentInput(): string {
  return text.value.length > MAX_INPUT_CHARS ? text.value.slice(0, MAX_INPUT_CHARS) : text.value
}

async function summarize(): Promise<void> {
  errorMessage.value = ''
  copied.value = false
  if (!text.value.trim()) {
    errorMessage.value = 'متنی برای خلاصه‌سازی وارد کنید.'
    return
  }
  busy.value = true
  try {
    const spec = modeSpec[mode.value]
    const result = await client.generate({
      system: 'تو یک دستیار خلاصه‌سازی حرفه‌ای فارسی هستی. فقط خلاصهٔ روان و دقیق متن را به همان زبان متن بنویس و چیزی به آن اضافه نکن.',
      user: `${spec.prompt}\n\nمتن:\n${currentInput()}`,
      maxNewTokens: spec.maxTokens,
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
  const state: LlmEntryState = { input: text.value, output: output.value, option: mode.value }
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName: text.value.trim().slice(0, 48), outputs: ['summary.txt'], stage: 'summarized', state })
  } else {
    savedId.value = await historyStore.add({
      kind: 'summarize',
      sourceName: text.value.trim().slice(0, 48) || 'خلاصه',
      outputs: ['summary.txt'],
      stage: 'summarized',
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
  anchor.download = 'summary.txt'
  anchor.click()
  URL.revokeObjectURL(url)
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'summarize' || !entry.state) return
  const state = entry.state as unknown as LlmEntryState
  text.value = state.input ?? ''
  output.value = state.output ?? ''
  if (state.option && state.option in modeSpec) mode.value = state.option as typeof mode.value
  savedId.value = entry.id
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
onBeforeUnmount(() => void client.terminate())
</script>

<template>
  <PageStub
    title="خلاصه‌سازی متن فارسی"
    description="خلاصه‌سازی سریع و کاملاً محلی متن‌های فارسی با مدل زبانی سبک Qwen2.5؛ بدون ارسال متن به سرور."
    :icon="icon"
    tile="tile-sky"
  >
    <ToolTabs kind="summarize" history-title="تاریخچه خلاصه‌سازی" source-label="متن">
      <ModelGate model-id="qwen2.5-0.5b-instruct">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <TextFileInput @loaded="(payload) => (text = payload.text.slice(0, MAX_INPUT_CHARS))" />
            <label class="space-y-1.5" for="summarize-text">
              <span class="label">متن اصلی (حداکثر {{ MAX_INPUT_CHARS }} نویسه)</span>
              <textarea id="summarize-text" v-model="text" dir="auto" rows="8" :maxlength="MAX_INPUT_CHARS" class="input min-h-44 resize-y leading-8" placeholder="متن خود را اینجا جای‌گذاری کنید..." />
            </label>
            <div class="flex flex-wrap items-end gap-3">
              <label class="min-w-52 flex-1 space-y-1.5">
                <span class="label">حالت خلاصه</span>
                <select v-model="mode" class="input">
                  <option v-for="(spec, key) in modeSpec" :key="key" :value="key">{{ spec.label }}</option>
                </select>
              </label>
              <button type="button" class="btn btn-primary" :disabled="busy" @click="summarize">
                {{ busy ? 'در حال تولید خلاصه...' : 'خلاصه کن' }}
              </button>
            </div>
            <p v-if="busy" class="callout text-xs leading-6">اجرای مدل روی CPU ممکن است زمان‌بر باشد؛ لطفاً تا پایان کار صبر کنید و صفحه را نبندید.</p>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
          </section>

          <section v-if="output" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">خلاصه</h2>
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
