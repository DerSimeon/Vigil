// Running and upcoming windows, plus those that ended in the last 30 days.
export default defineEventHandler(async (event) => {
  await requireUserSession(event)
  return prisma.maintenance.findMany({
    where: { endsAt: { gt: new Date(Date.now() - 30 * 86_400_000) } },
    orderBy: { startsAt: 'desc' },
    include: { monitors: { select: { id: true, name: true } } },
  })
})
