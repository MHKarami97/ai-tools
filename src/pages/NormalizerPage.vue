<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import PageStub from '@/components/PageStub.vue'
import TextFileInput from '@/components/TextFileInput.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import { historyStore } from '@/lib/history/historyStore'
import type { NormalizerEntryState } from '@/lib/history/entryStates'
import {
  DEFAULT_NORMALIZER_OPTIONS,
  diffWords,
  normalizePersianText,
  type NormalizerOptions,
} from '@/lib/text/normalizer'

const route = useRoute()
const input = ref('')
const output = ref('')
const options = ref<NormalizerOptions>({ ...DEFAULT_NORMALIZER_OPTIONS })
const showDiff = ref(false)
const copied = ref(false)
const savedId = ref<number | null>(null)
const errorMessage = ref('')

const icon = [
  'M4.5 12.75l6 6 9-13.5',
]
const diff = computed(() => diffWords(input.value, output.value))
const changedCount = computed(() => diff.value.filter((part) => part.type !== 'equal').length)

function normalize(): void {
  errorMessage.value = ''
  if (!input.value.trim()) {
    output.value = ''
    errorMessage.value = 'متنی برای نرمال‌سازی وارد کنید.'
    return
  }
  output.value = normalizePersianText(input.value, options.value)
  void saveHistory()
}

async function saveHistory(): Promise<void> {
  const state: NormalizerEntryState = {
    input: input.value,
    output: output.value,
    options: { ...options.value },
  }
  const sourceName = input.value.trim().slice(0, 48) || 'متن بدون عنوان'
  try {
    if (savedId.value !== null) {
      await historyStore.update(savedId.value, { sourceName, outputs: ['normalized.txt'], stage: 'normalized', state })
    } else {
      savedId.value = await historyStore.add({
        kind: 'normalizer',
        sourceName,
        outputs: ['normalized.txt'],
        stage: 'normalized',
        state,
      })
    }
  } catch (error) {
    errorMessage.value = `ذخیره در تاریخچه ناموفق بود: ${error instanceof Error ? error.message : String(error)}`
  }
}

async function copyOutput(): Promise<void> {
  if (!output.value) return
  try {
    await navigator.clipboard.writeText(output.value)
    copied.value = true
    window.setTimeout(() => (copied.value = false), 1800)
  } catch {
    errorMessage.value = 'دسترسی به کلیپ‌بورد ممکن نشد؛ متن را دستی انتخاب و کپی کنید.'
  }
}

function downloadOutput(): void {
  if (!output.value) return
  const blob = new Blob([output.value], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'normalized.txt'
  anchor.click()
  URL.revokeObjectURL(url)
}

function reset(): void {
  input.value = ''
  output.value = ''
  savedId.value = null
  errorMessage.value = ''
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'normalizer' || !entry.state) return
  const state = entry.state as unknown as NormalizerEntryState
  input.value = state.input ?? ''
  output.value = state.output ?? ''
  options.value = { ...DEFAULT_NORMALIZER_OPTIONS, ...(state.options as Partial<NormalizerOptions>) }
  savedId.value = entry.id
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
</script>

<template>
  <PageStub
    title="نرمال‌سازی متن فارسی"
    description="اصلاح یکدست حروف، اعداد، نیم‌فاصله، علائم نگارشی و اعراب؛ کاملاً محلی و بدون مدل سنگین."
    :icon="icon"
    tile="tile-emerald"
  >
    <ToolTabs kind="normalizer" history-title="تاریخچه نرمال‌سازی متن" source-label="متن">
      <div class="space-y-5">
        <section class="card space-y-4 p-5 sm:p-6">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <label for="normalizer-input" class="label mb-0">متن ورودی</label>
            <button type="button" class="btn btn-ghost btn-sm" @click="reset">پاک‌کردن</button>
          </div>
          <TextFileInput @loaded="(payload) => (input = payload.text)" />
          <textarea
            id="normalizer-input"
            v-model="input"
            dir="auto"
            rows="7"
            class="input min-h-40 resize-y leading-8"
            placeholder="متن فارسی خود را اینجا بنویسید یا جای‌گذاری کنید..."
          />

          <fieldset class="space-y-3">
            <legend class="label">تنظیمات نرمال‌سازی</legend>
            <div class="grid gap-2 sm:grid-cols-2">
              <label class="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-white/10">
                <input v-model="options.removeDiacritics" type="checkbox" class="h-4 w-4 accent-emerald-600" />
                حذف اعراب
              </label>
              <label class="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-white/10">
                <input v-model="options.fixZwnj" type="checkbox" class="h-4 w-4 accent-emerald-600" />
                اصلاح نیم‌فاصله و فاصله علائم
              </label>
              <label class="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-white/10">
                <input v-model="options.normalizePunctuation" type="checkbox" class="h-4 w-4 accent-emerald-600" />
                یکدست‌سازی علائم نگارشی
              </label>
              <label class="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-white/10">
                <input v-model="options.removeKashida" type="checkbox" class="h-4 w-4 accent-emerald-600" />
                حذف کشیده
              </label>
              <label class="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-white/10">
                <input v-model="options.collapseSpaces" type="checkbox" class="h-4 w-4 accent-emerald-600" />
                حذف فاصله‌های اضافه
              </label>
              <label class="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-white/10">
                <span class="shrink-0">اعداد:</span>
                <select v-model="options.normalizeDigits" class="input min-h-9 flex-1 py-1 text-xs">
                  <option value="persian">فارسی</option>
                  <option value="latin">لاتین</option>
                  <option value="none">بدون تغییر</option>
                </select>
              </label>
            </div>
          </fieldset>

          <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>

          <div class="flex flex-wrap gap-2">
            <button type="button" class="btn btn-primary" @click="normalize">نرمال‌سازی متن</button>
            <button type="button" class="btn btn-secondary" :disabled="!output" @click="showDiff = !showDiff">
              {{ showDiff ? 'نمایش خروجی' : 'نمایش تفاوت‌ها' }}
            </button>
          </div>
        </section>

        <section v-if="output" class="card space-y-4 p-5 sm:p-6">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span class="eyebrow">خروجی</span>
              <h2 class="mt-1 text-base font-bold">متن نرمال‌شده</h2>
            </div>
            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-secondary btn-sm" @click="copyOutput">
                {{ copied ? 'کپی شد' : 'کپی متن' }}
              </button>
              <button type="button" class="btn btn-secondary btn-sm" @click="downloadOutput">دانلود TXT</button>
            </div>
          </div>

          <template v-if="showDiff">
            <p class="text-xs text-slate-500 dark:text-slate-400">
              {{ changedCount }} بخش تغییر کرده است. <span class="rounded bg-rose-100 px-1 text-rose-700 dark:bg-rose-500/20 dark:text-rose-200">حذف‌شده</span>
              و <span class="rounded bg-emerald-100 px-1 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200">افزوده‌شده</span> مشخص شده‌اند.
            </p>
            <div dir="auto" class="max-h-96 overflow-auto whitespace-pre-wrap rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm leading-8 dark:border-white/10 dark:bg-white/5">
              <template v-for="(part, index) in diff" :key="index">
                <span v-if="part.type === 'equal'">{{ part.value }}</span>
                <del v-else-if="part.type === 'removed'" class="rounded bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-200">{{ part.value }}</del>
                <ins v-else class="rounded bg-emerald-100 text-emerald-800 no-underline dark:bg-emerald-500/20 dark:text-emerald-200">{{ part.value }}</ins>
              </template>
            </div>
          </template>
          <textarea
            v-else
            :value="output"
            dir="auto"
            rows="7"
            readonly
            aria-label="متن نرمال‌شده"
            class="input min-h-40 resize-y leading-8"
          />
        </section>
      </div>
    </ToolTabs>
  </PageStub>
</template>
