export interface ToolCategory {
  id: 'audio' | 'text' | 'image' | 'document'
  path: string
  name: string
  label: string
  shortLabel: string
  description: string
  tile: string
  paths: string[]
  tools: readonly string[]
}

export const categories: readonly ToolCategory[] = [
  {
    id: 'audio',
    path: '/audio',
    name: 'audio',
    label: 'صدا و گفتار',
    shortLabel: 'صدا',
    description: 'تبدیل متن به گفتار، ویس به متن، جداسازی صدا، حذف نویز و جداسازی گویندگان به‌صورت محلی',
    tile: 'tile-emerald',
    paths: [
      'M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z',
    ],
    tools: ['tts', 'stt', 'splitter', 'tinyava', 'denoise', 'diarize'],
  },
  {
    id: 'text',
    path: '/text',
    name: 'text',
    label: 'متن و زبان',
    shortLabel: 'متن',
    description: 'نرمال‌سازی، غلط‌یابی، خلاصه‌سازی، بازنویسی، ترجمه، جستجوی معنایی و تحلیل متن فارسی',
    tile: 'tile-sky',
    paths: ['M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25H12'],
    tools: [
      'normalizer',
      'spellcheck',
      'semsearch',
      'similarity',
      'classify',
      'summarize',
      'rewrite',
      'grammar',
      'translate',
      'tinytranslate',
      'pii',
    ],
  },
  {
    id: 'document',
    path: '/documents',
    name: 'documents',
    label: 'سند و فایل',
    shortLabel: 'سند',
    description: 'استخراج متن از PDF و تصویر، تحلیل چیدمان سند و تشخیص جدول به‌صورت محلی',
    tile: 'tile-amber',
    paths: [
      'M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z',
    ],
    tools: ['khatkhan-ocr', 'doc-layout', 'table-extract'],
  },
  {
    id: 'image',
    path: '/image',
    name: 'image',
    label: 'تصویر و بینایی',
    shortLabel: 'تصویر',
    description: 'حذف پس‌زمینه، تخمین عمق، تشخیص متن از تصویر، بزرگ‌نمایی و جداسازی اشیا به‌صورت محلی',
    tile: 'tile-violet',
    paths: [
      'M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25z',
    ],
    tools: ['bgremove', 'depth', 'ocr', 'upscale', 'segment', 'face-blur', 'head-anonymize', 'inpaint', 'pose'],
  },
]

export function categoryByName(name: string): ToolCategory | undefined {
  return categories.find((category) => category.name === name)
}

export function categoryForTool(toolName: string): ToolCategory | undefined {
  return categories.find((category) => category.tools.includes(toolName))
}
