import * as z from 'zod'

/** Per-type monitor settings, stored in Monitor.config. Secrets (connectionString) are sealed before storing. */
const host = z.string().trim().min(1).max(253)
const port = z.number().int().min(1).max(65535)

export const configSchemas = {
  HTTP: z.object({
    url: z.url({ protocol: /^https?$/ }),
    method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']).default('GET'),
    headers: z.record(z.string(), z.string()).default({}),
    body: z.string().max(100_000).optional(),
    acceptedStatus: z.array(z.string().regex(/^\d{3}(-\d{3})?$/)).default(['200-299']),
    keyword: z.string().max(500).optional(),
    followRedirects: z.boolean().default(true),
    ignoreTls: z.boolean().default(false),
  }),
  SSL: z.object({ host, port: port.default(443), warnDays: z.number().int().min(0).max(365).default(14) }),
  POSTGRES: z.object({ connectionString: z.string().min(1), query: z.string().max(10_000).default('SELECT 1') }),
  MINECRAFT: z.object({ host, port: port.default(25565), showPlayers: z.boolean().default(false).describe('Show players online on the status page') }),
  TCP: z.object({ host, port }),
  UDP: z.object({
    host,
    port,
    payload: z.string().max(65_000),
    encoding: z.enum(['utf8', 'hex']).default('utf8').describe('How payload and expect are written'),
    expect: z.string().max(1000).optional().describe('Regex the reply must match (reply shown in the same encoding)'),
  }),
  PING: z.object({ host, count: z.number().int().min(1).max(10).default(3) }),
} as const

export type MonitorType = keyof typeof configSchemas
export type MonitorConfig<T extends MonitorType> = z.infer<(typeof configSchemas)[T]>

export const MONITOR_TYPES = Object.keys(configSchemas) as MonitorType[]

/** Fields every monitor has. Config is checked separately, against the schema for its type. */
export const monitorSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  type: z.enum(MONITOR_TYPES as [MonitorType, ...MonitorType[]]),
  intervalSec: z.number().int().min(15, 'At least 15 seconds').max(3600),
  timeoutMs: z.number().int().min(500).max(60_000),
  failThreshold: z.number().int().min(1).max(20),
  enabled: z.boolean(),
  public: z.boolean(),
  notifierIds: z.array(z.string()).max(50),
  /** Where it's checked from: Vigil (workerId null) and/or workers, each with an optional address override. */
  locations: z.array(z.object({
    workerId: z.string().max(40).nullable(),
    target: z.record(z.string(), z.unknown()).nullable().default(null),
  })).min(1, 'Pick at least one location').max(10).default([{ workerId: null, target: null }])
    .refine(ls => new Set(ls.map(l => l.workerId ?? '')).size === ls.length, 'Each location only once'),
  /** ALL: down only when every online location says so (fewer false alarms). ANY: one is enough. */
  downRule: z.enum(['ALL', 'ANY']).default('ALL'),
  group: z.string().trim().max(80).nullable().default(null).transform(g => g || null),
  position: z.number().int().min(-1000).max(1000).default(0),
  /** One line under the name on the status page. */
  description: z.string().trim().max(300).nullable().default(null).transform(d => d || null),
  /** { de: { name, description, group } }: cleaned against the languages that exist (server/utils/monitors.ts). */
  translations: z.record(z.string(), z.unknown()).nullable().default(null),
  /** Response time that counts as slow; null = never slow. */
  slowMs: z.number().int().min(1, 'At least 1 ms').max(60_000).nullable().default(null),
}).refine(m => m.timeoutMs < m.intervalSec * 1000, { path: ['timeoutMs'], message: 'Timeout must be shorter than the interval' })
  .refine(m => m.slowMs === null || m.slowMs < m.timeoutMs, { path: ['slowMs'], message: 'Slow limit must be below the timeout' })

export const monitorDefaults = { intervalSec: 60, timeoutMs: 10_000, failThreshold: 3, enabled: true, public: false, notifierIds: [] as string[], locations: [{ workerId: null as string | null, target: null as Record<string, unknown> | null }], downRule: 'ALL' as 'ALL' | 'ANY', group: null as string | null, position: 0, description: null as string | null, translations: null as Record<string, unknown> | null, slowMs: null as number | null }

/** Starting values for the form when a type is picked. */
export const configDefaults: { [T in MonitorType]: Record<string, unknown> } = {
  HTTP: { url: 'https://', method: 'GET', headers: {}, acceptedStatus: ['200-299'], followRedirects: true, ignoreTls: false },
  SSL: { host: '', port: 443, warnDays: 14 },
  POSTGRES: { connectionString: '', query: 'SELECT 1' },
  MINECRAFT: { host: '', port: 25565, showPlayers: false },
  TCP: { host: '', port: 80 },
  UDP: { host: '', port: 0, payload: '', encoding: 'utf8' },
  PING: { host: '', count: 3 },
}

export const TYPE_LABELS: Record<MonitorType, string> = {
  HTTP: 'HTTP(S)', SSL: 'SSL certificate', POSTGRES: 'PostgreSQL', MINECRAFT: 'Minecraft (Java)', TCP: 'TCP port', UDP: 'UDP', PING: 'Ping',
}

type MonitorBody = typeof monitorDefaults & { name: string, type: MonitorType, config: Record<string, unknown> }

/**
 * A partial change on top of a monitor as it is now (config secrets blanked, so they stay stored).
 * Same type: config fields merge. New type: config starts over, and old address overrides are dropped.
 */
export function mergeMonitorPatch(current: MonitorBody, patch: Partial<MonitorBody>): MonitorBody {
  const given = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<MonitorBody>
  const retyped = given.type !== undefined && given.type !== current.type
  return {
    ...current,
    ...given,
    config: retyped ? { ...given.config } : { ...current.config, ...given.config },
    locations: given.locations ?? (retyped ? current.locations.map(l => ({ ...l, target: null })) : current.locations),
  }
}

/** One-line description of what is checked. Never includes secrets. */
export function targetOf(type: MonitorType, config: unknown) {
  const c = (config ?? {}) as Record<string, unknown>
  if (type === 'HTTP') return String(c.url ?? '')
  if (type === 'POSTGRES') return 'PostgreSQL database'
  if (type === 'PING') return String(c.host ?? '')
  return `${c.host ?? ''}:${c.port ?? ''}`
}

export const NOTIFIER_TYPES = ['DISCORD', 'GRAFANA_IRM'] as const
const DISCORD_HOSTS = new Set(['discord.com', 'discordapp.com', 'canary.discord.com', 'ptb.discord.com'])

/** Webhook URL rules: https only; Discord URLs must be real Discord webhooks. */
export function webhookUrlProblem(type: (typeof NOTIFIER_TYPES)[number], url: string) {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return 'Not a valid URL'
  }
  if (u.protocol !== 'https:') return 'Must start with https://'
  if (type === 'DISCORD' && (!DISCORD_HOSTS.has(u.hostname) || !u.pathname.startsWith('/api/webhooks/'))) return 'Must be a Discord webhook URL (https://discord.com/api/webhooks/…)'
  return null
}

export const notifierSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  type: z.enum(NOTIFIER_TYPES),
  /** Empty on edit = keep the stored URL. */
  webhookUrl: z.string().trim().max(2000),
  enabled: z.boolean(),
})
