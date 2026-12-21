import type { ModelDefinition } from './types'

/**
 * Central catalogue of every downloadable model. A model is listed here once and
 * shared by all tools that reference it.
 */
export const MODEL_DEFINITIONS: readonly ModelDefinition[] = [
  {
    id: 'lilak',
    name: 'دیکشنری غلط‌یاب لیلک',
    nameEn: 'Lilak Persian Dictionary',
    description: 'واژه‌نامه فارسی لیلک برای غلط‌یابی املایی؛ سبک و بدون مدل زبانی.',
    version: '1.0 (lexicon 99,059 words)',
    files: [{ path: '/models/lilak/lexicon.txt', size: 1722857 }],
    approxSize: 1722857,
    license: {
      name: 'Apache-2.0',
      url: 'https://github.com/b00f/lilak/blob/master/LICENSE',
      commercial: true,
    },
    backends: ['wasm'],
    hardware: 'بدون نیاز به سخت‌افزار خاص',
    tools: [{ name: 'spellcheck', label: 'غلط‌یاب املایی فارسی' }],
    deletable: true,
    integrity: 'size',
  },
  {
    id: 'rmbg-1.4',
    name: 'حذف پس‌زمینه RMBG-1.4',
    nameEn: 'BRIA RMBG-1.4 (quantized)',
    description: 'مدل حذف پس‌زمینه تصویر با کیفیت بالا؛ نسخه کوانتایز‌شده ONNX.',
    version: '1.4 / onnx quantized',
    repo: 'briaai/RMBG-1.4',
    files: [{ path: 'onnx/model_quantized.onnx', size: 44403226 }],
    approxSize: 44403226,
    license: {
      name: 'BRIA RMBG-1.4 (non-commercial)',
      url: 'https://huggingface.co/briaai/RMBG-1.4',
      commercial: false,
      note: 'مدل BRIA RMBG-1.4 برای استفاده غیرتجاری منتشر شده و استفاده تجاری نیازمند قرارداد با BRIA است. استفاده از این ابزار به‌معنای پذیرش این محدودیت توسط کاربر است.',
    },
    backends: ['webgpu', 'wasm'],
    hardware: 'حداقل ۲ گیگابایت رم آزاد؛ WebGPU توصیه می‌شود',
    tools: [{ name: 'bgremove', label: 'حذف پس‌زمینه تصویر' }],
    deletable: true,
    integrity: 'size',
  },
  {
    id: 'depth-anything-v2-small',
    name: 'تخمین عمق Depth Anything V2 Small',
    nameEn: 'Depth Anything V2 Small',
    description: 'تخمین عمق تک‌تصویری و ساخت نقشه عمق رنگی؛ نسخه q4f16 برای WebGPU و int8 برای WASM.',
    version: 'v2-small / q4f16 + quantized',
    repo: 'onnx-community/depth-anything-v2-small',
    files: [
      { path: 'onnx/model_q4f16.onnx', size: 19126267 },
      { path: 'onnx/model_quantized.onnx', size: 27258801 },
    ],
    approxSize: 46385068,
    license: {
      name: 'Apache-2.0',
      url: 'https://huggingface.co/onnx-community/depth-anything-v2-small',
      commercial: true,
    },
    backends: ['webgpu', 'wasm'],
    hardware: 'WebGPU برای نسخه q4f16؛ fallback خودکار به WASM با نسخه int8',
    tools: [{ name: 'depth', label: 'تخمین عمق تصویر' }],
    deletable: true,
    integrity: 'size',
  },
]

export function getModelDefinition(id: string): ModelDefinition {
  const found = MODEL_DEFINITIONS.find((model) => model.id === id)
  if (!found) throw new Error(`مدل «${id}» در فهرست مدل‌ها ثبت نشده است.`)
  return found
}
