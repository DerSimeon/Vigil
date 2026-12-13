/** Sends a clearly-marked test message, so the channel/integration can be checked. */
export default defineEventHandler(async (event) => {
  const user = await requireEditor(event)
  const n = await prisma.notifier.findUnique({ where: { id: getRouterParam(event, 'id')! } })
  if (!n) throw createError({ statusCode: 404, statusMessage: 'Notifier not found' })
  const url = unseal((n.config as { webhookUrl: string }).webhookUrl)
  const message = `Test from Vigil, sent by ${user.name}. If you can read this, alerts will arrive here.`
  try {
    if (n.type === 'DISCORD') {
      await postDiscord(url, { title: 'Vigil test alert', description: message, color: COLORS.MAINTENANCE, url: `${publicUrl()}/admin`, timestamp: new Date().toISOString() })
    } else {
      // An alerting + ok pair with a one-off uid: shows up in IRM and resolves itself.
      const uid = `vigil-test-${Date.now()}`
      for (const state of ['alerting', 'ok']) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ alert_uid: uid, title: 'Vigil test alert', state, message, link_to_upstream_details: `${publicUrl()}/admin` }),
          signal: AbortSignal.timeout(10_000),
        })
        if (!res.ok) throw new Error(`Grafana IRM answered ${res.status}`)
      }
    }
  } catch (e) {
    throw createError({ statusCode: 502, statusMessage: `Sending failed: ${(e as Error).message}` })
  }
  return { ok: true }
})
