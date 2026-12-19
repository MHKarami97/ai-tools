<script setup lang="ts">
import PageStub from '@/components/PageStub.vue'
import { useOnlineStatus } from '@/composables/useOnlineStatus'

const { isOnline } = useOnlineStatus()

const offlineIcon = [
  'M8.288 15.038a5.25 5.25 0 017.424 0M5.106 11.856c3.807-3.808 9.98-3.808 13.788 0M1.924 8.674c5.565-5.565 14.587-5.565 20.152 0M12.53 18.22l-.53.53-.53-.53a.75.75 0 011.06 0z',
]
</script>

<template>
  <PageStub
    title="شما آفلاین هستید"
    description="برنامه بدون اینترنت باز می‌شود، اما مدلی که هنوز دانلود نشده نیاز به اتصال دارد. مدل‌های دانلود شده در حافظه سیستم ذخیره شده‌اند و آفلاین کار می‌کنند."
    :icon="offlineIcon"
    tile="tile-amber"
  >
    <div class="card space-y-5 p-5 sm:p-6">
      <div class="flex flex-wrap items-center gap-2.5 text-sm">
        <span class="text-slate-600 dark:text-slate-300">وضعیت شبکه:</span>
        <span class="badge" :class="isOnline ? '' : 'badge-amber'">
          <span
            class="h-2 w-2 rounded-full"
            :class="isOnline ? 'bg-emerald-500' : 'bg-amber-500'"
            aria-hidden="true"
          />
          {{ isOnline ? 'آنلاین' : 'آفلاین' }}
        </span>
      </div>
      <div class="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
        <button type="button" class="btn btn-primary w-full sm:w-auto" @click="$router.go(0)">
          <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"
            />
          </svg>
          تلاش دوباره
        </button>
        <RouterLink to="/" class="btn btn-secondary w-full sm:w-auto">
          بازگشت به خانه
        </RouterLink>
      </div>
    </div>
  </PageStub>
</template>
