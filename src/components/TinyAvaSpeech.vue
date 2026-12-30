<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { encodeMp3 } from '@/lib/audio/mp3Client'
import { encodeWav } from '@/lib/audio/wav'
import { TinyAvaClient } from '@/lib/tts/tinyAvaClient'
import type { TinyAvaVoice } from '@/workers/tinyAva.worker'

const props = defineProps<{ text: string; lang: 'fa' | 'en' }>()

const VOICES: Record<'fa' | 'en', Array<{ id: TinyAvaVoice; label: string }>> = {
  fa: [
    { id: 'parisa', label: 'پریسا' },
    { id: 'mana', label: 'مانا (استودیویی)' },
  ],
  en: [{ id: 'en_f2', label: 'مایا' }],
}

const client = new TinyAvaClient()
const voices = computed(() => VOICES[props.lang])
const voice = ref<TinyAvaVoice>(props.lang === 'en' ? 'en_f2' : 'parisa')
const speed = ref(1)
const busy = ref(false)
const errorMessage = ref('')
const wavUrl = ref('')
const mp3Url = ref('')
const playerUrl = computed(() => mp3Url.value || wavUrl.value)

function revokeOutputs(): void {
  if (wavUrl.value) URL.revokeObjectURL(wavUrl.value)
  if (mp3Url.value) URL.revokeObjectURL(mp3Url.value)
  wavUrl.value = ''
  mp3Url.value = ''
}

function download(url: string, extension: string): void {
  if (!url) return
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `speech.${extension}`
  anchor.click()
}

async function synthesize(): Promise<void> {
  const text = props.text.trim()
  errorMessage.value = ''
  if (!text) {
    errorMessage.value = 'متنی برای خواندن وجود ندارد.'
    return
  }
  busy.value = true
  try {
    const result = await client.synthesize({
      text,
      voice: voice.value,
      speed: speed.value,
      pitchShift: 0,
      pitchRange: 1.05,
    })
    revokeOutputs()
    const wav = encodeWav([result.samples], result.sampleRate)
    let mp3: Blob | null = null
    try {
      mp3 = await encodeMp3([result.samples], result.sampleRate, 96)
    } catch {
      mp3 = null
    }
    wavUrl.value = URL.createObjectURL(wav)
    mp3Url.value = mp3 ? URL.createObjectURL(mp3) : ''
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

onBeforeUnmount(() => {
  revokeOutputs()
  void client.terminate()
})
</script>

<template>
  <div class="space-y-3">
    <div class="grid gap-3 sm:grid-cols-2">
      <label class="space-y-1.5">
        <span class="label">صدا</span>
        <select v-model="voice" class="input">
          <option v-for="item in voices" :key="item.id" :value="item.id">{{ item.label }}</option>
        </select>
      </label>
      <label class="space-y-1.5">
        <span class="label">سرعت گفتار: {{ speed.toFixed(2) }}×</span>
        <input v-model.number="speed" type="range" min="0.6" max="1.3" step="0.05" class="w-full accent-emerald-600" />
      </label>
    </div>
    <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
    <div class="flex flex-wrap gap-2">
      <button type="button" class="btn btn-primary" :disabled="busy" @click="synthesize">
        {{ busy ? 'در حال ساخت گفتار...' : 'ساخت گفتار' }}
      </button>
      <button v-if="wavUrl" type="button" class="btn btn-secondary" @click="download(wavUrl, 'wav')">
        دانلود WAV
      </button>
      <button v-if="mp3Url" type="button" class="btn btn-secondary" @click="download(mp3Url, 'mp3')">
        دانلود MP3
      </button>
    </div>
    <audio v-if="playerUrl" :src="playerUrl" controls class="audio-player w-full" />
  </div>
</template>
