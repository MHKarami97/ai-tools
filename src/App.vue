<script setup lang="ts">
import AppFooter from '@/components/AppFooter.vue'
import AppHeader from '@/components/AppHeader.vue'
import OfflineBanner from '@/components/OfflineBanner.vue'
import UpdatePrompt from '@/components/UpdatePrompt.vue'
</script>

<template>
  <div class="relative flex min-h-dvh flex-col overflow-x-clip">
    <div class="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden="true">
      <div
        class="absolute -right-24 -top-32 h-80 w-80 rounded-full bg-emerald-300/35 blur-3xl dark:bg-emerald-500/10 sm:h-[26rem] sm:w-[26rem]"
      />
      <div
        class="absolute -left-28 top-1/3 h-96 w-96 rounded-full bg-sky-300/30 blur-3xl dark:bg-sky-500/10"
      />
      <div
        class="absolute -bottom-32 right-1/3 h-80 w-80 rounded-full bg-teal-200/35 blur-3xl dark:bg-teal-500/10"
      />
      <div
        class="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(255,255,255,0.7),transparent_55%)] dark:bg-[radial-gradient(circle_at_top,rgba(15,23,42,0.45),transparent_55%)]"
      />
    </div>

    <AppHeader />
    <OfflineBanner />

    <main class="shell flex-1 pb-28 pt-6 sm:pt-8 lg:pb-16 lg:pt-10">
      <RouterView v-slot="{ Component, route }">
        <div :key="route.path" class="page-in">
          <component :is="Component" />
        </div>
      </RouterView>
    </main>

    <AppFooter />
    <UpdatePrompt />
  </div>
</template>
