/** Deleting revokes the token and resolves an open offline alert; its locations go; monitors it was the only location of get a Vigil location. */
export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const id = getRouterParam(event, 'id')!
  const worker = await prisma.worker.findUnique({ where: { id } })
  if (!worker) throw createError({ statusCode: 404, statusMessage: 'Worker not found' })
  // Close an open "stopped reporting" alert first: after delete there is no worker left to resolve it.
  if (worker.offlineAlerted) await sendWorkerAlert(worker, 'online')
  // Monitors checked only by this worker fall back to Vigil, so they keep being checked.
  const solo = await prisma.monitor.findMany({ where: { locations: { some: { workerId: id }, every: { workerId: id } } }, select: { id: true } })
  await prisma.$transaction([
    prisma.monitorLocation.createMany({ data: solo.map(m => ({ monitorId: m.id, workerId: null })) }),
    prisma.worker.delete({ where: { id } }), // cascades to its locations
  ])
  setResponseStatus(event, 204)
  return null
})
