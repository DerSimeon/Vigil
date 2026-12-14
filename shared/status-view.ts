import { isStale } from '../server/checks/state'

/** Fields the public status API reads from a monitor row (plus its daily stats and maintenance flag). */
interface MonitorRow<D, S extends string> {
  id: string
  name: string
  type: string
  status: S
  group: string | null
  position: number
  intervalSec: number
  lastCheckedAt: Date | string | null
  config: unknown
  lastMeta: unknown
  dailyStats: D
  inMaintenance: boolean
  description?: string | null
  translations?: unknown
  slow?: boolean
  lastLatencyMs?: number | null
}

/**
 * What the public page may see of a monitor: an explicit list, never config or meta.
 * Stale (no result for a while) shows as UNKNOWN. Players only when switched on, UP and fresh.
 */
export function publicMonitor<D, S extends string>(m: MonitorRow<D, S>, now: number) {
  const status: S | 'UNKNOWN' = m.status !== 'PAUSED' && isStale(m.lastCheckedAt, m.intervalSec, now) ? 'UNKNOWN' : m.status
  const meta = (m.lastMeta ?? {}) as { playersOnline?: unknown, playersMax?: unknown }
  const showPlayers = m.type === 'MINECRAFT' && (m.config as { showPlayers?: boolean } | null)?.showPlayers === true
  const players = showPlayers && status === 'UP' && typeof meta.playersOnline === 'number' && typeof meta.playersMax === 'number'
    ? { online: meta.playersOnline, max: meta.playersMax }
    : undefined
  const live = status === 'UP'
  const c = (m.lastMeta ?? {}) as { daysLeft?: unknown, expiresAt?: unknown }
  const cert = m.type === 'SSL' && typeof c.daysLeft === 'number' && typeof c.expiresAt === 'string' ? { daysLeft: c.daysLeft, expiresAt: c.expiresAt } : undefined
  return {
    id: m.id, name: m.name, description: m.description ?? null, translations: (m.translations ?? null) as Record<string, Record<string, string>> | null,
    status, slow: live && !!m.slow, group: m.group, position: m.position, dailyStats: m.dailyStats, inMaintenance: m.inMaintenance,
    players, latencyMs: live ? (m.lastLatencyMs ?? null) : null, cert,
  }
}

/** Sections for the status page and dashboard: groups by their lowest position (then name), ungrouped last. */
export function groupMonitors<T extends { name: string, group: string | null, position: number }>(list: T[]) {
  const byOrder = (a: T, b: T) => a.position - b.position || a.name.localeCompare(b.name)
  const groups = new Map<string | null, T[]>()
  for (const m of [...list].sort(byOrder)) groups.set(m.group, [...(groups.get(m.group) ?? []), m])
  return [...groups.entries()]
    .map(([group, monitors]) => ({ group, monitors }))
    .sort((a, b) => (a.group === null ? 1 : 0) - (b.group === null ? 1 : 0)
      || a.monitors[0]!.position - b.monitors[0]!.position
      || (a.group ?? '').localeCompare(b.group ?? ''))
}

type Color = 'error' | 'warning' | 'info' | 'success' | 'neutral'

/**
 * The banner, as a message key (overall.*) for the page's language.
 * Precedence: down > degraded (incident, pending, slow) / not reporting > maintenance > operational.
 */
export function overallStatus(monitors: { status: string, inMaintenance: boolean, slow?: boolean }[], openImpacts: string[], maintenanceActive: boolean): { color: Color, key: string } {
  const live = monitors.filter(m => !m.inMaintenance)
  if (openImpacts.includes('CRITICAL') || live.some(m => m.status === 'DOWN')) return { color: 'error', key: 'overall.down' }
  if (openImpacts.length || live.some(m => m.status === 'PENDING' || m.slow)) return { color: 'warning', key: 'overall.degraded' }
  if (live.some(m => m.status === 'UNKNOWN')) return { color: 'warning', key: 'overall.unknown' }
  if (maintenanceActive) return { color: 'info', key: 'overall.maintenance' }
  if (!monitors.length) return { color: 'neutral', key: 'overall.empty' }
  return { color: 'success', key: 'overall.ok' }
}

/** Chart ranges on the status page: how far back, and how wide one point is. 90 days come from the daily rollup. */
export const RANGES = {
  '24h': { ms: 86_400_000, bucketMin: 5 },
  '7d': { ms: 7 * 86_400_000, bucketMin: 60 },
  '30d': { ms: 30 * 86_400_000, bucketMin: 360 },
  '90d': { ms: 90 * 86_400_000, bucketMin: 1440 },
} as const
export type Range = keyof typeof RANGES
