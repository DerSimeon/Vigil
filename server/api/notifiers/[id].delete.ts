export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const id = getRouterParam(event, 'id')!
  await prisma.notifier.delete({ where: { id } }).catch(() => {
    throw createError({ statusCode: 404, statusMessage: 'Notifier not found' })
  })
  setResponseStatus(event, 204)
  return null
})
