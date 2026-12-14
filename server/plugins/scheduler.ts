import { runCheck, type CheckResult } from '../checks'
import type { MonitorType } from '../../shared/monitor-config'
import { WORKER_OFFLINE_MS, workerOffline } from '../checks/state'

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
      const [monitors, inMaintenance] = await Promise.all([
        // Monitors assigned to a worker are checked there and arrive via /api/worker/results.
        prisma.monitor.findMany({ where: { enabled: true, workerId: null } }),
        activeMaintenanceIds(now),
      ])
      for (const m of monitors) {
        const due = nextAt.get(m.id) ?? (m.lastCheckedAt ? m.lastCheckedAt.getTime() + m.intervalSec * 1000 : 0)
        if (running.has(m.id) || due > now.getTime()) continue
        running.add(m.id)
        nextAt.set(m.id, now.getTime() + m.intervalSec * 1000)
        check(m, inMaintenance.has(m.id))
          .catch(e => console.error(`[vigil] check of "${m.name}" failed to record:`, e))
          .finally(() => running.delete(m.id))
      }
      await alertOfflineWorkers(now)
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

async function check(m: Monitor, inMaintenance: boolean) {
  let r: CheckResult
  try {
    r = await runCheck(m.type as MonitorType, unsealConfig(m.type, m.config), m.timeoutMs)
  } catch (e) {
    r = { ok: false, message: (e as Error).message } // e.g. stored secret unreadable after a key change
  }
  await recordResult(m, r, new Date(), inMaintenance)
}

/** Workers silent for 90 s: one "stopped reporting" alert each (resolved by their next result). */
async function alertOfflineWorkers(now: Date) {
  const silent = await prisma.worker.findMany({ where: { offlineAlerted: false, lastSeenAt: { lt: new Date(now.getTime() - WORKER_OFFLINE_MS) } } })
  if (!silent.length) return
  const limits = await workerLimits(silent.map(w => w.id))
  for (const w of silent) {
    const l = limits.get(w.id)
    if (!workerOffline(w.lastSeenAt, now.getTime(), l?.intervalSec, l?.timeoutMs)) continue
    const { count } = await prisma.worker.updateMany({ where: { id: w.id, offlineAlerted: false }, data: { offlineAlerted: true } })
    if (count) await sendWorkerAlert(w, 'offline')
  }
}
