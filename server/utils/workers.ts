import { randomBytes } from 'node:crypto'
import type { H3Event } from 'h3'
import * as z from 'zod'
import { hashToken } from './crypto'

/** Shown once on creation; only its SHA-256 is stored. */
export const newWorkerToken = () => 'vgw_' + randomBytes(32).toString('base64url')

export const workerNameSchema = z.object({ name: z.string().trim().min(1, 'Name is required').max(80) })

export function parseBearer(header: string | undefined) {
  const m = header?.match(/^Bearer\s+(\S+)$/i)
  return m ? m[1]! : null
}

/** Worker routes only: Authorization: Bearer <worker token>. Never logs the token. */
export async function requireWorker(event: H3Event) {
  const token = parseBearer(getHeader(event, 'authorization'))
  const worker = token ? await prisma.worker.findUnique({ where: { tokenHash: hashToken(token) } }) : null
  if (!worker) throw createError({ statusCode: 401, statusMessage: 'Invalid worker token' })
  return worker
}

/** Longest interval and timeout among each worker's enabled monitors: how long silence is normal. */
export async function workerLimits(workerIds: string[]) {
  const rows = await prisma.monitor.groupBy({ by: ['workerId'], where: { workerId: { in: workerIds }, enabled: true }, _max: { intervalSec: true, timeoutMs: true } })
  return new Map(rows.map(r => [r.workerId!, { intervalSec: r._max.intervalSec ?? 0, timeoutMs: r._max.timeoutMs ?? 0 }]))
}

/** Keeps results for monitors this worker may report (assigned to it and enabled); the rest are stale caches. */
export function assignedResults<T extends { monitorId: string }>(results: T[], assigned: Set<string>) {
  return results.filter(r => assigned.has(r.monitorId))
}
