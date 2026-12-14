import * as z from 'zod'
import { runCheck } from '../../checks'
import { MONITOR_TYPES, type MonitorType } from '../../../shared/monitor-config'
import { locationConfig } from '../../../shared/locations'

const body = z.object({
  type: z.enum(MONITOR_TYPES as [MonitorType, ...MonitorType[]]),
  config: z.record(z.string(), z.unknown()),
  timeoutMs: z.number().int().min(500).max(60_000).default(10_000),
  /** Editing: lets an empty Postgres connection string use the stored one. */
  monitorId: z.string().optional(),
  /** Vigil location's address override, if any. */
  target: z.record(z.string(), z.unknown()).nullable().optional(),
})

/** "Test check" in the form: runs one check with unsaved settings. Editors only (it makes outbound requests). */
export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const r = body.safeParse(await readBody(event).catch(() => null))
  if (!r.success) throw validationError(r.error)
  const existing = r.data.monitorId ? await prisma.monitor.findUnique({ where: { id: r.data.monitorId } }) : null
  const config = checkedConfig(r.data.type, r.data.config, existing ?? undefined)
  const plain = unsealConfig(r.data.type, config) as Record<string, unknown>
  return runCheck(r.data.type, locationConfig(r.data.type, plain, r.data.target ?? null), r.data.timeoutMs)
})
