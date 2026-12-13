import { incidentUpdateSchema } from '../../../../shared/status-posts'

export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const body = await readValid(event, incidentUpdateSchema)
  const { announced } = await updateIncident(getRouterParam(event, 'id')!, { ...body, author: await authorOf(event) })
  return { announced }
})
