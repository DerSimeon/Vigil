import { createHash } from 'node:crypto'
import { translated, type Translatable } from '../../shared/i18n'
import type { DiscordEmbed } from './discord'

/**
 * Public subscriptions: anyone can register a Discord webhook to get status updates, in their language.
 * Only Discord webhook URLs are accepted, so the server never posts to an address someone made up.
 * A webhook Discord says is gone (401/404) is removed at once; any other failure 5 times in a row removes it too.
 */
const WEBHOOK = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{15,25}\/[\w-]{20,120}$/
export const MAX_SUBSCRIBERS = 2000
const urlHash = (url: string) => createHash('sha256').update(url).digest('hex')

export const isDiscordWebhook = (url: string) => WEBHOOK.test(url)

class GoneError extends Error {}

async function send(url: string, embed: DiscordEmbed) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(10_000),
  })
  if (res.status === 401 || res.status === 404) throw new GoneError(`Discord answered ${res.status}`)
  if (!res.ok) throw new Error(`Discord answered ${res.status}`)
}

/** Registers a webhook after a welcome message proves it works. Same URL again: just updates the language. */
export async function subscribe(url: string, lang: string) {
  if (!isDiscordWebhook(url)) throw createError({ statusCode: 422, statusMessage: 'webhook' })
  const hash = urlHash(url)
  const existing = await prisma.subscriber.findUnique({ where: { urlHash: hash } })
  if (!existing && await prisma.subscriber.count() >= MAX_SUBSCRIBERS) throw createError({ statusCode: 503, statusMessage: 'full' })
  const t = await translator(lang)
  const brand = getBranding().name
  try {
    await send(url, { title: t('sub.welcome.title', { brand }), description: t('sub.welcome.text', { url: publicUrl() }), color: COLORS.RESOLVED, url: publicUrl() })
  } catch {
    throw createError({ statusCode: 422, statusMessage: 'unreachable' })
  }
  await prisma.subscriber.upsert({ where: { urlHash: hash }, create: { urlHash: hash, url: seal(url), lang }, update: { lang, failures: 0 } })
}

/** Removes a webhook. Knowing the URL is the proof of ownership. True when there was one. */
export async function unsubscribe(url: string) {
  const { count } = await prisma.subscriber.deleteMany({ where: { urlHash: urlHash(url.trim()) } })
  return count > 0
}

export type SubscriberEvent =
  | { kind: 'down', monitor: Translatable }
  | { kind: 'up', monitor: Translatable, minutes: number }
  | { kind: 'incident', title: string, message: string, state: string, impact: string, resolved: boolean, isNew: boolean }
  | { kind: 'maintenance', what: 'scheduled' | 'changed' | 'ended' | 'cancelled', title: string, description?: string | null, startsAt: Date, endsAt: Date, monitors: Translatable[] }

const ts = (d: Date) => `<t:${Math.floor(d.getTime() / 1000)}:f>` // shown in each reader's timezone by Discord

async function embedFor(e: SubscriberEvent, lang: string): Promise<DiscordEmbed> {
  const t = await translator(lang)
  const base = { url: publicUrl(), timestamp: new Date().toISOString() }
  switch (e.kind) {
    case 'down': return { ...base, title: t('sub.down', { name: translated(e.monitor, lang).name }), color: COLORS.CRITICAL }
    case 'up': return { ...base, title: t('sub.up', { name: translated(e.monitor, lang).name }), description: t('sub.upFor', { minutes: Math.max(1, e.minutes) }), color: COLORS.RESOLVED }
    case 'incident': return {
      ...base,
      title: e.resolved ? t('sub.incidentResolved', { title: e.title }) : e.isNew ? e.title : t('sub.incidentUpdate', { title: e.title }),
      description: e.message.slice(0, 4000),
      color: e.resolved ? COLORS.RESOLVED : COLORS[e.impact as keyof typeof COLORS] ?? COLORS.MINOR,
      fields: [{ name: t('sub.state'), value: t(`incident.state.${e.state}`), inline: true }],
    }
    case 'maintenance': return {
      ...base,
      title: t(`sub.maintenance.${e.what}`, { title: e.title }),
      description: e.description?.slice(0, 4000) || undefined,
      color: e.what === 'ended' || e.what === 'cancelled' ? COLORS.RESOLVED : COLORS.MAINTENANCE,
      fields: e.what === 'ended' || e.what === 'cancelled' ? undefined : [
        { name: t('sub.from'), value: ts(e.startsAt), inline: true },
        { name: t('sub.until'), value: ts(e.endsAt), inline: true },
        ...(e.monitors.length ? [{ name: t('sub.affects'), value: e.monitors.map(m => translated(m, lang).name).join(', ') }] : []),
      ],
    }
  }
}

/**
 * Sends one event to every subscriber, each in its language. Never throws: an update must not fail because a
 * stranger's webhook is broken.
 * ponytail: all at once, fine for hundreds; queue them if subscribers ever reach the thousands.
 */
export async function notifySubscribers(e: SubscriberEvent) {
  try {
    const subs = await prisma.subscriber.findMany()
    const embeds = new Map<string, Promise<DiscordEmbed>>()
    await Promise.all(subs.map(async (s) => {
      if (!embeds.has(s.lang)) embeds.set(s.lang, embedFor(e, s.lang))
      try {
        await send(unseal(s.url), await embeds.get(s.lang)!)
        if (s.failures) await prisma.subscriber.update({ where: { id: s.id }, data: { failures: 0 } })
      } catch (err) {
        if (err instanceof GoneError || s.failures + 1 >= 5) await prisma.subscriber.deleteMany({ where: { id: s.id } })
        else await prisma.subscriber.update({ where: { id: s.id }, data: { failures: { increment: 1 } } })
      }
    }))
  } catch (err) {
    console.error('[vigil] notifying subscribers failed:', err)
  }
}
