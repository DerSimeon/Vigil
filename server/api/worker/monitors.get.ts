import type { MonitorType } from '../../../shared/monitor-config'
import type { WorkerMonitor } from '../../../shared/worker-api'

/** Worker: its enabled monitors, secrets unsealed (sent over TLS to an authenticated worker only). */
export default defineEventHandler(async (event): Promise<WorkerMonitor[]> => {
  const worker = await requireWorker(event)
  await prisma.worker.update({ where: { id: worker.id }, data: { lastPollAt: new Date() } })
  const monitors = await prisma.monitor.findMany({ where: { workerId: worker.id, enabled: true } })
  // A monitor whose secret can't be decrypted is left out (it shows No data) instead of failing the whole list.
  return monitors.flatMap((m) => {
    const config = safeUnsealConfig(m.type, m.config)
    if (config === null) {
      console.error(`[vigil] "${m.name}": stored secret can't be decrypted (encryption key changed?); not sent to worker "${worker.name}"`)
      return []
    }
    return [{ id: m.id, type: m.type as MonitorType, intervalSec: m.intervalSec, timeoutMs: m.timeoutMs, config }]
  })
})
