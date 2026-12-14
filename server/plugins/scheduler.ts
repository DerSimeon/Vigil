import { runCheck, type CheckResult } from '../checks'
import type { MonitorType } from '../../shared/monitor-config'
import { locationConfig } from '../../shared/locations'
import { WORKER_OFFLINE_MS, workerOffline } from '../checks/state'

/**
 * Runs Vigil's own checks (locations without a worker) in this process. Every second: find due locations, start
 * their checks. One check per location at a time; the next run is planned from the start of the last one, so a slow check
 * doesn't drift the interval. Hourly: drop CheckResult rows older than 30 days.
 * ponytail: one process only. Two replicas would both check and both alert; add a DB lease if that's ever needed.
 */
const RETENTION_MS = 30 * 86_400_000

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
      const [locations, inMaintenance] = await Promise.all([
        // Worker locations are checked there and arrive via /api/worker/results.
        prisma.monitorLocation.findMany({ where: { workerId: null, monitor: { is: { enabled: true } } }, include: { monitor: true } }),
        activeMaintenanceIds(now),
      ])
      for (const loc of locations) {
        const due = nextAt.get(loc.id) ?? (loc.lastCheckedAt ? loc.lastCheckedAt.getTime() + loc.monitor.intervalSec * 1000 : 0)
        if (running.has(loc.id) || due > now.getTime()) continue
        running.add(loc.id)
        nextAt.set(loc.id, now.getTime() + loc.monitor.intervalSec * 1000)
        check(loc, inMaintenance.has(loc.monitorId))
          .catch(e => console.error(`[vigil] check of "${loc.monitor.name}" failed to record:`, e))
          .finally(() => running.delete(loc.id))
      }
      // Forget locations that are gone (deleted, paused, moved to a worker).
      const live = new Set(locations.map(l => l.id))
      for (const id of nextAt.keys()) if (!live.has(id)) nextAt.delete(id)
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

async function check(loc: LocationWithMonitor, inMaintenance: boolean) {
  const m = loc.monitor
  const config = safeUnsealConfig(m.type, m.config)
  const r: CheckResult = config === null
    ? { ok: false, message: "Stored secret can't be decrypted (encryption key changed?)" }
    : await runCheck(m.type as MonitorType, locationConfig(m.type as MonitorType, config as Record<string, unknown>, loc.target as Record<string, unknown> | null), m.timeoutMs)
  await recordResult(loc, r, new Date(), inMaintenance)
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
