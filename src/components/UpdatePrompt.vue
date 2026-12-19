<script setup lang="ts">
import { pwaUpdater } from '@/lib/registerServiceWorker'

const needRefresh = pwaUpdater.needRefresh
</script>

<template>
  <div
    v-if="needRefresh"
    role="alert"
    class="update-toast fixed inset-x-4 z-50 mx-auto flex max-w-lg flex-col gap-3 rounded-2xl border border-emerald-500/25 bg-white/95 p-4 text-sm shadow-2xl shadow-slate-900/15 backdrop-blur-xl dark:bg-slate-900/95 dark:shadow-black/40 sm:flex-row sm:items-center sm:justify-between"
  >
    <span class="flex items-start gap-2.5 leading-7 text-slate-700 dark:text-slate-200">
      <svg class="mt-1 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z"
        />
      </svg>
      نسخه جدید سایت آماده است. برای استفاده از آن، صفحه را بروزرسانی کنید.
    </span>
    <span class="flex shrink-0 gap-2">
      <button type="button" class="btn btn-primary btn-sm flex-1 sm:flex-none" @click="pwaUpdater.apply()">
        بروزرسانی
      </button>
      <button
        type="button"
        class="btn btn-secondary btn-sm flex-1 sm:flex-none"
        @click="pwaUpdater.dismiss()"
      >
        بعدا
      </button>
    </span>
  </div>
</template>
