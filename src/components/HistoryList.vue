<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { KIND_LABELS, STAGE_LABELS } from '@/lib/history/historyLabels'
import { historySearch } from '@/lib/history/historySearch'
import { historyStore, type HistoryKind, type HistorySummary } from '@/lib/history/historyStore'

const SEARCH_DEBOUNCE_MS = 150
const PAGE_SIZE = 10

const props = withDefaults(
  defineProps<{
    kind?: HistoryKind
    title: string
    sourceLabel?: string
  }>(),
  { kind: undefined, sourceLabel: 'نام' },
)

const router = useRouter()
const entries = ref<HistorySummary[]>([])
const query = ref('')
const appliedQuery = ref('')
const formatter = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' })
const limit = ref(PAGE_SIZE)
const sentinel = ref<HTMLElement | null>(null)
let searchTimer: ReturnType<typeof setTimeout> | null = null
let observer: IntersectionObserver | null = null

const visible = computed(() => historySearch.filter(entries.value, appliedQuery.value))
const paged = computed(() => visible.value.slice(0, limit.value))
const hasMore = computed(() => visible.value.length > limit.value)

function loadMore(): void {
  if (!hasMore.value) return
  limit.value += PAGE_SIZE
  void nextTick(() => {
    if (!hasMore.value || !sentinel.value) return
    if (sentinel.value.getBoundingClientRect().top < window.innerHeight + 200) loadMore()
  })
}

function observeSentinel(el: HTMLElement | null): void {
  if (!observer) {
    observer = new IntersectionObserver(
      (items) => {
        if (items.some((item) => item.isIntersecting)) loadMore()
      },
      { rootMargin: '200px 0px' },
    )
  }
  if (el) observer.observe(el)
  else observer.disconnect()
}

watch(sentinel, observeSentinel)

async function refresh(): Promise<void> {
  entries.value = await historyStore.list(props.kind)
}

async function clearAll(): Promise<void> {
  if (!window.confirm('کل تاریخچه و فایل‌های ذخیره‌شده پاک شود؟')) return
  await historyStore.clear(props.kind)
}

async function removeEntry(entry: HistorySummary): Promise<void> {
  if (!window.confirm('این مورد و فایل‌های ذخیره‌شده‌اش پاک شود؟')) return
  await historyStore.remove(entry.id)
}

function open(entry: HistorySummary): void {
  void router.push({ name: entry.kind, query: { resume: String(entry.id) } })
}

watch(query, (value) => {
  if (searchTimer !== null) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    appliedQuery.value = value
  }, SEARCH_DEBOUNCE_MS)
})

watch(appliedQuery, () => {
  limit.value = PAGE_SIZE
})

onMounted(refresh)
onBeforeUnmount(() => {
  if (searchTimer !== null) clearTimeout(searchTimer)
  observer?.disconnect()
})
watch(() => historyStore.version.value, refresh)
watch(
  () => props.kind,
  () => {
    limit.value = PAGE_SIZE
    void refresh()
  },
)
</script>

<template>
  <section class="card mt-6 w-full space-y-4 p-4 sm:p-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 class="flex items-center gap-2.5 text-base font-bold">
        <span class="icon-tile tile-soft h-10 w-10 rounded-xl">
          <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </span>
        {{ title }}
      </h2>
      <button
        v-if="entries.length > 0"
        type="button"
        class="btn btn-danger btn-sm"
        @click="clearAll"
      >
        پاک‌کردن همه
      </button>
    </div>

    <div v-if="entries.length > 0" class="relative">
      <svg
        class="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        stroke-width="1.8"
        aria-hidden="true"
      >
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
        />
      </svg>
      <input
        v-model="query"
        type="search"
        dir="auto"
        aria-label="جستجو در تاریخچه"
        placeholder="جستجو در تاریخچه..."
        class="input ps-10"
      />
    </div>

    <div
      v-if="entries.length === 0"
      class="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-slate-200 px-4 py-10 text-center dark:border-white/10"
    >
      <span class="icon-tile tile-soft h-11 w-11 rounded-xl">
        <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z"
          />
        </svg>
      </span>
      <p class="text-sm text-slate-500 dark:text-slate-400">هنوز چیزی ثبت نشده است.</p>
      <p class="text-xs text-slate-400 dark:text-slate-500">نتیجه کارهای شما پس از هر پردازش اینجا ذخیره می‌شود.</p>
    </div>
    <div
      v-else-if="visible.length === 0"
      class="rounded-2xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-500 dark:border-white/10 dark:text-slate-400"
    >
      نتیجه‌ای پیدا نشد.
    </div>

    <ul v-else class="space-y-3">
      <li
        v-for="entry in paged"
        :key="entry.id"
        class="card-soft space-y-3 p-4 transition duration-200 hover:border-emerald-300/70 dark:hover:border-emerald-400/20"
      >
        <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div class="min-w-0 flex-1 space-y-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span v-if="!kind" class="badge badge-muted">{{ KIND_LABELS[entry.kind] }}</span>
              <span v-if="entry.stage" class="badge">{{ STAGE_LABELS[entry.stage] }}</span>
            </div>
            <p class="break-words text-sm leading-7">
              <span class="text-slate-500 dark:text-slate-400">{{ sourceLabel }} : </span>
              <span dir="auto" class="font-medium text-slate-800 dark:text-slate-100">{{ entry.sourceName }}</span>
            </p>
          </div>
          <div class="flex flex-none flex-wrap gap-2">
            <button
              v-if="entry.resumable"
              type="button"
              class="btn btn-primary btn-sm flex-1 sm:flex-none"
              @click="open(entry)"
            >
              <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25"
                />
              </svg>
              باز کردن / ادامه
            </button>
            <button
              type="button"
              class="btn btn-danger btn-sm flex-1 sm:flex-none"
              @click="removeEntry(entry)"
            >
              حذف
            </button>
          </div>
        </div>

        <ul v-if="entry.outputs.length > 0" class="space-y-1 text-xs text-slate-500 dark:text-slate-400">
          <li v-for="output in entry.outputs" :key="output" dir="ltr" class="break-all text-start">
            {{ output }}
          </li>
        </ul>
        <p class="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {{ formatter.format(entry.updatedAt) }}
        </p>
      </li>
    </ul>

    <div v-if="hasMore" ref="sentinel" class="flex justify-center pt-1">
      <button type="button" class="btn btn-secondary btn-sm" @click="loadMore">
        نمایش موارد بیشتر
      </button>
    </div>
  </section>
</template>
