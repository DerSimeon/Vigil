import { targetOf, type MonitorType } from '../../../shared/monitor-config'
import { isStale } from '../../checks/state'

/** Dashboard list. Any signed-in user. No configs (secrets), only a target summary. */
export default defineEventHandler(async (event) => {
  await requireUserSession(event)
  const now = Date.now()
  const monthAgo = new Date(now - 30 * 86_400_000)
  monthAgo.setUTCHours(0, 0, 0, 0)
  const [monitors, day, month, maintenance] = await Promise.all([
    prisma.monitor.findMany({ orderBy: { name: 'asc' }, include: { locations: locationsInclude } }),
    prisma.checkResult.groupBy({ by: ['monitorId', 'ok'], where: { at: { gte: new Date(now - 86_400_000) } }, _count: { _all: true } }),
    prisma.dailyStat.groupBy({ by: ['monitorId'], where: { day: { gte: monthAgo } }, _sum: { up: true, total: true } }),
    prisma.maintenance.findMany({ where: { startsAt: { lte: new Date() }, endsAt: { gt: new Date() } }, select: { monitors: { select: { id: true } } } }),
  ])
  const inMaintenance = new Set(maintenance.flatMap(m => m.monitors.map(x => x.id)))
  const pct = (up: number, total: number) => (total ? (up / total) * 100 : null)
  return monitors.map((m) => {
    const d = day.filter(x => x.monitorId === m.id)
    const up = d.find(x => x.ok)?._count._all ?? 0
    const total = d.reduce((n, x) => n + x._count._all, 0)
    const mo = month.find(x => x.monitorId === m.id)
    return {
      id: m.id, name: m.name, type: m.type, status: m.status, enabled: m.enabled, public: m.public,
      target: targetOf(m.type as MonitorType, m.config),
      lastCheckedAt: m.lastCheckedAt, lastLatencyMs: m.lastLatencyMs, lastMessage: m.lastMessage,
      uptime24h: pct(up, total), uptime30d: pct(mo?._sum.up ?? 0, mo?._sum.total ?? 0),
      inMaintenance: inMaintenance.has(m.id),
      group: m.group, position: m.position, downRule: m.downRule, locations: locationsView(m.locations, m.intervalSec, now),
      stale: m.enabled && isStale(m.lastCheckedAt, m.intervalSec, now),
    }
  })
})
