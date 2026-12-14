import { workerOffline } from '../../checks/state'

/** Workers list. Any signed-in user. Never includes token hashes. */
export default defineEventHandler(async (event) => {
  await requireUserSession(event)
  const now = Date.now()
  const workers = await prisma.worker.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { locations: true } } } })
  const limits = await workerLimits(workers.map(w => w.id))
  return workers.map(w => ({
    id: w.id, name: w.name, lastSeenAt: w.lastSeenAt, lastPollAt: w.lastPollAt, createdAt: w.createdAt,
    online: w.lastSeenAt != null && !workerOffline(w.lastSeenAt, now, limits.get(w.id)?.intervalSec, limits.get(w.id)?.timeoutMs),
    monitorCount: w._count.locations,
  }))
})
