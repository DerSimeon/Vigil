// For mistakes: removes the incident from the status page entirely. Resolving is the normal way to close one.
export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const { count } = await prisma.incident.deleteMany({ where: { id: getRouterParam(event, 'id') } })
  if (!count) throw createError({ statusCode: 404, statusMessage: 'Unknown incident' })
  setResponseStatus(event, 204)
  return null
})
