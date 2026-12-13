export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const id = getRouterParam(event, 'id')!
  const m = await prisma.monitor.findUnique({ where: { id } })
  if (!m) throw createError({ statusCode: 404, statusMessage: 'Monitor not found' })
  // Resolve an open page first, so IRM isn't left firing for a monitor that no longer exists.
  await closeOutageOnPause(m)
  await prisma.monitor.delete({ where: { id } })
  setResponseStatus(event, 204)
  return null
})
