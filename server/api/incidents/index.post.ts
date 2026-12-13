import { incidentSchema } from '../../../shared/status-posts'

export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const body = await readValid(event, incidentSchema)
  const { incident, announced } = await createIncident({ ...body, author: await authorOf(event) })
  setResponseStatus(event, 201)
  return { id: incident.id, announced }
})
