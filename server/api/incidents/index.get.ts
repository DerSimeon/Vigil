// Open incidents plus those resolved in the last 30 days, newest first.
export default defineEventHandler(async (event) => {
  await requireUserSession(event)
  return prisma.incident.findMany({
    where: { OR: [{ resolvedAt: null }, { resolvedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }] },
    orderBy: { createdAt: 'desc' },
    include: { monitors: { select: { id: true, name: true } }, updates: { orderBy: { createdAt: 'desc' } } },
  })
})
