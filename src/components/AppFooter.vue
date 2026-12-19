<script setup lang="ts">
const toolLinks = [
  { to: '/tts', label: 'تبدیل متن به گفتار' },
  { to: '/stt', label: 'تبدیل ویس به متن' },
  { to: '/splitter', label: 'جداسازی صدا' },
  { to: '/history', label: 'تاریخچه' },
  { to: '/settings', label: 'تنظیمات' },
  { to: '/about', label: 'درباره ما' },
]
</script>

<template>
  <footer class="mt-auto hidden border-t border-slate-200/70 bg-white/50 backdrop-blur-xl dark:border-white/5 dark:bg-slate-950/40 lg:block">
    <div class="shell py-8" style="padding-bottom: calc(2rem + env(safe-area-inset-bottom))">
      <div class="flex flex-col gap-7 md:flex-row md:items-start md:justify-between">
        <div class="max-w-sm">
          <RouterLink to="/" class="inline-flex items-center gap-2.5" aria-label="AI Tools">
            <span class="icon-tile tile-emerald h-10 w-10 rounded-xl">
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456z"
                />
              </svg>
            </span>
            <span class="flex flex-col leading-tight">
              <span class="text-base font-extrabold text-slate-900 dark:text-white" dir="ltr">AI Tools</span>
              <span class="text-[11px] text-slate-500 dark:text-slate-400">ابزارهای هوش مصنوعی آفلاین</span>
            </span>
          </RouterLink>
          <p class="mt-4 text-xs leading-7 text-slate-600 dark:text-slate-400">
            تبدیل متن به گفتار فارسی، تبدیل ویس به متن و جداسازی صدای خواننده از موسیقی؛ کاملاً داخل سیستم،
            بدون آپلود فایل و با حفظ حریم خصوصی.
          </p>
        </div>

        <nav class="grid grid-cols-2 gap-x-8 gap-y-2.5 text-sm sm:grid-cols-3 md:max-w-md" aria-label="پیوندهای پانوشت">
          <RouterLink
            v-for="link in toolLinks"
            :key="link.to"
            :to="link.to"
            class="w-fit text-slate-600 transition-colors hover:text-emerald-600 dark:text-slate-300 dark:hover:text-emerald-300"
          >
            {{ link.label }}
          </RouterLink>
        </nav>
      </div>

      <div
        class="mt-7 flex flex-col gap-3 border-t border-slate-200/70 pt-5 text-xs text-slate-500 dark:border-white/5 dark:text-slate-400 sm:flex-row sm:items-center sm:justify-between"
      >
        <p class="leading-6">
          ساخته‌شده توسط
          <a
            href="https://mhkarami97.ir"
            target="_blank"
            rel="noopener noreferrer"
            class="font-semibold text-slate-700 transition-colors hover:text-emerald-600 dark:text-slate-200 dark:hover:text-emerald-300"
            >محمدحسین کرمی</a
          >
          <span class="mx-1">·</span>
          <a
            href="https://mhkarami97.ir"
            target="_blank"
            rel="noopener noreferrer"
            class="transition-colors hover:text-emerald-600 dark:hover:text-emerald-300"
            dir="ltr"
            >mhkarami97.ir</a
          >
        </p>
        <span class="badge badge-muted w-fit">
          <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z"
            />
          </svg>
          پردازش محلی و خصوصی
        </span>
      </div>
    </div>
  </footer>
</template>
