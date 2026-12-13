import { maintenanceSchema } from '../../../shared/status-posts'

export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const body = await readValid(event, maintenanceSchema)
  const { announced } = await updateMaintenance(getRouterParam(event, 'id')!, { ...body, startsAt: new Date(body.startsAt), endsAt: new Date(body.endsAt) })
  return { announced }
})
