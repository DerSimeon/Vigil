import { Prisma } from '../generated/prisma/client'
import type { CheckResult } from '../checks'
import { slowStep, transition, type Status } from '../checks/state'
import { combine, isVoter, overallTransition, uptimeOk } from '../../shared/locations'

export type LocationWithMonitor = Prisma.MonitorLocationGetPayload<{ include: { monitor: true } }>

/** Ids of monitors in a maintenance window right now. */
export async function activeMaintenanceIds(now: Date) {
  const rows = await prisma.maintenance.findMany({ where: { startsAt: { lte: now }, endsAt: { gt: now } }, select: { monitors: { select: { id: true } } } })
  return new Set(rows.flatMap(m => m.monitors.map(x => x.id)))
}

/**
 * Stores one check result from one location (Vigil's scheduler or a worker):
 * 1. the location's own state (transition with the monitor's "down after"),
 * 2. the CheckResult row and the uptime sample,
 * 3. the monitor's overall state from the vote of its online locations (downRule), with outages and alerts.
 * Every write is compare-and-set, so concurrent results can't open two outages or send two alerts.
 */
export async function recordResult(loc: LocationWithMonitor, r: CheckResult, at: Date, inMaintenance: boolean) {
  const m = loc.monitor
  const t = transition(loc.status as Status, loc.failStreak, r.ok, m.failThreshold)

  // Location still there, unchanged since it was read, monitor still enabled and same type: else dropped.
  const { count } = await prisma.monitorLocation.updateMany({
    where: { id: loc.id, status: loc.status, failStreak: loc.failStreak, monitor: { is: { enabled: true, type: m.type } } },
    data: {
      status: t.status, failStreak: t.failStreak, lastCheckedAt: at,
      lastLatencyMs: r.latencyMs ?? null, lastMessage: r.message ?? null, lastMeta: (r.meta as object | undefined) ?? Prisma.DbNull,
    },
  })
  if (!count) return
  const fresh = await prisma.monitor.findUnique({ where: { id: m.id }, include: { locations: { include: { worker: { select: { name: true } } } } } })
  if (!fresh) return
  const now = at.getTime()
  const voters = fresh.locations.filter(l => isVoter(l, fresh.intervalSec, now))
  const up = uptimeOk(fresh.downRule, r.ok, voters.some(l => l.id !== loc.id && l.status === 'UP'))
  await prisma.checkResult.create({ data: { monitorId: m.id, locationId: loc.id, at, ok: r.ok, up, latencyMs: r.latencyMs, message: r.message, meta: r.meta as object | undefined } })
  // Maintenance doesn't count against uptime.
  if (!inMaintenance) await addToDailyStat(m.id, at, up, r.latencyMs)
  const players = r.ok ? (r.meta as { playersOnline?: unknown } | undefined)?.playersOnline : undefined
  if (typeof players === 'number') await addPlayersToDailyStat(m.id, at, players)
  await recordSlow(fresh, r, at, inMaintenance)

  const o = overallTransition(fresh.status, combine(fresh.downRule, fresh.locations, fresh.intervalSec, now))
  const agrees = (o.status === 'UP') === r.ok
  const { count: won } = await prisma.monitor.updateMany({
    where: { id: m.id, status: fresh.status, enabled: true, type: m.type },
    data: {
      status: o.status as Status, failStreak: Math.max(0, ...voters.map(l => l.failStreak)), lastCheckedAt: at,
      // Shown values come from results that agree with the overall state; players only from successful checks.
      ...(agrees ? { lastLatencyMs: r.latencyMs ?? null, lastMessage: r.message ?? null } : {}),
      ...(r.ok && r.meta ? { lastMeta: r.meta as object } : {}),
    },
  })
  if (!won) return // a concurrent result changed the status first and handles the event

  if (o.event === 'down') {
    // In maintenance the outage is still recorded, but nobody is paged.
    const outage = await prisma.outage.create({ data: { monitorId: m.id, startedAt: at, cause: downCause(fresh.downRule, voters), alerted: !inMaintenance } })
    if (!inMaintenance) {
      await sendAlerts({ kind: 'down', monitor: m, outage })
      if (m.public) await notifySubscribers({ kind: 'down', monitor: fresh })
    }
  } else if (o.event === 'up') {
    const open = await prisma.outage.findFirst({ where: { monitorId: m.id, resolvedAt: null }, orderBy: { startedAt: 'desc' } })
    if (open) {
      const outage = await prisma.outage.update({ where: { id: open.id }, data: { resolvedAt: at } })
      // Resolve what was paged, even if maintenance started since.
      if (outage.alerted) {
        await sendAlerts({ kind: 'up', monitor: m, outage, message: r.message })
        if (m.public) await notifySubscribers({ kind: 'up', monitor: fresh, minutes: Math.round((at.getTime() - outage.startedAt.getTime()) / 60_000) })
      }
    }
  }
}

/**
 * Response time over the monitor's slow limit (slowStep): opens and closes SlowPeriods, alerts the monitor's notifiers.
 * Compare-and-set on (slow, slowStreak), like the status, so two results can't both open a period.
 */
async function recordSlow(m: { id: string, name: string, slow: boolean, slowStreak: number, slowMs: number | null, failThreshold: number }, r: CheckResult, at: Date, inMaintenance: boolean) {
  const s = slowStep(m.slow, m.slowStreak, r.ok, r.latencyMs, m.slowMs, m.failThreshold)
  if (s.slow && r.latencyMs != null) {
    await prisma.slowPeriod.updateMany({ where: { monitorId: m.id, resolvedAt: null, peakMs: { lt: r.latencyMs } }, data: { peakMs: r.latencyMs } })
  }
  if (s.slow === m.slow && s.streak === m.slowStreak) return
  const { count } = await prisma.monitor.updateMany({ where: { id: m.id, slow: m.slow, slowStreak: m.slowStreak }, data: { slow: s.slow, slowStreak: s.streak } })
  if (!count) return
  const cause = `Response time ${r.latencyMs} ms, limit ${m.slowMs} ms`
  if (s.event === 'slow') {
    const period = await prisma.slowPeriod.create({ data: { monitorId: m.id, startedAt: at, peakMs: r.latencyMs ?? 0, alerted: !inMaintenance } })
    if (!inMaintenance) await sendAlerts({ kind: 'slow', monitor: m, outage: { ...period, cause } })
  } else if (s.event === 'fast') {
    const open = await prisma.slowPeriod.findFirst({ where: { monitorId: m.id, resolvedAt: null }, orderBy: { startedAt: 'desc' } })
    if (!open) return
    const period = await prisma.slowPeriod.update({ where: { id: open.id }, data: { resolvedAt: at } })
    if (period.alerted) await sendAlerts({ kind: 'fast', monitor: m, outage: { ...period, cause: `Peak ${period.peakMs} ms` }, message: r.message })
  }
}

/** Highest and running average of players online that day (successful checks only). */
function addPlayersToDailyStat(monitorId: string, at: Date, players: number) {
  const day = at.toISOString().slice(0, 10)
  // The row exists: addToDailyStat ran first (or the check was in maintenance; then players simply aren't counted).
  return prisma.$executeRaw`
    UPDATE "DailyStat" SET
      "playersMax" = GREATEST(COALESCE("playersMax", 0), ${players}::int),
      "playersAvg" = ROUND((COALESCE("playersAvg", 0)::numeric * "playersN" + ${players}::int) / ("playersN" + 1))::int,
      "playersN" = "playersN" + 1
    WHERE "monitorId" = ${monitorId} AND "day" = ${day}::date`
}

/** "Timed out" for one location; "Down from all 2 locations: Vigil: …; Internal host: …" for several. */
function downCause(rule: string, voters: { status: string, lastMessage: string | null, worker: { name: string } | null }[]) {
  const down = voters.filter(l => l.status === 'DOWN')
  const line = (l: (typeof down)[number]) => `${l.worker?.name ?? 'Vigil'}: ${l.lastMessage ?? 'check failed'}`
  if (voters.length === 1) return down[0]?.lastMessage ?? 'Check failed'
  return `${rule === 'ALL' ? `Down from all ${down.length} locations` : `Down from ${down.length} of ${voters.length} locations`}: ${down.map(line).join('; ')}`.slice(0, 1000)
}

/** Upsert into today's (UTC) rollup. Running average of latency over all checks of the day. */
function addToDailyStat(monitorId: string, at: Date, ok: boolean, latencyMs?: number) {
  const day = at.toISOString().slice(0, 10)
  const lat = latencyMs ?? null
  // ponytail: averages over `total` incl. checks without latency (failed ones); close enough for a status page.
  return prisma.$executeRaw`
    INSERT INTO "DailyStat" ("monitorId", "day", "up", "total", "avgLatencyMs")
    VALUES (${monitorId}, ${day}::date, ${ok ? 1 : 0}::int, 1, ${lat}::int)
    ON CONFLICT ("monitorId", "day") DO UPDATE SET
      "up" = "DailyStat"."up" + EXCLUDED."up",
      "total" = "DailyStat"."total" + 1,
      "avgLatencyMs" = CASE
        WHEN EXCLUDED."avgLatencyMs" IS NULL THEN "DailyStat"."avgLatencyMs"
        ELSE ROUND((COALESCE("DailyStat"."avgLatencyMs", EXCLUDED."avgLatencyMs")::numeric * "DailyStat"."total" + EXCLUDED."avgLatencyMs") / ("DailyStat"."total" + 1))::int
      END`
}
