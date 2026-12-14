/**
 * Translations: one flat JSON file per language in i18n/ (en.json is the base and the fallback).
 * A new file there is a new language, everywhere: the language menu, the admin translation fields, subscriber messages.
 * "_name" in each file is the language's own name ("Deutsch").
 */
export type Messages = Record<string, string>
export interface Language { code: string, name: string }

export const BASE_LANG = 'en'
export const LANG_CODE = /^[a-z]{2,3}(-[A-Z]{2})?$/

/** "Hi {name}" + { name: 'Ada' } → "Hi Ada". Unknown placeholders stay as written. */
export function interpolate(text: string, params?: Record<string, string | number>) {
  return params ? text.replace(/\{(\w+)\}/g, (all, k: string) => (k in params ? String(params[k]) : all)) : text
}

/**
 * The visitor's language: a saved choice if it exists, else the best Accept-Language match
 * ("de-AT" matches "de"), else English.
 */
export function pickLang(available: string[], saved: string | undefined, acceptLanguage: string | undefined) {
  if (saved && available.includes(saved)) return saved
  const wanted = (acceptLanguage ?? '').split(',')
    .map((part) => {
      const [tag, q] = part.trim().split(';q=')
      return { tag: tag!.trim(), q: q ? Number(q) : 1 }
    })
    .filter(x => x.tag && !Number.isNaN(x.q))
    .sort((a, b) => b.q - a.q)
  for (const { tag } of wanted) {
    if (available.includes(tag)) return tag
    const base = tag.split('-')[0]!.toLowerCase()
    if (available.includes(base)) return base
  }
  return BASE_LANG
}

export interface Translatable { name: string, description?: string | null, group?: string | null, translations?: unknown }
type FieldMap = Partial<Record<'name' | 'description' | 'group', string>>

/** A monitor's text in one language: each field from its translation when there is one, else the base text. */
export function translated<T extends Translatable>(m: T, lang: string) {
  const t = ((m.translations ?? {}) as Record<string, FieldMap>)[lang] ?? {}
  return { name: t.name || m.name, description: t.description || m.description || null, group: t.group || m.group || null }
}

/** Keeps only languages that exist and fields with text; drops everything else. Null when nothing is left. */
export function cleanTranslations(input: unknown, languages: string[]) {
  if (!input || typeof input !== 'object') return null
  const out: Record<string, FieldMap> = {}
  for (const [lang, fields] of Object.entries(input as Record<string, unknown>)) {
    if (lang === BASE_LANG || !languages.includes(lang) || !fields || typeof fields !== 'object') continue
    const f: FieldMap = {}
    for (const k of ['name', 'description', 'group'] as const) {
      const v = (fields as Record<string, unknown>)[k]
      if (typeof v === 'string' && v.trim()) f[k] = v.trim().slice(0, k === 'description' ? 300 : 80)
    }
    if (Object.keys(f).length) out[lang] = f
  }
  return Object.keys(out).length ? out : null
}
