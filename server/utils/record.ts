import { Prisma } from '../generated/prisma/client'
import type { CheckResult } from '../checks'
import { transition, type Status } from '../checks/state'

type Monitor = Awaited<ReturnType<typeof prisma.monitor.findMany>>[number]

/** Ids of monitors in a maintenance window right now. */
export async function activeMaintenanceIds(now: Date) {
  const rows = await prisma.maintenance.findMany({ where: { startsAt: { lte: now }, endsAt: { gt: now } }, select: { monitors: { select: { id: true } } } })
  return new Set(rows.flatMap(m => m.monitors.map(x => x.id)))
}

/**
 * Stores one check result, from Vigil's own scheduler or from a worker: state transition, CheckResult row,
 * daily uptime (not during maintenance), outages and alerts.
 */
export async function recordResult(m: Monitor, r: CheckResult, at: Date, inMaintenance: boolean) {
  const t = transition(m.status as Status, m.failStreak, r.ok, m.failThreshold)

  // Only if still enabled, same type and same checker: paused, deleted, retyped or reassigned meanwhile = dropped.
  // Compare-and-set on status/streak: a result computed from an outdated state (a concurrent result won) is dropped
  // rather than opening a second outage or sending a second alert.
  const { count } = await prisma.monitor.updateMany({
    where: { id: m.id, enabled: true, type: m.type, workerId: m.workerId, status: m.status, failStreak: m.failStreak },
    data: {
      status: t.status, failStreak: t.failStreak, lastCheckedAt: at,
      lastLatencyMs: r.latencyMs ?? null, lastMessage: r.message ?? null, lastMeta: (r.meta as object | undefined) ?? Prisma.DbNull,
    },
  })
  if (!count) return
  await prisma.checkResult.create({ data: { monitorId: m.id, at, ok: r.ok, latencyMs: r.latencyMs, message: r.message, meta: r.meta as object | undefined } })
  // Maintenance doesn't count against uptime.
  if (!inMaintenance) await addToDailyStat(m.id, at, r.ok, r.latencyMs)

  if (t.event === 'down') {
    // In maintenance the outage is still recorded, but nobody is paged.
    const outage = await prisma.outage.create({ data: { monitorId: m.id, startedAt: at, cause: r.message, alerted: !inMaintenance } })
    if (!inMaintenance) await sendAlerts({ kind: 'down', monitor: m, outage })
  } else if (t.event === 'up') {
    const open = await prisma.outage.findFirst({ where: { monitorId: m.id, resolvedAt: null }, orderBy: { startedAt: 'desc' } })
    if (open) {
      const outage = await prisma.outage.update({ where: { id: open.id }, data: { resolvedAt: at } })
      // Resolve what was paged, even if maintenance started since.
      if (outage.alerted) await sendAlerts({ kind: 'up', monitor: m, outage, message: r.message })
    }
  }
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
