import type { HistoryKind, HistoryStage } from './historyStore'

export const KIND_LABELS: Readonly<Record<HistoryKind, string>> = {
  splitter: 'جداسازی صدا',
  tts: 'تبدیل متن به گفتار',
  stt: 'تبدیل ویس به متن',
  normalizer: 'نرمال‌سازی متن فارسی',
  spellcheck: 'غلط‌یاب املایی فارسی',
  bgremove: 'حذف پس‌زمینه تصویر',
  depth: 'تخمین عمق تصویر',
  tinyava: 'تبدیل متن به گفتار Tiny Ava',
  similarity: 'شباهت معنایی متن',
  classify: 'دسته‌بندی متن بدون نمونه',
  semsearch: 'جستجوی معنایی فارسی',
  summarize: 'خلاصه‌سازی متن فارسی',
  rewrite: 'بازنویسی و ساده‌سازی متن',
  grammar: 'ویرایش نگارشی و املایی متن',
  ocr: 'تشخیص متن فارسی از تصویر (OCR)',
}

export const STAGE_LABELS: Readonly<Record<HistoryStage, string>> = {
  separated: 'جداسازی انجام شد',
  lyrics: 'متن آهنگ آماده است',
  video: 'ویدئو ساخته شد',
  synthesized: 'گفتار ساخته شد',
  transcribed: 'متن گفتار آماده است',
  normalized: 'متن نرمال‌سازی شد',
  checked: 'غلط‌یابی انجام شد',
  'bg-removed': 'پس‌زمینه حذف شد',
  'depth-estimated': 'نقشه عمق ساخته شد',
  compared: 'شباهت محاسبه شد',
  classified: 'دسته‌بندی انجام شد',
  searched: 'جستجو انجام شد',
  summarized: 'خلاصه آماده شد',
  rewritten: 'متن بازنویسی شد',
  proofread: 'ویرایش انجام شد',
  recognized: 'متن تشخیص داده شد',
}
