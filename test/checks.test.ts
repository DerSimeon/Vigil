import { expect, test } from 'bun:test'
import { runCheck } from '../server/checks'
import { handshake, parseStatus, readVarint, varint } from '../server/checks/minecraft'
import { isStale, slowStep, statusAccepted, transition, workerOffline } from '../server/checks/state'

test('state machine: PENDING until threshold, one down event, one up event', () => {
  let s = { status: 'UP' as const as string, failStreak: 0 }
  const events: (string | null)[] = []
  for (const ok of [false, false, false, false, true, true]) {
    const t = transition(s.status as never, s.failStreak, ok, 3)
    events.push(t.event)
    s = t
  }
  expect(events).toEqual([null, null, 'down', null, 'up', null])
})

test('state machine: recovery while PENDING does not alert', () => {
  const t1 = transition('UP', 0, false, 3)
  expect(t1.status).toBe('PENDING')
  expect(transition(t1.status, t1.failStreak, true, 3).event).toBeNull()
})

test('state machine: threshold 1 goes straight from UNKNOWN to DOWN', () => {
  expect(transition('UNKNOWN', 0, false, 1)).toEqual({ status: 'DOWN', failStreak: 1, event: 'down' })
})

test('accepted status ranges', () => {
  expect(statusAccepted(204, ['200-299'])).toBe(true)
  expect(statusAccepted(301, ['200-299'])).toBe(false)
  expect(statusAccepted(301, ['200-299', '301'])).toBe(true)
})

test('VarInt round-trips, including -1 (five bytes)', () => {
  for (const n of [0, 1, 127, 128, 255, 25565, 2097151, -1]) {
    const b = varint(n)
    expect(readVarint(b)).toEqual({ value: n, size: b.length })
  }
  expect(varint(-1).length).toBe(5)
  expect(readVarint(Buffer.from([0x80]))).toBeNull() // incomplete
})

test('handshake packet layout', () => {
  const p = handshake('mc.example', 25565)
  const len = readVarint(p)!
  expect(p[len.size]).toBe(0x00) // packet id
  expect(p.subarray(-2)).toEqual(Buffer.from([0x01, 0x00])) // status request
})

test('parseStatus waits for the whole packet, then parses JSON', () => {
  const json = Buffer.from(JSON.stringify({ players: { online: 3, max: 20 }, version: { name: '1.21.4' } }))
  const body = Buffer.concat([varint(0x00), varint(json.length), json])
  const full = Buffer.concat([varint(body.length), body])
  expect(parseStatus(full.subarray(0, 10))).toBeNull()
  expect(parseStatus(full)).toEqual({ players: { online: 3, max: 20 }, version: { name: '1.21.4' } })
})

test('isStale: older than 3 intervals + 30 s', () => {
  const now = 1_000_000_000
  expect(isStale(new Date(now - 209_999), 60, now)).toBe(false)
  expect(isStale(new Date(now - 210_001), 60, now)).toBe(true)
  expect(isStale(null, 60, now)).toBe(false)
})

test('workerOffline: no result for 90 s', () => {
  const now = 1_000_000_000
  expect(workerOffline(new Date(now - 89_000), now)).toBe(false)
  expect(workerOffline(new Date(now - 91_000), now)).toBe(true)
  expect(workerOffline(null, now)).toBe(false)
})

test('runCheck POSTGRES takes a plain connection string', async () => {
  const r = await runCheck('POSTGRES', { connectionString: 'postgresql://x:y@127.0.0.1:1/x', query: 'SELECT 1' }, 1000)
  expect(r.ok).toBe(false)
  expect(r.message).not.toContain('sealed')
})

test('workerOffline: allows for the longest monitor interval', () => {
  const now = 1_000_000_000
  // 300 s interval, 10 s timeout: silent for 200 s is normal, not offline.
  expect(workerOffline(new Date(now - 200_000), now, 300, 10_000)).toBe(false)
  expect(workerOffline(new Date(now - 341_000), now, 300, 10_000)).toBe(true)
  // Short intervals keep the 90 s floor.
  expect(workerOffline(new Date(now - 89_000), now, 15, 3000)).toBe(false)
})

test('slowStep: slow after threshold slow successes, fast after one quick one, failures ignored', () => {
  let s = { slow: false, streak: 0 }
  const events: (string | null)[] = []
  for (const [ok, ms] of [[true, 900], [false, null], [true, 900], [true, 900], [true, 950], [true, 100]] as const) {
    const r = slowStep(s.slow, s.streak, ok, ms, 500, 3)
    events.push(r.event)
    s = r
  }
  expect(events).toEqual([null, null, null, 'slow', null, 'fast'])
  expect(s).toEqual({ slow: false, streak: 0, event: 'fast' })
  expect(slowStep(true, 4, true, 900, null, 3)).toEqual({ slow: false, streak: 0, event: 'fast' })
})
