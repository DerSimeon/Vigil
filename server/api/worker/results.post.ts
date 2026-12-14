import { workerResultsSchema } from '../../../shared/worker-api'

/**
 * Worker: check results. Each goes through the same recording as Vigil's own checks.
 * Timestamp = receipt time (worker clocks may drift). Only results count as the worker being alive.
 */
export default defineEventHandler(async (event) => {
  const worker = await requireWorker(event)
  const r = workerResultsSchema.safeParse(await readBody(event).catch(() => null))
  if (!r.success) throw validationError(r.error)

  const now = new Date()
  const ids = [...new Set(r.data.results.map(x => x.monitorId))]
  const [monitors, inMaintenance] = await Promise.all([
    prisma.monitor.findMany({ where: { id: { in: ids }, workerId: worker.id, enabled: true } }),
    activeMaintenanceIds(now),
  ])
  const byId = new Map(monitors.map(m => [m.id, m]))
  const results = assignedResults(r.data.results, new Set(byId.keys()))
  for (const x of results) {
    const m = byId.get(x.monitorId)!
    await recordResult(m, x, now, inMaintenance.has(m.id))
  }

  await prisma.worker.update({ where: { id: worker.id }, data: { lastSeenAt: now } })
  if (worker.offlineAlerted) {
    const { count } = await prisma.worker.updateMany({ where: { id: worker.id, offlineAlerted: true }, data: { offlineAlerted: false } })
    if (count) await sendWorkerAlert(worker, 'online')
  }
  return { recorded: results.length }
})
