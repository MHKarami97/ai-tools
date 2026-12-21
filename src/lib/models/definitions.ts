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
]

export function getModelDefinition(id: string): ModelDefinition {
  const found = MODEL_DEFINITIONS.find((model) => model.id === id)
  if (!found) throw new Error(`مدل «${id}» در فهرست مدل‌ها ثبت نشده است.`)
  return found
}
