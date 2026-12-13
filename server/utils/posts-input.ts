import type { ZodType } from 'zod'

/** Reads and validates a JSON body; 422 with per-field issues on failure. */
export async function readValid<T>(event: Parameters<typeof readBody>[0], schema: ZodType<T>) {
  const r = schema.safeParse(await readBody(event).catch(() => null))
  if (!r.success) throw validationError(r.error)
  return r.data
}

export const authorOf = async (event: Parameters<typeof readBody>[0]) => (await requireUserSession(event)).user.name
