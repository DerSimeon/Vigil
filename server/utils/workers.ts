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
  const rows = await prisma.monitorLocation.findMany({
    where: { workerId: { in: workerIds }, monitor: { is: { enabled: true } } },
    select: { workerId: true, monitor: { select: { intervalSec: true, timeoutMs: true } } },
  })
  const limits = new Map<string, { intervalSec: number, timeoutMs: number }>()
  for (const r of rows) {
    const l = limits.get(r.workerId!) ?? { intervalSec: 0, timeoutMs: 0 }
    limits.set(r.workerId!, { intervalSec: Math.max(l.intervalSec, r.monitor.intervalSec), timeoutMs: Math.max(l.timeoutMs, r.monitor.timeoutMs) })
  }
  return limits
}

/** Keeps results for monitors this worker may report (assigned to it and enabled); the rest are stale caches. */
export function assignedResults<T extends { monitorId: string }>(results: T[], assigned: Set<string>) {
  return results.filter(r => assigned.has(r.monitorId))
}
