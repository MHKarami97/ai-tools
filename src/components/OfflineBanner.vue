<script setup lang="ts">
import { useOnlineStatus } from '@/composables/useOnlineStatus'

const { isOnline } = useOnlineStatus()
</script>

<template>
  <div
    v-if="!isOnline"
    role="status"
    class="border-b border-amber-300/60 bg-amber-50/90 px-4 py-2.5 text-center text-xs text-amber-900 backdrop-blur dark:border-amber-400/20 dark:bg-amber-950/40 dark:text-amber-200 sm:text-sm"
  >
    <span class="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
      <svg class="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          d="M8.288 15.038a5.25 5.25 0 017.424 0M5.106 11.856c3.807-3.808 9.98-3.808 13.788 0M1.924 8.674c5.565-5.565 14.587-5.565 20.152 0M12.53 18.22l-.53.53-.53-.53a.75.75 0 011.06 0z"
        />
      </svg>
      اینترنت قطع است. مدل‌های دانلودشده همچنان کار می‌کنند.
      <RouterLink to="/offline" class="font-bold underline decoration-amber-400 underline-offset-4 hover:text-amber-700 dark:hover:text-amber-100">
        جزئیات
      </RouterLink>
    </span>
  </div>
</template>
