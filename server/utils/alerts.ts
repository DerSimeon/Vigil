interface AlertInput {
  kind: 'down' | 'up' | 'paused' | 'slow' | 'fast'
  monitor: { id: string, name: string }
  outage: { id: string, startedAt: Date, resolvedAt?: Date | null, cause: string | null }
  message?: string
}

function duration(from: Date, to: Date) {
  const min = Math.max(1, Math.round((to.getTime() - from.getTime()) / 60_000))
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}

/**
 * Sends a monitor's down/up alert to its enabled notifiers. Failures are logged, never thrown: checks go on.
 * Grafana IRM gets the "formatted webhook" shape; alert_uid per outage, so IRM groups and auto-resolves it.
 */
export async function sendAlerts(a: AlertInput) {
  const notifiers = await prisma.notifier.findMany({ where: { enabled: true, monitors: { some: { id: a.monitor.id } } } })
  // "Alerting" kinds open an IRM alert group; the others resolve it.
  const down = a.kind === 'down' || a.kind === 'slow'
  const lasted = duration(a.outage.startedAt, a.outage.resolvedAt ?? new Date())
  const { title, detail } = {
    down: { title: `${a.monitor.name} is down`, detail: a.outage.cause ?? 'Check failed' },
    up: { title: `${a.monitor.name} is back up`, detail: `Down for ${lasted}` },
    paused: { title: `${a.monitor.name}: monitoring paused`, detail: `Paused while down (${lasted}); this alert is closed.` },
    slow: { title: `${a.monitor.name} is slow`, detail: a.outage.cause ?? 'Response time over the limit' },
    fast: { title: `${a.monitor.name} is fast again`, detail: `Slow for ${lasted}. ${a.outage.cause ?? ''}`.trim() },
  }[a.kind]

  const results = await Promise.allSettled(notifiers.map(async (n) => {
    const url = unseal((n.config as { webhookUrl: string }).webhookUrl)
    if (n.type === 'DISCORD') {
      return postDiscord(url, {
        title, description: detail, color: a.kind === 'down' ? COLORS.CRITICAL : a.kind === 'slow' ? COLORS.MINOR : a.kind === 'paused' ? 0x6b7280 : COLORS.RESOLVED, url: `${publicUrl()}/admin`,
        timestamp: new Date().toISOString(), fields: a.message && !down ? [{ name: 'Now', value: a.message }] : undefined,
      })
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        alert_uid: `vigil-${a.outage.id}`,
        title,
        state: down ? 'alerting' : 'ok',
        message: detail,
        link_to_upstream_details: `${publicUrl()}/admin`,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`Grafana IRM answered ${res.status}`)
  }))
  results.forEach((r, i) => r.status === 'rejected' && console.error(`[vigil] alert via "${notifiers[i]!.name}" failed:`, (r.reason as Error).message))
}

/**
 * "Worker stopped reporting" / "reporting again", to the enabled notifiers of the worker's monitors.
 * One IRM alert group per worker (vigil-worker-<id>), so the online message resolves it.
 */
export async function sendWorkerAlert(worker: { id: string, name: string }, kind: 'offline' | 'online') {
  const notifiers = await prisma.notifier.findMany({ where: { enabled: true, monitors: { some: { locations: { some: { workerId: worker.id } } } } } })
  const offline = kind === 'offline'
  const title = offline ? `Worker ${worker.name} stopped reporting` : `Worker ${worker.name} is reporting again`
  const detail = offline
    ? 'No results for 90 seconds. Its monitors show "No data" until it reports again.'
    : 'Results are arriving again.'
  const results = await Promise.allSettled(notifiers.map(async (n) => {
    const url = unseal((n.config as { webhookUrl: string }).webhookUrl)
    if (n.type === 'DISCORD') {
      return postDiscord(url, { title, description: detail, color: offline ? COLORS.CRITICAL : COLORS.RESOLVED, url: `${publicUrl()}/admin/workers`, timestamp: new Date().toISOString() })
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ alert_uid: `vigil-worker-${worker.id}`, title, state: offline ? 'alerting' : 'ok', message: detail, link_to_upstream_details: `${publicUrl()}/admin/workers` }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`Grafana IRM answered ${res.status}`)
  }))
  results.forEach((r, i) => r.status === 'rejected' && console.error(`[vigil] worker alert via "${notifiers[i]!.name}" failed:`, (r.reason as Error).message))
}
