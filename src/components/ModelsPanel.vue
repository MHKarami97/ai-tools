<script setup lang="ts">
import { onMounted } from 'vue'
import { formatBytes } from '@/lib/format'
import { modelManager } from '@/lib/models/manager'
import { stateLabel } from '@/lib/models/useModel'
import type { ModelSnapshot } from '@/lib/models/types'

onMounted(() => {
  void modelManager.init()
})

async function start(model: ModelSnapshot): Promise<void> {
  try {
    if (model.state === 'paused' || model.state === 'error') await modelManager.resume(model.definition.id)
    else await modelManager.download(model.definition.id)
  } catch {
    // Error is shown from the snapshot.
  }
}

async function remove(model: ModelSnapshot): Promise<void> {
  const tools = model.definition.tools.map((tool) => tool.label).join('، ')
  const warning = tools ? `\nابزارهای وابسته: ${tools}\nپس از حذف، این ابزارها تا دانلود دوباره کار نمی‌کنند.` : ''
  if (!window.confirm(`مدل «${model.definition.name}» حذف شود؟${warning}`)) return
  await modelManager.delete(model.definition.id)
}
</script>

<template>
  <section class="space-y-4">
    <div>
      <span class="eyebrow">مدل‌های مشترک</span>
      <h2 class="section-title mt-1">مدیریت مدل‌های ابزارهای هوش مصنوعی</h2>
      <p class="mt-1 text-xs leading-6 text-slate-500 dark:text-slate-400">
        هر مدل یک‌بار دانلود می‌شود و ابزارهای مشترک از همان نسخه استفاده می‌کنند. وضعیت، مجوز و ابزارهای وابسته در این بخش نمایش داده می‌شود.
      </p>
    </div>

    <p v-if="modelManager.snapshots.value.length === 0" class="card p-6 text-center text-sm text-slate-500 dark:text-slate-400">
      هنوز مدل مشترکی ثبت نشده است.
    </p>

    <article v-for="model in modelManager.snapshots.value" :key="model.definition.id" class="card space-y-4 p-5 sm:p-6">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <h3 class="text-base font-bold">{{ model.definition.name }}</h3>
            <span class="badge" :class="model.state === 'error' ? 'badge-amber' : 'badge-muted'">{{ stateLabel(model.state) }}</span>
          </div>
          <p class="mt-1 text-sm leading-7 text-slate-600 dark:text-slate-400">{{ model.definition.description }}</p>
        </div>
        <span class="badge badge-muted" dir="ltr">{{ formatBytes(model.downloadedBytes || model.definition.approxSize) }}</span>
      </div>

      <dl class="grid gap-2 text-xs text-slate-600 dark:text-slate-400 sm:grid-cols-2">
        <div class="flex gap-2">
          <dt class="font-bold text-slate-700 dark:text-slate-300">شناسه:</dt>
          <dd dir="ltr">{{ model.definition.id }}</dd>
        </div>
        <div class="flex gap-2">
          <dt class="font-bold text-slate-700 dark:text-slate-300">نسخه:</dt>
          <dd dir="ltr">{{ model.definition.version }}</dd>
        </div>
        <div v-if="!model.definition.hideLicense" class="flex gap-2">
          <dt class="font-bold text-slate-700 dark:text-slate-300">مجوز:</dt>
          <dd>
            <a class="underline decoration-dotted underline-offset-4" :href="model.definition.license.url" target="_blank" rel="noopener noreferrer">
              {{ model.definition.license.name }}
            </a>
            <span v-if="!model.definition.license.commercial"> (غیرتجاری)</span>
          </dd>
        </div>
        <div class="flex gap-2">
          <dt class="font-bold text-slate-700 dark:text-slate-300">پردازش:</dt>
          <dd dir="ltr">{{ model.definition.backends.join(' / ').toUpperCase() }}</dd>
        </div>
        <div class="flex gap-2">
          <dt class="font-bold text-slate-700 dark:text-slate-300">سخت‌افزار:</dt>
          <dd>{{ model.definition.hardware }}</dd>
        </div>
        <div class="flex gap-2">
          <dt class="font-bold text-slate-700 dark:text-slate-300">یکپارچگی:</dt>
          <dd>{{ model.definition.integrity === 'size' ? 'بررسی اندازه فایل‌ها' : 'بدون بررسی' }}</dd>
        </div>
        <div class="flex gap-2 sm:col-span-2">
          <dt class="font-bold text-slate-700 dark:text-slate-300">ابزارهای وابسته:</dt>
          <dd>{{ model.definition.tools.map((tool) => tool.label).join('، ') || '—' }}</dd>
        </div>
      </dl>

      <p v-if="!model.definition.hideLicense && !model.definition.license.commercial" class="callout callout-warn text-xs leading-6">
        {{ model.definition.license.note ?? 'این مدل فقط برای استفاده غیرتجاری مجاز است.' }}
      </p>

      <div v-if="model.progress" class="space-y-2">
        <div class="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
          <span class="truncate" dir="ltr">{{ model.progress.file }}</span>
          <span dir="ltr">{{ model.progress.percent }}%</span>
        </div>
        <div class="progress-track">
          <div class="progress-bar" :style="{ width: model.progress.percent + '%' }" />
        </div>
      </div>

      <p v-if="model.error" role="alert" class="callout callout-error text-xs leading-6">{{ model.error }}</p>

      <div class="flex flex-wrap gap-2">
        <button
          v-if="model.state === 'not-downloaded' || model.state === 'paused' || model.state === 'error'"
          type="button"
          class="btn btn-primary btn-sm"
          @click="start(model)"
        >
          {{ model.state === 'not-downloaded' ? 'دانلود' : model.state === 'paused' ? 'ادامه' : 'تلاش دوباره' }}
        </button>
        <button v-if="model.state === 'downloading'" type="button" class="btn btn-secondary btn-sm" @click="modelManager.pause(model.definition.id)">
          توقف موقت
        </button>
        <button
          v-if="model.state === 'downloaded' || model.state === 'ready' || model.state === 'paused' || model.state === 'error'"
          type="button"
          class="btn btn-danger btn-sm"
          :disabled="!model.definition.deletable"
          @click="remove(model)"
        >
          حذف مدل
        </button>
      </div>
    </article>
  </section>
</template>
