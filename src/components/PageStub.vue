<script setup lang="ts">
withDefaults(
  defineProps<{
    title: string
    description: string
    icon?: string[]
    tile?: string
  }>(),
  {
    icon: () => [
      'M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z',
    ],
    tile: 'tile-emerald',
  },
)
</script>

<template>
  <section class="space-y-6">
    <header class="flex items-start gap-3.5">
      <span class="icon-tile mt-0.5" :class="tile">
        <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <path
            v-for="(d, index) in icon"
            :key="index"
            stroke-linecap="round"
            stroke-linejoin="round"
            :d="d"
          />
        </svg>
      </span>
      <div>
        <h1 class="page-title">{{ title }}</h1>
        <p class="page-subtitle">{{ description }}</p>
      </div>
    </header>
    <slot />
  </section>
</template>
