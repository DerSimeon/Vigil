// Revokes an MCP sign-in: its access and refresh tokens stop working on the next request.
export default defineEventHandler(async (event) => {
  const { user } = await requireUserSession(event)
  const { count } = await prisma.oAuthGrant.updateMany({
    where: { id: getRouterParam(event, 'id'), revokedAt: null, ...(user.role === 'EDITOR' ? {} : { userId: user.id }) },
    data: { revokedAt: new Date() },
  })
  if (!count) throw createError({ statusCode: 404, statusMessage: 'Unknown or already revoked' })
  setResponseStatus(event, 204)
  return null
})
