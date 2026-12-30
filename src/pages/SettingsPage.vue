<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import PageStub from '@/components/PageStub.vue'
import { formatBytes } from '@/lib/format'
import { modelInventory, type ModelGroup } from '@/lib/storage/modelInventory'
import { estimateStorage, requestPersistentStorage, type StorageEstimateInfo } from '@/lib/storageEstimate'
import SystemInfoPanel from '@/components/SystemInfoPanel.vue'
import ThreadStatus from '@/components/ThreadStatus.vue'
import ModelsPanel from '@/components/ModelsPanel.vue'

type SettingsTab = 'system' | 'models' | 'storage' | 'about'

const tabs: { id: SettingsTab; label: string }[] = [
  { id: 'system', label: 'سیستم و سخت‌افزار' },
  { id: 'models', label: 'مدل‌ها و کش' },
  { id: 'storage', label: 'فضای ذخیره‌سازی' },
  { id: 'about', label: 'درباره' },
]

const activeTab = ref<SettingsTab>('system')
const groups = ref<ModelGroup[]>([])
const storage = ref<StorageEstimateInfo | null>(null)
const persisted = ref<boolean | null>(null)
const loading = ref(true)
const errorMessage = ref('')

const storagePercent = computed(() => {
  const value = storage.value
  if (!value || value.quota <= 0) return 0
  return Math.min(100, Math.max(0, Math.round((value.usage / value.quota) * 100)))
})

const settingsIcon = [
  'M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z',
  'M15 12a3 3 0 11-6 0 3 3 0 016 0z',
]

async function refresh(): Promise<void> {
  loading.value = true
  errorMessage.value = ''
  try {
    groups.value = await modelInventory.snapshot()
    storage.value = await estimateStorage()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    loading.value = false
  }
}

async function remove(group: ModelGroup): Promise<void> {
  if (!window.confirm(`«${group.label}» حذف شود؟`)) return
  await modelInventory.clear(group.id)
  await refresh()
}

async function keepStorage(): Promise<void> {
  persisted.value = await requestPersistentStorage()
}

onMounted(refresh)
</script>

<template>
  <PageStub
    title="تنظیمات"
    description="مدیریت مدل‌های دانلودشده، کش سیستم و بررسی وضعیت سخت‌افزار."
    :icon="settingsIcon"
  >
    <div class="space-y-5">
      <div
        class="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200/80 bg-slate-100/80 p-1.5 dark:border-white/10 dark:bg-white/5 sm:grid-cols-4"
        role="tablist"
        aria-label="بخش‌های تنظیمات"
      >
        <button
          v-for="tab in tabs"
          :id="`settings-tab-${tab.id}`"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeTab === tab.id"
          :aria-controls="`settings-panel-${tab.id}`"
          class="inline-flex min-h-11 items-center justify-center rounded-xl px-2 py-2 text-center text-[11px] font-bold leading-5 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 sm:px-4 sm:text-sm"
          :class="
            activeTab === tab.id
              ? 'bg-white text-emerald-700 shadow-md shadow-slate-900/5 dark:bg-slate-800 dark:text-emerald-300'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
          "
          @click="activeTab = tab.id"
        >
          {{ tab.label }}
        </button>
      </div>

      <p v-if="loading" class="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
        <span class="h-4 w-4 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" aria-hidden="true" />
        در حال خواندن کش...
      </p>
      <p v-if="errorMessage" role="alert" class="callout callout-error">
        {{ errorMessage }}
      </p>

      <div
        v-if="activeTab === 'system'"
        id="settings-panel-system"
        role="tabpanel"
        aria-labelledby="settings-tab-system"
        class="space-y-5"
      >
        <SystemInfoPanel />
        <ThreadStatus />
      </div>

      <div
        v-else-if="activeTab === 'models'"
        id="settings-panel-models"
        role="tabpanel"
        aria-labelledby="settings-tab-models"
        class="space-y-5"
      >
        <ModelsPanel />

        <div>
          <span class="eyebrow">کش ابزارهای قبلی</span>
          <h2 class="section-title mt-1">مدل‌ها و کش ذخیره‌شده</h2>
        </div>

        <p
          v-if="!loading && groups.length === 0"
          class="card p-6 text-center text-sm text-slate-500 dark:text-slate-400"
        >
          چیزی ذخیره نشده است.
        </p>

        <section
          v-for="group in groups"
          :key="group.id"
          class="card p-5 sm:p-6"
        >
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-3">
              <span class="icon-tile tile-soft h-10 w-10 rounded-xl">
                <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 0v3.75m-16.5-3.75v3.75m16.5 0v3.75C20.25 16.153 16.556 18 12 18s-8.25-1.847-8.25-4.125v-3.75m16.5 0c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125"
                  />
                </svg>
              </span>
              <h2 class="text-base font-bold">{{ group.label }}</h2>
            </div>
            <span class="badge badge-muted">{{ formatBytes(group.totalSize) }}</span>
          </div>

          <p v-if="group.models.length === 0" class="mt-4 rounded-2xl border border-dashed border-slate-200 px-4 py-5 text-center text-sm text-slate-500 dark:border-white/10 dark:text-slate-400">
            چیزی ذخیره نشده است.
          </p>
          <ul v-else class="mt-4 divide-y divide-slate-200/80 text-sm dark:divide-white/5">
            <li
              v-for="model in group.models"
              :key="model.name"
              class="flex flex-wrap items-center justify-between gap-2 py-2.5"
            >
              <span dir="ltr" class="break-all font-medium text-slate-700 dark:text-slate-200">{{ model.name }}</span>
              <span class="badge badge-muted" dir="ltr">{{ formatBytes(model.size) }}</span>
            </li>
          </ul>

          <button
            v-if="group.models.length > 0"
            type="button"
            class="btn btn-danger btn-sm mt-4"
            @click="remove(group)"
          >
            <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"
              />
            </svg>
            حذف از کش
          </button>
        </section>
      </div>

      <div
        v-else-if="activeTab === 'storage'"
        id="settings-panel-storage"
        role="tabpanel"
        aria-labelledby="settings-tab-storage"
        class="card space-y-4 p-5 sm:p-6"
      >
        <div class="flex items-center gap-3">
          <span class="icon-tile tile-sky h-10 w-10 rounded-xl">
            <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 0v3.75m-16.5-3.75v3.75m16.5 0v3.75C20.25 16.153 16.556 18 12 18s-8.25-1.847-8.25-4.125v-3.75m16.5 0c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125"
              />
            </svg>
          </span>
          <h2 class="text-base font-bold">فضای ذخیره‌سازی سیستم</h2>
        </div>

        <template v-if="storage">
          <div class="space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span class="text-slate-600 dark:text-slate-300">
                فضای استفاده‌شده: {{ formatBytes(storage.usage) }} از {{ formatBytes(storage.quota) }}
              </span>
              <span class="badge badge-muted" dir="ltr">{{ storagePercent }}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-bar" :style="{ width: storagePercent + '%' }" />
            </div>
          </div>
        </template>

        <button
          type="button"
          class="btn btn-secondary w-full sm:w-auto"
          @click="keepStorage"
        >
          <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z"
            />
          </svg>
          جلوگیری از پاک‌شدن خودکار مدل‌ها
        </button>
        <p v-if="persisted !== null" class="callout" :class="persisted ? 'callout-info' : 'callout-warn'">
          {{ persisted ? 'ذخیره‌سازی پایدار فعال شد.' : 'سیستم درخواست ذخیره پایدار را نپذیرفت.' }}
        </p>
      </div>

      <div
        v-else
        id="settings-panel-about"
        role="tabpanel"
        aria-labelledby="settings-tab-about"
        class="space-y-5"
      >
        <div
          class="card relative overflow-hidden border-emerald-200/60 bg-gradient-to-bl from-emerald-50/80 via-white/80 to-sky-50/70 p-6 sm:p-8 dark:border-emerald-400/10 dark:from-emerald-950/30 dark:via-slate-900/70 dark:to-sky-950/20"
        >
          <div
            class="pointer-events-none absolute -left-16 -top-20 h-56 w-56 rounded-full bg-emerald-400/15 blur-3xl dark:bg-emerald-400/10"
            aria-hidden="true"
          />
          <div class="relative">
            <span class="eyebrow">توسعه‌دهنده</span>
            <h2 class="section-title mt-2 mb-4">درباره</h2>
            <p class="text-sm leading-8 text-slate-700 dark:text-slate-300 sm:text-base">
              این پروژه توسط
              <strong class="font-bold text-slate-900 dark:text-white">محمدحسین کرمی</strong>
              ساخته و منتشر شده است.
            </p>
            <div class="mt-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
              <a
                href="https://mhkarami97.ir"
                target="_blank"
                rel="noopener noreferrer"
                class="btn btn-secondary w-full sm:w-auto"
              >
                <svg
                  class="h-4 w-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  stroke-width="1.8"
                  aria-hidden="true"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M12 21a9.004 9.004 0 008.716-6.747M12 21a9.004 9.004 0 01-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 017.843 4.582M12 3a8.997 8.997 0 00-7.843 4.582m15.686 0A11.953 11.953 0 0112 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0121 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0112 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 013 12c0-1.605.42-3.113 1.157-4.418"
                  />
                </svg>
                <span dir="ltr">mhkarami97.ir</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  </PageStub>
</template>
