<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { performanceLog, type ToolId } from '@/lib/system/performanceLog'
import { systemProbe, type GpuProblem, type SystemReport } from '@/lib/system/systemInfo'

const report = ref<SystemReport | null>(null)
const minutes = ref(4)

const PROBLEM_TEXT: Record<GpuProblem, string> = {
  'insecure-context': 'صفحه روی HTTPS یا localhost باز نشده است.',
  'api-missing': 'این سیستم کارت گرافیک ندارد یا غیرفعال است.',
  'no-adapter': 'سیستم هیچ کارت گرافیک قابل استفاده‌ای پیدا نکرد.',
  'software-adapter': 'سیستم فقط یک کارت گرافیک نرم‌افزاری (شبیه‌سازی‌شده روی پردازنده) می‌بیند.',
  error: 'دسترسی به کارت گرافیک با خطا روبه‌رو شد.',
}

const gpuName = computed(() => {
  const gpu = report.value?.gpu
  const parts = [gpu?.vendor, gpu?.architecture, gpu?.description].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : (report.value?.webglRenderer ?? 'نامشخص')
})

const splitterEngine = computed(() => (report.value?.gpu.usable ? 'کارت گرافیک' : 'پردازنده'))

function estimateText(tool: ToolId): string {
  const seconds = performanceLog.estimateSeconds(tool, minutes.value * 60)
  if (seconds === null) return 'هنوز اجرایی ثبت نشده است.'
  const factor = performanceLog.speedFactor(tool) ?? 0
  const rounded = Math.max(1, Math.round(seconds))
  const text = rounded >= 60
    ? `${Math.floor(rounded / 60)} دقیقه و ${rounded % 60} ثانیه`
    : `${rounded} ثانیه`
  return `حدود ${text} (${factor.toFixed(2)}× از ${performanceLog.sampleCount(tool)} اجرا)`
}

onMounted(async () => {
  report.value = await systemProbe.collect()
})
</script>

<template>
  <div v-if="report" class="card space-y-5 p-5 sm:p-6">
    <div class="flex items-center gap-3">
      <span class="icon-tile tile-sky h-10 w-10 rounded-xl">
        <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M8.25 3v1.5M4.5 8.25H3m1.5 0h1.5m10.5 0h1.5m-1.5 0h-1.5m-10.5 0v1.5m0 0v1.5m0 4.5H3m1.5 7.5v-1.5m0 0v-1.5m15 0v1.5m0 0H21m-1.5 0h-1.5m1.5-4.5H21M6 18.75h.008v.008H6v-.008zm0-4.5h.008v.008H6v-.008zm0-4.5h.008v.008H6V9.75zm12 9h.008v.008H18v-.008zm0-4.5h.008v.008H18v-.008zm0-4.5h.008v.008H18V9.75z"
          />
        </svg>
      </span>
      <h2 class="text-base font-bold sm:text-lg">مشخصات سیستم و شتاب‌دهی</h2>
    </div>

    <dl class="grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
      <div class="flex items-baseline justify-between gap-2 border-b border-slate-200/70 py-2.5 dark:border-white/5">
        <dt class="text-slate-500 dark:text-slate-400">هسته پردازنده (منطقی)</dt>
        <dd dir="ltr" class="font-semibold text-slate-700 dark:text-slate-200">{{ report.cores ?? 'نامشخص' }}</dd>
      </div>
      <div class="flex items-baseline justify-between gap-2 border-b border-slate-200/70 py-2.5 dark:border-white/5">
        <dt class="text-slate-500 dark:text-slate-400">حافظه تقریبی</dt>
        <dd dir="ltr" class="font-semibold text-slate-700 dark:text-slate-200">
          {{ report.memoryGb ? report.memoryGb + ' GB' : 'گزارش نمی‌شود' }}
        </dd>
      </div>
      <div class="col-span-1 flex flex-col gap-1 border-b border-slate-200/70 py-2.5 dark:border-white/5 sm:col-span-2">
        <dt class="text-slate-500 dark:text-slate-400">کارت گرافیک</dt>
        <dd dir="ltr" class="break-all text-sm font-semibold text-slate-700 dark:text-slate-200">{{ gpuName }}</dd>
      </div>
      <div class="flex items-baseline justify-between gap-2 border-b border-slate-200/70 py-2.5 dark:border-white/5">
        <dt class="text-slate-500 dark:text-slate-400">کارت گرافیک</dt>
        <dd
          class="font-semibold"
          :class="report.gpu.usable ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'"
        >
          {{ report.gpu.usable ? 'فعال' : 'در دسترس نیست' }}
        </dd>
      </div>
      <div class="flex items-baseline justify-between gap-2 border-b border-slate-200/70 py-2.5 dark:border-white/5">
        <dt class="text-slate-500 dark:text-slate-400">چندرشته‌ای پردازنده</dt>
        <dd class="font-semibold">{{ report.crossOriginIsolated ? 'فعال' : 'غیرفعال' }}</dd>
      </div>
    </dl>

    <div class="overflow-x-auto rounded-2xl border border-slate-200/80 dark:border-white/10">
      <table class="w-full text-sm">
        <thead class="bg-slate-50/80 text-xs dark:bg-white/5">
          <tr class="text-slate-500 dark:text-slate-400">
            <th class="px-4 py-3 text-start font-semibold">ابزار</th>
            <th class="px-4 py-3 text-start font-semibold">موتور اجرا</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-200/80 dark:divide-white/5">
          <tr>
            <td class="px-4 py-3">جداسازی صدا</td>
            <td class="px-4 py-3 font-semibold">{{ splitterEngine }}</td>
          </tr>
          <tr>
            <td class="px-4 py-3">تبدیل متن به گفتار</td>
            <td class="px-4 py-3 font-semibold">پردازنده</td>
          </tr>
        </tbody>
      </table>
    </div>

    <p class="field-hint">
      جداسازی صدا ابتدا کارت گرافیک را امتحان می‌کند و در صورت نبودن به پردازنده برمی‌گردد. مدل گفتار فعلا همیشه روی پردازنده اجرا می‌شود.
    </p>

    <div class="card-soft space-y-3 p-4">
      <label class="flex flex-wrap items-center gap-3">
        <span class="text-sm font-semibold text-slate-700 dark:text-slate-200">مدت آهنگ (دقیقه)</span>
        <input
          v-model.number="minutes"
          type="number"
          min="1"
          max="60"
          class="input w-24 text-center"
        />
      </label>
      <div class="space-y-1.5">
        <p class="text-sm">
          <span class="font-semibold">جداسازی:</span>
          <span class="text-slate-600 dark:text-slate-300">{{ estimateText('splitter') }}</span>
        </p>
        <p class="field-hint">
          این تخمین فقط از اجراهای قبلی خودِ شما روی همین دستگاه ساخته می‌شود. اولین اجرا به‌خاطر دانلود مدل کندتر است.
        </p>
      </div>
    </div>

    <details
      v-if="!report.gpu.usable"
      class="callout callout-warn group space-y-3"
    >
      <summary class="cursor-pointer list-none select-none font-semibold">
        <span class="flex items-start gap-2">
          <svg
            class="mt-1 h-4 w-4 shrink-0 transition-transform group-open:rotate-90"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
          </svg>
          کارت گرافیک استفاده نمی‌شود: {{ report.gpu.problem ? PROBLEM_TEXT[report.gpu.problem] : '' }}
        </span>
      </summary>
      <ol class="space-y-2.5 text-xs leading-6 sm:text-sm">
        <li class="flex gap-2">
          <span class="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-amber-200/80 text-[11px] font-bold text-amber-900 dark:bg-amber-800/60 dark:text-amber-100">1</span>
          <span>سیستم را به‌روز کنید: Chrome ۱۱۳+ (اندروید: ۱۲۱+ با اندروید ۱۲+).</span>
        </li>
        <li class="flex gap-2">
          <span class="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-amber-200/80 text-[11px] font-bold text-amber-900 dark:bg-amber-800/60 dark:text-amber-100">2</span>
          <span>
            در Chrome به
            <code class="rounded-md bg-amber-100/80 px-1.5 py-0.5 font-mono text-[11px] dark:bg-amber-900/50">chrome://settings/system</code>
            بروید و «Use graphics acceleration» را روشن کنید.
          </span>
        </li>
        <li class="flex gap-2">
          <span class="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-amber-200/80 text-[11px] font-bold text-amber-900 dark:bg-amber-800/60 dark:text-amber-100">3</span>
          <span>
            صفحه
            <code class="rounded-md bg-amber-100/80 px-1.5 py-0.5 font-mono text-[11px] dark:bg-amber-900/50">chrome://gpu</code>
            را بررسی کنید. اگر «disabled via blocklist» بود، پرچم
            <code class="rounded-md bg-amber-100/80 px-1.5 py-0.5 font-mono text-[11px] dark:bg-amber-900/50">chrome://flags/#enable-unsafe-webgpu</code>
            را فعال کنید.
          </span>
        </li>
        <li class="flex gap-2">
          <span class="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-amber-200/80 text-[11px] font-bold text-amber-900 dark:bg-amber-800/60 dark:text-amber-100">4</span>
          <span>
            پرچم
            <code class="rounded-md bg-amber-100/80 px-1.5 py-0.5 font-mono text-[11px] dark:bg-amber-900/50">chrome://flags/#ignore-gpu-blocklist</code>
            را فعال کنید. در لینوکس پرچم
            <code class="rounded-md bg-amber-100/80 px-1.5 py-0.5 font-mono text-[11px] dark:bg-amber-900/50">chrome://flags/#enable-vulkan</code>
            هم لازم است.
          </span>
        </li>
        <li class="flex gap-2">
          <span class="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-amber-200/80 text-[11px] font-bold text-amber-900 dark:bg-amber-800/60 dark:text-amber-100">5</span>
          <span>درایور کارت گرافیک را به‌روز کنید.</span>
        </li>
        <li class="flex gap-2">
          <span class="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-amber-200/80 text-[11px] font-bold text-amber-900 dark:bg-amber-800/60 dark:text-amber-100">6</span>
          <span>
            Firefox: در
            <code class="rounded-md bg-amber-100/80 px-1.5 py-0.5 font-mono text-[11px] dark:bg-amber-900/50">about:config</code>
            مقدار <code class="font-mono text-[11px]">dom.webgpu.enabled</code> را true کنید.
          </span>
        </li>
        <li class="flex gap-2">
          <span class="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-amber-200/80 text-[11px] font-bold text-amber-900 dark:bg-amber-800/60 dark:text-amber-100">7</span>
          <span>در لپ‌تاپ دو کارت گرافیک، سیستم را روی کارت قوی‌تر بگذارید.</span>
        </li>
      </ol>
    </details>
  </div>
</template>
