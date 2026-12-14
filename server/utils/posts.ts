import type { Impact, IncidentState } from '../../shared/status-posts'

/**
 * Incidents and maintenance: one implementation for the admin API and the MCP tools.
 * Errors meant for the caller are 4xx H3 errors; MCP turns them into tool errors.
 */
const fmt = (d: Date) => `<t:${Math.floor(d.getTime() / 1000)}:f>` // Discord renders this in each reader's timezone
const fail = (statusCode: number, statusMessage: string) => createError({ statusCode, statusMessage })

export async function createIncident(a: { title: string, message: string, impact: Impact, state: IncidentState, monitorIds: string[], announce: boolean, author: string }) {
  const monitors = await prisma.monitor.findMany({ where: { id: { in: a.monitorIds } }, select: { id: true, name: true } })
  if (monitors.length !== new Set(a.monitorIds).size) throw fail(422, 'Unknown monitor')
  const incident = await prisma.incident.create({
    data: {
      title: a.title, impact: a.impact, state: a.state, author: a.author,
      monitors: { connect: monitors.map(m => ({ id: m.id })) },
      updates: { create: { state: a.state, message: a.message, author: a.author } },
    },
  })
  const announced = a.announce
    ? await announce(monitors.map(m => m.id), {
        title: a.title, description: a.message, color: COLORS[a.impact], url: publicUrl(), timestamp: incident.createdAt.toISOString(),
        fields: [{ name: 'Status', value: a.state.toLowerCase(), inline: true }, ...(monitors.length ? [{ name: 'Affected', value: monitors.map(m => m.name).join(', '), inline: true }] : [])],
      })
    : null
  await notifySubscribers({ kind: 'incident', title: a.title, message: a.message, state: a.state, impact: a.impact, resolved: false, isNew: true })
  return { incident, announced }
}

/** Adds an update. State RESOLVED closes the incident; any other state reopens it. */
export async function updateIncident(id: string, a: { message: string, state?: IncidentState, impact?: Impact, announce: boolean, author: string }) {
  const current = await prisma.incident.findUnique({ where: { id }, include: { monitors: { select: { id: true } } } })
  if (!current) throw fail(404, 'Unknown incident')
  const state = a.state ?? current.state
  const incident = await prisma.incident.update({
    where: { id },
    data: {
      state, impact: a.impact,
      resolvedAt: state === 'RESOLVED' ? (current.resolvedAt ?? new Date()) : null,
      updates: { create: { state, message: a.message, author: a.author } },
    },
  })
  const announced = a.announce
    ? await announce(current.monitors.map(m => m.id), {
        title: `${state === 'RESOLVED' ? 'Resolved' : 'Update'}: ${incident.title}`, description: a.message, url: publicUrl(), timestamp: new Date().toISOString(),
        color: state === 'RESOLVED' ? COLORS.RESOLVED : COLORS[incident.impact],
        fields: [{ name: 'Status', value: state.toLowerCase(), inline: true }],
      })
    : null
  await notifySubscribers({ kind: 'incident', title: incident.title, message: a.message, state, impact: incident.impact, resolved: state === 'RESOLVED', isNew: false })
  return { incident, announced }
}

type WindowInput = { title: string, description?: string, startsAt: Date, endsAt: Date, monitorIds: string[], announce: boolean }

/** Checks shared by schedule and edit. Returns the affected monitors. */
async function checkWindow(a: WindowInput) {
  if (a.endsAt <= a.startsAt) throw fail(422, 'endsAt must be after startsAt')
  if (a.endsAt <= new Date()) throw fail(422, 'endsAt is in the past')
  const monitors = await prisma.monitor.findMany({ where: { id: { in: a.monitorIds } }, select: { id: true, name: true, public: true, translations: true } })
  if (!monitors.length || monitors.length !== new Set(a.monitorIds).size) throw fail(422, 'Pick at least one existing monitor')
  return monitors
}

const windowEmbed = (prefix: string, a: WindowInput, monitors: { name: string }[]) => ({
  title: `${prefix}: ${a.title}`, description: a.description || undefined, color: COLORS.MAINTENANCE, url: publicUrl(),
  fields: [{ name: 'From', value: fmt(a.startsAt), inline: true }, { name: 'Until', value: fmt(a.endsAt), inline: true }, { name: 'Affected', value: monitors.map(m => m.name).join(', ') }],
})

export async function scheduleMaintenance(a: WindowInput & { author: string }) {
  const monitors = await checkWindow(a)
  const maintenance = await prisma.maintenance.create({
    data: { title: a.title, description: a.description || null, startsAt: a.startsAt, endsAt: a.endsAt, author: a.author, monitors: { connect: monitors.map(m => ({ id: m.id })) } },
  })
  const announced = a.announce ? await announce(monitors.map(m => m.id), windowEmbed('Scheduled maintenance', a, monitors)) : null
  await notifySubscribers({ kind: 'maintenance', what: 'scheduled', ...a, monitors: monitors.filter(m => m.public) })
  return { maintenance, announced }
}

/** Changes a running or upcoming window. Ended ones are history and stay as they were. */
export async function updateMaintenance(id: string, a: WindowInput) {
  const current = await prisma.maintenance.findUnique({ where: { id }, select: { endsAt: true } })
  if (!current) throw fail(404, 'Unknown maintenance')
  if (current.endsAt <= new Date()) throw fail(409, 'This maintenance has already ended')
  const monitors = await checkWindow(a)
  const maintenance = await prisma.maintenance.update({
    where: { id },
    data: { title: a.title, description: a.description || null, startsAt: a.startsAt, endsAt: a.endsAt, monitors: { set: monitors.map(m => ({ id: m.id })) } },
  })
  const announced = a.announce ? await announce(monitors.map(m => m.id), windowEmbed('Maintenance changed', a, monitors)) : null
  await notifySubscribers({ kind: 'maintenance', what: 'changed', ...a, monitors: monitors.filter(m => m.public) })
  return { maintenance, announced }
}

/** Ends a running window now, or cancels (deletes) one that has not started. */
export async function endMaintenance(id: string, announceIt: boolean) {
  const m = await prisma.maintenance.findUnique({ where: { id }, include: { monitors: { select: { id: true } } } })
  if (!m) throw fail(404, 'Unknown maintenance')
  const now = new Date()
  if (m.endsAt <= now) throw fail(409, 'This maintenance has already ended')
  const started = m.startsAt <= now
  if (started) await prisma.maintenance.update({ where: { id }, data: { endsAt: now } })
  else await prisma.maintenance.delete({ where: { id } })
  const announced = announceIt
    ? await announce(m.monitors.map(x => x.id), { title: `${started ? 'Maintenance finished' : 'Maintenance cancelled'}: ${m.title}`, color: COLORS.RESOLVED, url: publicUrl(), timestamp: now.toISOString() })
    : null
  await notifySubscribers({ kind: 'maintenance', what: started ? 'ended' : 'cancelled', title: m.title, startsAt: m.startsAt, endsAt: now, monitors: [] })
  return { result: started ? 'ended' as const : 'cancelled' as const, announced }
}
