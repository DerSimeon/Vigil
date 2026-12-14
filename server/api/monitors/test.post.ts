import * as z from 'zod'
import { runCheck } from '../../checks'
import { MONITOR_TYPES, type MonitorType } from '../../../shared/monitor-config'

const body = z.object({
  type: z.enum(MONITOR_TYPES as [MonitorType, ...MonitorType[]]),
  config: z.record(z.string(), z.unknown()),
  timeoutMs: z.number().int().min(500).max(60_000).default(10_000),
  /** Editing: lets an empty Postgres connection string use the stored one. */
  monitorId: z.string().optional(),
})

/** "Test check" in the form: runs one check with unsaved settings. Editors only (it makes outbound requests). */
export default defineEventHandler(async (event) => {
  await requireEditor(event)
  const r = body.safeParse(await readBody(event).catch(() => null))
  if (!r.success) throw validationError(r.error)
  const existing = r.data.monitorId ? await prisma.monitor.findUnique({ where: { id: r.data.monitorId } }) : null
  const config = checkedConfig(r.data.type, r.data.config, existing ?? undefined)
  return runCheck(r.data.type, unsealConfig(r.data.type, config), r.data.timeoutMs)
})
