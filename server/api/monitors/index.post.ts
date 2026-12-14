export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const m = await createMonitor(await readMonitorInput(event))
  setResponseStatus(event, 201)
  return { id: m.id }
})
