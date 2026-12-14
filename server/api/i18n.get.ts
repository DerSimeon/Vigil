/** The visitor's language, its messages (English filling gaps) and every language there is. Public. */
export default defineEventHandler(async (event) => {
  const lang = await requestLang(event)
  setResponseHeader(event, 'vary', 'cookie, accept-language')
  return { lang, languages: await languages(), messages: (await locales()).get(lang) ?? {} }
})
