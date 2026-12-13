export const STATUS_META = {
  UP: { color: 'success', label: 'Up', dot: 'bg-success' },
  PENDING: { color: 'warning', label: 'Pending', dot: 'bg-warning' },
  DOWN: { color: 'error', label: 'Down', dot: 'bg-error' },
  PAUSED: { color: 'neutral', label: 'Paused', dot: 'bg-(--ui-text-dimmed)' },
  UNKNOWN: { color: 'neutral', label: 'Waiting', dot: 'bg-(--ui-text-dimmed)' },
} as const

export type MonitorStatus = keyof typeof STATUS_META

export const pct = (v: number | null | undefined) => (v == null ? '–' : `${v >= 99.995 ? '100' : v === 0 ? '0' : v.toFixed(2)}%`)

/** Message + per-field issues from an API error. */
export function apiError(e: unknown) {
  const err = e as { data?: { statusMessage?: string, data?: { issues?: { path: string, message: string }[] } }, statusMessage?: string, message?: string }
  return {
    message: err.data?.statusMessage ?? err.statusMessage ?? err.message ?? 'Something went wrong',
    issues: err.data?.data?.issues ?? [],
  }
}
