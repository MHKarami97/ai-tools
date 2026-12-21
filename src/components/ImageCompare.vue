<script setup lang="ts">
import { ref } from 'vue'

const props = defineProps<{
  before: string
  after: string
  alt?: string
}>()

const position = ref(50)

function onPointer(event: PointerEvent): void {
  const target = event.currentTarget as HTMLElement
  const rect = target.getBoundingClientRect()
  if (!rect.width) return
  const ratio = (event.clientX - rect.left) / rect.width
  position.value = Math.round(Math.max(0, Math.min(100, ratio * 100)))
}
</script>

<template>
  <div class="space-y-3">
    <div
      class="relative select-none overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-white/10 dark:bg-white/5"
      dir="ltr"
      @pointerdown="(event) => { ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId); onPointer(event) }"
      @pointermove="(event) => { if (event.buttons === 1) onPointer(event) }"
    >
      <img :src="props.after" :alt="props.alt ?? 'پس از پردازش'" class="block h-auto max-h-[560px] w-full object-contain" />
      <div class="absolute inset-0 overflow-hidden" :style="{ clipPath: `inset(0 ${100 - position}% 0 0)` }">
        <img :src="props.before" :alt="props.alt ?? 'قبل از پردازش'" class="block h-full w-full object-contain" />
      </div>
      <div
        class="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(15,23,42,0.35)]"
        :style="{ left: `${position}%` }"
        aria-hidden="true"
      />
      <span class="pointer-events-none absolute left-2 top-2 rounded-full bg-slate-900/70 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur">
        قبل
      </span>
      <span class="pointer-events-none absolute right-2 top-2 rounded-full bg-emerald-600/85 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur">
        بعد
      </span>
    </div>
    <label class="flex items-center gap-3 text-xs font-semibold text-slate-500 dark:text-slate-400">
      <span class="shrink-0">مقایسه قبل و بعد</span>
      <input v-model.number="position" type="range" min="0" max="100" class="w-full accent-emerald-600" aria-label="میزان نمایش تصویر قبل و بعد" />
      <span class="w-10 shrink-0 text-center tabular-nums" dir="ltr">{{ position }}٪</span>
    </label>
  </div>
</template>
