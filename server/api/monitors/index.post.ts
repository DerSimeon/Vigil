export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const { notifierIds, ...data } = await readMonitorInput(event)
  const m = await prisma.monitor.create({
    data: { ...data, config: data.config as object, status: data.enabled ? 'UNKNOWN' : 'PAUSED', notifiers: { connect: notifierIds.map(id => ({ id })) } },
  })
  setResponseStatus(event, 201)
  return { id: m.id }
})
