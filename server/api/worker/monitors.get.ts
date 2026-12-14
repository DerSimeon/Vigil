import type { MonitorType } from '../../../shared/monitor-config'
import type { WorkerMonitor } from '../../../shared/worker-api'
import { locationConfig } from '../../../shared/locations'

/** Worker: enabled monitors it has a location for (its address override applied), secrets unsealed (sent over TLS to an authenticated worker only). */
export default defineEventHandler(async (event): Promise<WorkerMonitor[]> => {
  const worker = await requireWorker(event)
  await prisma.worker.update({ where: { id: worker.id }, data: { lastPollAt: new Date() } })
  const locations = await prisma.monitorLocation.findMany({ where: { workerId: worker.id, monitor: { is: { enabled: true } } }, include: { monitor: true } })
  // A monitor whose secret can't be decrypted is left out (it shows No data) instead of failing the whole list.
  return locations.flatMap(({ monitor: m, target }) => {
    const config = safeUnsealConfig(m.type, m.config)
    if (config === null) {
      console.error(`[vigil] "${m.name}": stored secret can't be decrypted (encryption key changed?); not sent to worker "${worker.name}"`)
      return []
    }
    const type = m.type as MonitorType
    return [{ id: m.id, type, intervalSec: m.intervalSec, timeoutMs: m.timeoutMs, config: locationConfig(type, config as Record<string, unknown>, target as Record<string, unknown> | null) }]
  })
})
