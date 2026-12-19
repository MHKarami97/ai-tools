<script setup lang="ts">
import HistoryList from '@/components/HistoryList.vue'
</script>

<template>
  <section class="space-y-2">
    <header class="flex items-start gap-3.5">
      <span class="icon-tile tile-emerald mt-0.5">
        <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      </span>
      <div>
        <h1 class="page-title">تاریخچه</h1>
        <p class="page-subtitle">
          همه کارهای انجام‌شده در یک‌جا. روی «باز کردن / ادامه» بزنید تا برای ویرایش یا ادامه کار باز شود.
        </p>
      </div>
    </header>
    <HistoryList title="همه ابزارها" source-label="نام" />
  </section>
</template>
