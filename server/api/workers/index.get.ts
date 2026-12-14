import { workerOffline } from '../../checks/state'

/** Workers list. Any signed-in user. Never includes token hashes. */
export default defineEventHandler(async (event) => {
  await requireUserSession(event)
  const now = Date.now()
  const workers = await prisma.worker.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { monitors: true } } } })
  return workers.map(w => ({
    id: w.id, name: w.name, lastSeenAt: w.lastSeenAt, lastPollAt: w.lastPollAt, createdAt: w.createdAt,
    online: w.lastSeenAt != null && !workerOffline(w.lastSeenAt, now),
    monitorCount: w._count.monitors,
  }))
})
