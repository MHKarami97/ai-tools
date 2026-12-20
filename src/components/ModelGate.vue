<script setup lang="ts">
import { computed } from 'vue'
import { formatBytes } from '@/lib/format'
import { stateLabel, useModel } from '@/lib/models/useModel'

const props = defineProps<{ modelId: string }>()

const model = useModel(props.modelId)
const snapshot = model.snapshot
const definition = computed(() => snapshot.value.definition)
const state = computed(() => snapshot.value.state)
const progress = computed(() => snapshot.value.progress)
const busy = computed(() => state.value === 'downloading' || state.value === 'loading')
const showSlot = computed(
  () => state.value === 'downloaded' || state.value === 'ready' || state.value === 'loading',
)

async function start(): Promise<void> {
  try {
    await model.download()
  } catch {
    // Error state is rendered from the manager snapshot.
  }
}
</script>

<template>
  <div v-if="!showSlot" class="card space-y-4 p-5 sm:p-6">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <span class="eyebrow">مدل موردنیاز</span>
        <h2 class="mt-1 text-base font-bold">{{ definition.name }}</h2>
        <p class="mt-1 text-sm leading-7 text-slate-600 dark:text-slate-400">{{ definition.description }}</p>
      </div>
      <span class="badge badge-muted">{{ formatBytes(definition.approxSize) }}</span>
    </div>

    <dl class="grid gap-2 text-xs text-slate-600 dark:text-slate-400 sm:grid-cols-2">
      <div class="flex gap-2">
        <dt class="font-bold text-slate-700 dark:text-slate-300">نسخه:</dt>
        <dd dir="ltr">{{ definition.version }}</dd>
      </div>
      <div class="flex gap-2">
        <dt class="font-bold text-slate-700 dark:text-slate-300">مجوز:</dt>
        <dd>
          <a class="underline decoration-dotted underline-offset-4" :href="definition.license.url" target="_blank" rel="noopener noreferrer">
            {{ definition.license.name }}
          </a>
        </dd>
      </div>
      <div class="flex gap-2">
        <dt class="font-bold text-slate-700 dark:text-slate-300">پردازش:</dt>
        <dd dir="ltr">{{ definition.backends.join(' / ').toUpperCase() }}</dd>
      </div>
      <div class="flex gap-2">
        <dt class="font-bold text-slate-700 dark:text-slate-300">سخت‌افزار:</dt>
        <dd>{{ definition.hardware }}</dd>
      </div>
    </dl>

    <p v-if="!definition.license.commercial" class="callout callout-warn text-xs leading-6">
      <strong class="font-bold">توجه مجوز:</strong>
      {{ definition.license.note ?? 'این مدل برای استفاده غیرتجاری منتشر شده است.' }}
    </p>

    <div v-if="busy && progress" class="space-y-2">
      <div class="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
        <span class="truncate" dir="ltr">{{ progress.file || stateLabel(state) }}</span>
        <span dir="ltr">{{ formatBytes(progress.loaded) }} / {{ formatBytes(progress.total) }} · {{ progress.percent }}%</span>
      </div>
      <div class="progress-track">
        <div class="progress-bar" :style="{ width: progress.percent + '%' }" />
      </div>
    </div>

    <p v-if="state === 'error' && snapshot.error" role="alert" class="callout callout-error text-xs leading-6">
      {{ snapshot.error }}
    </p>

    <div class="flex flex-wrap gap-2">
      <button
        v-if="state === 'not-downloaded' || state === 'error'"
        type="button"
        class="btn btn-primary"
        @click="start"
      >
        {{ state === 'error' ? 'تلاش دوباره برای دانلود' : 'دانلود مدل' }}
      </button>
      <button v-if="state === 'downloading'" type="button" class="btn btn-secondary" @click="model.pause()">
        توقف موقت
      </button>
      <button v-if="state === 'paused'" type="button" class="btn btn-primary" @click="start">
        ادامه دانلود
      </button>
      <button
        v-if="state === 'paused' || state === 'error'"
        type="button"
        class="btn btn-ghost btn-sm"
        @click="model.remove()"
      >
        حذف فایل‌های ناقص
      </button>
      <span v-if="state === 'loading'" class="text-xs text-slate-500 dark:text-slate-400">در حال بارگذاری مدل در حافظه...</span>
    </div>
    <p class="text-[11px] leading-5 text-slate-500 dark:text-slate-400">
      مدل فقط یک‌بار دانلود می‌شود و بین ابزارهای مشترک قابل استفاده است. همه پردازش‌ها روی دستگاه شما انجام می‌شود.
    </p>
  </div>
  <slot v-else />
</template>
