<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModelGate from '@/components/ModelGate.vue'
import PageStub from '@/components/PageStub.vue'
import TextFileInput from '@/components/TextFileInput.vue'
import ToolTabs from '@/components/ToolTabs.vue'
import type { PiiEntryState } from '@/lib/history/entryStates'
import { historyStore } from '@/lib/history/historyStore'
import { triggerDownload } from '@/lib/image/anonymize'
import {
  anonymizeText,
  buildPlaceholders,
  defaultPlaceholder,
  entityStats,
  mergeEntities,
  type PiiEntity,
} from '@/lib/pii/entities'
import { detectPersianPii, MAX_TEXT_CHARS } from '@/lib/pii/ner'
import { detectRules, normalizeText, RULE_COLORS, RULE_LABELS, type RuleKind } from '@/lib/pii/rules'

type RuleKinds = Record<RuleKind, boolean>

const route = useRoute()
const MAX_INPUT_CHARS = MAX_TEXT_CHARS
const RULE_KINDS: readonly RuleKind[] = ['mobile', 'national-id', 'card', 'iban', 'email']

const icon = [
  'M9 12.7498L11.25 14.9998L15 9.74985M12 2.71411C9.8495 4.75073 6.94563 5.99986 3.75 5.99986C3.69922 5.99986 3.64852 5.99955 3.59789 5.99892C3.2099 7.17903 3 8.43995 3 9.74991C3 15.3414 6.82432 20.0397 12 21.3719C17.1757 20.0397 21 15.3414 21 9.74991C21 8.43995 20.7901 7.17903 20.4021 5.99892C20.3515 5.99955 20.3008 5.99986 20.25 5.99986C17.0544 5.99986 14.1505 4.75073 12 2.71411Z',
]

const fileName = ref('')
const text = ref('')
const busy = ref(false)
const errorMessage = ref('')
const progress = ref('')
const copied = ref(false)
const savedId = ref<number | null>(null)
const mlEnabled = ref(true)
const threshold = ref(0.5)
const ruleKinds = ref<RuleKinds>({ mobile: true, 'national-id': true, card: true, iban: true, email: true })
const entities = ref<PiiEntity[]>([])
const excluded = ref<Record<string, boolean>>({})
const overrides = ref<Record<string, string>>({})

interface Segment {
  key: string
  text: string
  entity: PiiEntity | null
}

function entityKey(entity: PiiEntity): string {
  return `${entity.start}:${entity.end}:${entity.kind}`
}

const activeEntities = computed(() => entities.value.filter((entity) => !excluded.value[entityKey(entity)]))
const placeholders = computed(() => buildPlaceholders(activeEntities.value, overrides.value))
const anonymized = computed(() =>
  activeEntities.value.length
    ? anonymizeText(text.value, activeEntities.value, placeholders.value)
    : text.value,
)
const stats = computed(() => entityStats(activeEntities.value))
const kinds = computed(() => {
  const seen = new Map<string, PiiEntity>()
  for (const entity of entities.value) if (!seen.has(entity.kind)) seen.set(entity.kind, entity)
  return [...seen.values()]
})
const segments = computed<Segment[]>(() => {
  const items = [...entities.value].sort((a, b) => a.start - b.start || a.end - b.end)
  const output: Segment[] = []
  let cursor = 0
  let index = 0
  for (const entity of items) {
    if (entity.start < cursor) continue
    if (entity.start > cursor) {
      output.push({ key: `t${index++}`, text: text.value.slice(cursor, entity.start), entity: null })
    }
    output.push({
      key: `e${entity.start}:${entity.end}:${entity.kind}:${index++}`,
      text: text.value.slice(entity.start, entity.end),
      entity,
    })
    cursor = entity.end
  }
  if (cursor < text.value.length) {
    output.push({ key: `t${index}`, text: text.value.slice(cursor), entity: null })
  }
  return output
})
const hasResult = computed(() => entities.value.length > 0)

function entityStyle(entity: PiiEntity, isExcluded: boolean): Record<string, string> {
  return {
    backgroundColor: `${entity.color}26`,
    borderBottom: `2px solid ${entity.color}`,
    opacity: isExcluded ? '0.45' : '1',
    textDecoration: isExcluded ? 'line-through' : 'none',
  }
}

function normalizedValue(entity: PiiEntity): string {
  if (entity.validated && entity.normalized) return entity.normalized
  const folded = normalizeText(entity.text)
  return folded === entity.text ? '' : folded
}

function resetEntities(): void {
  entities.value = []
  excluded.value = {}
  overrides.value = {}
  copied.value = false
}

function onLoaded(payload: { text: string; name: string }): void {
  errorMessage.value = ''
  fileName.value = payload.name
  text.value = payload.text.slice(0, MAX_INPUT_CHARS)
  savedId.value = null
  resetEntities()
}

function onTextUpdate(): void {
  savedId.value = null
  resetEntities()
}

function toggleEntity(entity: PiiEntity): void {
  const key = entityKey(entity)
  excluded.value = { ...excluded.value, [key]: !excluded.value[key] }
}

async function detect(): Promise<void> {
  errorMessage.value = ''
  copied.value = false
  if (!text.value.trim()) {
    errorMessage.value = 'متن ورودی خالی است.'
    return
  }
  busy.value = true
  progress.value = ''
  try {
    const rules = detectRules(text.value, {
      mobile: ruleKinds.value.mobile,
      nationalId: ruleKinds.value['national-id'],
      card: ruleKinds.value.card,
      iban: ruleKinds.value.iban,
      email: ruleKinds.value.email,
    })
    let ml: Awaited<ReturnType<typeof detectPersianPii>>['entities'] = []
    if (mlEnabled.value) {
      const result = await detectPersianPii(text.value, {
        threshold: threshold.value,
        onProgress: (done, total) => {
          progress.value = `در حال پردازش بخش ${done} از ${total}…`
        },
      })
      ml = result.entities
    }
    entities.value = mergeEntities(rules, ml)
    excluded.value = {}
    await saveHistory()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
    progress.value = ''
  }
}

async function saveHistory(): Promise<void> {
  if (!text.value.trim()) return
  const state: PiiEntryState = {
    fileName: fileName.value,
    text: text.value,
    threshold: threshold.value,
    mlEnabled: mlEnabled.value,
    rules: { ...ruleKinds.value },
    placeholders: { ...overrides.value },
    excluded: { ...excluded.value },
    entities: entities.value.map((entity) => ({ ...entity })),
  }
  const sourceName = fileName.value || text.value.trim().slice(0, 48) || 'متن'
  const outputs = ['anonymized.txt', 'pii-report.json']
  if (savedId.value !== null) {
    await historyStore.update(savedId.value, { sourceName, outputs, stage: 'pii-anonymized', state })
  } else {
    savedId.value = await historyStore.add({ kind: 'pii', sourceName, outputs, stage: 'pii-anonymized', state })
  }
}

async function downloadText(): Promise<void> {
  if (!hasResult.value) return
  const blob = new Blob([anonymized.value], { type: 'text/plain;charset=utf-8' })
  triggerDownload(blob, 'anonymized.txt')
  await saveHistory()
}

async function downloadReport(): Promise<void> {
  const payload = {
    fileName: fileName.value,
    rules: { ...ruleKinds.value },
    mlEnabled: mlEnabled.value,
    threshold: threshold.value,
    stats: stats.value,
    placeholders: placeholders.value,
    entities: entities.value.map((entity) => ({
      source: entity.source,
      kind: entity.kind,
      kindFa: entity.kindFa,
      validated: entity.validated,
      score: Number(entity.score.toFixed(4)),
      start: entity.start,
      end: entity.end,
      text: entity.text,
      normalized: entity.normalized ?? '',
      included: !excluded.value[entityKey(entity)],
    })),
    anonymized: anonymized.value,
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  triggerDownload(blob, 'pii-report.json')
  await saveHistory()
}

async function copyText(): Promise<void> {
  if (!hasResult.value) return
  try {
    await navigator.clipboard.writeText(anonymized.value)
    copied.value = true
    window.setTimeout(() => (copied.value = false), 1600)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : String(error)
  }
}

async function loadFromQuery(): Promise<void> {
  const raw = route.query.resume
  const id = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(id)) return
  const entry = await historyStore.get(id)
  if (!entry || entry.kind !== 'pii' || !entry.state) return
  const state = entry.state as unknown as PiiEntryState
  fileName.value = state.fileName ?? ''
  text.value = state.text ?? ''
  threshold.value = state.threshold ?? 0.5
  mlEnabled.value = state.mlEnabled ?? true
  if (state.rules) ruleKinds.value = { ...ruleKinds.value, ...state.rules }
  overrides.value = state.placeholders ? { ...state.placeholders } : {}
  excluded.value = state.excluded ? { ...state.excluded } : {}
  entities.value = (state.entities ?? []).map((entity) => ({ ...entity }))
  savedId.value = entry.id
}

watch(() => route.query.resume, () => void loadFromQuery())
onMounted(() => void loadFromQuery())
</script>

<template>
  <PageStub
    title="تشخیص و حذف اطلاعات شخصی (PII)"
    description="شناسایی و ناشناس‌سازی اطلاعات شخصی متن فارسی؛ شماره موبایل، کد ملی، شماره کارت و شبا با اعتبارسنجی واقعی و نام‌ها، شهرها و سایر موارد با مدل یادگیری ماشین؛ همه‌چیز به‌صورت محلی."
    :icon="icon"
    tile="tile-violet"
  >
    <ToolTabs kind="pii" history-title="تاریخچه تشخیص اطلاعات شخصی" source-label="متن">
      <ModelGate model-id="persian-pii-ner">
        <div class="space-y-5">
          <section class="card space-y-4 p-5 sm:p-6">
            <TextFileInput
              label="ورودی متن یا فایل"
              hint="فایل‌های TXT، MD، CSV، JSON، SRT، VTT و PDF پشتیبانی می‌شوند."
              @loaded="onLoaded"
            />
            <label class="space-y-1.5" for="pii-text">
              <span class="label">متن ورودی (حداکثر {{ MAX_INPUT_CHARS.toLocaleString('fa-IR') }} نویسه)</span>
              <textarea
                id="pii-text"
                v-model="text"
                dir="auto"
                rows="10"
                :maxlength="MAX_INPUT_CHARS"
                class="input min-h-52 resize-y leading-8"
                placeholder="متن فارسی مورد بررسی را اینجا بچسبانید یا فایل را انتخاب کنید."
                @change="onTextUpdate"
              />
            </label>

            <div class="grid gap-4 sm:grid-cols-2">
              <div class="space-y-2">
                <span class="label">شناسه‌های اعتبارسنجی‌شده (قاعده‌محور)</span>
                <div class="flex flex-wrap gap-3">
                  <label v-for="kind in RULE_KINDS" :key="kind" class="inline-flex items-center gap-2 text-sm">
                    <input v-model="ruleKinds[kind]" type="checkbox" class="h-4 w-4 accent-violet-600" />
                    <span>{{ RULE_LABELS[kind] }}</span>
                  </label>
                </div>
              </div>
              <div class="space-y-2">
                <span class="label">مدل یادگیری ماشین</span>
                <label class="inline-flex items-center gap-2 text-sm">
                  <input v-model="mlEnabled" type="checkbox" class="h-4 w-4 accent-violet-600" />
                  <span>تشخیص نام، شهر، تاریخ، ایمیل، تلفن و سایر موارد با مدل</span>
                </label>
                <label class="block space-y-1.5">
                  <span class="label">حداقل اطمینان مدل: {{ Math.round(threshold * 100) }}٪</span>
                  <input v-model.number="threshold" type="range" min="0.2" max="0.9" step="0.05" class="w-full accent-violet-600" :disabled="!mlEnabled" />
                </label>
              </div>
            </div>

            <p v-if="progress" class="callout text-xs leading-6">{{ progress }}</p>
            <p v-if="errorMessage" role="alert" class="callout callout-error text-sm">{{ errorMessage }}</p>

            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-primary" :disabled="busy" @click="detect">
                {{ busy ? 'در حال تشخیص...' : 'تشخیص اطلاعات شخصی' }}
              </button>
              <button type="button" class="btn btn-secondary" :disabled="busy || !text.trim()" @click="onTextUpdate">
                پاک‌کردن نتیجه
              </button>
            </div>
            <p class="field-hint">
              شناسه‌هایی مانند موبایل، کد ملی، شماره کارت و شبا با الگوریتم اعتبارسنجی (کسری، لوهن و مبلغ ۹۷) تأیید می‌شوند و
              «تأییدشده» برچسب می‌خورند؛ سایر موارد، تخمین مدل هستند و ممکن است نادرست باشند.
            </p>
          </section>

          <section v-if="hasResult" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">موارد شناسایی‌شده</h2>
              <div class="flex flex-wrap gap-2">
                <span v-for="item in stats" :key="`${item.source}:${item.kind}`" class="badge badge-muted">
                  <span class="me-1 inline-block h-2.5 w-2.5 rounded-full" :style="{ backgroundColor: item.color }" aria-hidden="true" />
                  {{ item.kindFa }}: {{ item.count }}
                  {{ item.validated ? '• تأییدشده' : '• تخمینی' }}
                </span>
              </div>
            </div>
            <p dir="auto" class="whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm leading-8 dark:border-white/10 dark:bg-white/5">
              <span
                v-for="segment in segments"
                :key="segment.key"
                :style="segment.entity ? entityStyle(segment.entity, Boolean(excluded[entityKey(segment.entity)]) && !segment.entity.validated) : {}"
                :class="segment.entity ? 'cursor-pointer rounded-sm' : ''"
                :title="segment.entity ? `${segment.entity.kindFa} (${segment.entity.validated ? 'تأییدشده' : 'تخمینی'}) — کلیک برای حذف از خروجی` : undefined"
                @click="segment.entity ? toggleEntity(segment.entity) : undefined"
              >{{ segment.text }}</span>
            </p>
            <p class="field-hint">روی هر مورد رنگی کلیک کنید تا از متن ناشناس‌شده حذف یا دوباره اضافه شود.</p>
          </section>

          <section v-if="hasResult" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">فهرست موارد</h2>
              <span class="badge badge-muted">{{ activeEntities.length }} مورد فعال</span>
            </div>
            <div class="max-h-80 overflow-auto rounded-xl border border-slate-200 dark:border-white/10">
              <table class="w-full border-collapse text-sm">
                <thead class="bg-slate-50 text-xs text-slate-500 dark:bg-white/5 dark:text-slate-400">
                  <tr>
                    <th class="p-2 text-start font-semibold">حذف</th>
                    <th class="p-2 text-start font-semibold">نوع</th>
                    <th class="p-2 text-start font-semibold">مورد</th>
                    <th class="p-2 text-start font-semibold">ارزش</th>
                    <th class="p-2 text-start font-semibold">منبع</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="entity in entities" :key="entityKey(entity)" class="border-t border-slate-100 dark:border-white/5">
                    <td class="p-2">
                      <input
                        type="checkbox"
                        class="h-4 w-4 accent-violet-600"
                        :checked="!excluded[entityKey(entity)]"
                        :aria-label="`حذف ${entity.kindFa} از خروجی`"
                        @change="toggleEntity(entity)"
                      />
                    </td>
                    <td class="p-2">
                      <span class="badge badge-muted">
                        <span class="me-1 inline-block h-2.5 w-2.5 rounded-full" :style="{ backgroundColor: entity.color }" aria-hidden="true" />
                        {{ entity.kindFa }}
                      </span>
                    </td>
                    <td class="p-2"><span dir="auto">{{ entity.text }}</span></td>
                    <td class="p-2">
                      <span v-if="normalizedValue(entity)" dir="ltr" class="tabular-nums">{{ normalizedValue(entity) }}</span>
                      <span v-else class="text-slate-400">—</span>
                    </td>
                    <td class="p-2">
                      <span :class="entity.validated ? 'badge badge-muted' : 'badge badge-muted'">
                        {{ entity.validated ? 'تأییدشده' : `تخمینی ${Math.round(entity.score * 100)}٪` }}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section v-if="hasResult" class="card space-y-4 p-5 sm:p-6">
            <h2 class="text-base font-bold">جانشین‌ها</h2>
            <p class="field-hint">برای هر نوع، متن جایگزین را تعیین کنید؛ مقدار خالی به جانشین پیش‌فرض بازمی‌گردد.</p>
            <div class="grid gap-3 sm:grid-cols-2">
              <label v-for="item in kinds" :key="item.kind" class="space-y-1.5">
                <span class="label inline-flex items-center gap-2">
                  <span class="inline-block h-2.5 w-2.5 rounded-full" :style="{ backgroundColor: item.color }" aria-hidden="true" />
                  {{ item.kindFa }}
                </span>
                <input
                  v-model="overrides[item.kind]"
                  type="text"
                  dir="auto"
                  class="input"
                  :placeholder="defaultPlaceholder(item.kindFa)"
                  :aria-label="`جانشین برای ${item.kindFa}`"
                />
              </label>
            </div>
          </section>

          <section v-if="hasResult" class="card space-y-4 p-5 sm:p-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold">متن ناشناس‌شده</h2>
              <div class="flex flex-wrap gap-2">
                <button type="button" class="btn btn-secondary btn-sm" @click="copyText">{{ copied ? 'کپی شد' : 'کپی' }}</button>
                <button type="button" class="btn btn-secondary btn-sm" @click="downloadText">دانلود TXT</button>
                <button type="button" class="btn btn-secondary btn-sm" @click="downloadReport">خروجی JSON</button>
              </div>
            </div>
            <textarea
              readonly
              dir="auto"
              rows="10"
              :value="anonymized"
              aria-label="متن ناشناس‌شده"
              class="input min-h-52 resize-y leading-8"
            />
            <p class="field-hint">
              شناسه‌های تأییدشده حذفشان قطعی است؛ موارد تخمینی ممکن است بخشی از متن سالم را هم جانشین کرده باشند، پس پیش از استفاده بازخوانی کنید.
            </p>
          </section>
        </div>
      </ModelGate>
    </ToolTabs>
  </PageStub>
</template>
