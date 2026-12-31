<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { decodeToMono } from '@/lib/audio/resample'
import { TinyAsrClient, TINYASR_CANCELLED_MESSAGE } from '@/lib/stt/tinyasrClient'
import type { TinyAsrProgress } from '@/lib/stt/tinyasrClient'
import { languageLabel } from '@/lib/translate/tinytranslateProtocol'

const props = withDefaults(
  defineProps<{ label?: string; hint?: string; maxChars?: number; disabled?: boolean }>(),
  {
    label: 'بارگذاری از فایل صوتی',
    hint: 'گفتار فایل‌های MP3، WAV، M4A، OGG، FLAC، OPUS و WebM روی همین دستگاه به متن تبدیل می‌شود؛ زبان فارسی و انگلیسی خودکار تشخیص داده می‌شود.',
    maxChars: 4000,
    disabled: false,
  },
)

const emit = defineEmits<{
  loaded: [payload: { text: string; lang: string; name: string }]
  busy: [value: boolean]
}>()

const client = new TinyAsrClient()
const busy = ref(false)
const status = ref('')
const errorMessage = ref('')
const notice = ref('')
const inputKey = ref(0)

client.onProgress = (progress: TinyAsrProgress) => {
  if (progress.kind === 'status') status.value = progress.message
}

function cancel(): void {
  client.cancel()
}

function unsupported(detected: string): string {
  if (!detected) return 'زبان گفتار این فایل مشخص نشد؛ فعلاً فقط فارسی و انگلیسی پشتیبانی می‌شوند.'
  return `زبان گفتار این فایل «${languageLabel(detected)}» تشخیص داده شد؛ فعلاً فقط فارسی و انگلیسی پشتیبانی می‌شوند.`
}

async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  errorMessage.value = ''
  notice.value = ''
  busy.value = true
  emit('busy', true)
  status.value = 'در حال خواندن فایل صوتی...'
  try {
    let audio: Float32Array
    try {
      audio = await decodeToMono(file, 16000)
    } catch {
      throw new Error('خواندن فایل صوتی ممکن نشد. قالب فایل پشتیبانی نمی‌شود.')
    }
    const result = await client.transcribeFile(audio, { auto: true })
    const lang = result.lang.trim().toLowerCase()
    if (lang !== 'fa' && lang !== 'en') throw new Error(unsupported(result.lang.trim()))
    const detected = result.text.trim()
    if (!detected) throw new Error('گفتاری در فایل صوتی پیدا نشد.')
    const text = detected.length > props.maxChars ? detected.slice(0, props.maxChars) : detected
    if (text !== detected) {
      notice.value = `متن گفتار بلندتر از ${props.maxChars} کاراکتر بود و کوتاه شد.`
    }
    emit('loaded', { text, lang, name: file.name })
    status.value = `متن گفتار تشخیص داده شد (${languageLabel(lang)}).`
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message === TINYASR_CANCELLED_MESSAGE) status.value = 'تشخیص گفتار لغو شد.'
    else errorMessage.value = message
  } finally {
    busy.value = false
    emit('busy', false)
    inputKey.value++
  }
}

onBeforeUnmount(() => client.terminate())
</script>

<template>
  <div class="space-y-2">
    <label class="label" :for="`audio-file-${inputKey}`">{{ props.label }}</label>
    <input
      :id="`audio-file-${inputKey}`"
      :key="inputKey"
      type="file"
      accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.webm"
      class="file-input"
      :disabled="busy || props.disabled"
      @change="onFile"
    />
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="field-hint">{{ busy ? status || 'در حال تبدیل گفتار به متن...' : props.hint }}</p>
      <button v-if="busy" type="button" class="btn btn-ghost btn-sm" @click="cancel">لغو</button>
    </div>
    <p v-if="notice" class="callout callout-info text-sm">{{ notice }}</p>
    <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
  </div>
</template>
