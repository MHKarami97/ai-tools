<script setup lang="ts">
import { ref } from 'vue'
import { extractPdfText } from '@/lib/pdf/pdfText'

const props = withDefaults(defineProps<{ label?: string; hint?: string }>(), {
  label: 'بارگذاری از فایل متنی یا PDF',
  hint: 'فرمت‌های TXT، MD، CSV، JSON، SRT، VTT و PDF پشتیبانی می‌شوند؛ متن به‌صورت محلی استخراج می‌شود.',
})

const emit = defineEmits<{ loaded: [payload: { text: string; name: string }] }>()

const busy = ref(false)
const errorMessage = ref('')
const inputKey = ref(0)

function isTextFile(file: File): boolean {
  return /\.(txt|md|markdown|csv|json|srt|vtt)$/i.test(file.name) || file.type.startsWith('text/')
}

function isPdfFile(file: File): boolean {
  return /\.pdf$/i.test(file.name) || file.type === 'application/pdf'
}

async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  errorMessage.value = ''
  busy.value = true
  try {
    let text = ''
    if (isPdfFile(file)) {
      text = await extractPdfText(file)
    } else if (isTextFile(file)) {
      text = await file.text()
    } else {
      throw new Error(`فرمت «${file.name}» پشتیبانی نمی‌شود.`)
    }
    if (!text.trim()) throw new Error('متنی از فایل استخراج نشد.')
    emit('loaded', { text, name: file.name })
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
    inputKey.value++
  }
}
</script>

<template>
  <div class="space-y-2">
    <label class="label" :for="`text-file-${inputKey}`">{{ props.label }}</label>
    <input
      :id="`text-file-${inputKey}`"
      :key="inputKey"
      type="file"
      accept=".txt,.md,.markdown,.csv,.json,.srt,.vtt,.pdf,text/*,application/pdf"
      class="file-input"
      :disabled="busy"
      @change="onFile"
    />
    <p class="field-hint">{{ busy ? 'در حال استخراج متن...' : props.hint }}</p>
    <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
  </div>
</template>
