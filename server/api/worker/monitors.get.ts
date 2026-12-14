import type { MonitorType } from '../../../shared/monitor-config'
import type { WorkerMonitor } from '../../../shared/worker-api'

/** Worker: its enabled monitors, secrets unsealed (sent over TLS to an authenticated worker only). */
export default defineEventHandler(async (event): Promise<WorkerMonitor[]> => {
  const worker = await requireWorker(event)
  await prisma.worker.update({ where: { id: worker.id }, data: { lastPollAt: new Date() } })
  const monitors = await prisma.monitor.findMany({ where: { workerId: worker.id, enabled: true } })
  return monitors.map(m => ({
    id: m.id, type: m.type as MonitorType, intervalSec: m.intervalSec, timeoutMs: m.timeoutMs,
    config: unsealConfig(m.type, m.config),
  }))
})
