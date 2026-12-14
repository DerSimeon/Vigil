import * as z from 'zod'
import { isStale } from '../server/checks/state'
import type { MonitorType } from './monitor-config'

export type DownRule = 'ALL' | 'ANY'
export interface LocState { status: string, lastCheckedAt: Date | string | null }
type Overall = 'UP' | 'PENDING' | 'DOWN' | 'UNKNOWN'

/**
 * The vote. Only locations with a recent result take part (a dead worker drops out).
 * ALL: down only when every voter is down; any voter up = up. ANY: one voter down = down.
 */
export function combine(rule: DownRule, locs: LocState[], intervalSec: number, now: number): Overall {
  const voters = locs.filter(l => isVoter(l, intervalSec, now)).map(l => l.status)
  if (!voters.length) return 'UNKNOWN'
  if (rule === 'ALL') {
    if (voters.includes('UP')) return 'UP'
    return voters.every(s => s === 'DOWN') ? 'DOWN' : 'PENDING'
  }
  if (voters.includes('DOWN')) return 'DOWN'
  return voters.includes('PENDING') ? 'PENDING' : 'UP'
}

/**
 * Monitor-level state from the vote. DOWN holds until the vote says UP (one outage, one alert);
 * no voters (UNKNOWN) changes nothing: missing data is not a recovery or a failure.
 */
export function overallTransition(prev: string, combined: string): { status: string, event: 'down' | 'up' | null } {
  if (combined === 'UNKNOWN') return { status: prev, event: null }
  if (prev === 'DOWN') return combined === 'UP' ? { status: 'UP', event: 'up' } : { status: 'DOWN', event: null }
  return { status: combined, event: combined === 'DOWN' ? 'down' : null }
}

/** Uptime sample. ALL: a failure only one location sees isn't downtime. ANY: every failure counts. */
export function uptimeOk(rule: DownRule, ok: boolean, otherVoterUp: boolean) {
  return ok || (rule === 'ALL' && otherVoterUp)
}

const host = z.string().trim().min(1).max(253)
const port = z.number().int().min(1).max(65535)

/** Per-location override: only the address fields of the type. Postgres has none (its connection string is a secret). */
export function locationTargetSchema(type: MonitorType) {
  switch (type) {
    case 'HTTP': return z.object({ url: z.url({ protocol: /^https?$/ }).optional() }).strict()
    case 'PING': return z.object({ host: host.optional() }).strict()
    case 'POSTGRES': return z.object({}).strict()
    default: return z.object({ host: host.optional(), port: port.optional() }).strict()
  }
}

/** Config for one location: the monitor's, with the location's override on top (allowed keys only). */
export function locationConfig(type: MonitorType, config: Record<string, unknown>, target: Record<string, unknown> | null) {
  const t = target ? locationTargetSchema(type).safeParse(target) : null
  return t?.success ? { ...config, ...Object.fromEntries(Object.entries(t.data).filter(([, v]) => v !== undefined)) } : config
}

/** A location takes part in the vote when it has a recent result. */
export function isVoter(l: LocState, intervalSec: number, now: number) {
  return l.lastCheckedAt != null && !isStale(l.lastCheckedAt, intervalSec, now)
}
