import type { TinyAvaVoice } from '@/workers/tinyAva.worker'

export interface TinyAvaVoiceOption {
  readonly id: TinyAvaVoice
  readonly label: string
}

export const TINY_AVA_VOICE_OPTIONS: Array<TinyAvaVoiceOption> = [
  { id: 'parisa', label: 'پریسا (فارسی)' },
  { id: 'mana', label: 'مانا (فارسی، استودیویی)' },
  { id: 'en_f2', label: 'مایا (انگلیسی)' },
]
