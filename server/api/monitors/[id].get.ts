import { targetOf, type MonitorType } from '../../../shared/monitor-config'
import { isStale } from '../../checks/state'

const BUCKETS = 288 // 5-minute buckets over 24 h

/** Detail page: monitor (secrets blanked), 24 h latency chart, outages, recent checks. Any signed-in user. */
export default defineEventHandler(async (event) => {
  await requireUserSession(event)
  const id = getRouterParam(event, 'id')!
  const m = await prisma.monitor.findUnique({ where: { id }, include: { notifiers: { select: { id: true, name: true, type: true } }, locations: locationsInclude } })
  if (!m) throw createError({ statusCode: 404, statusMessage: 'Monitor not found' })

  const now = Date.now()
  const since = now - 86_400_000
  const [results, outages, recent, month, maintenance] = await Promise.all([
    prisma.checkResult.findMany({ where: { monitorId: id, at: { gte: new Date(since) } }, select: { at: true, up: true, latencyMs: true }, orderBy: { at: 'asc' } }),
    prisma.outage.findMany({ where: { monitorId: id }, orderBy: { startedAt: 'desc' }, take: 20 }),
    prisma.checkResult.findMany({ where: { monitorId: id }, orderBy: { at: 'desc' }, take: 20, select: { id: true, at: true, ok: true, latencyMs: true, message: true } }),
    prisma.dailyStat.aggregate({ where: { monitorId: id, day: { gte: new Date(now - 30 * 86_400_000) } }, _sum: { up: true, total: true } }),
    prisma.maintenance.findMany({ where: { endsAt: { gt: new Date() }, monitors: { some: { id } } }, orderBy: { startsAt: 'asc' }, select: { id: true, title: true, startsAt: true, endsAt: true } }),
  ])

  // ponytail: bucketed in JS; at 15 s intervals that's ≤ 5760 rows per request. Move to SQL if it gets slow.
  const size = 86_400_000 / BUCKETS
  const buckets = Array.from({ length: BUCKETS }, (_, i) => ({ t: since + i * size, sum: 0, n: 0, checks: 0, failed: 0 }))
  for (const r of results) {
    const b = buckets[Math.min(BUCKETS - 1, Math.floor((r.at.getTime() - since) / size))]!
    b.checks++
    if (!r.up) b.failed++
    if (r.latencyMs != null) {
      b.sum += r.latencyMs
      b.n++
    }
  }
  const latencies = results.filter(r => r.latencyMs != null).map(r => r.latencyMs!)
  const ok24 = results.filter(r => r.up).length

  return {
    monitor: {
      id: m.id, name: m.name, type: m.type, status: m.status, enabled: m.enabled, public: m.public,
      intervalSec: m.intervalSec, timeoutMs: m.timeoutMs, failThreshold: m.failThreshold,
      config: redactConfig(m.type, m.config), target: targetOf(m.type as MonitorType, m.config),
      lastCheckedAt: m.lastCheckedAt, lastLatencyMs: m.lastLatencyMs, lastMessage: m.lastMessage,
      notifiers: m.notifiers,
      group: m.group, position: m.position, downRule: m.downRule, locations: locationsView(m.locations, m.intervalSec, now),
      stale: m.enabled && isStale(m.lastCheckedAt, m.intervalSec, now),
      description: m.description, slowMs: m.slowMs, slow: m.slow, translations: m.translations,
    },
    stats: {
      uptime24h: results.length ? (ok24 / results.length) * 100 : null,
      uptime30d: month._sum.total ? ((month._sum.up ?? 0) / month._sum.total) * 100 : null,
      avgLatency24h: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null,
    },
    chart: buckets.map(b => ({ t: b.t, avg: b.n ? Math.round(b.sum / b.n) : null, checks: b.checks, failed: b.failed })),
    outages,
    recent: recent.map(r => ({ ...r, id: String(r.id) })), // BigInt id
    maintenance,
  }
})
