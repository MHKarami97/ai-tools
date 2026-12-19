<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import HistoryList from '@/components/HistoryList.vue'
import type { HistoryKind } from '@/lib/history/historyStore'

withDefaults(
  defineProps<{
    kind: HistoryKind
    historyTitle: string
    sourceLabel?: string
  }>(),
  { sourceLabel: 'نام' },
)

const route = useRoute()
const activeTab = ref<'tool' | 'history'>('tool')

watch(
  () => route.query.resume,
  (resume) => {
    if (resume) activeTab.value = 'tool'
  },
)
</script>

<template>
  <div>
    <div
      class="inline-flex w-full max-w-md rounded-2xl border border-slate-200/80 bg-slate-100/80 p-1.5 dark:border-white/10 dark:bg-white/5"
      role="tablist"
      aria-label="بخش‌های ابزار"
    >
      <button
        type="button"
        role="tab"
        :aria-selected="activeTab === 'tool'"
        class="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all sm:text-sm"
        :class="
          activeTab === 'tool'
            ? 'bg-white text-emerald-700 shadow-md dark:bg-slate-800 dark:text-emerald-300'
            : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
        "
        @click="activeTab = 'tool'"
      >
        <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M11.42 15.17L17.25 21A2.652 2.652 0 0021 17.25l-5.877-5.877M11.42 15.17l2.496-3.03c.317-.384.74-.626 1.208-.766M11.42 15.17l-4.655 5.653a2.548 2.548 0 11-3.586-3.586l6.837-5.63m5.108-.233c.55-.164 1.163-.188 1.743-.14a4.5 4.5 0 004.486-6.336l-3.276 3.277a3.004 3.004 0 01-2.25-2.25l3.276-3.276a4.5 4.5 0 00-6.336 4.486c.091 1.076-.071 2.264-.904 2.95l-.102.085m-1.745 1.437L5.909 7.5H4.5L2.25 3.75 3.75 2.25 7.5 4.5v1.409l4.26 4.26m-1.745 1.437l1.745-1.437m6.615 8.206L15.75 15.75M4.867 19.125h.008v.008h-.008v-.008z"
          />
        </svg>
        ابزار
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="activeTab === 'history'"
        class="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all sm:text-sm"
        :class="
          activeTab === 'history'
            ? 'bg-white text-emerald-700 shadow-md dark:bg-slate-800 dark:text-emerald-300'
            : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
        "
        @click="activeTab = 'history'"
      >
        <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        تاریخچه
      </button>
    </div>

    <div v-if="activeTab === 'tool'" role="tabpanel" class="mt-6">
      <slot />
    </div>
    <div v-else role="tabpanel">
      <HistoryList :kind="kind" :title="historyTitle" :source-label="sourceLabel" />
    </div>
  </div>
</template>
