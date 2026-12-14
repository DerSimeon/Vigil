export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const id = getRouterParam(event, 'id')!
  const r = workerNameSchema.safeParse(await readBody(event).catch(() => null))
  if (!r.success) throw validationError(r.error)
  await prisma.worker.update({ where: { id }, data: { name: r.data.name } }).catch(() => {
    throw createError({ statusCode: 404, statusMessage: 'Worker not found' })
  })
  return { id }
})
