import * as z from 'zod'
import type { MonitorType } from './monitor-config'

/** What GET /api/worker/monitors returns per monitor. Config is plain (secrets unsealed). */
export interface WorkerMonitor {
  id: string
  type: MonitorType
  config: unknown
  intervalSec: number
  timeoutMs: number
}

/** POST /api/worker/results body. Limits keep a broken or hostile worker from bloating the DB. */
export const workerResultsSchema = z.object({
  results: z.array(z.object({
    monitorId: z.string().max(40),
    ok: z.boolean(),
    latencyMs: z.number().int().min(0).max(600_000).optional(),
    message: z.string().max(500).optional(),
    meta: z.record(z.string(), z.unknown()).refine(m => JSON.stringify(m).length <= 2000, 'meta too large').optional(),
  })).min(1).max(100)
    // Each result is applied against the monitor's current state: two for one monitor in one post would race.
    .refine(rs => new Set(rs.map(r => r.monitorId)).size === rs.length, 'One result per monitor per post'),
})
