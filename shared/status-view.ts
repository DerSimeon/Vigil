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
}

/**
 * What the public page may see of a monitor: an explicit list, never config or meta.
 * Stale (no result for a while) shows as UNKNOWN. Players only when switched on, UP and fresh.
 */
export function publicMonitor<D, S extends string>(m: MonitorRow<D, S>, now: number) {
  const status: S | 'UNKNOWN' = isStale(m.lastCheckedAt, m.intervalSec, now) ? 'UNKNOWN' : m.status
  const meta = (m.lastMeta ?? {}) as { playersOnline?: unknown, playersMax?: unknown }
  const showPlayers = m.type === 'MINECRAFT' && (m.config as { showPlayers?: boolean } | null)?.showPlayers === true
  const players = showPlayers && status === 'UP' && typeof meta.playersOnline === 'number' && typeof meta.playersMax === 'number'
    ? { online: meta.playersOnline, max: meta.playersMax }
    : undefined
  return { id: m.id, name: m.name, status, group: m.group, position: m.position, dailyStats: m.dailyStats, inMaintenance: m.inMaintenance, players }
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

/** The banner. Precedence: down > degraded / not reporting > maintenance > operational. */
export function overallStatus(monitors: { status: string, inMaintenance: boolean }[], openImpacts: string[], maintenanceActive: boolean): { color: Color, text: string } {
  const live = monitors.filter(m => !m.inMaintenance)
  if (openImpacts.includes('CRITICAL') || live.some(m => m.status === 'DOWN')) return { color: 'error', text: 'Some systems are down' }
  if (openImpacts.length || live.some(m => m.status === 'PENDING')) return { color: 'warning', text: 'Some systems are degraded' }
  if (live.some(m => m.status === 'UNKNOWN')) return { color: 'warning', text: 'Some systems are not reporting' }
  if (maintenanceActive) return { color: 'info', text: 'Maintenance in progress' }
  if (!monitors.length) return { color: 'neutral', text: 'No public monitors yet' }
  return { color: 'success', text: 'All systems operational' }
}
