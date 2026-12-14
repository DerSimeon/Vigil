export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const id = getRouterParam(event, 'id')!
  const existing = await prisma.monitor.findUnique({ where: { id } })
  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Monitor not found' })
  await updateMonitor(existing, await readMonitorInput(event, existing))
  return { id }
})
