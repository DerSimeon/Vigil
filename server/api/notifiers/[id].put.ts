export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const id = getRouterParam(event, 'id')!
  const existing = await prisma.notifier.findUnique({ where: { id } })
  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Notifier not found' })
  await prisma.notifier.update({ where: { id }, data: await readNotifierInput(event, existing) })
  return { id }
})
