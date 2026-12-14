export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const id = getRouterParam(event, 'id')!
  const m = await prisma.monitor.findUnique({ where: { id } })
  if (!m) throw createError({ statusCode: 404, statusMessage: 'Monitor not found' })
  await deleteMonitor(m)
  setResponseStatus(event, 204)
  return null
})
