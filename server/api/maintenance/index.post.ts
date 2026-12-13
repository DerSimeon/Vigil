import { maintenanceSchema } from '../../../shared/status-posts'

export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const body = await readValid(event, maintenanceSchema)
  const { maintenance, announced } = await scheduleMaintenance({
    ...body, startsAt: new Date(body.startsAt), endsAt: new Date(body.endsAt), author: await authorOf(event),
  })
  setResponseStatus(event, 201)
  return { id: maintenance.id, announced }
})
