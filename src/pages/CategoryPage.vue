<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import PageStub from '@/components/PageStub.vue'
import { categories, categoryByName } from '@/config/categories'
import { features } from '@/config/features'
import { metaFor } from '@/config/toolMeta'

const route = useRoute()

const category = computed(() => categoryByName(typeof route.name === 'string' ? route.name : ''))

const tools = computed(() => {
  const active = category.value
  if (!active) return []
  return active.tools
    .map((name) => features.find((feature) => feature.name === name))
    .filter((feature): feature is (typeof features)[number] => Boolean(feature))
})

const arrowPath = 'M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18'
</script>

<template>
  <PageStub
    v-if="category"
    :title="category.label"
    :description="category.description"
    :icon="category.paths"
    :tile="category.tile"
  >
    <nav aria-label="دسته‌بندی ابزارها" class="flex flex-wrap gap-2">
      <RouterLink
        v-for="item in categories"
        :key="item.id"
        :to="item.path"
        class="rounded-full border px-4 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        :class="
          item.id === category.id
            ? 'border-emerald-500 bg-emerald-500 text-white shadow-sm shadow-emerald-600/25 dark:border-emerald-400 dark:bg-emerald-400 dark:text-emerald-950'
            : 'border-slate-200 bg-white/70 text-slate-600 hover:border-emerald-300 hover:text-emerald-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:border-emerald-400/40 dark:hover:text-emerald-300'
        "
        :aria-current="item.id === category.id ? 'page' : undefined"
      >
        {{ item.label }}
      </RouterLink>
    </nav>

    <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      <RouterLink
        v-for="tool in tools"
        :key="tool.name"
        :to="tool.path"
        class="card group relative flex h-full flex-col overflow-hidden p-5 transition duration-300 hover:-translate-y-1 hover:border-emerald-300/80 hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 sm:p-6 dark:hover:border-emerald-400/30"
      >
        <div
          class="pointer-events-none absolute -left-10 -top-10 h-28 w-28 rounded-full bg-emerald-400/10 blur-2xl transition duration-300 group-hover:bg-emerald-400/25"
          aria-hidden="true"
        />
        <div class="relative flex items-start justify-between gap-3">
          <span class="icon-tile" :class="metaFor(tool.name).tile">
            <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
              <path
                v-for="(d, index) in metaFor(tool.name).paths"
                :key="index"
                stroke-linecap="round"
                stroke-linejoin="round"
                :d="d"
              />
            </svg>
          </span>
          <span class="badge badge-muted">آفلاین</span>
        </div>
        <h2 class="relative mt-4 text-base font-bold text-slate-900 dark:text-white">
          {{ tool.label }}
        </h2>
        <p class="relative mt-2 flex-1 text-sm leading-7 text-slate-600 dark:text-slate-400">
          {{ tool.description }}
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
        v-if="category.id === 'audio'"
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
        <h2 class="relative mt-4 text-base font-bold text-slate-900 dark:text-white">
          ساخت ویدئو از صدای خواننده
        </h2>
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
  </PageStub>
</template>
