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
  const [locations, inMaintenance] = await Promise.all([
    prisma.monitorLocation.findMany({ where: { workerId: worker.id, monitorId: { in: ids }, monitor: { is: { enabled: true } } }, include: { monitor: true } }),
    activeMaintenanceIds(now),
  ])
  const byMonitor = new Map(locations.map(l => [l.monitorId, l]))
  const results = assignedResults(r.data.results, new Set(byMonitor.keys()))
  for (const x of results) {
    const loc = byMonitor.get(x.monitorId)!
    await recordResult(loc, x, now, inMaintenance.has(loc.monitorId))
  }

  await prisma.worker.update({ where: { id: worker.id }, data: { lastSeenAt: now } })
  if (worker.offlineAlerted) {
    const { count } = await prisma.worker.updateMany({ where: { id: worker.id, offlineAlerted: true }, data: { offlineAlerted: false } })
    if (count) await sendWorkerAlert(worker, 'online')
  }
  return { recorded: results.length }
})
