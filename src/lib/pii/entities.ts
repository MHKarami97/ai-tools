import type { NerEntity } from './ner'
import { RULE_COLORS, RULE_LABELS, type RuleMatch, type RuleKind } from './rules'

/**
 * Unified entity model for the Persian PII tool. Rule-based matches are always
 * validated (checksum/Luhn/mod-97 backed); model entities are estimates and are
 * tagged as such so the UI can show which identifiers were actually verified.
 */
export type PiiSource = 'rule' | 'ml'

export interface PiiEntity {
  source: PiiSource
  /** Canonical machine key, e.g. `mobile` or `givenname`. */
  kind: string
  kindFa: string
  color: string
  /** Character offsets in the original (unnormalized) text. */
  start: number
  end: number
  text: string
  score: number
  validated: boolean
  /** Normalized form for validated identifiers (digits folded to ASCII). */
  normalized?: string
}

export interface PiiKindMeta {
  key: string
  fa: string
  color: string
}

const FALLBACK_COLORS = ['#0ea5e9', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#6366f1']

/** Persian labels for the OpenMed Persian PII label set (39 BIO labels). */
export const ML_KIND_META: Readonly<Record<string, PiiKindMeta>> = {
  givenname: { key: 'givenname', fa: 'نام', color: '#0ea5e9' },
  surname: { key: 'surname', fa: 'نام خانوادگی', color: '#0284c7' },
  title: { key: 'title', fa: 'عنوان', color: '#38bdf8' },
  gender: { key: 'gender', fa: 'جنسیت', color: '#a855f7' },
  sex: { key: 'sex', fa: 'جنسیت', color: '#a855f7' },
  age: { key: 'age', fa: 'سن', color: '#f97316' },
  date: { key: 'date', fa: 'تاریخ', color: '#ec4899' },
  email: { key: 'email', fa: 'ایمیل', color: '#ec4899' },
  telephonenum: { key: 'telephonenum', fa: 'شماره تلفن', color: '#14b8a6' },
  city: { key: 'city', fa: 'شهر', color: '#10b981' },
  street: { key: 'street', fa: 'نشانی', color: '#22c55e' },
  buildingnum: { key: 'buildingnum', fa: 'شماره پلاک', color: '#84cc16' },
  zipcode: { key: 'zipcode', fa: 'کد پستی', color: '#eab308' },
  idcardnum: { key: 'idcardnum', fa: 'شماره شناسایی', color: '#8b5cf6' },
  socialnum: { key: 'socialnum', fa: 'شماره تأمین اجتماعی', color: '#6366f1' },
  taxnum: { key: 'taxnum', fa: 'شماره مالیاتی', color: '#4f46e5' },
  passportnum: { key: 'passportnum', fa: 'شماره گذرنامه', color: '#7c3aed' },
  driverlicensenum: { key: 'driverlicensenum', fa: 'شماره گواهینامه', color: '#d946ef' },
  creditcardnumber: { key: 'creditcardnumber', fa: 'شماره کارت بانکی', color: '#f59e0b' },
  // Generic NER label sets (e.g. PER/ORG/LOC/FAC/EVENT) as a fallback.
  person: { key: 'person', fa: 'شخص', color: '#0ea5e9' },
  pers: { key: 'pers', fa: 'شخص', color: '#0ea5e9' },
  pro: { key: 'pro', fa: 'شخص', color: '#0ea5e9' },
  org: { key: 'org', fa: 'سازمان', color: '#8b5cf6' },
  loc: { key: 'loc', fa: 'مکان', color: '#10b981' },
  fac: { key: 'fac', fa: 'مرکز/تأسیسات', color: '#14b8a6' },
  event: { key: 'event', fa: 'رویداد', color: '#f59e0b' },
  misc: { key: 'misc', fa: 'سایر', color: '#64748b' },
  miscl: { key: 'miscl', fa: 'سایر', color: '#64748b' },
}

function fallbackColor(key: string): string {
  let hash = 0
  for (const char of key) hash = (hash + char.codePointAt(0)!) % 997
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length]
}

export function mlKindMeta(label: string): PiiKindMeta {
  const key = label.toLowerCase().replace(/^[bi]-/, '')
  const known = ML_KIND_META[key]
  if (known) return known
  return { key, fa: key, color: fallbackColor(key) }
}

export function entityFromRule(match: RuleMatch): PiiEntity {
  return {
    source: 'rule',
    kind: match.kind,
    kindFa: RULE_LABELS[match.kind as RuleKind],
    color: RULE_COLORS[match.kind as RuleKind],
    start: match.start,
    end: match.end,
    text: match.raw,
    normalized: match.normalized,
    score: 1,
    validated: true,
  }
}

export function entityFromNer(entity: NerEntity): PiiEntity {
  const meta = mlKindMeta(entity.label)
  return {
    source: 'ml',
    kind: meta.key,
    kindFa: meta.fa,
    color: meta.color,
    start: entity.start,
    end: entity.end,
    text: entity.text,
    score: entity.score,
    validated: false,
  }
}

interface Span {
  start: number
  end: number
}

function overlaps(a: Span, b: Span): boolean {
  return a.start < b.end && b.start < a.end
}

/**
 * Rule matches win over model estimates: any model entity whose span overlaps a
 * validated identifier of the same kind is dropped so a fingerprint cannot be
 * both "verified" and "estimated" at once.
 */
export function mergeEntities(rules: readonly RuleMatch[], ml: readonly NerEntity[]): PiiEntity[] {
  const validated = rules.map(entityFromRule)
  const estimates = ml
    .map(entityFromNer)
    .filter((entity) => !validated.some((match) => match.kind === entity.kind && overlaps(match, entity)))

  const all = [...validated, ...estimates].sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start
    if (a.source !== b.source) return a.source === 'rule' ? -1 : 1
    return b.end - a.end
  })

  const merged: PiiEntity[] = []
  for (const entity of all) {
    const last = merged[merged.length - 1]
    if (last && last.kind === entity.kind && last.validated === entity.validated && overlaps(last, entity)) {
      if (entity.end > last.end) last.end = entity.end
      last.score = Math.max(last.score, entity.score)
      continue
    }
    merged.push({ ...entity })
  }
  return merged
}

export function defaultPlaceholder(kindFa: string): string {
  return `[${kindFa}]`
}

/** Builds the placeholder map (kind → replacement text) from user overrides. */
export function buildPlaceholders(
  entities: readonly PiiEntity[],
  overrides: Readonly<Record<string, string>>,
): Record<string, string> {
  const map: Record<string, string> = {}
  for (const entity of entities) {
    const override = overrides[entity.kind]
    map[entity.kind] = override && override.trim() ? override : defaultPlaceholder(entity.kindFa)
  }
  return map
}

export function anonymizeText(
  text: string,
  entities: readonly PiiEntity[],
  placeholders: Readonly<Record<string, string>>,
): string {
  let cursor = 0
  let output = ''
  for (const entity of entities) {
    if (entity.start < cursor) continue
    const replacement = placeholders[entity.kind] || defaultPlaceholder(entity.kindFa)
    output += text.slice(cursor, entity.start) + replacement
    cursor = entity.end
  }
  output += text.slice(cursor)
  return output
}

export interface EntityStats {
  kind: string
  kindFa: string
  color: string
  source: PiiSource
  validated: boolean
  count: number
}

export function entityStats(entities: readonly PiiEntity[]): EntityStats[] {
  const map = new Map<string, EntityStats>()
  for (const entity of entities) {
    const key = `${entity.source}:${entity.kind}`
    const entry = map.get(key)
    if (entry) entry.count++
    else
      map.set(key, {
        kind: entity.kind,
        kindFa: entity.kindFa,
        color: entity.color,
        source: entity.source,
        validated: entity.validated,
        count: 1,
      })
  }
  return [...map.values()].sort((a, b) => b.count - a.count)
}
