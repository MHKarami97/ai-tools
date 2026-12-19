<template>
  <div class="lyric-panel">
    <div class="card">
      <div class="section-heading">
        <strong>۱. بازهٔ ویدئو</strong>
        <span class="pill">{{ formatTime(duration) }} کل صدا</span>
      </div>

      <audio
        ref="audioEl"
        class="audio"
        :src="audioUrl"
        controls
        preload="metadata"
        @play="onAudioPlay"
        @pause="onAudioPause"
        @ended="onAudioPause"
        @seeked="onAudioSeeked"
      ></audio>

      <div class="option-grid">
        <label class="field">
          <span>شروع (ثانیه)</span>
          <input
            v-model.number="rangeStart"
            type="number"
            min="0"
            step="0.1"
            :disabled="isBusy"
            @change="normalizeRange"
          />
        </label>
        <label class="field">
          <span>پایان (ثانیه)</span>
          <input
            v-model.number="rangeEnd"
            type="number"
            min="0"
            step="0.1"
            :disabled="isBusy"
            @change="normalizeRange"
          />
        </label>
      </div>

      <div class="button-row">
        <button
          class="ghost-button"
          :disabled="isBusy"
          @click="setStartFromPlayer"
        >
          شروع = موقعیت پخش
        </button>
        <button
          class="ghost-button"
          :disabled="isBusy"
          @click="setEndFromPlayer"
        >
          پایان = موقعیت پخش
        </button>
      </div>

      <p class="note" :class="{ warn: clipDuration > RECOMMENDED_MAX_SECONDS }">
        طول ویدئو: {{ formatTime(clipDuration) }}.
        <template v-if="clipDuration > RECOMMENDED_MAX_SECONDS">
          برای ریلز، طول مجاز را در اکانت خودتان بررسی کنید؛ ویدئوی طولانی‌تر
          رندر و حجم بیشتری دارد.
        </template>
      </p>
    </div>

    <div class="card">
      <div class="section-heading">
        <strong>۲. متن آهنگ</strong>
        <span class="pill">{{ lines.length }} خط</span>
      </div>

      <div class="option-grid">
        <div class="field">
          <span>مدل تشخیص</span>
          <AppSelect
            v-model="modelId"
            aria-label="مدل تشخیص"
            :disabled="isBusy"
            :options="TRANSCRIPTION_MODELS.map((item) => ({ value: item.id, label: item.label }))"
          />
        </div>
        <div v-if="!isTinyAsr" class="field">
          <span>زبان خواننده</span>
          <AppSelect
            v-model="languageCode"
            aria-label="زبان خواننده"
            :disabled="isBusy"
            :options="LANGUAGES.map((item) => ({ value: item.code, label: item.label }))"
          />
        </div>
      </div>

      <div v-if="!isTinyAsr" class="option-grid">
        <div class="field">
          <span>حالت اجرا</span>
          <AppSelect
            v-model="profile"
            aria-label="حالت اجرا"
            :disabled="isBusy"
            :options="EXECUTION_PROFILES.map((item) => ({ value: item.id, label: item.label }))"
          />
        </div>
      </div>
      <p v-else class="note">
        TinyASR فقط زبان فارسی را پشتیبانی می‌کند و به تنظیم زبان و حالت اجرا نیاز ندارد.
      </p>

      <button
        class="primary-button"
        :disabled="isBusy || !rangeValid"
        @click="transcribe"
      >
        تشخیص متن از صدای خواننده
      </button>
      <button
        v-if="isTranscribing"
        class="secondary-button"
        @click="cancelTranscribe"
      >
        لغو
      </button>

      <div v-if="isTranscribing || transcribeStatus" class="status-block">
        <div v-if="isTranscribing" class="progress-track">
          <div
            class="progress-bar"
            :class="{ indeterminate: !downloadPercent }"
            :style="{ width: (downloadPercent || 100) + '%' }"
          ></div>
        </div>
        <p class="note">{{ transcribeStatus }}</p>
      </div>

      <label class="field lyrics-field">
        <span>متن (هر خط = یک خط در ویدئو؛ برای شکست خط Enter بزنید)</span>
        <textarea
          v-model="lyricsText"
          rows="8"
          dir="rtl"
          spellcheck="false"
          :disabled="isBusy"
          placeholder="بعد از تشخیص، متن اینجا ظاهر می‌شود. می‌توانید خودتان هم متن را بنویسید."
          @input="onLyricsInput"
        ></textarea>
      </label>

      <div class="option-grid">
        <label class="field">
          <span>حداکثر کلمه در هر خط</span>
          <input
            v-model.number="maxWordsPerLine"
            type="number"
            min="1"
            max="12"
            :disabled="isBusy || words.length === 0"
          />
        </label>
        <div class="field align-end">
          <button
            class="ghost-button"
            :disabled="isBusy || words.length === 0"
            @click="rebuildLines"
          >
            خط‌بندی خودکار مجدد
          </button>
        </div>
      </div>

      <p v-if="rangeOutsideTranscription" class="note warn">
        متن فقط برای بازهٔ {{ formatTime(transcribedRange?.start ?? 0) }} تا
        {{ formatTime(transcribedRange?.end ?? 0) }} تشخیص داده شده؛ بخش‌های
        بیرون از آن متنی ندارند.
      </p>
      <p class="note">
        زمان‌بندی از روی صدای خواننده است و با ویرایش متن، کلمه‌های تغییرنکرده
        زمان خودشان را نگه می‌دارند. اگر بیشتر متن را عوض کنید، زمان‌ها تقریبی
        روی بازهٔ خوانده‌شده پخش می‌شوند.
      </p>
    </div>

    <div class="card">
      <div class="section-heading">
        <strong>۳. ظاهر ویدئو</strong>
      </div>

      <div class="option-grid">
        <div class="field">
          <span>اندازه</span>
          <AppSelect
            v-model="sizePresetId"
            aria-label="اندازه"
            :disabled="isBusy"
            :options="[
              ...SIZE_PRESETS.map((item) => ({ value: item.id, label: item.label })),
              { value: 'custom', label: 'دلخواه' },
            ]"
          />
        </div>
        <div class="field">
          <span>نرخ فریم (حداکثر {{ MAX_FPS }})</span>
          <AppSelect
            v-model="fps"
            aria-label="نرخ فریم"
            :disabled="isBusy"
            :options="FPS_OPTIONS.map((item) => ({ value: item, label: `${item} fps` }))"
          />
        </div>
      </div>

      <div v-if="sizePresetId === 'custom'" class="option-grid">
        <label class="field">
          <span>عرض (پیکسل)</span>
          <input
            v-model.number="customWidth"
            type="number"
            :min="MIN_DIMENSION"
            :max="MAX_DIMENSION"
            step="2"
            :disabled="isBusy"
          />
        </label>
        <label class="field">
          <span>ارتفاع (پیکسل)</span>
          <input
            v-model.number="customHeight"
            type="number"
            :min="MIN_DIMENSION"
            :max="MAX_DIMENSION"
            step="2"
            :disabled="isBusy"
          />
        </label>
      </div>

      <div class="option-grid">
        <div class="field">
          <span>فونت</span>
          <AppSelect
            v-model="fontId"
            aria-label="فونت"
            :disabled="isBusy"
            :options="[
              ...FONT_OPTIONS.map((item) => ({ value: item.id, label: item.label })),
              ...(customFontFamily ? [{ value: 'custom', label: 'فونت آپلودشده' }] : []),
            ]"
          />
        </div>
        <div class="field">
          <span>ضخامت</span>
          <AppSelect
            v-model="fontWeight"
            aria-label="ضخامت"
            :disabled="isBusy"
            :options="availableWeights.map((item) => ({ value: item, label: String(item) }))"
          />
        </div>
      </div>

      <div class="option-grid">
        <label class="field">
          <span>آپلود فونت (ttf / otf / woff2)</span>
          <input
            type="file"
            accept=".ttf,.otf,.woff,.woff2"
            :disabled="isBusy"
            @change="onFontFile"
          />
        </label>
        <label class="field">
          <span>اندازهٔ متن: {{ Math.round(fontScale * 1000) / 10 }}٪</span>
          <input
            v-model.number="fontScale"
            type="range"
            min="0.04"
            max="0.14"
            step="0.005"
            :disabled="isBusy"
          />
        </label>
      </div>

      <div class="option-grid">
        <div class="field">
          <span>انیمیشن نوشتن متن</span>
          <AppSelect
            v-model="animation"
            aria-label="انیمیشن نوشتن متن"
            :disabled="isBusy"
            :options="[
              { value: 'karaoke', label: 'کاراکه (رنگ‌شدن کلمه‌ها)' },
              { value: 'typewriter', label: 'تایپی (حرف‌به‌حرف)' },
              { value: 'fade', label: 'محو شدن' },
              { value: 'slide', label: 'لغزش از پایین' },
              { value: 'none', label: 'بدون انیمیشن' },
            ]"
          />
        </div>
        <div class="field">
          <span>رنگ‌ها</span>
          <div class="color-row">
            <input
              v-model="textColor"
              type="color"
              title="رنگ متن"
              :disabled="isBusy"
            />
            <input
              v-model="highlightColor"
              type="color"
              title="رنگ هایلایت"
              :disabled="isBusy"
            />
          </div>
        </div>
      </div>

      <label class="toggle-row">
        <input v-model="showContext" type="checkbox" :disabled="isBusy" />
        <span>نمایش خط قبلی و بعدی کم‌رنگ</span>
      </label>
      <label class="toggle-row">
        <input v-model="textShadow" type="checkbox" :disabled="isBusy" />
        <span>سایهٔ متن (خوانایی بیشتر)</span>
      </label>

      <div class="option-grid">
        <div class="field">
          <span>پس‌زمینه</span>
          <AppSelect
            v-model="backgroundKind"
            aria-label="پس‌زمینه"
            :disabled="isBusy"
            :options="[
              { value: 'gradient', label: 'گرادیان' },
              { value: 'solid', label: 'رنگ ساده' },
              { value: 'image', label: 'تصویر' },
            ]"
          />
        </div>

        <div v-if="backgroundKind === 'solid'" class="field">
          <span>رنگ پس‌زمینه</span>
          <input v-model="backgroundColor" type="color" :disabled="isBusy" />
        </div>

        <div v-else-if="backgroundKind === 'gradient'" class="field">
          <span>رنگ‌های گرادیان</span>
          <div class="color-row">
            <input v-model="gradientFrom" type="color" :disabled="isBusy" />
            <input v-model="gradientTo" type="color" :disabled="isBusy" />
          </div>
        </div>

        <label v-else class="field">
          <span>تصویر پس‌زمینه</span>
          <input
            type="file"
            accept="image/*"
            :disabled="isBusy"
            @change="onBackgroundFile"
          />
        </label>
      </div>

      <label v-if="backgroundKind === 'gradient'" class="field">
        <span>زاویهٔ گرادیان: {{ gradientAngle }}°</span>
        <input
          v-model.number="gradientAngle"
          type="range"
          min="0"
          max="360"
          step="5"
          :disabled="isBusy"
        />
      </label>
      <label v-if="backgroundKind === 'image'" class="field">
        <span>تیرگی روی تصویر: {{ Math.round(imageDim * 100) }}٪</span>
        <input
          v-model.number="imageDim"
          type="range"
          min="0"
          max="0.9"
          step="0.05"
          :disabled="isBusy"
        />
      </label>
    </div>

    <div class="card">
      <div class="section-heading">
        <strong>۴. پیش‌نمایش</strong>
        <span class="pill" dir="ltr"
          >{{ videoSize.width }}×{{ videoSize.height }} · {{ fps }}fps</span
        >
      </div>

      <canvas
        ref="previewCanvas"
        class="preview"
        :width="previewSize.width"
        :height="previewSize.height"
      ></canvas>

      <input
        class="scrubber"
        type="range"
        min="0"
        :max="Math.max(clipDuration, 0.1)"
        step="0.05"
        :value="previewTime"
        :disabled="!rangeValid"
        @input="onScrub"
      />

      <button
        class="secondary-button"
        :disabled="!rangeValid"
        @click="togglePlayback"
      >
        {{ isPlaying ? "توقف پیش‌نمایش" : "پخش پیش‌نمایش با صدا" }}
      </button>
    </div>

    <div class="card">
      <div class="section-heading">
        <strong>۵. ساخت ویدئو</strong>
        <span v-if="resultInfo" class="pill" dir="ltr">{{ resultInfo }}</span>
      </div>

      <button
        class="primary-button"
        :disabled="isBusy || !canExport"
        @click="exportVideo"
      >
        ساخت ویدئو MP4
      </button>
      <button v-if="isExporting" class="secondary-button" @click="cancelExport">
        لغو
      </button>

      <div v-if="isExporting || exportStatus" class="status-block">
        <div v-if="isExporting" class="progress-track">
          <div
            class="progress-bar"
            :style="{ width: exportPercent + '%' }"
          ></div>
        </div>
        <p class="note" :class="{ warn: exportFailed }">{{ exportStatus }}</p>
      </div>

      <div v-if="resultUrl" class="result">
        <video
          class="result-video"
          :src="resultUrl"
          controls
          playsinline
        ></video>
        <button class="download-button" @click="downloadVideo">
          دانلود ویدئو
        </button>
      </div>

      <p v-if="!canExport && !isBusy" class="note">
        برای ساخت ویدئو، بازهٔ معتبر و حداقل یک خط متن لازم است.
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from "vue";
import AppSelect from "@/components/AppSelect.vue";
import { fontLoader } from "@/lib/video/fontLoader";
import { LyricFrameRenderer } from "@/lib/video/lyricRenderer";
import {
  ExportCancelledError,
  LyricVideoExporter,
  type VocalStem,
} from "@/lib/video/videoExporter";
import {
  DEFAULT_FPS,
  DEFAULT_STYLE,
  FONT_OPTIONS,
  FPS_OPTIONS,
  MAX_DIMENSION,
  MAX_FPS,
  MIN_DIMENSION,
  SIZE_PRESETS,
  clampFps,
  normalizeSize,
  type BackgroundKind,
  type TextAnimation,
  type VideoSize,
  type VideoStyle,
} from "@/lib/video/videoStyle";
import { DEFAULT_LINE_OPTIONS, LineBuilder } from "@/lib/lyrics/lineBuilder";
import { LyricsAligner } from "@/lib/lyrics/lyricsAligner";
import {
  TimedTranscriber,
  type TimedTranscribeProgress,
} from "@/lib/lyrics/timedTranscriber";
import {
  EXECUTION_PROFILES,
  LANGUAGES,
  TRANSCRIPTION_MODELS,
  engineOfModel,
  type ExecutionProfile,
} from "@/lib/lyrics/transcribeProtocol";
import {
  linesToText,
  type LyricLine,
  type LyricWord,
  type TimeRange,
} from "@/lib/lyrics/types";
import { baseName } from "@/lib/splitter/client";
import type { LyricVideoDraft } from "@/lib/history/entryStates";
import type { HistoryStage } from "@/lib/history/historyStore";
import {
  lyricDraftRepository,
  type LoadedLyricDraft,
  type LyricAssetSlot,
} from "@/lib/history/lyricDraftRepository";

const props = defineProps<{
  vocals: VocalStem;
  vocalsBlob: Blob;
  sourceName: string;
  entryId?: number | null;
}>();

const RECOMMENDED_MAX_SECONDS = 90;
const DEFAULT_CLIP_SECONDS = 60;
const PREVIEW_LONG_SIDE = 640;
const ALIGN_DEBOUNCE_MS = 250;
const SAVE_DEBOUNCE_MS = 1000;

const lineBuilder = new LineBuilder();
const aligner = new LyricsAligner();
const timedTranscriber = new TimedTranscriber();
let exporter: LyricVideoExporter | null = null;

const duration = props.vocals.left.length / props.vocals.sampleRate;
const audioUrl = URL.createObjectURL(props.vocalsBlob);

const audioEl = ref<HTMLAudioElement | null>(null);
const previewCanvas = ref<HTMLCanvasElement | null>(null);

const rangeStart = ref(0);
const rangeEnd = ref(Math.min(duration, DEFAULT_CLIP_SECONDS));

const languageCode = ref<string | null>("persian");
const modelId = ref(TRANSCRIPTION_MODELS[0].id);
const profile = ref<ExecutionProfile>("balanced");
const isTinyAsr = computed(() => engineOfModel(modelId.value) === "tinyasr");
const isTranscribing = ref(false);
const transcribeStatus = ref("");
const downloadPercent = ref(0);
const words = shallowRef<readonly LyricWord[]>([]);
const lines = shallowRef<readonly LyricLine[]>([]);
const lyricsText = ref("");
const maxWordsPerLine = ref(DEFAULT_LINE_OPTIONS.maxWordsPerLine);
const transcribedRange = ref<TimeRange | null>(null);

const sizePresetId = ref(SIZE_PRESETS[0].id);
const customWidth = ref(1080);
const customHeight = ref(1920);
const fps = ref(DEFAULT_FPS);
const fontId = ref(FONT_OPTIONS[0].id);
const fontWeight = ref(DEFAULT_STYLE.fontWeight);
const fontScale = ref(DEFAULT_STYLE.fontScale);
const customFontFamily = ref("");
const animation = ref<TextAnimation>(DEFAULT_STYLE.animation);
const textColor = ref(DEFAULT_STYLE.textColor);
const highlightColor = ref(DEFAULT_STYLE.highlightColor);
const showContext = ref(DEFAULT_STYLE.showContext);
const textShadow = ref(DEFAULT_STYLE.textShadow);
const backgroundKind = ref<BackgroundKind>(DEFAULT_STYLE.background);
const backgroundColor = ref(DEFAULT_STYLE.backgroundColor);
const gradientFrom = ref(DEFAULT_STYLE.gradientFrom);
const gradientTo = ref(DEFAULT_STYLE.gradientTo);
const gradientAngle = ref(DEFAULT_STYLE.gradientAngle);
const imageDim = ref(DEFAULT_STYLE.imageDim);
const backgroundBitmap = shallowRef<ImageBitmap | null>(null);

const previewTime = ref(0);
const isPlaying = ref(false);

const isExporting = ref(false);
const exportStatus = ref("");
const exportFailed = ref(false);
const exportPercent = ref(0);
const resultUrl = ref("");
const resultBlob = shallowRef<Blob | null>(null);
const resultInfo = ref("");

let alignTimer: ReturnType<typeof setTimeout> | null = null;
let rafId = 0;
let renderGeneration = 0;
let renderer: LyricFrameRenderer | null = null;

const isBusy = computed(() => isTranscribing.value || isExporting.value);
const clipDuration = computed(() =>
  Math.max(0, rangeEnd.value - rangeStart.value),
);
const rangeValid = computed(
  () =>
    Number.isFinite(rangeStart.value) &&
    Number.isFinite(rangeEnd.value) &&
    rangeStart.value >= 0 &&
    rangeEnd.value <= duration + 0.01 &&
    rangeEnd.value - rangeStart.value >= 0.5,
);
const canExport = computed(() => rangeValid.value && lines.value.length > 0);
const range = computed<TimeRange>(() => ({
  start: rangeStart.value,
  end: rangeEnd.value,
}));

const rangeOutsideTranscription = computed(() => {
  const done = transcribedRange.value;
  return (
    done !== null &&
    words.value.length > 0 &&
    (rangeStart.value < done.start - 0.5 || rangeEnd.value > done.end + 0.5)
  );
});

const videoSize = computed<VideoSize>(() => {
  const preset = SIZE_PRESETS.find((item) => item.id === sizePresetId.value);
  return normalizeSize(
    preset ?? { width: customWidth.value, height: customHeight.value },
  );
});

const previewSize = computed<VideoSize>(() => {
  const scale =
    PREVIEW_LONG_SIDE / Math.max(videoSize.value.width, videoSize.value.height);
  return {
    width: Math.max(2, Math.round(videoSize.value.width * scale)),
    height: Math.max(2, Math.round(videoSize.value.height * scale)),
  };
});

const activeFont = computed(
  () =>
    FONT_OPTIONS.find((item) => item.id === fontId.value) ?? FONT_OPTIONS[0],
);
const activeFamily = computed(() =>
  fontId.value === "custom" ? customFontFamily.value : activeFont.value.family,
);
const availableWeights = computed(() =>
  fontId.value === "custom" ? [400, 700] : activeFont.value.weights,
);

const style = computed<VideoStyle>(() => ({
  fontFamily: activeFamily.value,
  fontWeight: fontWeight.value,
  fontScale: fontScale.value,
  textColor: textColor.value,
  highlightColor: highlightColor.value,
  textShadow: textShadow.value,
  showContext: showContext.value,
  animation: animation.value,
  background: backgroundKind.value,
  backgroundColor: backgroundColor.value,
  gradientFrom: gradientFrom.value,
  gradientTo: gradientTo.value,
  gradientAngle: gradientAngle.value,
  backgroundImage: backgroundBitmap.value,
  imageDim: imageDim.value,
}));

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let restoring = true;

const currentDraft = computed<LyricVideoDraft>(() => ({
  rangeStart: rangeStart.value,
  rangeEnd: rangeEnd.value,
  languageCode: languageCode.value,
  modelId: modelId.value,
  profile: profile.value,
  words: words.value,
  lyricsText: lyricsText.value,
  maxWordsPerLine: maxWordsPerLine.value,
  transcribedRange: transcribedRange.value,
  sizePresetId: sizePresetId.value,
  customWidth: customWidth.value,
  customHeight: customHeight.value,
  fps: fps.value,
  fontId: fontId.value,
  fontWeight: fontWeight.value,
  fontScale: fontScale.value,
  animation: animation.value,
  textColor: textColor.value,
  highlightColor: highlightColor.value,
  showContext: showContext.value,
  textShadow: textShadow.value,
  backgroundKind: backgroundKind.value,
  backgroundColor: backgroundColor.value,
  gradientFrom: gradientFrom.value,
  gradientTo: gradientTo.value,
  gradientAngle: gradientAngle.value,
  imageDim: imageDim.value,
  resultInfo: resultInfo.value,
}));

function currentStage(): HistoryStage | undefined {
  if (resultBlob.value) return "video";
  return lines.value.length > 0 ? "lyrics" : undefined;
}

function clearSaveTimer(): void {
  if (saveTimer === null) return;
  clearTimeout(saveTimer);
  saveTimer = null;
}

function scheduleSave(): void {
  if (restoring || !props.entryId) return;
  clearSaveTimer();
  saveTimer = setTimeout(() => void persistDraft(), SAVE_DEBOUNCE_MS);
}

async function persistDraft(video?: Blob): Promise<void> {
  clearSaveTimer();
  const id = props.entryId;
  if (!id || restoring) return;

  try {
    await lyricDraftRepository.save(id, currentDraft.value, currentStage(), video);
  } catch (error) {
    console.error("Lyric draft save failed", error);
  }
}

async function persistAsset(slot: LyricAssetSlot, blob: Blob): Promise<void> {
  const id = props.entryId;
  if (!id) return;

  try {
    await lyricDraftRepository.saveAsset(id, slot, blob);
  } catch (error) {
    console.error("Lyric asset save failed", error);
  }
}

async function restoreAssets(saved: LoadedLyricDraft): Promise<void> {
  if (saved.font) {
    try {
      customFontFamily.value = await fontLoader.loadFromFile(
        new File([saved.font], "font"),
      );
    } catch (error) {
      console.error("Saved font could not be loaded", error);
    }
  }

  if (saved.background) {
    try {
      backgroundBitmap.value = await createImageBitmap(saved.background);
    } catch (error) {
      console.error("Saved background could not be loaded", error);
    }
  }
}

function isExecutionProfile(value: string): value is ExecutionProfile {
  return value === "smooth" || value === "balanced" || value === "fast";
}

function applyDraft(draft: LyricVideoDraft, video: Blob | null): void {
  rangeStart.value = draft.rangeStart ?? rangeStart.value;
  rangeEnd.value = draft.rangeEnd ?? rangeEnd.value;
  languageCode.value = draft.languageCode ?? null;
  modelId.value = TRANSCRIPTION_MODELS.some((item) => item.id === draft.modelId)
    ? draft.modelId
    : modelId.value;
  profile.value = isExecutionProfile(draft.profile)
    ? draft.profile
    : profile.value;
  words.value = draft.words ?? [];
  lyricsText.value = draft.lyricsText ?? "";
  maxWordsPerLine.value = draft.maxWordsPerLine ?? maxWordsPerLine.value;
  transcribedRange.value = draft.transcribedRange ?? null;

  sizePresetId.value = draft.sizePresetId ?? sizePresetId.value;
  customWidth.value = draft.customWidth ?? customWidth.value;
  customHeight.value = draft.customHeight ?? customHeight.value;
  fps.value = draft.fps ?? fps.value;

  const fontAvailable =
    draft.fontId !== "custom" || customFontFamily.value.length > 0;
  fontId.value = fontAvailable ? draft.fontId : FONT_OPTIONS[0].id;
  fontWeight.value = draft.fontWeight ?? fontWeight.value;
  fontScale.value = draft.fontScale ?? fontScale.value;
  animation.value = (draft.animation as TextAnimation) ?? animation.value;
  textColor.value = draft.textColor ?? textColor.value;
  highlightColor.value = draft.highlightColor ?? highlightColor.value;
  showContext.value = draft.showContext ?? showContext.value;
  textShadow.value = draft.textShadow ?? textShadow.value;
  backgroundKind.value =
    (draft.backgroundKind as BackgroundKind) ?? backgroundKind.value;
  backgroundColor.value = draft.backgroundColor ?? backgroundColor.value;
  gradientFrom.value = draft.gradientFrom ?? gradientFrom.value;
  gradientTo.value = draft.gradientTo ?? gradientTo.value;
  gradientAngle.value = draft.gradientAngle ?? gradientAngle.value;
  imageDim.value = draft.imageDim ?? imageDim.value;
  normalizeRange();

  if (lyricsText.value.trim().length > 0) {
    const span: TimeRange =
      words.value.length > 0
        ? (transcribedRange.value ?? range.value)
        : range.value;
    lines.value = aligner.align(words.value, lyricsText.value, span);
  }

  if (video && draft.resultInfo) {
    resultBlob.value = video;
    resultUrl.value = URL.createObjectURL(video);
    resultInfo.value = draft.resultInfo;
    exportStatus.value = "ویدئوی ذخیره‌شده از تاریخچه بارگذاری شد.";
  }
}

async function restoreDraft(): Promise<void> {
  const id = props.entryId;
  if (!id) {
    restoring = false;
    return;
  }

  try {
    const saved = await lyricDraftRepository.load(id);
    await restoreAssets(saved);
    if (saved.draft) applyDraft(saved.draft, saved.video);
  } catch (error) {
    console.error("Lyric draft restore failed", error);
  } finally {
    await nextTick();
    restoring = false;
  }
}

watch(currentDraft, scheduleSave);

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = (seconds % 60).toFixed(1).padStart(4, "0");
  return `${mins}:${secs}`;
}

function formatBytes(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1) + " MB";
}

function normalizeRange(): void {
  const start = Number.isFinite(rangeStart.value) ? rangeStart.value : 0;
  const end = Number.isFinite(rangeEnd.value) ? rangeEnd.value : duration;
  rangeStart.value = Math.min(Math.max(0, start), Math.max(0, duration - 0.5));
  rangeEnd.value = Math.min(duration, Math.max(end, rangeStart.value + 0.5));
}

function setStartFromPlayer(): void {
  if (!audioEl.value) return;
  rangeStart.value = Number(audioEl.value.currentTime.toFixed(2));
  normalizeRange();
}

function setEndFromPlayer(): void {
  if (!audioEl.value) return;
  rangeEnd.value = Number(audioEl.value.currentTime.toFixed(2));
  normalizeRange();
}

function onTranscribeProgress(progress: TimedTranscribeProgress): void {
  if (progress.kind === "model") {
    downloadPercent.value =
      progress.total > 0 ? (progress.loaded / progress.total) * 100 : 0;
    transcribeStatus.value = `دانلود مدل: ${formatBytes(progress.loaded)} از ${formatBytes(progress.total)}`;
    return;
  }

  if (progress.kind === "windows") {
    downloadPercent.value =
      progress.total > 0 ? (progress.done / progress.total) * 100 : 0;
    transcribeStatus.value =
      progress.done >= progress.total
        ? "در حال نهایی‌سازی..."
        : `در حال تشخیص متن: بخش ${progress.done + 1} از ${progress.total}`;
    return;
  }

  if (progress.kind === "fraction") {
    const percent = Math.min(100, Math.max(0, progress.done * 100));
    downloadPercent.value = percent;
    transcribeStatus.value =
      progress.done >= 1
        ? "در حال نهایی‌سازی..."
        : `در حال تشخیص متن: ${Math.round(percent)}٪`;
    return;
  }

  downloadPercent.value = 0;
  transcribeStatus.value = progress.message;
}

async function transcribe(): Promise<void> {
  if (isBusy.value || !rangeValid.value) return;

  isTranscribing.value = true;
  downloadPercent.value = 0;
  transcribeStatus.value = "آماده‌سازی صدا...";
  const selected: TimeRange = { start: rangeStart.value, end: rangeEnd.value };

  try {
    timedTranscriber.onProgress = onTranscribeProgress;
    const result = await timedTranscriber.transcribe({
      left: props.vocals.left,
      right: props.vocals.right,
      sampleRate: props.vocals.sampleRate,
      range: selected,
      modelId: modelId.value,
      language: languageCode.value,
      profile: profile.value,
    });

    if (result.words.length === 0) {
      transcribeStatus.value = "متنی تشخیص داده نشد. بازه یا مدل را عوض کنید.";
      return;
    }

    words.value = result.words;
    transcribedRange.value = selected;
    applyLines(
      lineBuilder.build(words.value, {
        ...DEFAULT_LINE_OPTIONS,
        maxWordsPerLine: maxWordsPerLine.value,
      }),
    );
    transcribeStatus.value = `${words.value.length} کلمه تشخیص داده شد (${result.device === "webgpu" ? "WebGPU" : "WASM"}). متن را بررسی و اصلاح کنید.`;
  } catch (error) {
    transcribeStatus.value = (error as Error).message;
  } finally {
    isTranscribing.value = false;
    downloadPercent.value = 0;
  }
}

function cancelTranscribe(): void {
  timedTranscriber.cancel();
}

function applyLines(next: readonly LyricLine[]): void {
  lines.value = next;
  lyricsText.value = linesToText(next);
}

function rebuildLines(): void {
  const limit = Math.min(
    12,
    Math.max(
      1,
      Math.round(maxWordsPerLine.value || DEFAULT_LINE_OPTIONS.maxWordsPerLine),
    ),
  );
  applyLines(
    lineBuilder.build(words.value, {
      ...DEFAULT_LINE_OPTIONS,
      maxWordsPerLine: limit,
    }),
  );
}

function onLyricsInput(): void {
  if (alignTimer !== null) clearTimeout(alignTimer);

  alignTimer = setTimeout(() => {
    const span: TimeRange =
      words.value.length > 0
        ? (transcribedRange.value ?? range.value)
        : range.value;
    lines.value = aligner.align(words.value, lyricsText.value, span);
  }, ALIGN_DEBOUNCE_MS);
}

async function onFontFile(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;

  try {
    customFontFamily.value = await fontLoader.loadFromFile(file);
    void persistAsset("font", file);
    fontId.value = "custom";
    fontWeight.value = 400;
  } catch {
    exportStatus.value =
      "بارگذاری فونت ناموفق بود. فایل ttf، otf یا woff2 معتبر انتخاب کنید.";
    exportFailed.value = true;
  }
}

async function onBackgroundFile(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;

  try {
    const bitmap = await createImageBitmap(file);
    backgroundBitmap.value?.close();
    backgroundBitmap.value = bitmap;
    void persistAsset("background", file);
  } catch {
    exportStatus.value = "خواندن تصویر ناموفق بود.";
    exportFailed.value = true;
  }
}

async function rebuildRenderer(): Promise<void> {
  const generation = ++renderGeneration;
  const canvas = previewCanvas.value;
  if (!canvas || !activeFamily.value) return;

  await fontLoader.ensure(activeFamily.value, fontWeight.value);
  if (generation !== renderGeneration) return;

  renderer = new LyricFrameRenderer(
    previewSize.value,
    style.value,
    lines.value,
  );
  drawPreview(currentAbsoluteTime());
}

function currentAbsoluteTime(): number {
  return rangeStart.value + previewTime.value;
}

function drawPreview(absoluteTime: number): void {
  const ctx = previewCanvas.value?.getContext("2d");
  if (!ctx || !renderer) return;
  renderer.render(ctx, absoluteTime);
}

function onScrub(event: Event): void {
  previewTime.value = Number((event.target as HTMLInputElement).value);
  if (audioEl.value) audioEl.value.currentTime = currentAbsoluteTime();
  drawPreview(currentAbsoluteTime());
}

function onAudioSeeked(): void {
  const audio = audioEl.value;
  if (!audio || isPlaying.value) return;
  const relative = audio.currentTime - rangeStart.value;
  if (relative >= 0 && relative <= clipDuration.value) {
    previewTime.value = relative;
    drawPreview(audio.currentTime);
  }
}

function togglePlayback(): void {
  const audio = audioEl.value;
  if (!audio) return;

  if (isPlaying.value) {
    audio.pause();
    return;
  }

  if (
    audio.currentTime < rangeStart.value ||
    audio.currentTime >= rangeEnd.value - 0.05
  ) {
    audio.currentTime = rangeStart.value;
  }
  void audio.play();
}

function onAudioPlay(): void {
  isPlaying.value = true;
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(tickPreview);
}

function onAudioPause(): void {
  isPlaying.value = false;
  cancelAnimationFrame(rafId);
}

function tickPreview(): void {
  const audio = audioEl.value;
  if (!audio || !isPlaying.value) return;

  if (audio.currentTime >= rangeEnd.value) {
    audio.pause();
    return;
  }

  previewTime.value = Math.max(0, audio.currentTime - rangeStart.value);
  drawPreview(audio.currentTime);
  rafId = requestAnimationFrame(tickPreview);
}

function onExportProgress(phase: string, fraction: number): void {
  if (phase === "prepare") {
    exportStatus.value = "بررسی انکودرهای سیستم...";
  } else if (phase === "render") {
    exportStatus.value = `در حال رندر فریم‌ها... ${Math.round(fraction * 100)}٪ (تب را باز نگه دارید)`;
    exportPercent.value = fraction * 100;
  } else {
    exportStatus.value = "در حال نهایی‌سازی فایل...";
    exportPercent.value = 100;
  }
}

function clearResult(): void {
  if (resultUrl.value) URL.revokeObjectURL(resultUrl.value);
  resultUrl.value = "";
  resultBlob.value = null;
  resultInfo.value = "";
}

async function exportVideo(): Promise<void> {
  if (isBusy.value || !canExport.value) return;

  clearResult();
  isExporting.value = true;
  exportFailed.value = false;
  exportPercent.value = 0;
  exportStatus.value = "شروع...";
  exporter = new LyricVideoExporter();
  audioEl.value?.pause();

  try {
    const result = await exporter.export(
      {
        vocals: props.vocals,
        range: range.value,
        size: videoSize.value,
        fps: clampFps(fps.value),
        lines: lines.value,
        style: style.value,
      },
      (progress) => onExportProgress(progress.phase, progress.fraction),
    );

    resultBlob.value = result.blob;
    resultUrl.value = URL.createObjectURL(result.blob);
    resultInfo.value = `${result.videoCodec} + ${result.audioCodec} · ${formatBytes(result.blob.size)}`;
    void persistDraft(result.blob);
    exportStatus.value =
      result.videoCodec === "avc" && result.audioCodec === "aac"
        ? "ویدئو آماده است."
        : "ویدئو آماده است؛ ولی سیستم شما H.264/AAC ندارد و ممکن است اینستاگرام آن را نپذیرد.";
  } catch (error) {
    exportFailed.value = !(error instanceof ExportCancelledError);
    exportStatus.value = (error as Error).message;
  } finally {
    isExporting.value = false;
    exporter = null;
  }
}

function cancelExport(): void {
  exporter?.cancel();
}

function downloadVideo(): void {
  if (!resultBlob.value) return;

  const link = document.createElement("a");
  link.href = resultUrl.value;
  link.download = `${baseName(props.sourceName)}-lyrics.mp4`;
  link.click();
}

watch([style, lines, previewSize], () => void rebuildRenderer(), {
  flush: "post",
});

watch([rangeStart, rangeEnd], () => {
  if (words.value.length === 0 && lyricsText.value.trim().length > 0) {
    onLyricsInput();
  }
});

watch(fontId, () => {
  if (!availableWeights.value.includes(fontWeight.value)) {
    fontWeight.value = availableWeights.value.includes(400)
      ? 400
      : availableWeights.value[0];
  }
});

watch(sizePresetId, (id) => {
  const preset = SIZE_PRESETS.find((item) => item.id === id);
  if (preset) {
    customWidth.value = preset.width;
    customHeight.value = preset.height;
  }
});

onMounted(async () => {
  await restoreDraft();
  await nextTick();
  await rebuildRenderer();
});

onBeforeUnmount(() => {
  if (saveTimer !== null) void persistDraft();
  cancelAnimationFrame(rafId);
  if (alignTimer !== null) clearTimeout(alignTimer);
  timedTranscriber.cancel();
  exporter?.cancel();
  URL.revokeObjectURL(audioUrl);
  clearResult();
  backgroundBitmap.value?.close();
});
</script>

<style scoped>
.lyric-panel {
  margin-top: 10px;
  max-width: 960px;
  margin-inline: auto;
}

.card {
  margin-bottom: 14px;
  padding: 18px;
  background: var(--lp-card-bg);
  border: 1px solid var(--lp-card-border);
  border-radius: 20px;
  box-shadow: var(--lp-card-shadow);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  transition: background-color 0.2s, border-color 0.2s;
}

.section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.section-heading strong {
  color: var(--lp-text-main);
  font-size: 14px;
  font-weight: 700;
}

.pill {
  padding: 4px 10px;
  color: var(--lp-pill-color);
  background: var(--lp-pill-bg);
  border-radius: 99px;
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
}

.audio {
  width: 100%;
  margin-bottom: 12px;
  border-radius: 12px;
}

.option-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
  margin-bottom: 12px;
}

.field {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 6px;
  color: var(--lp-text-muted);
  font-size: 12px;
  font-weight: 600;
}

.field.align-end {
  justify-content: flex-end;
}

.field select,
.field input[type="number"],
.field textarea {
  width: 100%;
  padding: 10px 12px;
  color: var(--lp-input-text);
  background: var(--lp-input-bg);
  border: 1px solid var(--lp-input-border);
  border-radius: 12px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  min-height: 44px;
  transition: border-color 0.2s, background-color 0.2s, box-shadow 0.2s;
}

.field select:focus-visible,
.field input[type="number"]:focus-visible,
.field textarea:focus-visible {
  outline: none;
  border-color: var(--lp-accent);
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.18);
}

.field select option {
  background: var(--lp-card-bg);
  color: var(--lp-input-text);
}

.field input[type="file"] {
  color: var(--lp-text-muted);
  font-size: 11px;
}

.field input[type="range"],
.scrubber {
  width: 100%;
  accent-color: var(--lp-accent);
}

.field select:disabled,
.field input:disabled,
.field textarea:disabled {
  opacity: 0.5;
}

.lyrics-field {
  margin: 14px 0 12px;
}

.lyrics-field textarea {
  min-height: 170px;
  line-height: 2;
  text-align: right;
  resize: vertical;
}

.color-row {
  display: flex;
  gap: 10px;
}

.color-row input[type="color"] {
  width: 48px;
  height: 40px;
  padding: 3px;
  background: var(--lp-input-bg);
  border: 1px solid var(--lp-input-border);
  border-radius: 10px;
  cursor: pointer;
}

.toggle-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 36px;
  padding: 6px 0;
  color: var(--lp-text-main);
  font-size: 13px;
  cursor: pointer;
}

.toggle-row input {
  width: 18px;
  height: 18px;
  accent-color: var(--lp-accent);
}

.button-row {
  display: grid;
  grid-template-columns: 1fr;
  gap: 10px;
}

.primary-button,
.secondary-button,
.ghost-button,
.download-button {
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
  color: var(--lp-btn-primary-text);
  background: var(--lp-btn-primary-bg);
  box-shadow: 0 14px 28px -12px rgba(5, 150, 105, 0.55);
}

.secondary-button {
  margin-top: 10px;
  color: var(--lp-btn-secondary-text);
  background: var(--lp-btn-secondary-bg);
  border: 1px solid var(--lp-btn-secondary-border);
}

.ghost-button {
  color: var(--lp-btn-ghost-text);
  background: var(--lp-btn-ghost-bg);
  border: 1px solid var(--lp-btn-ghost-border);
}

.download-button {
  margin-top: 12px;
  color: var(--lp-btn-download-text);
  background: var(--lp-btn-download-bg);
}

.download-button:hover {
  opacity: 0.9;
}

.primary-button:active:not(:disabled),
.secondary-button:active:not(:disabled),
.ghost-button:active:not(:disabled),
.download-button:active:not(:disabled) {
  transform: scale(0.985);
}

.primary-button:focus-visible,
.secondary-button:focus-visible,
.ghost-button:focus-visible,
.download-button:focus-visible {
  outline: none;
  box-shadow:
    0 0 0 2px var(--app-bg),
    0 0 0 4px var(--lp-accent);
}

.primary-button:disabled,
.secondary-button:disabled,
.ghost-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
  box-shadow: none;
}

.note {
  margin: 12px 0 0;
  color: var(--lp-text-muted);
  font-size: 11px;
  line-height: 1.9;
}

.note.warn {
  color: var(--lp-warn);
}

.status-block {
  margin-top: 14px;
}

.progress-track {
  height: 8px;
  overflow: hidden;
  background: var(--lp-progress-track);
  border-radius: 99px;
}

.progress-bar {
  height: 100%;
  background: var(--lp-progress-gradient);
  border-radius: inherit;
  transition: width 0.25s ease;
}

.progress-bar.indeterminate {
  animation: pulse 1.2s ease-in-out infinite;
}

@keyframes pulse {
  50% {
    opacity: 0.4;
  }
}

.preview {
  display: block;
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: 60vh;
  margin: 0 auto 14px;
  background: #000;
  border: 1px solid var(--lp-card-border);
  border-radius: 16px;
}

.result {
  margin-top: 16px;
}

.result-video {
  display: block;
  width: auto;
  max-width: 100%;
  max-height: 60vh;
  margin: 0 auto;
  background: #000;
  border: 1px solid var(--lp-card-border);
  border-radius: 16px;
}

@media (max-width: 640px) {
  .field select,
  .field input[type="number"],
  .field textarea {
    font-size: 16px;
  }
}

@media (min-width: 560px) {
  .option-grid {
    grid-template-columns: 1fr 1fr;
  }

  .button-row {
    grid-template-columns: 1fr 1fr;
  }
}
</style>
