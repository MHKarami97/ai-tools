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
  {
    id: 'tiny-ava',
    name: 'تبدیل متن به گفتار Tiny Ava',
    nameEn: 'Tiny Ava v2 (bilingual FA/EN)',
    description: 'مدل سبک تبدیل متن به گفتار فارسی و انگلیسی با سه صدای زنانه و G2P فارسی؛ جایگزین سریع برای Pocket-TTS.',
    version: 'v2 / cc-by-4.0',
    repo: 'mehdi-hf/tiny-ava',
    files: [
      { path: 'onnx/tiny-ava-v2.onnx', size: 36034045 },
      { path: 'onnx/tiny-ava-v2.json', size: 1146 },
      {
        path: 'g2p/g2p_encoder.onnx',
        size: 3459754,
        url: 'https://huggingface.co/spaces/mehdi-hf/tiny-ava-demo/resolve/main/assets/g2p/g2p_encoder.onnx',
      },
      {
        path: 'g2p/g2p_decoder.onnx',
        size: 5305604,
        url: 'https://huggingface.co/spaces/mehdi-hf/tiny-ava-demo/resolve/main/assets/g2p/g2p_decoder.onnx',
      },
      {
        path: 'lexicon_en.tsv',
        size: 3454357,
        url: 'https://huggingface.co/spaces/mehdi-hf/tiny-ava-demo/resolve/main/assets/lexicon_en.tsv',
      },
    ],
    approxSize: 48244906,
    license: {
      name: 'CC-BY-4.0',
      url: 'https://huggingface.co/mehdi-hf/tiny-ava',
      commercial: true,
    },
    backends: ['wasm', 'webgpu'],
    hardware: 'CPU چند هسته‌ای؛ حدود ۲۰۰ مگابایت رم آزاد',
    tools: [{ name: 'tinyava', label: 'تبدیل متن به گفتار Tiny Ava' }],
    deletable: true,
    integrity: 'size',
  },
  {
    id: 'multilingual-e5-small',
    name: 'Embedding چندزبانه E5 Small',
    nameEn: 'multilingual-e5-small (quantized)',
    description: 'مدل تبدیل متن به بردار معنایی برای جستجوی معنایی، شباهت متنی و دسته‌بندی بدون نمونه؛ مشترک بین سه ابزار.',
    version: 'Xenova / onnx quantized',
    repo: 'Xenova/multilingual-e5-small',
    files: [
      { path: 'onnx/model_quantized.onnx', size: 118308185 },
      { path: 'tokenizer.json', size: 17082730 },
      { path: 'tokenizer_config.json', size: 443 },
    ],
    approxSize: 135391358,
    license: {
      name: 'MIT',
      url: 'https://huggingface.co/intfloat/multilingual-e5-small',
      commercial: true,
    },
    backends: ['wasm'],
    hardware: 'حدود ۵۰۰ مگابایت رم آزاد؛ CPU چند هسته‌ای',
    tools: [
      { name: 'semsearch', label: 'جستجوی معنایی فارسی' },
      { name: 'similarity', label: 'شباهت معنایی متن' },
      { name: 'classify', label: 'دسته‌بندی متن بدون نمونه' },
    ],
    deletable: true,
    integrity: 'size',
  },
  {
    id: 'qwen2.5-0.5b-instruct',
    name: 'Qwen2.5 0.5B Instruct',
    nameEn: 'Qwen2.5-0.5B-Instruct (quantized)',
    description: 'مدل زبانی سبک برای خلاصه‌سازی، بازنویسی و ویرایش نگارشی متن فارسی؛ مشترک بین سه ابزار.',
    version: 'onnx-community / onnx quantized',
    repo: 'onnx-community/Qwen2.5-0.5B-Instruct-ONNX',
    files: [
      { path: 'onnx/model_quantized.onnx', size: 512096557 },
      { path: 'tokenizer.json', size: 7031863 },
      { path: 'tokenizer_config.json', size: 8055 },
    ],
    approxSize: 519136475,
    license: {
      name: 'Apache-2.0 (base: Qwen/Qwen2.5-0.5B-Instruct)',
      url: 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct',
      commercial: true,
    },
    backends: ['wasm'],
    hardware: 'حدود ۱ تا ۱٫۵ گیگابایت رم آزاد؛ CPU چند هسته‌ای (اجرای مدل ممکن است کند باشد)',
    tools: [
      { name: 'summarize', label: 'خلاصه‌سازی متن فارسی' },
      { name: 'rewrite', label: 'بازنویسی و ساده‌سازی متن' },
      { name: 'grammar', label: 'ویرایش نگارشی و املایی متن' },
    ],
    deletable: true,
    integrity: 'size',
  },
]

export function getModelDefinition(id: string): ModelDefinition {
  const found = MODEL_DEFINITIONS.find((model) => model.id === id)
  if (!found) throw new Error(`مدل «${id}» در فهرست مدل‌ها ثبت نشده است.`)
  return found
}
