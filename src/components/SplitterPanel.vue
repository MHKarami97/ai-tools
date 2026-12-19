<template>
  <div class="splitter-panel">
    <div class="hero">
      <div class="brand-mark">🎤</div>
      <div>
        <p class="eyebrow">Voice Splitter</p>
        <h1>جداسازی صدای خواننده از موسیقی</h1>
        <p class="subtitle">پردازش کاملا روی دستگاه شما، بدون آپلود فایل</p>
      </div>
    </div>

    <div class="card">
      <div
        class="file-drop"
        :class="{ 'is-dragging': isDragging }"
        @dragenter.prevent="isDragging = true"
        @dragover.prevent="isDragging = true"
        @dragleave.prevent="isDragging = false"
        @drop.prevent="onDrop"
        @click="triggerFileInput"
        tabindex="0"
        @keydown.enter="triggerFileInput"
      >
        <div class="upload-icon">📁</div>
        <p class="drop-title">فایل ترانه را انتخاب کنید</p>
        <p class="drop-help">MP3، WAV، M4A، OGG</p>
        <input
          ref="fileInput"
          type="file"
          accept="audio/*"
          @change="onFileChange"
          hidden
        />
      </div>
      <div v-if="fileMeta" class="file-meta">
        <strong>{{ fileMeta.name }}</strong> · {{ fileMeta.size }}
      </div>
    </div>

    <div class="card">
      <div class="section-heading">
        <strong>حذف بخش‌های خالی</strong>
        <span class="quality-pill">اختیاری</span>
      </div>

      <label class="toggle-row">
        <input v-model="trimVocals" type="checkbox" :disabled="isBusy" />
        <span>حذف سکوت از صدای خواننده</span>
      </label>
      <label class="toggle-row">
        <input v-model="trimInstrumental" type="checkbox" :disabled="isBusy" />
        <span>حذف سکوت از آهنگ</span>
      </label>

      <div class="option-grid">
        <div class="field">
          <span>حساسیت</span>
          <AppSelect
            v-model="sensitivity"
            aria-label="حساسیت"
            :disabled="isBusy || !isTrimEnabled"
            :options="[
              { value: 'gentle', label: 'ملایم (فقط سکوت کامل)' },
              { value: 'balanced', label: 'متوسط (پیشنهادی)' },
              { value: 'aggressive', label: 'تهاجمی (نشتی صدا هم حذف شود)' },
            ]"
          />
        </div>
        <div class="field">
          <span>حداقل طول سکوت برای حذف</span>
          <AppSelect
            v-model="minSilenceSeconds"
            aria-label="حداقل طول سکوت برای حذف"
            :disabled="isBusy || !isTrimEnabled"
            :options="[
              { value: 0.5, label: '۰٫۵ ثانیه' },
              { value: 1, label: '۱ ثانیه (پیشنهادی)' },
              { value: 2, label: '۲ ثانیه' },
              { value: 3, label: '۳ ثانیه' },
            ]"
          />
        </div>
      </div>
    </div>

    <div class="card">
      <div class="status-row">
        <strong>{{ statusText }}</strong>
      </div>
      <div class="progress-track">
        <div
          class="progress-bar"
          :style="{ width: progressPercent + '%' }"
        ></div>
      </div>
      <p class="status-detail">{{ statusDetail }}</p>
      <button
        class="primary-button"
        :disabled="!selectedFile || isBusy"
        @click="startSeparation"
      >
        شروع جداسازی
      </button>
      <button
        v-if="isProcessing"
        class="secondary-button"
        @click="cancelSeparation"
      >
        لغو
      </button>
    </div>

    <div v-if="exported" class="card results-card">
      <div class="section-heading">
        <strong>خروجی</strong>
        <span class="quality-pill">{{
          exported.ext === "wav" ? "WAV" : "MP3 " + MP3_KBPS + " kbps"
        }}</span>
      </div>

      <div class="result-list">
        <div class="result-row">
          <div>
            <strong>صدای خواننده</strong>
            <span>Vocal stem{{ trimNote(trimStats?.vocals) }}</span>
          </div>
          <button class="download-button" @click="downloadResult('vocals')">
            دانلود
          </button>
        </div>
        <div class="result-row">
          <div>
            <strong>آهنگ بی‌کلام</strong>
            <span
              >Instrumental stem{{ trimNote(trimStats?.instrumental) }}</span
            >
          </div>
          <button
            class="download-button"
            @click="downloadResult('instrumental')"
          >
            دانلود
          </button>
        </div>
      </div>

      <button
        class="secondary-button"
        :disabled="isBusy"
        @click="rebuildExports"
      >
        اعمال دوباره تنظیمات حذف سکوت (بدون جداسازی مجدد)
      </button>
    </div>

    <section id="lyric-video" class="video-section">
      <template v-if="exported && vocalStem">
        <div class="card video-intro">
          <div class="section-heading">
            <strong>ویدئوی متن آهنگ</strong>
            <span class="quality-pill">جدید</span>
          </div>
          <p class="option-note">
            از همین صدای خواننده، یک ویدئوی عمودی با متن همگام می‌سازید. ویدئو
            از صدای خروجی بالا (با تنظیمات حذف سکوت) ساخته می‌شود.
          </p>
          <button
            v-if="!showVideoTool"
            class="primary-button"
            @click="showVideoTool = true"
          >
            باز کردن ابزار ساخت ویدئو
          </button>
        </div>

        <LyricVideoPanel
          v-if="showVideoTool"
          :key="exportVersion"
          :vocals="vocalStem"
          :vocals-blob="exported.vocals"
          :source-name="activeName"
          :entry-id="entryId"
        />
      </template>

      <div v-else class="card video-lock" aria-disabled="true">
        <div class="section-heading">
          <strong>🔒 ویدئوی متن آهنگ</strong>
          <span class="quality-pill is-muted">غیرفعال</span>
        </div>

        <ol class="lock-steps">
          <li>جداسازی صدای خواننده از آهنگ</li>
          <li>استخراج متن و زمان‌بندی کلمه‌ها</li>
          <li>ساخت ویدئو MP4 با متن همگام</li>
        </ol>

        <p class="option-note" role="status">{{ videoLockMessage }}</p>

        <button
          v-if="!selectedFile"
          class="primary-button"
          @click="triggerFileInput"
        >
          انتخاب آهنگ
        </button>
        <button class="secondary-button" disabled>
          باز کردن ابزار ساخت ویدئو
        </button>
      </div>
    </section>

    <p class="footer-note">
      مدل در اولین اجرا دانلود می‌شود و در سیستم کش می‌ماند.
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import AppSelect from "@/components/AppSelect.vue";
import {
  SplitterClient,
  downloadBlob,
  baseName,
  encodeWav,
} from "@/lib/splitter/client";
import type {
  SplitterProgressState,
  SplitterResult,
} from "@/lib/splitter/client";
import { encodeMp3 } from "@/lib/audio/mp3Client";
import {
  DEFAULT_TRIM_OPTIONS,
  SENSITIVITY_DB,
  SilenceTrimmer,
  type SilenceTrimOptions,
  type TrimSensitivity,
} from "@/lib/audio/silenceTrimmer";
import { stemDecoder } from "@/lib/audio/stemDecoder";
import type { SplitterEntryState } from "@/lib/history/entryStates";
import { historyStore } from "@/lib/history/historyStore";
import { requestPersistentStorage } from "@/lib/storageEstimate";
import { performanceLog } from "@/lib/system/performanceLog";
import type { VocalStem } from "@/lib/video/videoExporter";

const LyricVideoPanel = defineAsyncComponent(
  () => import("@/components/LyricVideoPanel.vue"),
);

interface Stem {
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly removedSeconds: number;
}

interface TrimStats {
  readonly vocals: number;
  readonly instrumental: number;
}

const MODEL_SIZE_MB = 172;
const MP3_KBPS = 192;
const TARGET_SAMPLE_RATE = 44100;

const fileInput = ref<HTMLInputElement | null>(null);
const isDragging = ref(false);
const selectedFile = ref<File | null>(null);
const fileMeta = ref<{ name: string; size: string } | null>(null);
const isProcessing = ref(false);
const isExporting = ref(false);
const statusText = ref("آماده");
const statusDetail = ref("یک فایل صوتی انتخاب کنید.");
const progressPercent = ref(0);
const result = ref<SplitterResult | null>(null);
const exported = ref<{
  vocals: Blob;
  instrumental: Blob;
  ext: "mp3" | "wav";
} | null>(null);
const trimStats = ref<TrimStats | null>(null);
const vocalStem = shallowRef<VocalStem | null>(null);
const showVideoTool = ref(false);
const exportVersion = ref(0);

const route = useRoute();
const router = useRouter();
const entryId = ref<number | null>(null);
const restoredName = ref<string | null>(null);
const activeName = computed(
  () => selectedFile.value?.name ?? restoredName.value ?? "",
);

const trimVocals = ref(true);
const trimInstrumental = ref(false);
const sensitivity = ref<TrimSensitivity>("balanced");
const minSilenceSeconds = ref(DEFAULT_TRIM_OPTIONS.minSilenceSeconds);

const isBusy = computed(() => isProcessing.value || isExporting.value);
const isTrimEnabled = computed(
  () => trimVocals.value || trimInstrumental.value,
);

const videoLockMessage = computed(() => {
  if (isProcessing.value) {
    return "جداسازی در حال انجام است. بعد از پایان، این بخش فعال می‌شود.";
  }
  if (isExporting.value) {
    return "خروجی در حال ساخت است. چند لحظه صبر کنید.";
  }
  return selectedFile.value
    ? "آهنگ انتخاب شده است. بعد از پایان جداسازی، این بخش فعال می‌شود."
    : "برای فعال شدن، ابتدا یک آهنگ انتخاب کنید و جداسازی را اجرا کنید.";
});

let client: SplitterClient | null = null;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / 1024 / 1024).toFixed(1) + " MB";
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60)
    .toString()
    .padStart(2, "0");
  return `${mins}:${secs}`;
}

function trimNote(removedSeconds: number | undefined): string {
  if (removedSeconds === undefined || removedSeconds <= 0) return "";
  return ` · ${formatDuration(removedSeconds)} سکوت حذف شد`;
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function triggerFileInput(): void {
  fileInput.value?.click();
}

function onFileChange(event: Event): void {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (file) selectFile(file);
}

function onDrop(event: DragEvent): void {
  isDragging.value = false;
  const file = event.dataTransfer?.files?.[0];
  if (file) selectFile(file);
}

function resetOutputs(): void {
  entryId.value = null;
  restoredName.value = null;
  result.value = null;
  exported.value = null;
  trimStats.value = null;
  vocalStem.value = null;
  showVideoTool.value = false;
}

function selectFile(file: File): void {
  if (
    !file.type.startsWith("audio/") &&
    !/\.(mp3|wav|m4a|ogg|flac)$/i.test(file.name)
  ) {
    statusText.value = "فرمت پشتیبانی نمی‌شود";
    statusDetail.value = "یک فایل MP3، WAV، M4A، OGG یا FLAC انتخاب کنید.";
    progressPercent.value = 0;
    return;
  }

  selectedFile.value = file;
  resetOutputs();
  fileMeta.value = { name: file.name, size: formatBytes(file.size) };
  statusText.value = "آماده";
  statusDetail.value = "برای شروع، دکمه جداسازی را بزنید.";
  progressPercent.value = 0;
}

async function readAudio(file: File): Promise<{
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  length: number;
}> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await file.arrayBuffer());
    const left = decoded.getChannelData(0).slice();
    const right =
      decoded.numberOfChannels > 1
        ? decoded.getChannelData(1).slice()
        : left.slice();
    return {
      left,
      right,
      sampleRate: decoded.sampleRate,
      length: decoded.length,
    };
  } finally {
    await context.close();
  }
}

function resampleChannel(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate) return input;

  const outputLength = Math.max(
    1,
    Math.round((input.length * toRate) / fromRate),
  );
  const output = new Float32Array(outputLength);
  const ratio = fromRate / toRate;

  for (let i = 0; i < outputLength; i += 1) {
    const position = i * ratio;
    const index = Math.floor(position);
    const fraction = position - index;
    const a = input[Math.min(index, input.length - 1)] ?? 0;
    const b = input[Math.min(index + 1, input.length - 1)] ?? a;
    output[i] = a + (b - a) * fraction;
  }

  return output;
}

function onProgress(state: SplitterProgressState): void {
  if (state.type === "model") {
    const loaded = state.loaded ?? 0;
    const total = state.total || MODEL_SIZE_MB * 1024 * 1024;
    statusText.value = "در حال دانلود مدل";
    statusDetail.value = `${formatBytes(loaded)} از ${formatBytes(total)}`;
    progressPercent.value = (loaded / total) * 100;
  } else if (state.type === "process") {
    if (state.message) {
      statusText.value = "در حال آماده‌سازی";
      statusDetail.value = state.message;
      progressPercent.value = 100;
    } else if (typeof state.progress === "number") {
      statusText.value = "در حال جداسازی";
      statusDetail.value = `بخش ${state.currentSegment ?? 0} از ${state.totalSegments ?? 0}`;
      progressPercent.value = state.progress * 100;
    }
  }
}

function currentTrimOptions(): SilenceTrimOptions {
  return {
    ...DEFAULT_TRIM_OPTIONS,
    thresholdDb: SENSITIVITY_DB[sensitivity.value],
    minSilenceSeconds: minSilenceSeconds.value,
  };
}

function prepareStem(
  trimmer: SilenceTrimmer,
  left: Float32Array,
  right: Float32Array,
  enabled: boolean,
): Stem {
  if (!enabled) return { left, right, removedSeconds: 0 };

  const trimmed = trimmer.trim(left, right, currentTrimOptions());
  return {
    left: trimmed.left,
    right: trimmed.right,
    removedSeconds: trimmed.removedSeconds,
  };
}

async function buildExports(
  sourceName: string,
  data: SplitterResult,
  recordHistory: boolean,
): Promise<void> {
  isExporting.value = true;

  try {
    if (isTrimEnabled.value) {
      statusText.value = "در حال حذف بخش‌های خالی";
      statusDetail.value = "تشخیص سکوت در استم‌ها...";
      progressPercent.value = 100;
      await yieldToUi();
    }

    const trimmer = new SilenceTrimmer(data.sampleRate);
    const vocals = prepareStem(
      trimmer,
      data.vocalsLeft,
      data.vocalsRight,
      trimVocals.value,
    );
    const instrumental = prepareStem(
      trimmer,
      data.instrumentalLeft,
      data.instrumentalRight,
      trimInstrumental.value,
    );

    statusText.value = "در حال ساخت خروجی";
    statusDetail.value = "کدگذاری MP3...";
    await yieldToUi();

    let vocalsBlob: Blob;
    let instrumentalBlob: Blob;
    let ext: "mp3" | "wav" = "mp3";

    try {
      [vocalsBlob, instrumentalBlob] = await Promise.all([
        encodeMp3([vocals.left, vocals.right], data.sampleRate, MP3_KBPS),
        encodeMp3(
          [instrumental.left, instrumental.right],
          data.sampleRate,
          MP3_KBPS,
        ),
      ]);
    } catch (error) {
      console.error("MP3 encoding failed, falling back to WAV", error);
      ext = "wav";
      vocalsBlob = encodeWav(vocals.left, vocals.right, data.sampleRate);
      instrumentalBlob = encodeWav(
        instrumental.left,
        instrumental.right,
        data.sampleRate,
      );
    }

    exported.value = {
      vocals: vocalsBlob,
      instrumental: instrumentalBlob,
      ext,
    };
    trimStats.value = {
      vocals: vocals.removedSeconds,
      instrumental: instrumental.removedSeconds,
    };
    vocalStem.value = {
      left: vocals.left,
      right: vocals.right,
      sampleRate: data.sampleRate,
    };
    exportVersion.value += 1;

    await persistHistory(
      sourceName,
      ext,
      vocalsBlob,
      instrumentalBlob,
      recordHistory,
    );
  } finally {
    isExporting.value = false;
  }
}

async function startSeparation(): Promise<void> {
  if (!selectedFile.value || isBusy.value) return;

  isProcessing.value = true;
  resetOutputs();
  statusText.value = "در حال خواندن فایل";
  statusDetail.value = "رمزگشایی صدا...";
  progressPercent.value = 2;

  try {
    const source = selectedFile.value;
    const decoded = await readAudio(source);
    const left = resampleChannel(
      decoded.left,
      decoded.sampleRate,
      TARGET_SAMPLE_RATE,
    );
    const right = resampleChannel(
      decoded.right,
      decoded.sampleRate,
      TARGET_SAMPLE_RATE,
    );
    const duration = left.length / TARGET_SAMPLE_RATE;

    statusText.value = "آماده جداسازی";
    statusDetail.value = `مدت فایل ${formatDuration(duration)}`;
    progressPercent.value = 5;

    client = new SplitterClient();
    client.onProgress = onProgress;

    const startedAt = performance.now();
    await client.separate(left, right);
    performanceLog.record("splitter", duration, performance.now() - startedAt);

    result.value = client.getResult();
    isProcessing.value = false;

    if (result.value) {
      await buildExports(source.name, result.value, true);
    }

    statusText.value = "انجام شد";
    statusDetail.value = "فایل‌ها آماده دانلود هستند.";
    progressPercent.value = 100;
  } catch (error) {
    isProcessing.value = false;
    statusText.value = "خطا";
    statusDetail.value = (error as Error).message;
    progressPercent.value = 0;
  }
}

async function rebuildExports(): Promise<void> {
  if (!activeName.value || !result.value || isBusy.value) return;

  try {
    await buildExports(activeName.value, result.value, false);
    statusText.value = "انجام شد";
    statusDetail.value = "خروجی با تنظیمات جدید ساخته شد.";
  } catch (error) {
    statusText.value = "خطا";
    statusDetail.value = (error as Error).message;
  }
}

function cancelSeparation(): void {
  if (!isProcessing.value) return;

  isProcessing.value = false;
  client?.cancel();
  client = null;
  statusText.value = "لغو شد";
  statusDetail.value = "جداسازی متوقف شد.";
  progressPercent.value = 0;
}

function downloadResult(kind: "vocals" | "instrumental"): void {
  if (!exported.value || !activeName.value) return;

  downloadBlob(
    exported.value[kind],
    `${baseName(activeName.value)}-${kind}.${exported.value.ext}`,
  );
}

async function persistHistory(
  name: string,
  ext: "mp3" | "wav",
  vocalsBlob: Blob,
  instrumentalBlob: Blob,
  isNewJob: boolean,
): Promise<void> {
  const base = baseName(name);
  const outputs = [`${base}-vocals.${ext}`, `${base}-instrumental.${ext}`];
  const state: Partial<SplitterEntryState> = {
    ext,
    trimVocals: trimVocals.value,
    trimInstrumental: trimInstrumental.value,
    sensitivity: sensitivity.value,
    minSilenceSeconds: minSilenceSeconds.value,
    trimStats: trimStats.value ?? { vocals: 0, instrumental: 0 },
  };
  const blobs = { vocals: vocalsBlob, instrumental: instrumentalBlob };

  try {
    if (isNewJob || entryId.value === null) {
      await requestPersistentStorage();
      const id = await historyStore.add(
        {
          kind: "splitter",
          sourceName: name,
          outputs,
          stage: "separated",
          state: { ...state, fileBytes: selectedFile.value?.size ?? 0 },
        },
        blobs,
      );
      entryId.value = id;
      await router.replace({
        query: { ...route.query, resume: String(id) },
        hash: route.hash,
      });
    } else {
      await historyStore.update(entryId.value, { outputs, state }, blobs);
    }
  } catch (error) {
    console.error("History save failed", error);
  }
}

async function resumeEntry(id: number): Promise<void> {
  if (id === entryId.value || isBusy.value) return;

  isExporting.value = true;
  statusText.value = "در حال بارگذاری از تاریخچه";
  statusDetail.value = "خواندن فایل‌های ذخیره‌شده...";
  progressPercent.value = 100;

  try {
    const entry = await historyStore.get(id);
    const state = entry?.state as SplitterEntryState | null | undefined;
    if (!entry || entry.kind !== "splitter" || !state) {
      throw new Error("این مورد قابل ادامه نیست.");
    }

    const [vocalsBlob, instrumentalBlob] = await Promise.all([
      historyStore.getBlob(id, "vocals"),
      historyStore.getBlob(id, "instrumental"),
    ]);
    if (!vocalsBlob || !instrumentalBlob) {
      throw new Error("فایل‌های ذخیره‌شده پیدا نشد.");
    }

    const [vocals, instrumental] = await Promise.all([
      stemDecoder.decode(vocalsBlob, TARGET_SAMPLE_RATE),
      stemDecoder.decode(instrumentalBlob, TARGET_SAMPLE_RATE),
    ]);

    selectedFile.value = null;
    resetOutputs();
    restoredName.value = entry.sourceName;
    fileMeta.value = {
      name: entry.sourceName,
      size: formatBytes(state.fileBytes ?? 0),
    };
    trimVocals.value = state.trimVocals;
    trimInstrumental.value = state.trimInstrumental;
    sensitivity.value = state.sensitivity;
    minSilenceSeconds.value = state.minSilenceSeconds;

    result.value = {
      sampleRate: vocals.sampleRate,
      vocalsLeft: vocals.left,
      vocalsRight: vocals.right,
      instrumentalLeft: instrumental.left,
      instrumentalRight: instrumental.right,
    };
    exported.value = {
      vocals: vocalsBlob,
      instrumental: instrumentalBlob,
      ext: state.ext,
    };
    trimStats.value = state.trimStats;
    vocalStem.value = {
      left: vocals.left,
      right: vocals.right,
      sampleRate: vocals.sampleRate,
    };
    entryId.value = id;
    showVideoTool.value = Boolean(state.video);
    exportVersion.value += 1;

    statusText.value = "از تاریخچه بارگذاری شد";
    statusDetail.value = "می‌توانید ویرایش کنید یا ساخت ویدئو را ادامه دهید.";
  } catch (error) {
    statusText.value = "خطا";
    statusDetail.value = (error as Error).message;
    progressPercent.value = 0;
  } finally {
    isExporting.value = false;
  }
}

watch(
  () => route.query.resume,
  (value) => {
    const id = Number(value);
    if (Number.isInteger(id) && id > 0) void resumeEntry(id);
  },
  { immediate: true },
);
</script>

<style scoped>
.splitter-panel {
  max-width: 1120px;
  margin: 0 auto;
  padding: 8px 0 24px;
}

.hero {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 22px;
}

.brand-mark {
  display: grid;
  width: 52px;
  height: 52px;
  place-items: center;
  flex: 0 0 auto;
  color: #ffffff;
  background: linear-gradient(135deg, #059669, #0d9488 50%, #0284c7);
  border-radius: 16px;
  box-shadow: 0 14px 28px -12px rgba(5, 150, 105, 0.65);
  font-size: 26px;
  font-weight: 800;
}

.eyebrow {
  margin: 0 0 4px;
  color: var(--sp-eyebrow);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.06em;
}

h1,
h2,
p {
  margin-top: 0;
}

h1 {
  margin-bottom: 6px;
  color: var(--sp-text-main);
  font-size: clamp(1.35rem, 1.1rem + 1vw, 1.85rem);
  font-weight: 800;
  line-height: 1.4;
  letter-spacing: -0.01em;
}

.subtitle {
  margin-bottom: 0;
  color: var(--sp-text-muted);
  font-size: 13px;
  line-height: 1.9;
}

.card {
  margin-bottom: 14px;
  padding: 18px;
  background: var(--sp-card-bg);
  border: 1px solid var(--sp-card-border);
  border-radius: 20px;
  box-shadow: var(--sp-card-shadow);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  transition: background-color 0.2s, border-color 0.2s;
}

.file-drop {
  display: flex;
  min-height: 170px;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-direction: column;
  padding: 20px;
  text-align: center;
  cursor: pointer;
  background: var(--sp-drop-bg);
  border: 1.5px dashed var(--sp-drop-border);
  border-radius: 16px;
  transition:
    border-color 0.2s,
    background 0.2s,
    transform 0.2s;
}

.file-drop:hover,
.file-drop.is-dragging {
  background: var(--sp-drop-hover-bg);
  border-color: var(--sp-drop-hover-border);
  transform: translateY(-1px);
}

.file-drop:focus-visible {
  outline: 2px solid var(--sp-accent);
  outline-offset: 3px;
}

.upload-icon {
  color: var(--sp-accent);
  font-size: 30px;
  font-weight: 300;
}

.drop-title {
  color: var(--sp-text-main);
  font-size: 15px;
  font-weight: 750;
}

.drop-help {
  color: var(--sp-text-muted);
  font-size: 12px;
  line-height: 1.7;
}

.file-meta {
  margin-top: 12px;
  padding: 10px 12px;
  color: var(--sp-text-muted);
  background: var(--sp-row-bg);
  border: 1px solid var(--sp-row-border);
  border-radius: 12px;
  font-size: 12px;
  line-height: 1.8;
  word-break: break-word;
}

.file-meta strong {
  color: var(--sp-text-main);
}

.status-row,
.section-heading,
.result-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.status-row {
  margin-bottom: 10px;
  color: var(--sp-text-muted);
  font-size: 12px;
}

.status-row strong,
.section-heading strong {
  color: var(--sp-text-main);
  font-size: 14px;
  font-weight: 700;
}

.section-heading {
  margin-bottom: 14px;
}

.quality-pill {
  padding: 4px 10px;
  color: var(--sp-pill-color);
  background: var(--sp-pill-bg);
  border-radius: 99px;
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
}

.toggle-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 36px;
  padding: 6px 0;
  color: var(--sp-text-main);
  font-size: 13px;
  cursor: pointer;
}

.toggle-row input {
  width: 18px;
  height: 18px;
  accent-color: var(--sp-accent);
}

.option-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
  margin-top: 10px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--sp-text-muted);
  font-size: 12px;
  font-weight: 600;
}

.field select {
  width: 100%;
  padding: 10px 12px;
  color: var(--sp-input-text);
  background: var(--sp-input-bg);
  border: 1px solid var(--sp-input-border);
  border-radius: 12px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  min-height: 44px;
  transition: border-color 0.2s, background-color 0.2s, box-shadow 0.2s;
}

.field select:focus-visible {
  outline: none;
  border-color: var(--sp-accent);
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.18);
}

.field select option {
  background: var(--sp-card-bg);
  color: var(--sp-input-text);
}

.field select:disabled {
  opacity: 0.5;
}

.option-note {
  margin: 12px 0 0;
  color: var(--sp-text-muted);
  font-size: 11px;
  line-height: 1.9;
}

.progress-track {
  height: 8px;
  overflow: hidden;
  background: var(--sp-progress-track);
  border-radius: 99px;
}

.progress-bar {
  width: 0;
  height: 100%;
  background: var(--sp-progress-gradient);
  border-radius: inherit;
  transition: width 0.25s ease;
}

.status-detail {
  min-height: 31px;
  margin: 10px 0 14px;
  color: var(--sp-text-muted);
  font-size: 12px;
  line-height: 1.8;
}

.primary-button,
.secondary-button {
  width: 100%;
  min-height: 46px;
  padding: 12px 16px;
  border: 0;
  border-radius: 13px;
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  transition:
    opacity 0.2s,
    transform 0.15s,
    box-shadow 0.2s,
    border-color 0.2s;
}

.primary-button {
  color: var(--sp-btn-primary-text);
  background: var(--sp-btn-primary-bg);
  box-shadow: 0 14px 28px -12px rgba(5, 150, 105, 0.55);
}

.secondary-button {
  margin-top: 10px;
  color: var(--sp-btn-secondary-text);
  background: var(--sp-btn-secondary-bg);
  border: 1px solid var(--sp-btn-secondary-border);
}

.primary-button:active:not(:disabled),
.secondary-button:active:not(:disabled) {
  transform: scale(0.985);
}

.primary-button:focus-visible,
.secondary-button:focus-visible,
.download-button:focus-visible {
  outline: none;
  box-shadow:
    0 0 0 2px var(--app-bg),
    0 0 0 4px var(--sp-accent);
}

.primary-button:disabled,
.secondary-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
  box-shadow: none;
}

.result-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 4px;
}

.result-row {
  padding: 12px 14px;
  background: var(--sp-row-bg);
  border: 1px solid var(--sp-row-border);
  border-radius: 14px;
}

.result-row div {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.result-row strong {
  color: var(--sp-text-main);
  font-size: 13px;
  font-weight: 700;
}

.result-row span {
  color: var(--sp-text-muted);
  font-size: 11px;
}

.download-button {
  flex: 0 0 auto;
  min-height: 40px;
  padding: 8px 16px;
  color: var(--sp-btn-download-text);
  background: var(--sp-btn-download-bg);
  border: 0;
  border-radius: 11px;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition: opacity 0.2s, transform 0.15s;
}

.download-button:hover {
  opacity: 0.9;
}

.download-button:active:not(:disabled) {
  transform: scale(0.97);
}

.footer-note {
  margin: 4px 0 0;
  color: var(--sp-text-muted);
  font-size: 11px;
  line-height: 1.9;
  text-align: center;
}

@media (min-width: 480px) {
  .option-grid {
    grid-template-columns: 1fr 1fr;
  }
}

.video-section {
  scroll-margin-top: 88px;
}

.video-lock {
  border-style: dashed;
}

.video-lock .section-heading strong {
  color: var(--sp-text-muted);
}

.quality-pill.is-muted {
  color: var(--sp-pill-muted-color);
  background: var(--sp-pill-muted-bg);
}

.lock-steps {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0 0 12px;
  padding: 0;
  list-style: none;
  counter-reset: step;
}

.lock-steps li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  color: var(--sp-text-muted);
  background: var(--sp-row-bg);
  border: 1px solid var(--sp-row-border);
  border-radius: 12px;
  font-size: 12px;
  line-height: 1.7;
  opacity: 0.9;
  counter-increment: step;
}

.lock-steps li::before {
  display: grid;
  width: 22px;
  height: 22px;
  flex: 0 0 auto;
  place-items: center;
  content: counter(step);
  color: var(--sp-pill-color);
  background: var(--sp-pill-bg);
  border-radius: 50%;
  font-size: 11px;
  font-weight: 700;
}

@media (max-width: 640px) {
  .field select {
    font-size: 16px;
  }
}

@media (min-width: 1024px) {
  .splitter-panel {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 16px;
    align-items: start;
  }

  .hero,
  .video-section,
  .footer-note {
    grid-column: 1 / -1;
  }

  .hero {
    margin-bottom: 4px;
  }

  .card {
    margin-bottom: 0;
  }

  .video-section {
    margin-top: 4px;
  }

  .footer-note {
    margin-top: 4px;
  }
}
</style>
