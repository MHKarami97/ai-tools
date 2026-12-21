<script setup lang="ts">
import { features } from '@/config/features'

interface ToolMeta {
  paths: string[]
  tile: string
}

const quickActions = features.filter(
  (feature) => feature.showInHome && feature.name !== 'home',
)

const toolMeta: Record<string, ToolMeta> = {
  tts: {
    tile: 'tile-emerald',
    paths: [
      'M19.114 5.636a9 9 0 010 12.728M16.463 8.288a5.25 5.25 0 010 7.424M6.75 8.25l4.72-4.72a.75.75 0 011.28.53v15.88a.75.75 0 01-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.01 9.01 0 012.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75z',
    ],
  },
  stt: {
    tile: 'tile-sky',
    paths: [
      'M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z',
    ],
  },
  splitter: {
    tile: 'tile-violet',
    paths: [
      'M9 9l10.5-3m0 6.553v3.75a2.25 2.25 0 01-1.632 2.163l-1.32.377a1.803 1.803 0 11-.99-3.467l2.31-.66a2.25 2.25 0 001.632-2.163zm0 0V2.25L9 5.25v10.303m0 0v3.75a2.25 2.25 0 01-1.632 2.163l-1.32.377a1.803 1.803 0 01-.99-3.467l2.31-.66A2.25 2.25 0 009 15.553z',
    ],
  },
  normalizer: {
    tile: 'tile-emerald',
    paths: [
      'M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0115.75 21H5.25A2.25 2.25 0 013 18.75V8.25A2.25 2.25 0 015.25 6H10',
    ],
  },
  spellcheck: {
    tile: 'tile-sky',
    paths: [
      'M4.5 12.75l6 6 9-13.5',
    ],
  },
  bgremove: {
    tile: 'tile-violet',
    paths: [
      'M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25z',
    ],
  },
  depth: {
    tile: 'tile-amber',
    paths: [
      'M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z',
      'M15 12a3 3 0 11-6 0 3 3 0 016 0z',
    ],
  },
  tinyava: {
    tile: 'tile-emerald',
    paths: [
      'M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z',
    ],
  },
  semsearch: {
    tile: 'tile-sky',
    paths: [
      'M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z',
    ],
  },
  similarity: {
    tile: 'tile-violet',
    paths: [
      'M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5',
    ],
  },
  classify: {
    tile: 'tile-amber',
    paths: ['M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z'],
  },
  summarize: {
    tile: 'tile-sky',
    paths: ['M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25H12'],
  },
  rewrite: {
    tile: 'tile-violet',
    paths: ['M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125'],
  },
  grammar: {
    tile: 'tile-emerald',
    paths: ['M4.5 12.75l6 6 9-13.5'],
  },
  ocr: {
    tile: 'tile-sky',
    paths: ['M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h10.5m4.5 0h.008v.008H18v-.008z'],
  },
  upscale: {
    tile: 'tile-emerald',
    paths: ['M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15'],
  },
  diarize: {
    tile: 'tile-amber',
    paths: ['M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z'],
  },
  segment: {
    tile: 'tile-violet',
    paths: ['M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z'],
  },
  denoise: {
    tile: 'tile-sky',
    paths: ['M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z'],
  },
  translate: {
    tile: 'tile-emerald',
    paths: ['m10.5 21 5.25-11.25L21 21m-9-3h7.5M3 5.25A2.25 2.25 0 0 1 5.25 3h4.5A2.25 2.25 0 0 1 12 5.25v4.5A2.25 2.25 0 0 1 9.75 12h-4.5A2.25 2.25 0 0 1 3 9.75v-4.5Z'],
  },
  'lyric-video': {
    tile: 'tile-amber',
    paths: [
      'M6 20.25h12m-7.5-3v3m3-3v3m-10.125-3h17.25c.621 0 1.125-.504 1.125-1.125V4.875c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125z',
      'M15.75 9.75L10.5 12l5.25 2.25V9.75z',
    ],
  },
}

const defaultMeta: ToolMeta = {
  tile: 'tile-emerald',
  paths: [
    'M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z',
  ],
}

const trustChips = [
  'بدون آپلود فایل',
  'پردازش WebGPU و WASM',
  'قابل نصب روی موبایل',
  'رایگان و متن‌باز',
]

const quickLinks = [
  {
    to: '/settings',
    title: 'تنظیمات',
    desc: 'مدیریت مدل‌ها و فضای ذخیره‌سازی',
    tile: 'tile-soft',
    paths: [
      'M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75',
    ],
  },
  {
    to: '/history',
    title: 'تاریخچه',
    desc: 'ادامه یا ویرایش کارهای قبلی',
    tile: 'tile-soft',
    paths: ['M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z'],
  },
]

function metaFor(name: string): ToolMeta {
  return toolMeta[name] ?? defaultMeta
}
</script>

<template>
  <section class="space-y-10 sm:space-y-12">
    <div
      class="card relative overflow-hidden border-white/70 bg-gradient-to-br from-white/95 via-white/85 to-emerald-50/80 p-6 sm:p-9 lg:p-12 dark:border-white/10 dark:from-slate-900/85 dark:via-slate-900/75 dark:to-emerald-950/40"
    >
      <div class="pointer-events-none absolute inset-0" aria-hidden="true">
        <div class="absolute -left-16 -top-20 h-64 w-64 rounded-full bg-emerald-400/25 blur-3xl dark:bg-emerald-400/10" />
        <div class="absolute -bottom-24 right-1/4 h-64 w-64 rounded-full bg-sky-400/20 blur-3xl dark:bg-sky-400/10" />
        <div class="absolute left-1/3 top-1/2 h-40 w-40 rounded-full bg-teal-300/20 blur-2xl dark:bg-teal-400/10" />
      </div>

      <div class="relative max-w-3xl">
        <span class="badge">
          <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z"
            />
          </svg>
          کاملاً آفلاین · پردازش درون سیستم
        </span>

        <h1 class="mt-5 text-3xl font-black leading-[1.3] tracking-tight text-slate-900 dark:text-white sm:text-4xl lg:text-5xl lg:leading-[1.25]">
          ابزارهای هوش مصنوعی
          <span class="block bg-gradient-to-l from-emerald-600 via-teal-500 to-sky-500 bg-clip-text text-transparent dark:from-emerald-300 dark:via-teal-300 dark:to-sky-300">
            آفلاین، سریع و خصوصی
          </span>
        </h1>

        <p class="mt-4 max-w-2xl text-sm leading-8 text-slate-600 dark:text-slate-300 sm:text-base sm:leading-9">
          تبدیل متن به گفتار فارسی با کلون صدا، تبدیل ویس به متن و جداسازی صدای خواننده از موسیقی؛
          مدل‌ها فقط با درخواست شما دانلود می‌شوند و همه پردازش‌ها روی دستگاه خودتان انجام می‌شود.
        </p>

        <div class="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <RouterLink to="/tts" class="btn btn-primary w-full sm:w-auto">
            شروع تبدیل متن به گفتار
            <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
            </svg>
          </RouterLink>
          <RouterLink to="/stt" class="btn btn-secondary w-full sm:w-auto">
            تبدیل ویس به متن
          </RouterLink>
        </div>

        <ul class="mt-8 flex flex-wrap gap-2">
          <li v-for="chip in trustChips" :key="chip" class="badge badge-muted text-xs">
            <svg class="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
            </svg>
            {{ chip }}
          </li>
        </ul>
      </div>
    </div>

    <div>
      <div class="mb-5 flex flex-col gap-2 sm:mb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span class="eyebrow">ابزارها</span>
          <h2 class="section-title mt-1">چه کاری می‌توانید انجام دهید؟</h2>
        </div>
        <p class="text-xs text-slate-500 dark:text-slate-400 sm:text-sm">
          بدون نصب نرم‌افزار، مستقیم در سیستم
        </p>
      </div>

      <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <RouterLink
          v-for="action in quickActions"
          :key="action.name"
          :to="action.path"
          class="card group relative flex h-full flex-col overflow-hidden p-5 transition duration-300 hover:-translate-y-1 hover:border-emerald-300/80 hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 sm:p-6 dark:hover:border-emerald-400/30"
        >
          <div
            class="pointer-events-none absolute -left-10 -top-10 h-28 w-28 rounded-full bg-emerald-400/10 blur-2xl transition duration-300 group-hover:bg-emerald-400/25"
            aria-hidden="true"
          />
          <div class="relative flex items-start justify-between gap-3">
            <span class="icon-tile" :class="metaFor(action.name).tile">
              <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <path
                  v-for="(d, index) in metaFor(action.name).paths"
                  :key="index"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  :d="d"
                />
              </svg>
            </span>
            <span class="badge badge-muted">آفلاین</span>
          </div>
          <h3 class="relative mt-4 text-base font-bold text-slate-900 dark:text-white">
            {{ action.label }}
          </h3>
          <p class="relative mt-2 flex-1 text-sm leading-7 text-slate-600 dark:text-slate-400">
            {{ action.description }}
          </p>
          <span class="relative mt-5 inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
            شروع کنید
            <svg
              class="h-4 w-4 transition-transform duration-200 group-hover:-translate-x-1"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              stroke-width="2"
              aria-hidden="true"
            >
              <path stroke-linecap="round" stroke-linejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
            </svg>
          </span>
        </RouterLink>

        <RouterLink
          :to="{ name: 'splitter', hash: '#lyric-video' }"
          class="card group relative flex h-full flex-col overflow-hidden p-5 transition duration-300 hover:-translate-y-1 hover:border-emerald-300/80 hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 sm:p-6 dark:hover:border-emerald-400/30"
        >
          <div
            class="pointer-events-none absolute -left-10 -top-10 h-28 w-28 rounded-full bg-amber-400/10 blur-2xl transition duration-300 group-hover:bg-amber-400/25"
            aria-hidden="true"
          />
          <div class="relative flex items-start justify-between gap-3">
            <span class="icon-tile" :class="metaFor('lyric-video').tile">
              <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <path
                  v-for="(d, index) in metaFor('lyric-video').paths"
                  :key="index"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  :d="d"
                />
              </svg>
            </span>
            <span class="badge badge-amber">جدید</span>
          </div>
          <h3 class="relative mt-4 text-base font-bold text-slate-900 dark:text-white">
            ساخت ویدئو از صدای خواننده
          </h3>
          <p class="relative mt-2 flex-1 text-sm leading-7 text-slate-600 dark:text-slate-400">
            صدای خواننده را جدا کنید، متن را استخراج کنید و ویدئوی متن‌دار بسازید.
          </p>
          <span class="relative mt-5 inline-flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-300">
            ورود به ابزار
            <svg
              class="h-4 w-4 transition-transform duration-200 group-hover:-translate-x-1"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              stroke-width="2"
              aria-hidden="true"
            >
              <path stroke-linecap="round" stroke-linejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
            </svg>
          </span>
        </RouterLink>
      </div>
    </div>

    <div class="grid gap-4 sm:grid-cols-2">
      <RouterLink
        v-for="link in quickLinks"
        :key="link.to"
        :to="link.to"
        class="card group flex items-center gap-4 p-4 transition duration-300 hover:-translate-y-0.5 hover:border-emerald-300/80 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 sm:p-5 dark:hover:border-emerald-400/30"
      >
        <span class="icon-tile h-11 w-11 rounded-xl" :class="link.tile">
          <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path
              v-for="(d, index) in link.paths"
              :key="index"
              stroke-linecap="round"
              stroke-linejoin="round"
              :d="d"
            />
          </svg>
        </span>
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-bold text-slate-900 dark:text-white">{{ link.title }}</span>
          <span class="mt-0.5 block text-xs leading-6 text-slate-500 dark:text-slate-400">{{ link.desc }}</span>
        </span>
        <svg
          class="h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 group-hover:-translate-x-1 group-hover:text-emerald-600 dark:group-hover:text-emerald-300"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width="2"
          aria-hidden="true"
        >
          <path stroke-linecap="round" stroke-linejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
        </svg>
      </RouterLink>
    </div>

    <p role="note" class="callout callout-warn flex items-start gap-3">
      <svg class="mt-1 h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
        />
      </svg>
      <span>
        <strong class="font-bold">توجه:</strong>
        همه پردازش‌ها به‌صورت محلی روی دستگاه شما انجام می‌شود؛ روی دستگاه‌ها و موبایل‌های ضعیف ممکن است کند باشد،
        اجرا نشود یا باعث هنگ دستگاه شود.
      </span>
    </p>
  </section>
</template>
