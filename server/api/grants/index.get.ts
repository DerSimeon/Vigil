// Active MCP sign-ins. Everyone sees their own; editors see everyone's.
export default defineEventHandler(async (event) => {
  const { user } = await requireUserSession(event)
  const grants = await prisma.oAuthGrant.findMany({
    where: { revokedAt: null, grantExpiresAt: { gt: new Date() }, ...(user.role === 'EDITOR' ? {} : { userId: user.id }) },
    orderBy: [{ lastUsedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    select: { id: true, clientName: true, clientHost: true, createdAt: true, lastUsedAt: true, grantExpiresAt: true, userId: true, user: { select: { name: true } } },
  })
  return grants.map(({ userId, user: u, ...g }) => ({ ...g, userName: u.name, mine: userId === user.id }))
})
