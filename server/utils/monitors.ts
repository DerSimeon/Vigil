import type { ZodError } from 'zod'
import { seal, unseal } from './crypto'
import { configSchemas, monitorSchema, type MonitorType } from '../../shared/monitor-config'
import { cleanTarget } from '../../shared/locations'
import { cleanTranslations } from '../../shared/i18n'
import { Prisma, type MonitorStatus } from '../generated/prisma/client'
import { isStale } from '../checks/state'

/** 422 with every issue as { path, message }; the form puts each one under its field. */
export function validationError(err: ZodError, prefix: string[] = []) {
  const issues = err.issues.map(i => ({ path: [...prefix, ...i.path.map(String)].join('.'), message: i.message }))
  return createError({ statusCode: 422, statusMessage: issues[0] ? `${issues[0].path}: ${issues[0].message}` : 'Invalid input', data: { issues } })
}

/**
 * Validates a monitor config for its type. Postgres: an empty connection string keeps the stored (sealed) one;
 * a new one is sealed. The result is what gets stored.
 */
export function checkedConfig(type: MonitorType, raw: unknown, existing?: { type: string, config: unknown }) {
  const input = { ...(raw as Record<string, unknown> ?? {}) }
  let keptSecret: string | undefined
  if (type === 'POSTGRES' && !input.connectionString && existing?.type === 'POSTGRES') {
    keptSecret = (existing.config as { connectionString: string }).connectionString
    input.connectionString = 'kept'
  }
  const r = configSchemas[type].safeParse(input)
  if (!r.success) throw validationError(r.error, ['config'])
  const config = r.data as Record<string, unknown>
  if (type === 'POSTGRES') config.connectionString = keptSecret ?? seal(String(config.connectionString))
  return config
}

export async function readMonitorInput(event: Parameters<typeof readBody>[0], existing?: { type: string, config: unknown }) {
  return checkMonitorInput(await readBody(event).catch(() => null), existing)
}

/** Validates a whole monitor (form body or MCP input): fields, config for its type, locations, notifiers. */
export async function checkMonitorInput(raw: unknown, existing?: { type: string, config: unknown }) {
  const body = raw as Record<string, unknown> | null
  const r = monitorSchema.safeParse(body)
  if (!r.success) throw validationError(r.error)
  const config = checkedConfig(r.data.type, body?.config, existing)
  const locations = await checkedLocations(r.data.type, r.data.locations)
  const ids = r.data.notifierIds.length ? (await prisma.notifier.findMany({ where: { id: { in: r.data.notifierIds } }, select: { id: true } })).map(n => n.id) : []
  const translations = cleanTranslations(r.data.translations, (await languages()).map(l => l.code))
  return { ...r.data, config, notifierIds: ids, locations, translations }
}

/** Config ready for runCheck: secrets unsealed. Only for checks (local or sent to an authenticated worker). */
export function unsealConfig(type: string, config: unknown) {
  if (type !== 'POSTGRES') return config
  const c = config as { connectionString: string }
  return { ...c, connectionString: unseal(c.connectionString) }
}

/**
 * Locations as stored: workers must exist; each override may only hold the address fields of the type.
 * After a type change, old-type fields are rejected (the form clears them); new ones are kept.
 */
async function checkedLocations(type: MonitorType, input: { workerId: string | null, target: Record<string, unknown> | null }[]) {
  const issue = (path: string, message: string) => createError({ statusCode: 422, statusMessage: `${path}: ${message}`, data: { issues: [{ path, message }] } })
  const workerIds = input.map(l => l.workerId).filter((id): id is string => !!id)
  const known = new Set((await prisma.worker.findMany({ where: { id: { in: workerIds } }, select: { id: true } })).map(w => w.id))
  return input.map((l, i) => {
    if (l.workerId && !known.has(l.workerId)) throw issue('locations', 'Unknown worker')
    const t = cleanTarget(type, l.target)
    if ('error' in t) throw issue(`locations.${i}.target`, t.error)
    return { workerId: l.workerId, target: t.target }
  })
}

/** Replaces a monitor's locations with `wanted`: keeps matching ones (and their state), adds and removes the rest. */
export async function syncLocations(monitorId: string, wanted: { workerId: string | null, target: Record<string, unknown> | null }[]) {
  const current = await prisma.monitorLocation.findMany({ where: { monitorId } })
  const key = (w: string | null) => w ?? ''
  const want = new Map(wanted.map(l => [key(l.workerId), l]))
  await prisma.$transaction([
    prisma.monitorLocation.deleteMany({ where: { id: { in: current.filter(c => !want.has(key(c.workerId))).map(c => c.id) } } }),
    ...current.filter(c => want.has(key(c.workerId))).map(c => prisma.monitorLocation.update({
      where: { id: c.id }, data: { target: (want.get(key(c.workerId))!.target as object | null) ?? Prisma.DbNull },
    })),
    prisma.monitorLocation.createMany({
      data: wanted.filter(l => !current.some(c => key(c.workerId) === key(l.workerId)))
        .map(l => ({ monitorId, workerId: l.workerId, target: (l.target as object | null) ?? Prisma.DbNull })),
    }),
  ])
}

export const locationsInclude = { orderBy: { workerId: { sort: 'asc', nulls: 'first' } }, include: { worker: { select: { name: true } } } } as const

/** Locations for the admin: name, override, own status (stale → UNKNOWN), last result. Never secrets. */
export function locationsView(
  locations: { id: string, workerId: string | null, target: unknown, status: string, lastCheckedAt: Date | null, lastLatencyMs: number | null, lastMessage: string | null, worker: { name: string } | null }[],
  intervalSec: number, now: number,
) {
  return locations.map(l => ({
    id: l.id, workerId: l.workerId, name: l.worker?.name ?? 'Vigil', target: (l.target ?? null) as Record<string, unknown> | null,
    status: (isStale(l.lastCheckedAt, intervalSec, now) ? 'UNKNOWN' : l.status) as MonitorStatus,
    lastCheckedAt: l.lastCheckedAt, lastLatencyMs: l.lastLatencyMs, lastMessage: l.lastMessage,
  }))
}

/** unsealConfig, or null when a stored secret can't be decrypted (e.g. after an encryption key change). */
export function safeUnsealConfig(type: string, config: unknown) {
  try {
    return unsealConfig(type, config)
  } catch {
    return null
  }
}

/** Config as the browser may see it: secrets blanked. */
export function redactConfig(type: string, config: unknown) {
  return type === 'POSTGRES' ? { ...(config as object), connectionString: '' } : config
}

type MonitorInput = Awaited<ReturnType<typeof checkMonitorInput>>

export async function createMonitor({ notifierIds, locations, translations, ...data }: MonitorInput) {
  return prisma.monitor.create({
    data: {
      ...data, config: data.config as object, translations: translations ?? Prisma.DbNull,
      status: data.enabled ? 'UNKNOWN' : 'PAUSED', notifiers: { connect: notifierIds.map(id => ({ id })) },
      locations: { create: locations.map(l => ({ workerId: l.workerId, target: (l.target as object | null) ?? Prisma.DbNull })) },
    },
  })
}

export async function updateMonitor(existing: { id: string, type: string, enabled: boolean, slowMs: number | null }, { notifierIds, locations, translations, ...data }: MonitorInput) {
  const { id } = existing
  const pausing = existing.enabled && !data.enabled
  const resuming = !existing.enabled && data.enabled
  // A new slow limit (or a pause) starts the slow count over; an open slow period ends quietly.
  const slowReset = pausing || existing.slowMs !== data.slowMs
  if (slowReset) await prisma.slowPeriod.updateMany({ where: { monitorId: id, resolvedAt: null }, data: { resolvedAt: new Date() } })
  await prisma.monitor.update({
    where: { id },
    data: {
      ...data,
      config: data.config as object,
      translations: translations ?? Prisma.DbNull,
      ...(slowReset ? { slow: false, slowStreak: 0 } : {}),
      notifiers: { set: notifierIds.map(n => ({ id: n })) },
      // Paused: no status. Resumed or retyped: start fresh (an open outage still resolves on the first success).
      ...(pausing ? { status: 'PAUSED', failStreak: 0 } : resuming ? { status: 'UNKNOWN', failStreak: 0 } : {}),
    },
  })
  await syncLocations(id, locations)
  // Paused, resumed or retyped: every location starts fresh too (its streak belongs to the old state).
  if (pausing || resuming || existing.type !== data.type) await prisma.monitorLocation.updateMany({ where: { monitorId: id }, data: { status: 'UNKNOWN', failStreak: 0 } })
  if (pausing) await closeOutageOnPause({ id, name: data.name })
}

export async function deleteMonitor(m: { id: string, name: string }) {
  // Resolve an open page first, so IRM isn't left firing for a monitor that no longer exists.
  await closeOutageOnPause(m)
  await prisma.monitor.delete({ where: { id: m.id } })
}

/** Pausing closes an open outage, and resolves its page if one went out. */
export async function closeOutageOnPause(monitor: { id: string, name: string }) {
  const open = await prisma.outage.findFirst({ where: { monitorId: monitor.id, resolvedAt: null } })
  if (!open) return
  const outage = await prisma.outage.update({ where: { id: open.id }, data: { resolvedAt: new Date() } })
  if (outage.alerted) await sendAlerts({ kind: 'paused', monitor, outage })
}
