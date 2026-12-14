/**
 * Vigil worker: runs checks inside a network Vigil can't reach (e.g. a private Docker network) and reports
 * the results. Needs only VIGIL_URL and VIGIL_WORKER_TOKEN: no database, no encryption key. Vigil decides
 * up/down, opens outages and sends alerts; this just checks and posts.
 * Same scheduling as Vigil's own: one run per monitor at a time, next run planned from the start of the last.
 * Imports only server/checks and shared/ (no Nuxt, no Prisma).
 *
 * Health: after every successful exchange with Vigil the worker writes the time to a heartbeat file.
 * `bun .output/worker.mjs --healthcheck` exits 0 when that is under 90 s old (refresh runs every 30 s), else 1.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCheck } from '../server/checks'
import type { WorkerMonitor } from '../shared/worker-api'

const log = (...a: unknown[]) => console.log('[vigil-worker]', ...a)
const healthFile = process.env.VIGIL_WORKER_HEALTH_FILE || join(tmpdir(), 'vigil-worker-health')
const HEALTHY_MS = 90_000

if (process.argv.includes('--healthcheck')) {
  let last = 0
  try { last = Number(readFileSync(healthFile, 'utf8')) } catch {}
  const age = Date.now() - last
  if (age < HEALTHY_MS) process.exit(0)
  console.error(`[vigil-worker] unhealthy: no successful contact with Vigil ${last ? `for ${Math.round(age / 1000)} s` : 'yet'}`)
  process.exit(1)
}

/** Vigil answered: record it for --healthcheck. */
function heartbeat() {
  try { writeFileSync(healthFile, String(Date.now())) } catch (e) { log('writing the health file failed:', (e as Error).message) }
}
const url = (process.env.VIGIL_URL ?? '').replace(/\/+$/, '')
const token = process.env.VIGIL_WORKER_TOKEN ?? ''
if (!/^https?:\/\/[^/]/.test(url) || !token) {
  console.error('[vigil-worker] Set VIGIL_URL (e.g. https://status.example.com) and VIGIL_WORKER_TOKEN (from Admin → Workers).')
  process.exit(1)
}
const headers = { 'authorization': `Bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'Vigil worker' }

let monitors: WorkerMonitor[] = []
const nextAt = new Map<string, number>()
const running = new Set<string>()

async function refresh() {
  try {
    const res = await fetch(`${url}/api/worker/monitors`, { headers, signal: AbortSignal.timeout(15_000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}${res.status === 401 ? ' (token revoked or wrong?)' : ''}`)
    const list = await res.json() as WorkerMonitor[]
    if (list.length !== monitors.length) log(`checking ${list.length} monitor(s)`)
    monitors = list
    heartbeat()
    const ids = new Set(list.map(m => m.id))
    for (const id of nextAt.keys()) if (!ids.has(id)) nextAt.delete(id)
  } catch (e) {
    log('fetching monitors failed, keeping the last list:', (e as Error).message)
  }
}

async function check(m: WorkerMonitor) {
  const r = await runCheck(m.type, m.config, m.timeoutMs)
  try {
    const res = await fetch(`${url}/api/worker/results`, {
      method: 'POST', headers, body: JSON.stringify({ results: [{ monitorId: m.id, ...r }] }), signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    heartbeat()
  } catch (e) {
    // Dropped, not buffered: a result replayed later would be misleading.
    log(`posting result failed, dropped:`, (e as Error).message)
  }
}

function tick() {
  const now = Date.now()
  for (const m of monitors) {
    if (running.has(m.id) || (nextAt.get(m.id) ?? 0) > now) continue
    running.add(m.id)
    nextAt.set(m.id, now + m.intervalSec * 1000)
    check(m).finally(() => running.delete(m.id))
  }
}

log(`reporting to ${url}`)
await refresh()
setInterval(refresh, 30_000)
setInterval(tick, 1000)
tick()
