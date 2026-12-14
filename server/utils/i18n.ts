import type { H3Event } from 'h3'
import { BASE_LANG, interpolate, LANG_CODE, pickLang, type Language, type Messages } from '../../shared/i18n'

/**
 * Every file in i18n/ (bundled as server assets, see nuxt.config), each merged over English so a missing key
 * shows the English text. Read once per process.
 */
let cache: Promise<Map<string, Messages>> | undefined

export function locales() {
  cache ??= (async () => {
    const storage = useStorage('assets:i18n')
    const files = new Map<string, Messages>()
    for (const key of await storage.getKeys()) {
      const code = key.replace(/\.json$/, '')
      if (!key.endsWith('.json') || !LANG_CODE.test(code)) continue
      files.set(code, (await storage.getItem<Messages>(key)) ?? {})
    }
    const base = files.get(BASE_LANG) ?? {}
    return new Map([...files].map(([code, m]) => [code, { ...base, ...m }]))
  })()
  return cache
}

export async function languages(): Promise<Language[]> {
  const all = await locales()
  return [...all].map(([code, m]) => ({ code, name: m._name ?? code }))
    .sort((a, b) => (a.code === BASE_LANG ? -1 : b.code === BASE_LANG ? 1 : a.name.localeCompare(b.name)))
}

/** The request's language: ?lang, the lang cookie, then Accept-Language. */
export async function requestLang(event: H3Event) {
  const codes = [...(await locales()).keys()]
  const q = getQuery(event).lang
  return pickLang(codes, typeof q === 'string' ? q : getCookie(event, 'lang'), getHeader(event, 'accept-language'))
}

/** A translator for one language (falls back to English, then to the key itself). */
export async function translator(lang: string) {
  const all = await locales()
  const m = all.get(lang) ?? all.get(BASE_LANG) ?? {}
  return (key: string, params?: Record<string, string | number>) => interpolate(m[key] ?? key, params)
}
