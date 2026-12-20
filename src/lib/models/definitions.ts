import type { ModelDefinition } from './types'

/**
 * Central catalogue of every downloadable model. A model is listed here once and
 * shared by all tools that reference it.
 */
export const MODEL_DEFINITIONS: readonly ModelDefinition[] = []

export function getModelDefinition(id: string): ModelDefinition {
  const found = MODEL_DEFINITIONS.find((model) => model.id === id)
  if (!found) throw new Error(`مدل «${id}» در فهرست مدل‌ها ثبت نشده است.`)
  return found
}
