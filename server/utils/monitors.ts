import type { ZodError } from 'zod'
import { seal, unseal } from './crypto'
import { configSchemas, monitorSchema, type MonitorType } from '../../shared/monitor-config'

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
  const body = await readBody(event).catch(() => null) as Record<string, unknown> | null
  const r = monitorSchema.safeParse(body)
  if (!r.success) throw validationError(r.error)
  const config = checkedConfig(r.data.type, body?.config, existing)
  if (r.data.workerId && !(await prisma.worker.findUnique({ where: { id: r.data.workerId }, select: { id: true } }))) {
    throw createError({ statusCode: 422, statusMessage: 'workerId: Unknown worker', data: { issues: [{ path: 'workerId', message: 'Unknown worker' }] } })
  }
  const ids = r.data.notifierIds.length ? (await prisma.notifier.findMany({ where: { id: { in: r.data.notifierIds } }, select: { id: true } })).map(n => n.id) : []
  return { ...r.data, config, notifierIds: ids }
}

/** Config ready for runCheck: secrets unsealed. Only for checks (local or sent to an authenticated worker). */
export function unsealConfig(type: string, config: unknown) {
  if (type !== 'POSTGRES') return config
  const c = config as { connectionString: string }
  return { ...c, connectionString: unseal(c.connectionString) }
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

/** Pausing closes an open outage, and resolves its page if one went out. */
export async function closeOutageOnPause(monitor: { id: string, name: string }) {
  const open = await prisma.outage.findFirst({ where: { monitorId: monitor.id, resolvedAt: null } })
  if (!open) return
  const outage = await prisma.outage.update({ where: { id: open.id }, data: { resolvedAt: new Date() } })
  if (outage.alerted) await sendAlerts({ kind: 'paused', monitor, outage })
}
