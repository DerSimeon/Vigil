export type Status = 'UP' | 'PENDING' | 'DOWN' | 'PAUSED' | 'UNKNOWN'

/**
 * The monitor state machine. UP/UNKNOWN/PENDING --fail--> PENDING until failThreshold failures in a row, then DOWN.
 * Any success --> UP. `event` is set only on the transitions that alert.
 */
export function transition(status: Status, failStreak: number, ok: boolean, failThreshold: number) {
  if (ok) return { status: 'UP' as Status, failStreak: 0, event: status === 'DOWN' ? 'up' as const : null }
  const streak = failStreak + 1
  if (status === 'DOWN') return { status, failStreak: streak, event: null }
  return streak >= failThreshold
    ? { status: 'DOWN' as Status, failStreak: streak, event: 'down' as const }
    : { status: 'PENDING' as Status, failStreak: streak, event: null }
}

/** "200-299" / "301" ranges. */
export function statusAccepted(code: number, accepted: string[]) {
  return accepted.some((r) => {
    const [lo, hi = lo] = r.split('-').map(Number)
    return code >= lo! && code <= hi!
  })
}

export const STALE_GRACE_MS = 30_000
export const WORKER_OFFLINE_MS = 90_000

/** No result for 3 intervals + 30 s: shown as "No data". Display only, never stored. Never checked = not stale. */
export function isStale(lastCheckedAt: Date | string | null, intervalSec: number, now: number) {
  return lastCheckedAt != null && now - new Date(lastCheckedAt).getTime() > 3 * intervalSec * 1000 + STALE_GRACE_MS
}

/**
 * A worker that delivered results before but none for 90 s, or longer when its monitors run less often
 * (longest interval + timeout + 30 s), so a healthy worker with 5-minute checks doesn't flap.
 * Never reported = nothing to alert about.
 */
export function workerOffline(lastSeenAt: Date | string | null, now: number, maxIntervalSec = 0, maxTimeoutMs = 0) {
  const limit = Math.max(WORKER_OFFLINE_MS, maxIntervalSec * 1000 + maxTimeoutMs + STALE_GRACE_MS)
  return lastSeenAt != null && now - new Date(lastSeenAt).getTime() > limit
}

/**
 * Response-time state. Slow after `threshold` successful checks in a row over `slowMs`; one fast success ends it.
 * Failed checks (and checks without a time) leave it alone: down is the up/down machine's business.
 */
export function slowStep(slow: boolean, streak: number, ok: boolean, latencyMs: number | null | undefined, slowMs: number | null, threshold: number) {
  if (slowMs === null) return { slow: false, streak: 0, event: slow ? 'fast' as const : null }
  if (!ok || latencyMs == null) return { slow, streak, event: null }
  if (latencyMs > slowMs) {
    const n = streak + 1
    return !slow && n >= threshold ? { slow: true, streak: n, event: 'slow' as const } : { slow, streak: n, event: null }
  }
  return { slow: false, streak: 0, event: slow ? 'fast' as const : null }
}
