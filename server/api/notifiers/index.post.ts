export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const n = await prisma.notifier.create({ data: await readNotifierInput(event) })
  setResponseStatus(event, 201)
  return { id: n.id }
})
