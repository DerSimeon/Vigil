import { interpolate, translated, type Language, type Messages, type Translatable } from '../../shared/i18n'

/**
 * UI text in the visitor's language. One fetch per page load (shared); switching saves a cookie for a year
 * and refetches. t(key, params) falls back to English, then to the key.
 */
export function useI18n() {
  const cookie = useCookie<string | null>('lang', { default: () => null, maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })
  // A ?lang= link (shared, or from the badge) wins over the saved choice, for that visit.
  const route = useRoute()
  const wanted = computed(() => (typeof route.query.lang === 'string' ? route.query.lang : cookie.value))
  const { data, refresh } = useFetch('/api/i18n', { key: 'i18n', dedupe: 'defer', query: computed(() => (wanted.value ? { lang: wanted.value } : {})) })

  const lang = computed(() => data.value?.lang ?? 'en')
  const languages = computed<Language[]>(() => data.value?.languages ?? [])
  const messages = computed<Messages>(() => data.value?.messages ?? {})

  const t = (key: string, params?: Record<string, string | number>) => interpolate(messages.value[key] ?? key, params)
  const tr = <T extends Translatable>(m: T) => translated(m, lang.value)

  async function setLang(code: string) {
    cookie.value = code
    if (typeof route.query.lang === 'string') await navigateTo({ query: { ...route.query, lang: undefined } }, { replace: true })
    await refresh()
  }

  return { t, tr, lang, languages, setLang }
}
