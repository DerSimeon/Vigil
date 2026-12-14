/** Deleting revokes the token; its monitors fall back to being checked by Vigil (FK sets workerId null). */
export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const id = getRouterParam(event, 'id')!
  await prisma.worker.delete({ where: { id } }).catch(() => {
    throw createError({ statusCode: 404, statusMessage: 'Worker not found' })
  })
  setResponseStatus(event, 204)
  return null
})
