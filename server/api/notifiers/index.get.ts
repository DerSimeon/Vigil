/** Editors only. Webhook URLs are secrets: only the host is returned. */
export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const notifiers = await prisma.notifier.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { monitors: true } } } })
  return notifiers.map(n => ({
    id: n.id, name: n.name, type: n.type, enabled: n.enabled, monitors: n._count.monitors,
    host: (() => {
      try {
        return new URL(unseal((n.config as { webhookUrl: string }).webhookUrl)).host
      } catch {
        return 'unreadable (encryption key changed?)'
      }
    })(),
  }))
})
