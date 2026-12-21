<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { checkThreads, type ThreadReport } from '@/lib/system/threadChecker'

const report = ref<ThreadReport | null>(null)

const threadsOk = computed(() => Boolean(report.value?.crossOriginIsolated && report.value?.sharedArrayBuffer))

const statusText = computed(() => {
  const r = report.value
  if (!r) return 'در حال بررسی...'
  if (!r.crossOriginIsolated || !r.sharedArrayBuffer) {
    return 'چندنخی غیرفعال است. صفحه روی HTTPS یا localhost نیست یا هدرهای COOP/COEP تنظیم نشده‌اند.'
  }
  return `چندنخی فعال است: ${r.numThreads} نخ (از ${r.hardwareConcurrency ?? 'نامشخص'} هسته منطقی)`
})

onMounted(() => {
  report.value = checkThreads()
})
</script>

<template>
  <div class="card space-y-4 p-5 sm:p-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 class="flex items-center gap-2.5 text-base font-bold">
        <span class="icon-tile tile-soft h-10 w-10 rounded-xl">
          <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M8.25 3v1.5M4.5 8.25H3m1.5 0h1.5m10.5 0h1.5m-1.5 0h-1.5m-10.5 0v1.5m0 0v1.5m0 4.5H3m1.5 7.5v-1.5m0 0v-1.5m15 0v1.5m0 0H21m-1.5 0h-1.5m1.5-4.5H21M6 18.75h.008v.008H6v-.008zm0-4.5h.008v.008H6v-.008zm0-4.5h.008v.008H6V9.75zm12 9h.008v.008H18v-.008zm0-4.5h.008v.008H18v-.008zm0-4.5h.008v.008H18V9.75z"
            />
          </svg>
        </span>
        وضعیت چندرشته‌ای پردازنده
      </h2>
      <span class="badge" :class="threadsOk ? '' : 'badge-amber'">
        {{ threadsOk ? 'فعال' : 'غیرفعال' }}
      </span>
    </div>

    <p class="callout" :class="threadsOk ? 'callout-info' : 'callout-warn'">
      {{ statusText }}
    </p>

    <dl v-if="report" class="grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
      <div class="flex items-center justify-between gap-2 border-b border-slate-200/70 py-2.5 dark:border-white/5">
        <dt class="text-slate-500 dark:text-slate-400">crossOriginIsolated</dt>
        <dd dir="ltr" class="font-mono font-semibold text-slate-700 dark:text-slate-200">{{ report.crossOriginIsolated }}</dd>
      </div>
      <div class="flex items-center justify-between gap-2 border-b border-slate-200/70 py-2.5 dark:border-white/5">
        <dt class="text-slate-500 dark:text-slate-400">SharedArrayBuffer</dt>
        <dd dir="ltr" class="font-mono font-semibold text-slate-700 dark:text-slate-200">{{ report.sharedArrayBuffer }}</dd>
      </div>
      <div class="flex items-center justify-between gap-2 border-b border-slate-200/70 py-2.5 dark:border-white/5">
        <dt class="text-slate-500 dark:text-slate-400">hardwareConcurrency</dt>
        <dd dir="ltr" class="font-mono font-semibold text-slate-700 dark:text-slate-200">
          {{ report.hardwareConcurrency ?? 'نامشخص' }}
        </dd>
      </div>
      <div class="flex items-center justify-between gap-2 border-b border-slate-200/70 py-2.5 dark:border-white/5">
        <dt class="text-slate-500 dark:text-slate-400">SIMD</dt>
        <dd dir="ltr" class="font-mono font-semibold text-slate-700 dark:text-slate-200">{{ report.simd }}</dd>
      </div>
    </dl>
  </div>
</template>
