import type { H3Event } from 'h3'

const ids = (csv: string) => csv.split(',').map(s => s.trim()).filter(Boolean)

export function roleFor(discordId: string, editors: string, viewers: string) {
  if (ids(editors).includes(discordId)) return 'EDITOR' as const
  if (ids(viewers).includes(discordId)) return 'VIEWER' as const
  return null
}

/** Use in every mutating API route. */
export async function requireEditor(event: H3Event) {
  const { user } = await requireUserSession(event)
  if (user.role !== 'EDITOR') throw createError({ statusCode: 403, statusMessage: 'Editor role required' })
  return user
}
