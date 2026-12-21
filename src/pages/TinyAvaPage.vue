<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import { encodeMp3 } from '@/lib/audio/mp3Client'
import { encodeWav } from '@/lib/audio/wav'
import type { TinyAvaEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { TinyAvaClient } from '@/lib/tts/tinyAvaClient'
import type { TinyAvaVoice } from '@/workers/tinyAva.worker'

const client = new TinyAvaClient()
const route = useRoute()

const voices: Array<{ id: TinyAvaVoice; label: string }> = [
  { id: 'parisa', label: 'پریسا (فارسی)' },
  { id: 'mana', label: 'مانا (فارسی، استودیویی)' },
  { id: 'en_f2', label: 'مایا (انگلیسی)' },
]

const text = ref('سلام، حال شما چطور است؟ امروز هوای تهران آفتابی است.')
const voice = ref<TinyAvaVoice>('parisa')
const speed = ref(1)
const pitchShift = ref(0)
const busy = ref(false)
const errorMessage = ref('')
const phones = ref('')
const wavUrl = ref('')
const mp3Url = ref('')
const outputName = ref('tiny-ava')
const savedId = ref<number | null>(null)

const icon = ['M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z']
const playerUrl = computed(() => mp3Url.value || wavUrl.value)

function revokeOutputs(): void {
  if (wavUrl.value) URL.revokeObjectURL(wavUrl.value)
  if (mp3Url.value) URL.revokeObjectURL(mp3Url.value)
  wavUrl.value = ''
  mp3Url.value = ''
}

async function synthesize(): Promise<void> {
  errorMessage.value = ''
  if (!text.value.trim()) {
    errorMessage.value = 'متنی برای خواندن وارد کنید.'
    return
  }
  busy.value = true
  try {
    const result = await client.synthesize({
      text: text.value,
      voice: voice.value,
      speed: speed.value,
      pitchShift: pitchShift.value,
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
    phones.value = result.phones
    outputName.value = `tiny-ava-${Date.now()}`
    const state: TinyAvaEntryState = {
      text: text.value,
      voice: voice.value,
      speed: speed.value,
      pitchShift: pitchShift.value,
      pitchRange: 1.05,
    }
    const blobs = { wav, mp3 }
    const outputs = mp3 ? ['tiny-ava.wav', 'tiny-ava.mp3'] : ['tiny-ava.wav']
    if (savedId.value !== null) {
      await historyStore.update(savedId.value, { sourceName: text.value.trim().slice(0, 48), outputs, stage: 'synthesized', state }, blobs)
    } else {
      savedId.value = await historyStore.add(
        { kind: 'tinyava', sourceName: text.value.trim().slice(0, 48) || 'گفتار', outputs, stage: 'synthesized', state },
        blobs,
      )
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

function download(url: string, extension: string): void {
  if (!url) return
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${outputName.value}.${extension}`
  anchor.click()
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'tinyava') return
  const state = entry.state as unknown as TinyAvaEntryState
  text.value = state.text ?? ''
  voice.value = (state.voice as TinyAvaVoice) ?? 'parisa'
  speed.value = state.speed ?? 1
  pitchShift.value = state.pitchShift ?? 0
  savedId.value = entry.id
  const [wav, mp3] = await Promise.all([historyStore.getBlob(id, 'wav'), historyStore.getBlob(id, 'mp3')])
  revokeOutputs()
  if (wav) wavUrl.value = URL.createObjectURL(wav)
  if (mp3) mp3Url.value = URL.createObjectURL(mp3)
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
onBeforeUnmount(() => {
  revokeOutputs()
  void client.terminate()
})
</script>

<template>
  <PageStub
    title="تبدیل متن به گفتار Tiny Ava"
    description="تبدیل سریع متن فارسی و انگلیسی به گفتار با مدل سبک Tiny Ava v2 و سه صدای طبیعی؛ بدون کلون صدا و کاملاً آفلاین."
    :icon="icon"
    tile="tile-emerald"
  >
    <ToolTabs kind="tinyava" history-title="تاریخچه گفتار Tiny Ava" source-label="متن">
      <ModelGate model-id="tiny-ava">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <label for="tinyava-text" class="label">متن</label>
            <textarea id="tinyava-text" v-model="text" dir="auto" rows="6" class="input min-h-36 resize-y leading-8" placeholder="متن فارسی یا انگلیسی..." />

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
              <label class="space-y-1.5 sm:col-span-2">
                <span class="label">تغییر زیر و بمی: {{ pitchShift >= 0 ? '+' : '' }}{{ pitchShift.toFixed(2) }}</span>
                <input v-model.number="pitchShift" type="range" min="-0.3" max="0.3" step="0.02" class="w-full accent-emerald-600" />
              </label>
            </div>

            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>
            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-primary" :disabled="busy" @click="synthesize">
                {{ busy ? 'در حال ساخت گفتار...' : 'ساخت گفتار' }}
              </button>
              <button v-if="wavUrl" type="button" class="btn btn-secondary" @click="download(wavUrl, 'wav')">دانلود WAV</button>
              <button v-if="mp3Url" type="button" class="btn btn-secondary" @click="download(mp3Url, 'mp3')">دانلود MP3</button>
            </div>
          </section>

          <section v-if="playerUrl" class="card space-y-3 p-5 sm:p-6">
            <h2 class="text-base font-bold">خروجی صوتی</h2>
            <audio :src="playerUrl" controls class="audio-player w-full" />
            <details v-if="phones" class="text-xs text-slate-500 dark:text-slate-400">
              <summary class="cursor-pointer font-bold">آوانگاری تولیدشده</summary>
              <pre dir="ltr" class="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-xl bg-slate-100 p-3 text-start dark:bg-white/5">{{ phones }}</pre>
            </details>
            <p class="text-[11px] leading-5 text-slate-500 dark:text-slate-400">
              مدل Tiny Ava ساختار معماری دیگری نسبت به Pocket-TTS دارد و ابزار قبلی «تبدیل متن به گفتار» بدون تغییر باقی می‌ماند.
            </p>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
