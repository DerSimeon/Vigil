export interface DiscordEmbed {
  title: string
  description?: string
  color: number
  url?: string
  fields?: { name: string, value: string, inline?: boolean }[]
  timestamp?: string
}

export const COLORS = { MINOR: 0xf59e0b, MAJOR: 0xf97316, CRITICAL: 0xef4444, RESOLVED: 0x22c55e, MAINTENANCE: 0x3b82f6 } as const

/** Posts one embed. Mentions are switched off: text may come from an AI and must never ping @everyone or roles. */
export async function postDiscord(webhookUrl: string, embed: DiscordEmbed) {
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error(`Discord answered ${res.status}`)
}

/**
 * Announces to the Discord notifiers linked to the given monitors (all enabled Discord notifiers when none are given).
 * Failures are counted, not thrown: an announcement never blocks the incident or maintenance it is about.
 */
export async function announce(monitorIds: string[], embed: DiscordEmbed) {
  const notifiers = await prisma.notifier.findMany({
    where: { type: 'DISCORD', enabled: true, ...(monitorIds.length ? { monitors: { some: { id: { in: monitorIds } } } } : {}) },
  })
  const results = await Promise.allSettled(notifiers.map(n => postDiscord(unseal((n.config as { webhookUrl: string }).webhookUrl), embed)))
  for (const r of results) if (r.status === 'rejected') console.error('[vigil] Discord announce failed:', r.reason)
  const sent = results.filter(r => r.status === 'fulfilled').length
  return { sent, failed: results.length - sent }
}
