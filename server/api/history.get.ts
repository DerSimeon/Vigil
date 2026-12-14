import * as z from 'zod'

const query = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() })

/**
 * Public history for one calendar month (UTC; default: this one): incidents with their updates, maintenance,
 * and outages and slow periods of public monitors. Never causes, authors or non-public monitor names.
 */
export default defineEventHandler(async (event) => {
  const { month } = await getValidatedQuery(event, query.parse)
  const now = new Date()
  const [y, m] = month ? month.split('-').map(Number) as [number, number] : [now.getUTCFullYear(), now.getUTCMonth() + 1]
  const from = new Date(Date.UTC(y, m - 1, 1))
  const to = new Date(Date.UTC(y, m, 1))
  const inMonth = { gte: from, lt: to }
  const publicRef = { select: { name: true, translations: true } }
  const publicNames = { where: { public: true }, ...publicRef }
  const ofPublic = { monitor: { is: { public: true } }, startedAt: inMonth }

  const [incidents, maintenance, outages, slowPeriods, first] = await Promise.all([
    prisma.incident.findMany({
      where: { createdAt: inMonth },
      orderBy: { createdAt: 'desc' },
      select: { id: true, title: true, impact: true, state: true, createdAt: true, resolvedAt: true, monitors: publicNames, updates: { orderBy: { createdAt: 'desc' }, select: { id: true, state: true, message: true, createdAt: true } } },
    }),
    prisma.maintenance.findMany({ where: { startsAt: inMonth }, orderBy: { startsAt: 'desc' }, select: { id: true, title: true, description: true, startsAt: true, endsAt: true, monitors: publicNames } }),
    prisma.outage.findMany({ where: ofPublic, orderBy: { startedAt: 'desc' }, select: { id: true, startedAt: true, resolvedAt: true, monitor: publicRef } }),
    prisma.slowPeriod.findMany({ where: ofPublic, orderBy: { startedAt: 'desc' }, select: { id: true, startedAt: true, resolvedAt: true, peakMs: true, monitor: publicRef } }),
    prisma.monitor.findFirst({ where: { public: true }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
  ])

  const key = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  const prev = new Date(Date.UTC(y, m - 2, 1))
  setResponseHeader(event, 'cache-control', 'public, max-age=60')
  return {
    month: key(from),
    // Navigation: nothing before the first public monitor, nothing after this month.
    prev: first && prev >= new Date(Date.UTC(first.createdAt.getUTCFullYear(), first.createdAt.getUTCMonth(), 1)) ? key(prev) : null,
    next: to <= now ? key(to) : null,
    incidents,
    maintenance,
    outages,
    slowPeriods,
  }
})
