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
const output = ref('')
const busy = ref(false)
const errorMessage = ref('')
const copied = ref(false)
const savedId = ref<number | null>(null)

const icon = ['M4.5 12.75l6 6 9-13.5']

async function proofread(): Promise<void> {
  errorMessage.value = ''
  copied.value = false
  if (!text.value.trim()) {
    errorMessage.value = 'متنی برای ویرایش وارد کنید.'
    return
  }
  busy.value = true
  try {
    const input = text.value.length > MAX_INPUT_CHARS ? text.value.slice(0, MAX_INPUT_CHARS) : text.value
    const result = await client.generate({
      system: 'تو یک ویراستار دقیق فارسی هستی. غلط‌های املایی، نگارشی و نقطه‌گذاری را اصلاح کن، نیم‌فاصله را رعایت کن و فقط متن اصلاح‌شده را بدون توضیح بنویس.',
      user: `متن زیر را از نظر املا، نگارش، نقطه‌گذاری و روانی جملات ویرایش کن و فقط متن نهایی را بنویس.\n\nمتن:\n${input}`,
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
  const state: LlmEntryState = { input: text.value, output: output.value }
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName: text.value.trim().slice(0, 48), outputs: ['proofread.txt'], stage: 'proofread', state })
  } else {
    savedId.value = await historyStore.add({
      kind: 'grammar',
      sourceName: text.value.trim().slice(0, 48) || 'ویرایش',
      outputs: ['proofread.txt'],
      stage: 'proofread',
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
  anchor.download = 'proofread.txt'
  anchor.click()
  URL.revokeObjectURL(url)
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'grammar' || !entry.state) return
  const state = entry.state as unknown as LlmEntryState
  text.value = state.input ?? ''
  output.value = state.output ?? ''
  savedId.value = entry.id
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
onBeforeUnmount(() => void client.terminate())
</script>

<template>
  <PageStub
    title="ویرایش نگارشی و املایی متن"
    description="اصلاح املا، نگارش، نیم‌فاصله و نقطه‌گذاری متن فارسی با مدل زبانی محلی؛ بدون ارسال متن به سرور."
    :icon="icon"
    tile="tile-emerald"
  >
    <ToolTabs kind="grammar" history-title="تاریخچه ویرایش نگارشی" source-label="متن">
      <ModelGate model-id="qwen2.5-0.5b-instruct">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <TextFileInput @loaded="(payload) => (text = payload.text.slice(0, MAX_INPUT_CHARS))" />
            <label class="space-y-1.5" for="grammar-text">
              <span class="label">متن اصلی (حداکثر {{ MAX_INPUT_CHARS }} نویسه)</span>
              <textarea id="grammar-text" v-model="text" dir="auto" rows="8" :maxlength="MAX_INPUT_CHARS" class="input min-h-44 resize-y leading-8" placeholder="متن خود را اینجا بنویسید" />
            </label>
            <button type="button" class="btn btn-primary" :disabled="busy" @click="proofread">
              {{ busy ? 'در حال ویرایش...' : 'ویرایش کن' }}
            </button>
            <p v-if="busy" class="callout text-xs leading-6">اجرای مدل روی پردازنده ممکن است زمان‌بر باشد؛ لطفاً تا پایان کار صبر کنید و صفحه را نبندید.</p>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
          </section>

          <section v-if="output" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">متن ویرایش‌شده</h2>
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
