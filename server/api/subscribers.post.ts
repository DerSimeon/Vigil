import * as z from 'zod'

const body = z.object({ url: z.string().trim().max(300), lang: z.string().max(10).optional() })

// ponytail: per-process memory, resets on restart; enough to stop someone hammering Discord through us.
const recent = new Map<string, number[]>()
const LIMIT = 10
const WINDOW_MS = 3_600_000

/** Public: subscribe a Discord webhook to status updates. A welcome message is sent to check it. */
export default defineEventHandler(async (event) => {
  const ip = getRequestIP(event, { xForwardedFor: true }) ?? 'unknown'
  const now = Date.now()
  const hits = (recent.get(ip) ?? []).filter(t => now - t < WINDOW_MS)
  if (hits.length >= LIMIT) throw createError({ statusCode: 429, statusMessage: 'tooMany' })
  recent.set(ip, [...hits, now])
  if (recent.size > 10_000) recent.clear()

  const b = await readValidatedBody(event, body.parse)
  const codes = (await languages()).map(l => l.code)
  await subscribe(b.url, b.lang && codes.includes(b.lang) ? b.lang : await requestLang(event))
  return { ok: true }
})
