import { spawn } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { createSocket } from 'node:dgram'
import { connect as tcpConnect } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import pg from 'pg'
import { configSchemas, type MonitorConfig, type MonitorType } from '../../shared/monitor-config'
import { pingMinecraft } from './minecraft'
import { statusAccepted } from './state'

export interface CheckResult {
  ok: boolean
  latencyMs?: number
  message?: string
  meta?: Record<string, unknown>
}

const ms = (start: number) => Math.round(performance.now() - start)

async function http(c: MonitorConfig<'HTTP'>, timeoutMs: number): Promise<CheckResult> {
  const start = performance.now()
  const res = await fetch(c.url, {
    method: c.method,
    headers: { 'user-agent': 'Vigil uptime monitor', ...c.headers },
    body: c.body,
    redirect: c.followRedirects ? 'follow' : 'manual',
    signal: AbortSignal.timeout(timeoutMs),
    // Bun's fetch option (prod and dev run on Bun).
    ...(c.ignoreTls ? { tls: { rejectUnauthorized: false } } : {}),
  } as RequestInit)
  const body = c.keyword ? await res.text() : (await res.body?.cancel(), '')
  const latencyMs = ms(start)
  if (!statusAccepted(res.status, c.acceptedStatus)) return { ok: false, latencyMs, message: `HTTP ${res.status}` }
  if (c.keyword && !body.includes(c.keyword)) return { ok: false, latencyMs, message: `HTTP ${res.status}, keyword not found` }
  return { ok: true, latencyMs, message: `HTTP ${res.status}` }
}

function ssl(c: MonitorConfig<'SSL'>, timeoutMs: number) {
  return new Promise<CheckResult>((resolve, reject) => {
    const start = performance.now()
    const socket = tlsConnect({ host: c.host, port: c.port, servername: c.host, rejectUnauthorized: false })
    socket.setTimeout(timeoutMs, () => {
      socket.destroy()
      reject(new Error(`Timed out after ${timeoutMs} ms`))
    })
    socket.on('error', reject)
    socket.on('secureConnect', () => {
      const latencyMs = ms(start)
      const cert = socket.getPeerCertificate()
      const authorized = socket.authorized
      const error = socket.authorizationError
      socket.end()
      if (!cert?.valid_to) return resolve({ ok: false, latencyMs, message: 'No certificate' })
      const expiresAt = new Date(cert.valid_to)
      const daysLeft = Math.floor((expiresAt.getTime() - Date.now()) / 86_400_000)
      const meta = { expiresAt: expiresAt.toISOString(), daysLeft, issuer: cert.issuer?.O ?? cert.issuer?.CN }
      if (!authorized) return resolve({ ok: false, latencyMs, message: `Certificate invalid: ${error}`, meta })
      if (daysLeft <= c.warnDays) return resolve({ ok: false, latencyMs, message: `Certificate expires in ${daysLeft} days`, meta })
      resolve({ ok: true, latencyMs, message: `Valid, ${daysLeft} days left`, meta })
    })
  })
}

async function postgres(c: MonitorConfig<'POSTGRES'>, timeoutMs: number): Promise<CheckResult> {
  const start = performance.now()
  const client = new pg.Client({ connectionString: c.connectionString, connectionTimeoutMillis: timeoutMs, query_timeout: timeoutMs })
  try {
    await client.connect()
    await client.query(c.query)
    return { ok: true, latencyMs: ms(start), message: 'Query ok' }
  } finally {
    await client.end().catch(() => {})
  }
}

async function minecraft(c: MonitorConfig<'MINECRAFT'>, timeoutMs: number): Promise<CheckResult> {
  const { status, latencyMs } = await pingMinecraft(c.host, c.port, timeoutMs)
  const online = status.players?.online ?? 0
  const max = status.players?.max ?? 0
  return {
    ok: true,
    latencyMs,
    message: `${online}/${max} players, ${status.version?.name ?? 'unknown version'}`,
    meta: { playersOnline: online, playersMax: max, version: status.version?.name, protocol: status.version?.protocol },
  }
}

function tcp(c: MonitorConfig<'TCP'>, timeoutMs: number) {
  return new Promise<CheckResult>((resolve, reject) => {
    const start = performance.now()
    const socket = tcpConnect({ host: c.host, port: c.port })
    socket.setTimeout(timeoutMs, () => {
      socket.destroy()
      reject(new Error(`Timed out after ${timeoutMs} ms`))
    })
    socket.on('error', reject)
    socket.on('connect', () => {
      socket.destroy()
      resolve({ ok: true, latencyMs: ms(start), message: 'Connected' })
    })
  })
}

async function udp(c: MonitorConfig<'UDP'>, timeoutMs: number): Promise<CheckResult> {
  const { address, family } = await lookup(c.host)
  const payload = Buffer.from(c.payload, c.encoding)
  return new Promise<CheckResult>((resolve, reject) => {
    const socket = createSocket(family === 6 ? 'udp6' : 'udp4')
    const start = performance.now()
    const timer = setTimeout(() => done(new Error(`No reply within ${timeoutMs} ms`)), timeoutMs)
    function done(e: Error | null, r?: CheckResult) {
      clearTimeout(timer)
      socket.close()
      if (e) reject(e)
      else resolve(r!)
    }
    socket.on('error', e => done(e))
    socket.on('message', (msg) => {
      const latencyMs = ms(start)
      const reply = msg.toString(c.encoding)
      if (c.expect && !new RegExp(c.expect).test(reply)) return done(null, { ok: false, latencyMs, message: 'Reply did not match' })
      done(null, { ok: true, latencyMs, message: `Reply, ${msg.length} bytes` })
    })
    socket.send(payload, c.port, address, e => e && done(e))
  })
}

function ping(c: MonitorConfig<'PING'>, timeoutMs: number) {
  const win = process.platform === 'win32'
  // Per-reply wait in s (Linux) / ms (Windows). The child is killed after timeoutMs overall.
  const args = win
    ? ['-n', String(c.count), '-w', String(Math.min(timeoutMs, 5000)), c.host]
    : ['-n', '-c', String(c.count), '-W', String(Math.max(1, Math.round(Math.min(timeoutMs, 5000) / 1000))), c.host]
  return new Promise<CheckResult>((resolve, reject) => {
    const child = spawn('ping', args)
    let out = ''
    child.stdout.on('data', d => (out += d))
    child.on('error', reject)
    const timer = setTimeout(() => child.kill(), timeoutMs + 1000)
    child.on('close', () => {
      clearTimeout(timer)
      // "time=12.3 ms" (Linux), "Zeit=12ms" / "time<1ms" (localised Windows): one per reply.
      const rtts = [...out.matchAll(/[=<]\s*([\d.,]+)\s*ms\b/gi)].map(m => Number(m[1]!.replace(',', '.'))).filter(n => !Number.isNaN(n))
      const replies = Math.min(rtts.length, c.count)
      if (!replies) return resolve({ ok: false, message: 'No replies' })
      const avg = rtts.slice(0, replies).reduce((a, b) => a + b, 0) / replies
      resolve({ ok: true, latencyMs: Math.round(avg), message: `${replies}/${c.count} replies`, meta: { loss: 1 - replies / c.count } })
    })
  })
}

const runners: { [T in MonitorType]: (c: MonitorConfig<T>, timeoutMs: number) => Promise<CheckResult> } = {
  HTTP: http, SSL: ssl, POSTGRES: postgres, MINECRAFT: minecraft, TCP: tcp, UDP: udp, PING: ping,
}

/**
 * Runs one check. Never throws: errors and bad config become a failed result.
 * Config must be plain (secrets unsealed by the caller): the worker runs this without the encryption key.
 */
export async function runCheck(type: MonitorType, config: unknown, timeoutMs: number): Promise<CheckResult> {
  const parsed = configSchemas[type].safeParse(config)
  if (!parsed.success) return { ok: false, message: `Invalid config: ${parsed.error.issues[0]?.path.join('.')} ${parsed.error.issues[0]?.message}` }
  let timer: ReturnType<typeof setTimeout> | undefined
  // Hard stop a little after the check's own timeout, in case a library ignores it.
  const guard = new Promise<CheckResult>(r => (timer = setTimeout(() => r({ ok: false, message: `Timed out after ${timeoutMs} ms` }), timeoutMs + 2000)))
  try {
    return await Promise.race([(runners[type] as (c: unknown, t: number) => Promise<CheckResult>)(parsed.data, timeoutMs), guard])
  } catch (e) {
    const err = e as Error & { code?: string }
    const msg = err.message || 'Check failed'
    return { ok: false, message: (err.code && !msg.includes(err.code) ? `${err.code}: ${msg}` : msg).slice(0, 500) }
  } finally {
    clearTimeout(timer)
  }
}
