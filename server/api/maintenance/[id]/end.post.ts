import * as z from 'zod'

// Ends a running window now, or cancels one that has not started.
export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const { announce } = await readValid(event, z.object({ announce: z.boolean() }))
  return endMaintenance(getRouterParam(event, 'id')!, announce)
})
