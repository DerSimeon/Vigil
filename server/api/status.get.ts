import { publicMonitor } from '../../shared/status-view'

// Public, no auth: used by the status page at /. Only display fields go out (publicMonitor): never config,
// meta, authors, or names of monitors that are not public.
export default defineEventHandler(async () => {
  const now = new Date()
  const since = new Date()
  since.setUTCHours(0, 0, 0, 0)
  since.setUTCDate(since.getUTCDate() - 89)
  const publicNames = { where: { public: true }, select: { name: true }, orderBy: { name: 'asc' as const } }

  const [monitors, incidents, maintenance] = await Promise.all([
    prisma.monitor.findMany({
      where: { public: true },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        type: true,
        status: true,
        group: true,
        position: true,
        intervalSec: true,
        lastCheckedAt: true,
        // Read here only to decide on players (showPlayers) and their counts; publicMonitor drops both.
        config: true,
        lastMeta: true,
        dailyStats: { where: { day: { gte: since } }, orderBy: { day: 'asc' }, select: { day: true, up: true, total: true } },
        maintenances: { where: { startsAt: { lte: now }, endsAt: { gt: now } }, select: { id: true } },
      },
    }),
    prisma.incident.findMany({
      where: { OR: [{ resolvedAt: null }, { resolvedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } }] },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, title: true, impact: true, state: true, createdAt: true, resolvedAt: true,
        monitors: publicNames,
        updates: { orderBy: { createdAt: 'desc' }, select: { id: true, state: true, message: true, createdAt: true } },
      },
    }),
    prisma.maintenance.findMany({
      where: { endsAt: { gt: now } },
      orderBy: { startsAt: 'asc' },
      select: { id: true, title: true, description: true, startsAt: true, endsAt: true, monitors: publicNames },
    }),
  ])

  return {
    monitors: monitors.map(({ maintenances, ...m }) => publicMonitor({ ...m, inMaintenance: maintenances.length > 0 }, now.getTime())),
    incidents,
    maintenance: maintenance.map(m => ({ ...m, active: new Date(m.startsAt) <= now })),
  }
})
