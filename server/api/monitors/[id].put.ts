export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const id = getRouterParam(event, 'id')!
  const existing = await prisma.monitor.findUnique({ where: { id } })
  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Monitor not found' })
  const { notifierIds, ...data } = await readMonitorInput(event, existing)

  const pausing = existing.enabled && !data.enabled
  const resuming = !existing.enabled && data.enabled
  await prisma.monitor.update({
    where: { id },
    data: {
      ...data,
      config: data.config as object,
      notifiers: { set: notifierIds.map(n => ({ id: n })) },
      // Paused: no status. Resumed or retyped: start fresh (an open outage still resolves on the first success).
      ...(pausing ? { status: 'PAUSED', failStreak: 0 } : resuming ? { status: 'UNKNOWN', failStreak: 0 } : {}),
    },
  })
  if (pausing) await closeOutageOnPause({ id, name: data.name })
  return { id }
})
