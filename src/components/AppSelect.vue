<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'

interface SelectOption {
  value: string | number | null
  label: string
}

const props = withDefaults(
  defineProps<{
    modelValue: string | number | null
    options: readonly SelectOption[]
    disabled?: boolean
    placeholder?: string
    id?: string
    ariaLabel?: string
  }>(),
  {
    disabled: false,
    placeholder: 'انتخاب کنید',
    id: undefined,
    ariaLabel: undefined,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string | number | null): void
}>()

const uid = Math.random().toString(36).slice(2, 9)
const listboxId = `app-select-${uid}-listbox`
const triggerId = computed(() => props.id ?? `app-select-${uid}-trigger`)

const rootRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLButtonElement | null>(null)
const panelRef = ref<HTMLElement | null>(null)
const open = ref(false)
const activeIndex = ref(-1)
const panelStyle = ref<Record<string, string>>({})

const selectedIndex = computed(() =>
  props.options.findIndex((option) => option.value === props.modelValue),
)

const selectedLabel = computed(() =>
  selectedIndex.value >= 0 ? props.options[selectedIndex.value].label : props.placeholder,
)

function isSelected(option: SelectOption): boolean {
  return option.value === props.modelValue
}

function optionId(index: number): string {
  return `app-select-${uid}-opt-${index}`
}

function updatePosition(): void {
  const trigger = triggerRef.value
  if (!trigger) return
  const rect = trigger.getBoundingClientRect()
  const gap = 6
  const viewportPad = 8
  const maxPanel = 288
  const spaceBelow = window.innerHeight - rect.bottom - gap - viewportPad
  const spaceAbove = rect.top - gap - viewportPad
  const openUp = spaceBelow < 180 && spaceAbove > spaceBelow
  const available = Math.max(120, Math.min(maxPanel, openUp ? spaceAbove : spaceBelow))
  const width = Math.min(rect.width, window.innerWidth - viewportPad * 2)
  const left = Math.max(viewportPad, Math.min(rect.left, window.innerWidth - width - viewportPad))

  panelStyle.value = openUp
    ? {
        position: 'fixed',
        left: `${left}px`,
        width: `${width}px`,
        bottom: `${window.innerHeight - rect.top + gap}px`,
        maxHeight: `${available}px`,
      }
    : {
        position: 'fixed',
        left: `${left}px`,
        width: `${width}px`,
        top: `${rect.bottom + gap}px`,
        maxHeight: `${available}px`,
      }
}

function onScrollOrResize(): void {
  if (open.value) updatePosition()
}

function onDocumentPointerDown(event: PointerEvent): void {
  const target = event.target as Node | null
  if (!target) return
  if (triggerRef.value?.contains(target) || panelRef.value?.contains(target)) return
  close(false)
}

function attachListeners(): void {
  window.addEventListener('resize', onScrollOrResize)
  window.addEventListener('scroll', onScrollOrResize, true)
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
}

function detachListeners(): void {
  window.removeEventListener('resize', onScrollOrResize)
  window.removeEventListener('scroll', onScrollOrResize, true)
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
}

function scrollActiveIntoView(): void {
  void nextTick(() => {
    const panel = panelRef.value
    if (!panel) return
    const el = panel.querySelector<HTMLElement>(`[data-index="${activeIndex.value}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  })
}

function openPanel(): void {
  if (props.disabled || open.value) return
  updatePosition()
  activeIndex.value = selectedIndex.value >= 0 ? selectedIndex.value : 0
  open.value = true
  attachListeners()
  scrollActiveIntoView()
}

function close(refocus = false): void {
  if (!open.value) return
  open.value = false
  activeIndex.value = -1
  detachListeners()
  if (refocus) triggerRef.value?.focus()
}

function toggle(): void {
  if (props.disabled) return
  if (open.value) close(true)
  else openPanel()
}

function moveActive(delta: number): void {
  const count = props.options.length
  if (count === 0) return
  const current = activeIndex.value < 0 ? 0 : activeIndex.value
  activeIndex.value = (current + delta + count) % count
  scrollActiveIntoView()
}

function selectOption(index: number): void {
  const option = props.options[index]
  if (!option) return
  if (option.value !== props.modelValue) emit('update:modelValue', option.value)
  close(true)
}

function onKeydown(event: KeyboardEvent): void {
  if (props.disabled) return
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      if (!open.value) openPanel()
      else moveActive(1)
      break
    case 'ArrowUp':
      event.preventDefault()
      if (!open.value) openPanel()
      else moveActive(-1)
      break
    case 'Home':
      if (!open.value) return
      event.preventDefault()
      activeIndex.value = 0
      scrollActiveIntoView()
      break
    case 'End':
      if (!open.value) return
      event.preventDefault()
      activeIndex.value = props.options.length - 1
      scrollActiveIntoView()
      break
    case 'Enter':
    case ' ':
      event.preventDefault()
      if (!open.value) openPanel()
      else selectOption(activeIndex.value)
      break
    case 'Escape':
      if (!open.value) return
      event.preventDefault()
      event.stopPropagation()
      close(true)
      break
    case 'Tab':
      if (open.value) close(false)
      break
    default:
      break
  }
}

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) close(false)
  },
)

onBeforeUnmount(() => {
  detachListeners()
})
</script>

<template>
  <div ref="rootRef" class="app-select">
    <button
      :id="triggerId"
      ref="triggerRef"
      type="button"
      class="app-select-trigger"
      :class="{ 'is-open': open }"
      :disabled="disabled"
      role="combobox"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="listboxId"
      :aria-label="ariaLabel"
      :aria-activedescendant="open && activeIndex >= 0 ? optionId(activeIndex) : undefined"
      @click="toggle"
      @keydown="onKeydown"
    >
      <span class="app-select-value" :class="{ 'is-placeholder': selectedIndex < 0 }">
        {{ selectedLabel }}
      </span>
      <svg
        class="app-select-chevron"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
      </svg>
    </button>

    <Teleport to="body">
      <Transition name="app-select-pop">
        <div
          v-if="open"
          :id="listboxId"
          ref="panelRef"
          class="app-select-panel"
          role="listbox"
          :aria-label="ariaLabel"
          :style="panelStyle"
          @mousedown.prevent
        >
          <button
            v-for="(option, index) in options"
            :id="optionId(index)"
            :key="index"
            type="button"
            role="option"
            tabindex="-1"
            class="app-select-option"
            :class="{ 'is-selected': isSelected(option), 'is-active': index === activeIndex }"
            :aria-selected="isSelected(option)"
            :data-index="index"
            @click="selectOption(index)"
            @mousemove="activeIndex = index"
          >
            <span class="app-select-option-label">{{ option.label }}</span>
            <svg
              v-if="isSelected(option)"
              class="app-select-check"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              stroke-width="2.2"
              aria-hidden="true"
            >
              <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
            </svg>
          </button>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.app-select {
  position: relative;
  width: 100%;
  min-width: 0;
}

.app-select-trigger {
  display: flex;
  width: 100%;
  min-height: 2.85rem;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
  padding: 0.65rem 0.85rem;
  border: 1px solid var(--sp-input-border);
  border-radius: 0.85rem;
  background: var(--sp-input-bg);
  color: var(--sp-input-text);
  font: inherit;
  font-size: 0.9rem;
  font-weight: 500;
  line-height: 1.7;
  text-align: start;
  cursor: pointer;
  transition:
    border-color 0.2s ease,
    box-shadow 0.2s ease,
    background-color 0.2s ease;
}

.app-select-trigger:hover:not(:disabled) {
  border-color: var(--sp-drop-hover-border);
}

.app-select-trigger:focus-visible,
.app-select-trigger.is-open {
  outline: none;
  border-color: var(--sp-accent);
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.18);
}

.app-select-trigger:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.app-select-value {
  min-width: 0;
  flex: 1;
  overflow-wrap: anywhere;
}

.app-select-value.is-placeholder {
  color: var(--sp-text-muted);
}

.app-select-chevron {
  width: 1rem;
  height: 1rem;
  flex: none;
  color: var(--sp-text-muted);
  transition: transform 0.2s ease;
}

.app-select-trigger.is-open .app-select-chevron {
  transform: rotate(180deg);
  color: var(--sp-accent);
}

.app-select-panel {
  z-index: 70;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0.35rem;
  border: 1px solid var(--sp-card-border);
  border-radius: 1rem;
  background: var(--sp-card-bg);
  box-shadow: var(--sp-card-shadow);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
}

.app-select-option {
  display: flex;
  width: 100%;
  min-height: 2.6rem;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
  padding: 0.55rem 0.7rem;
  border: 0;
  border-radius: 0.7rem;
  background: transparent;
  color: var(--sp-text-main);
  font: inherit;
  font-size: 0.86rem;
  font-weight: 500;
  line-height: 1.7;
  text-align: start;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.app-select-option-label {
  min-width: 0;
  flex: 1;
  overflow-wrap: anywhere;
}

.app-select-option.is-active {
  background: var(--sp-pill-muted-bg);
}

.app-select-option.is-selected {
  background: var(--sp-pill-bg);
  color: var(--sp-pill-color);
  font-weight: 700;
}

.app-select-option.is-selected.is-active {
  background: var(--sp-pill-bg);
}

.app-select-check {
  width: 1rem;
  height: 1rem;
  flex: none;
  color: var(--sp-accent);
}

.app-select-pop-enter-active,
.app-select-pop-leave-active {
  transition:
    opacity 0.14s ease,
    transform 0.16s ease;
}

.app-select-pop-enter-from,
.app-select-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.985);
}

@media (max-width: 640px) {
  .app-select-trigger {
    font-size: 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .app-select-pop-enter-active,
  .app-select-pop-leave-active {
    transition-duration: 0.01ms;
  }
}
</style>
