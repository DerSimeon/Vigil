import { createMcpHandler, isLegacyRequest, McpServer, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server'
import * as z from 'zod'

/**
 * MCP server for AIs (Streamable HTTP, stateless, JSON responses). Bearer tokens from /oauth/authorize only.
 * Viewers get the read tools; editors also get the write tools. The role is re-read from the allowlist per request.
 */
export default defineEventHandler(async (event) => {
  const caller = await mcpCaller(event)
  if (!caller) {
    setResponseHeader(event, 'www-authenticate', `Bearer resource_metadata="${publicUrl()}/.well-known/oauth-protected-resource"`)
    throw createError({ statusCode: 401, statusMessage: 'Sign in with an MCP client' })
  }
  const req = toWebRequest(event)
  // JSON answers for both protocol eras: no server-initiated messages, so no SSE needed (same as Chronos).
  if (await isLegacyRequest(req.clone())) {
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    await mcpServer(caller).connect(transport)
    return transport.handleRequest(req)
  }
  return createMcpHandler(() => mcpServer(caller), { legacy: 'reject', responseMode: 'json' }).fetch(req)
})

type Caller = NonNullable<Awaited<ReturnType<typeof mcpCaller>>>

const json = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] })
const readOnly = { readOnlyHint: true, openWorldHint: false }
/** Writes to the public page and maybe Discord: visible to players. */
const publishing = { readOnlyHint: false, destructiveHint: false, openWorldHint: true }

class ToolError extends Error {}

/** Errors become tool results the AI can read and act on. */
function tool<A>(fn: (args: A) => Promise<ReturnType<typeof json>>) {
  return async (args: A) => {
    try {
      return await fn(args)
    } catch (e) {
      // ToolError and 4xx H3 errors (from server/utils/posts.ts) are meant for the caller.
      const status = (e as { statusCode?: number }).statusCode
      const visible = e instanceof ToolError || (status !== undefined && status < 500)
      if (!visible) console.error('[vigil] MCP tool failed:', e)
      return { isError: true, ...json({ error: visible ? (e as Error).message : 'Internal error' }) }
    }
  }
}

const monitorsArg = z.array(z.string()).max(50).default([]).describe('Affected monitors, by name or id (see list_monitors)')
const announceArg = z.boolean().default(false).describe('Also post to the Discord channels of the affected monitors (all Discord notifiers if no monitors are given)')
const dateArg = z.iso.datetime({ offset: true }).describe('ISO 8601 with timezone, e.g. 2026-12-14T02:00:00+01:00')

async function resolveMonitors(refs: string[]) {
  if (!refs.length) return []
  const all = await prisma.monitor.findMany({ select: { id: true, name: true } })
  const found = refs.map(r => all.find(m => m.id === r || m.name.toLowerCase() === r.toLowerCase()))
  const missing = refs.filter((_, i) => !found[i])
  if (missing.length) throw new ToolError(`Unknown monitor(s): ${missing.join(', ')}. Call list_monitors for valid names.`)
  return [...new Map(found.map(m => [m!.id, m!])).values()]
}

const activeMaintenance = (now = new Date()) => ({ startsAt: { lte: now }, endsAt: { gt: now } })

function mcpServer(caller: Caller) {
  const author = `${caller.user.name} via ${caller.client}`
  const server = new McpServer({ name: 'vigil', version: '1.0.0' }, {
    instructions: 'Vigil monitors HTTP, SSL, Postgres, Minecraft, TCP, UDP and ping targets. Read tools show monitors, downtime, incidents and maintenance. '
      + (caller.role === 'EDITOR'
        ? 'Write tools publish to the public status page that players see: write titles and messages for them, plainly, without internal hostnames or secrets. Set announce only when players should be told in Discord.'
        : 'This sign-in is read only.'),
  })

  server.registerTool('list_monitors', {
    title: 'List monitors',
    description: 'All monitors with current status (UP, PENDING, DOWN, PAUSED, UNKNOWN), last check, latency, and whether they are in maintenance now.',
    annotations: readOnly,
  }, tool(async () => {
    const [monitors, maint] = await Promise.all([
      prisma.monitor.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, type: true, status: true, enabled: true, public: true, lastCheckedAt: true, lastLatencyMs: true, lastMessage: true } }),
      prisma.maintenance.findMany({ where: activeMaintenance(), select: { monitors: { select: { id: true } } } }),
    ])
    const inMaint = new Set(maint.flatMap(m => m.monitors.map(x => x.id)))
    return json({ monitors: monitors.map(m => ({ ...m, inMaintenance: inMaint.has(m.id) })) })
  }))

  server.registerTool('get_downtime', {
    title: 'Get downtime',
    description: 'Outages detected by the checks (a monitor DOWN until it came back UP), newest first.',
    inputSchema: {
      monitor: z.string().optional().describe('Only this monitor (name or id)'),
      days: z.number().int().min(1).max(90).default(7).describe('How far back'),
      ongoingOnly: z.boolean().default(false),
    },
    annotations: readOnly,
  }, tool(async ({ monitor, days, ongoingOnly }: { monitor?: string, days: number, ongoingOnly: boolean }) => {
    const ids = monitor ? (await resolveMonitors([monitor])).map(m => m.id) : undefined
    const outages = await prisma.outage.findMany({
      where: {
        ...(ids ? { monitorId: { in: ids } } : {}),
        ...(ongoingOnly ? { resolvedAt: null } : { startedAt: { gte: new Date(Date.now() - days * 86_400_000) } }),
      },
      orderBy: { startedAt: 'desc' },
      take: 200,
      include: { monitor: { select: { name: true } } },
    })
    const now = Date.now()
    return json({
      outages: outages.map(o => ({
        monitor: o.monitor.name,
        startedAt: o.startedAt,
        resolvedAt: o.resolvedAt,
        ongoing: !o.resolvedAt,
        minutes: Math.round(((o.resolvedAt?.getTime() ?? now) - o.startedAt.getTime()) / 60_000),
        cause: o.cause,
      })),
    })
  }))

  server.registerTool('list_incidents', {
    title: 'List incidents',
    description: 'Status page incidents: all open ones plus those resolved in the last N days, each with its update timeline.',
    inputSchema: { resolvedDays: z.number().int().min(0).max(90).default(7).describe('Include incidents resolved within this many days') },
    annotations: readOnly,
  }, tool(async ({ resolvedDays }: { resolvedDays: number }) => json({
    incidents: await prisma.incident.findMany({
      where: { OR: [{ resolvedAt: null }, { resolvedAt: { gte: new Date(Date.now() - resolvedDays * 86_400_000) } }] },
      orderBy: { createdAt: 'desc' },
      include: { monitors: { select: { name: true } }, updates: { orderBy: { createdAt: 'asc' } } },
    }),
  })))

  server.registerTool('list_maintenance', {
    title: 'List maintenance',
    description: 'Active and upcoming maintenance windows (and past ones within N days).',
    inputSchema: { pastDays: z.number().int().min(0).max(90).default(0) },
    annotations: readOnly,
  }, tool(async ({ pastDays }: { pastDays: number }) => json({
    maintenance: await prisma.maintenance.findMany({
      where: { endsAt: { gt: new Date(Date.now() - pastDays * 86_400_000) } },
      orderBy: { startsAt: 'asc' },
      include: { monitors: { select: { name: true } } },
    }),
  })))

  if (caller.role !== 'EDITOR') return server

  server.registerTool('create_incident', {
    title: 'Create incident',
    description: 'Opens an incident on the public status page with a first update.',
    inputSchema: {
      title: z.string().trim().min(3).max(120).describe('Short, player-facing, e.g. "Survival server is restarting slowly"'),
      message: z.string().trim().min(1).max(2000).describe('First update, player-facing'),
      impact: z.enum(['MINOR', 'MAJOR', 'CRITICAL']).default('MINOR'),
      state: z.enum(['INVESTIGATING', 'IDENTIFIED', 'MONITORING']).default('INVESTIGATING'),
      monitors: monitorsArg,
      announce: announceArg,
    },
    annotations: publishing,
  }, tool(async (a: { title: string, message: string, impact: 'MINOR' | 'MAJOR' | 'CRITICAL', state: 'INVESTIGATING' | 'IDENTIFIED' | 'MONITORING', monitors: string[], announce: boolean }) => {
    const monitors = await resolveMonitors(a.monitors)
    const { incident, announced } = await createIncident({ ...a, monitorIds: monitors.map(m => m.id), author })
    return json({ incident: { id: incident.id, title: incident.title, state: incident.state }, announced })
  }))

  server.registerTool('update_incident', {
    title: 'Update incident',
    description: 'Adds an update to an incident and optionally changes its state or impact. State RESOLVED closes it; any other state reopens it.',
    inputSchema: {
      incidentId: z.string(),
      message: z.string().trim().min(1).max(2000),
      state: z.enum(['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED']).optional().describe('Left out = unchanged'),
      impact: z.enum(['MINOR', 'MAJOR', 'CRITICAL']).optional(),
      announce: announceArg,
    },
    annotations: publishing,
  }, tool(async (a: { incidentId: string, message: string, state?: 'INVESTIGATING' | 'IDENTIFIED' | 'MONITORING' | 'RESOLVED', impact?: 'MINOR' | 'MAJOR' | 'CRITICAL', announce: boolean }) => {
    const { incident, announced } = await updateIncident(a.incidentId, { ...a, author })
    return json({ incident: { id: incident.id, state: incident.state, resolvedAt: incident.resolvedAt }, announced })
  }))

  server.registerTool('schedule_maintenance', {
    title: 'Schedule maintenance',
    description: 'Schedules a maintenance window. While it runs, the affected monitors send no alerts, their checks do not count against uptime, and the status page shows them as in maintenance.',
    inputSchema: {
      title: z.string().trim().min(3).max(120).describe('Player-facing, e.g. "Survival server update to 1.22"'),
      description: z.string().trim().max(2000).optional(),
      startsAt: dateArg,
      endsAt: dateArg,
      monitors: monitorsArg.refine(m => m.length > 0, 'Name at least one affected monitor'),
      announce: announceArg,
    },
    annotations: publishing,
  }, tool(async (a: { title: string, description?: string, startsAt: string, endsAt: string, monitors: string[], announce: boolean }) => {
    const monitors = await resolveMonitors(a.monitors)
    const { maintenance: m, announced } = await scheduleMaintenance({ ...a, startsAt: new Date(a.startsAt), endsAt: new Date(a.endsAt), monitorIds: monitors.map(x => x.id), author })
    return json({ maintenance: { id: m.id, title: m.title, startsAt: m.startsAt, endsAt: m.endsAt }, announced })
  }))

  server.registerTool('update_maintenance', {
    title: 'Update maintenance',
    description: 'Changes a running or upcoming maintenance window: reschedule, extend, rename, or change the affected monitors. Fields left out keep their current value. Ended windows cannot be changed.',
    inputSchema: {
      maintenanceId: z.string(),
      title: z.string().trim().min(3).max(120).optional(),
      description: z.string().trim().max(2000).optional().describe('Empty string removes it'),
      startsAt: dateArg.optional(),
      endsAt: dateArg.optional(),
      monitors: z.array(z.string()).min(1).max(50).optional().describe('Replaces the affected monitors, by name or id'),
      announce: announceArg.describe('Post the new times to the Discord channels of the affected monitors'),
    },
    annotations: publishing,
  }, tool(async (a: { maintenanceId: string, title?: string, description?: string, startsAt?: string, endsAt?: string, monitors?: string[], announce: boolean }) => {
    const current = await prisma.maintenance.findUnique({ where: { id: a.maintenanceId }, include: { monitors: { select: { id: true } } } })
    if (!current) throw new ToolError('Unknown maintenance. Call list_maintenance for ids.')
    const { maintenance: m, announced } = await updateMaintenance(current.id, {
      title: a.title ?? current.title,
      description: a.description ?? current.description ?? undefined,
      startsAt: a.startsAt ? new Date(a.startsAt) : current.startsAt,
      endsAt: a.endsAt ? new Date(a.endsAt) : current.endsAt,
      monitorIds: a.monitors ? (await resolveMonitors(a.monitors)).map(x => x.id) : current.monitors.map(x => x.id),
      announce: a.announce,
    })
    return json({ maintenance: { id: m.id, title: m.title, description: m.description, startsAt: m.startsAt, endsAt: m.endsAt }, announced })
  }))

  server.registerTool('end_maintenance', {
    title: 'End or cancel maintenance',
    description: 'Ends a running maintenance window now, or cancels (deletes) one that has not started.',
    inputSchema: { maintenanceId: z.string(), announce: announceArg },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  }, tool(async (a: { maintenanceId: string, announce: boolean }) => {
    return json(await endMaintenance(a.maintenanceId, a.announce))
  }))

  return server
}
