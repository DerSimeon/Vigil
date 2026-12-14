import { Prisma } from '../../generated/prisma/client'

export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const { notifierIds, locations, ...data } = await readMonitorInput(event)
  const m = await prisma.monitor.create({
    data: {
      ...data, config: data.config as object, status: data.enabled ? 'UNKNOWN' : 'PAUSED', notifiers: { connect: notifierIds.map(id => ({ id })) },
      locations: { create: locations.map(l => ({ workerId: l.workerId, target: (l.target as object | null) ?? Prisma.DbNull })) },
    },
  })
  setResponseStatus(event, 201)
  return { id: m.id }
})
