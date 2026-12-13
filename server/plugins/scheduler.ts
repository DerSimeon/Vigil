import { runCheck } from '../checks'
import type { MonitorType } from '../../shared/monitor-config'
import { transition, type Status } from '../checks/state'

/**
 * Runs the checks in this process (single container). Every second: find due monitors, start their checks.
 * One check per monitor at a time; the next run is planned from the start of the last one, so a slow check
 * doesn't drift the interval. Hourly: drop CheckResult rows older than 30 days.
 * ponytail: one process only. Two replicas would both check and both alert; add a DB lease if that's ever needed.
 */
const RETENTION_MS = 30 * 86_400_000

type Monitor = Awaited<ReturnType<typeof prisma.monitor.findMany>>[number]

export default defineNitroPlugin((nitro) => {
  const g = globalThis as { __vigilScheduler?: ReturnType<typeof setInterval> }
  if (g.__vigilScheduler) clearInterval(g.__vigilScheduler) // dev reload: replace, don't double up

  const running = new Set<string>()
  const nextAt = new Map<string, number>()
  let lastCleanup = 0
  let ticking = false

  async function tick() {
    if (ticking) return
    ticking = true
    try {
      const now = new Date()
      const [monitors, maintenance] = await Promise.all([
        prisma.monitor.findMany({ where: { enabled: true } }),
        prisma.maintenance.findMany({ where: { startsAt: { lte: now }, endsAt: { gt: now } }, select: { monitors: { select: { id: true } } } }),
      ])
      const inMaintenance = new Set(maintenance.flatMap(m => m.monitors.map(x => x.id)))
      for (const m of monitors) {
        const due = nextAt.get(m.id) ?? (m.lastCheckedAt ? m.lastCheckedAt.getTime() + m.intervalSec * 1000 : 0)
        if (running.has(m.id) || due > now.getTime()) continue
        running.add(m.id)
        nextAt.set(m.id, now.getTime() + m.intervalSec * 1000)
        check(m, inMaintenance.has(m.id))
          .catch(e => console.error(`[vigil] check of "${m.name}" failed to record:`, e))
          .finally(() => running.delete(m.id))
      }
      if (now.getTime() - lastCleanup > 3_600_000) {
        lastCleanup = now.getTime()
        await prisma.checkResult.deleteMany({ where: { at: { lt: new Date(now.getTime() - RETENTION_MS) } } })
      }
    } catch (e) {
      console.error('[vigil] scheduler tick failed:', e)
    } finally {
      ticking = false
    }
  }

  g.__vigilScheduler = setInterval(tick, 1000)
  nitro.hooks.hook('close', () => clearInterval(g.__vigilScheduler))
})

async function check(m: Monitor, maintenance: boolean) {
  const r = await runCheck(m.type as MonitorType, m.config, m.timeoutMs)
  const at = new Date()
  const t = transition(m.status as Status, m.failStreak, r.ok, m.failThreshold)

  // Only if still enabled and unchanged in type: paused, deleted or retyped while the check ran = result dropped.
  const { count } = await prisma.monitor.updateMany({
    where: { id: m.id, enabled: true, type: m.type },
    data: { status: t.status, failStreak: t.failStreak, lastCheckedAt: at, lastLatencyMs: r.latencyMs ?? null, lastMessage: r.message ?? null },
  })
  if (!count) return
  await prisma.checkResult.create({ data: { monitorId: m.id, at, ok: r.ok, latencyMs: r.latencyMs, message: r.message, meta: r.meta as object | undefined } })
  // Maintenance doesn't count against uptime.
  if (!maintenance) await addToDailyStat(m.id, at, r.ok, r.latencyMs)

  if (t.event === 'down') {
    // In maintenance the outage is still recorded, but nobody is paged.
    const outage = await prisma.outage.create({ data: { monitorId: m.id, startedAt: at, cause: r.message, alerted: !maintenance } })
    if (!maintenance) await sendAlerts({ kind: 'down', monitor: m, outage })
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
