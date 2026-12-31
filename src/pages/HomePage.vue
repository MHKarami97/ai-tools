<script setup lang="ts">
import { categories } from '@/config/categories'
import { features } from '@/config/features'
import { metaFor } from '@/config/toolMeta'

const arrowPath = 'M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18'

const toolGroups = categories.map((category) => ({
  category,
  tools: category.tools
    .map((name) => features.find((feature) => feature.name === name))
    .filter((feature): feature is (typeof features)[number] => Boolean(feature)),
}))

const trustChips = [
  'بدون آپلود فایل',
  'پردازش روی کارت گرافیک یا پردازندهٔ دستگاه',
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
          ابزارهای صدا و گفتار، متن و زبان، سند و فایل و تصویر و بینایی؛
          مدل‌ها فقط با درخواست شما دانلود می‌شوند و همه پردازش‌ها روی دستگاه خودتان انجام می‌شود.
        </p>

        <div class="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <RouterLink to="/tinytranslate" class="btn btn-primary w-full sm:w-auto">
            شروع ترجمه متن و گفتار
            <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" :d="arrowPath" />
            </svg>
          </RouterLink>
          <RouterLink to="/splitter" class="btn btn-secondary w-full sm:w-auto">
            جداسازی صدای خواننده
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

    <div class="space-y-10 sm:space-y-12">
      <section v-for="group in toolGroups" :key="group.category.id" class="space-y-5">
        <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div class="flex items-start gap-3">
            <span class="icon-tile mt-0.5" :class="group.category.tile">
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path
                  v-for="(d, index) in group.category.paths"
                  :key="index"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  :d="d"
                />
              </svg>
            </span>
            <div>
              <span class="eyebrow">دسته‌بندی</span>
              <h2 class="section-title mt-1">{{ group.category.label }}</h2>
              <p class="mt-1 text-xs leading-6 text-slate-500 dark:text-slate-400 sm:text-sm">
                {{ group.category.description }}
              </p>
            </div>
          </div>
          <RouterLink
            :to="group.category.path"
            class="btn btn-secondary btn-sm shrink-0 self-start sm:self-auto"
          >
            صفحه {{ group.category.label }}
            <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" :d="arrowPath" />
            </svg>
          </RouterLink>
        </div>

        <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <RouterLink
            v-for="action in group.tools"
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
                <path stroke-linecap="round" stroke-linejoin="round" :d="arrowPath" />
              </svg>
            </span>
          </RouterLink>

          <RouterLink
            v-if="group.category.id === 'audio'"
            :to="{ name: 'splitter', hash: '#lyric-video' }"
            class="card group relative flex h-full flex-col overflow-hidden p-5 transition duration-300 hover:-translate-y-1 hover:border-amber-300/80 hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 sm:p-6 dark:hover:border-amber-400/30"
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
                <path stroke-linecap="round" stroke-linejoin="round" :d="arrowPath" />
              </svg>
            </span>
          </RouterLink>
        </div>
      </section>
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
          <path stroke-linecap="round" stroke-linejoin="round" :d="arrowPath" />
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
