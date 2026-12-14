/** Creates a worker. The token is returned only here, once. */
export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const r = workerNameSchema.safeParse(await readBody(event).catch(() => null))
  if (!r.success) throw validationError(r.error)
  const token = newWorkerToken()
  const w = await prisma.worker.create({ data: { name: r.data.name, tokenHash: hashToken(token) } })
  setResponseStatus(event, 201)
  return { id: w.id, token }
})
