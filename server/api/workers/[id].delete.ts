/** Deleting revokes the token and resolves an open offline alert; its monitors fall back to being checked by Vigil (FK sets workerId null). */
export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const id = getRouterParam(event, 'id')!
  const worker = await prisma.worker.findUnique({ where: { id } })
  if (!worker) throw createError({ statusCode: 404, statusMessage: 'Worker not found' })
  // Close an open "stopped reporting" alert first: after delete there is no worker left to resolve it.
  if (worker.offlineAlerted) await sendWorkerAlert(worker, 'online')
  await prisma.worker.delete({ where: { id } })
  setResponseStatus(event, 204)
  return null
})
