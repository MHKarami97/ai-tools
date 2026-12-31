<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'

interface SelectOption {
  value: string | number | null
  label: string
  badge?: string
}

interface FilteredOption {
  option: SelectOption
  index: number
}

const props = withDefaults(
  defineProps<{
    modelValue: string | number | null
    options: readonly SelectOption[]
    disabled?: boolean
    placeholder?: string
    id?: string
    ariaLabel?: string
    searchable?: boolean
    searchPlaceholder?: string
    emptyText?: string
  }>(),
  {
    disabled: false,
    placeholder: 'انتخاب کنید',
    id: undefined,
    ariaLabel: undefined,
    searchable: false,
    searchPlaceholder: 'جستجو...',
    emptyText: 'موردی یافت نشد',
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
const searchRef = ref<HTMLInputElement | null>(null)
const open = ref(false)
const activeIndex = ref(-1)
const query = ref('')
const panelStyle = ref<Record<string, string>>({})

function normalizeText(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
}

const normalizedQuery = computed(() => normalizeText(query.value))

const filteredOptions = computed<FilteredOption[]>(() => {
  const items = props.options.map((option, index) => ({ option, index }))
  if (!props.searchable || !normalizedQuery.value) return items
  const needle = normalizedQuery.value
  return items.filter(({ option }) => {
    const label = normalizeText(option.label)
    const badge = option.badge ? normalizeText(option.badge) : ''
    const value = option.value === null ? '' : normalizeText(String(option.value))
    return label.includes(needle) || badge.includes(needle) || value.includes(needle)
  })
})

const selectedIndex = computed(() =>
  props.options.findIndex((option) => option.value === props.modelValue),
)

const selectedOption = computed(() =>
  selectedIndex.value >= 0 ? props.options[selectedIndex.value] : null,
)

const selectedLabel = computed(() => selectedOption.value?.label ?? props.placeholder)
const selectedBadge = computed(() => selectedOption.value?.badge ?? '')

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
  query.value = ''
  const visible = filteredOptions.value
  const selectedPosition = visible.findIndex((item) => item.index === selectedIndex.value)
  activeIndex.value = selectedPosition >= 0 ? selectedPosition : visible.length > 0 ? 0 : -1
  open.value = true
  attachListeners()
  if (props.searchable) {
    void nextTick(() => searchRef.value?.focus())
  }
  scrollActiveIntoView()
}

function close(refocus = false): void {
  if (!open.value) return
  open.value = false
  activeIndex.value = -1
  query.value = ''
  detachListeners()
  if (refocus) triggerRef.value?.focus()
}

function toggle(): void {
  if (props.disabled) return
  if (open.value) close(true)
  else openPanel()
}

function clearQuery(): void {
  query.value = ''
  activeIndex.value = filteredOptions.value.length > 0 ? 0 : -1
  searchRef.value?.focus()
  scrollActiveIntoView()
}

function moveActive(delta: number): void {
  const count = filteredOptions.value.length
  if (count === 0) return
  const current = activeIndex.value < 0 ? 0 : activeIndex.value
  activeIndex.value = (current + delta + count) % count
  scrollActiveIntoView()
}

function selectOption(index: number): void {
  const item = filteredOptions.value[index]
  if (!item) return
  if (item.option.value !== props.modelValue) emit('update:modelValue', item.option.value)
  close(true)
}

function baseNavigation(event: KeyboardEvent): boolean {
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      if (!open.value) openPanel()
      else moveActive(1)
      return true
    case 'ArrowUp':
      event.preventDefault()
      if (!open.value) openPanel()
      else moveActive(-1)
      return true
    case 'Escape':
      if (!open.value) return false
      event.preventDefault()
      event.stopPropagation()
      close(true)
      return true
    case 'Tab':
      if (open.value) close(false)
      return true
    default:
      return false
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (props.disabled) return
  if (baseNavigation(event)) return
  switch (event.key) {
    case 'Home':
      if (!open.value) return
      event.preventDefault()
      activeIndex.value = 0
      scrollActiveIntoView()
      break
    case 'End':
      if (!open.value) return
      event.preventDefault()
      activeIndex.value = filteredOptions.value.length - 1
      scrollActiveIntoView()
      break
    case 'Enter':
    case ' ':
      event.preventDefault()
      if (!open.value) openPanel()
      else if (activeIndex.value >= 0) selectOption(activeIndex.value)
      break
    default:
      break
  }
}

function onSearchKeydown(event: KeyboardEvent): void {
  if (props.disabled) return
  if (baseNavigation(event)) return
  if (event.key === 'Enter') {
    event.preventDefault()
    if (activeIndex.value >= 0) selectOption(activeIndex.value)
  }
}

watch(query, () => {
  if (!open.value || !props.searchable) return
  activeIndex.value = filteredOptions.value.length > 0 ? 0 : -1
  scrollActiveIntoView()
})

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
      <span v-if="selectedBadge" class="app-select-trigger-badge" dir="ltr">{{ selectedBadge }}</span>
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
        <div v-if="open" ref="panelRef" class="app-select-panel" :style="panelStyle">
          <div v-if="searchable" class="app-select-search">
            <svg
              class="app-select-search-icon"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              stroke-width="2"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z"
              />
            </svg>
            <input
              ref="searchRef"
              v-model="query"
              type="text"
              class="app-select-search-input"
              :placeholder="searchPlaceholder"
              :aria-label="searchPlaceholder"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              @keydown="onSearchKeydown"
            />
            <button
              v-if="query"
              type="button"
              class="app-select-clear"
              aria-label="پاک کردن جستجو"
              @mousedown.prevent
              @click="clearQuery"
            >
              <svg
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                stroke-width="2.2"
                aria-hidden="true"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div :id="listboxId" class="app-select-list" role="listbox" :aria-label="ariaLabel">
            <button
              v-for="(item, index) in filteredOptions"
              :id="optionId(index)"
              :key="item.index"
              type="button"
              role="option"
              tabindex="-1"
              class="app-select-option"
              :class="{
                'is-selected': isSelected(item.option),
                'is-active': index === activeIndex,
              }"
              :aria-selected="isSelected(item.option)"
              :data-index="index"
              @mousedown.prevent
              @click="selectOption(index)"
              @mousemove="activeIndex = index"
            >
              <span class="app-select-option-label">{{ item.option.label }}</span>
              <span v-if="item.option.badge" class="app-select-badge" dir="ltr">
                {{ item.option.badge }}
              </span>
              <svg
                v-if="isSelected(item.option)"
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
            <p v-if="filteredOptions.length === 0" class="app-select-empty">{{ emptyText }}</p>
          </div>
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

.app-select-trigger-badge {
  flex: none;
  padding: 0.12rem 0.45rem;
  border-radius: 0.45rem;
  background: var(--sp-pill-muted-bg);
  color: var(--sp-text-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.68rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  line-height: 1.6;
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
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 0.35rem;
  border: 1px solid var(--sp-card-border);
  border-radius: 1rem;
  background: var(--sp-card-bg);
  box-shadow: var(--sp-card-shadow);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
}

.app-select-search {
  display: flex;
  flex: none;
  align-items: center;
  gap: 0.45rem;
  margin: 0.05rem 0.1rem 0.4rem;
  padding: 0.42rem 0.6rem;
  border: 1px solid var(--sp-input-border);
  border-radius: 0.7rem;
  background: var(--sp-input-bg);
  transition:
    border-color 0.2s ease,
    box-shadow 0.2s ease;
}

.app-select-search:focus-within {
  border-color: var(--sp-accent);
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.14);
}

.app-select-search-icon {
  width: 1rem;
  height: 1rem;
  flex: none;
  color: var(--sp-text-muted);
}

.app-select-search-input {
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--sp-input-text);
  font: inherit;
  font-size: 0.84rem;
  font-weight: 500;
  line-height: 1.6;
}

.app-select-search-input::placeholder {
  color: var(--sp-text-muted);
  opacity: 0.85;
}

.app-select-clear {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 1.35rem;
  height: 1.35rem;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--sp-pill-muted-bg);
  color: var(--sp-text-muted);
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.app-select-clear:hover {
  background: var(--sp-pill-bg);
  color: var(--sp-pill-color);
}

.app-select-clear svg {
  width: 0.72rem;
  height: 0.72rem;
}

.app-select-list {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.1rem;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.app-select-option {
  display: flex;
  width: 100%;
  min-height: 2.6rem;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 0.55rem;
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

.app-select-badge {
  flex: none;
  padding: 0.1rem 0.4rem;
  border-radius: 0.42rem;
  background: var(--sp-pill-muted-bg);
  color: var(--sp-text-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.64rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  line-height: 1.6;
}

.app-select-option.is-active {
  background: var(--sp-pill-muted-bg);
}

.app-select-option.is-selected {
  background: var(--sp-pill-bg);
  color: var(--sp-pill-color);
  font-weight: 700;
}

.app-select-option.is-selected .app-select-badge {
  background: var(--sp-pill-muted-bg);
  color: var(--sp-pill-color);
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

.app-select-empty {
  margin: 0;
  padding: 0.85rem 0.5rem;
  color: var(--sp-text-muted);
  font-size: 0.8rem;
  line-height: 1.7;
  text-align: center;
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

  .app-select-search-input {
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
