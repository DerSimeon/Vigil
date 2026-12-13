import { notifierSchema, webhookUrlProblem } from '../../shared/monitor-config'

/** Validates notifier input. Empty webhookUrl on edit keeps the stored one. Returns data ready to store. */
export async function readNotifierInput(event: Parameters<typeof readBody>[0], existing?: { type: string, config: unknown }) {
  const r = notifierSchema.safeParse(await readBody(event).catch(() => null))
  if (!r.success) throw validationError(r.error)
  const { webhookUrl, ...rest } = r.data
  if (!webhookUrl && existing && existing.type === rest.type) return { ...rest, config: existing.config as object }
  const problem = webhookUrlProblem(rest.type, webhookUrl)
  if (problem) throw createError({ statusCode: 422, statusMessage: `webhookUrl: ${problem}`, data: { issues: [{ path: 'webhookUrl', message: problem }] } })
  return { ...rest, config: { webhookUrl: seal(webhookUrl) } }
}
