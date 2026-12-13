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
