import { expect, test } from 'bun:test'
import { groupMonitors, overallStatus, publicMonitor } from '../shared/status-view'

const now = 1_000_000_000
const mc = {
  id: 'p', name: 'Prod', type: 'MINECRAFT', status: 'UP', group: 'Game Network', position: 1, intervalSec: 60,
  lastCheckedAt: new Date(now - 10_000), config: { host: 'game-prod', port: 25565, showPlayers: true },
  lastMeta: { playersOnline: 142, playersMax: 500, version: 'Paper 1.21.4', protocol: 769 }, dailyStats: [], inMaintenance: false,
}

test('players shown for MINECRAFT with showPlayers while UP', () => {
  expect(publicMonitor(mc, now).players).toEqual({ online: 142, max: 500 })
})

test('players hidden when switch off, DOWN, stale or not Minecraft', () => {
  expect(publicMonitor({ ...mc, config: { ...mc.config, showPlayers: false } }, now).players).toBeUndefined()
  expect(publicMonitor({ ...mc, status: 'DOWN' }, now).players).toBeUndefined()
  expect(publicMonitor({ ...mc, lastCheckedAt: new Date(now - 300_000) }, now).players).toBeUndefined()
  expect(publicMonitor({ ...mc, type: 'TCP' }, now).players).toBeUndefined()
})

test('publicMonitor never exposes config, meta or version', () => {
  const out = JSON.stringify(publicMonitor(mc, now))
  for (const leak of ['config', 'lastMeta', 'Paper', 'game-prod', 'protocol', 'intervalSec']) expect(out).not.toContain(leak)
})

test('stale monitor shows UNKNOWN', () => {
  expect(publicMonitor({ ...mc, lastCheckedAt: new Date(now - 300_000) }, now).status).toBe('UNKNOWN')
  expect(publicMonitor(mc, now).status).toBe('UP')
})

test('groupMonitors: groups by lowest position, monitors by position then name, ungrouped last', () => {
  const list = [
    { name: 'Limbo', group: 'N', position: 3 },
    { name: 'Proxy', group: 'N', position: 0 },
    { name: 'DB', group: null, position: -5 },
    { name: 'Web', group: 'Svc', position: 1 },
    { name: 'Dev', group: 'N', position: 3 },
  ]
  expect(groupMonitors(list).map(g => [g.group, g.monitors.map(m => m.name)])).toEqual([
    ['N', ['Proxy', 'Dev', 'Limbo']],
    ['Svc', ['Web']],
    [null, ['DB']],
  ])
})

const m = (status: string, inMaintenance = false) => ({ status, inMaintenance })

test('overallStatus: stale only is warning', () => {
  expect(overallStatus([m('UP'), m('UNKNOWN')], [], false)).toEqual({ color: 'warning', key: 'overall.unknown' })
})

test('overallStatus precedence', () => {
  expect(overallStatus([m('DOWN'), m('UNKNOWN')], [], false).color).toBe('error')
  expect(overallStatus([m('UP')], ['CRITICAL'], false).color).toBe('error')
  expect(overallStatus([m('PENDING'), m('UNKNOWN')], [], false)).toEqual({ color: 'warning', key: 'overall.degraded' })
  expect(overallStatus([m('UP'), m('UNKNOWN', true)], [], true)).toEqual({ color: 'info', key: 'overall.maintenance' })
  expect(overallStatus([], [], false)).toEqual({ color: 'neutral', key: 'overall.empty' })
  expect(overallStatus([m('UP')], [], false)).toEqual({ color: 'success', key: 'overall.ok' })
})

test('paused monitor stays PAUSED, not stale', () => {
  expect(publicMonitor({ ...mc, status: 'PAUSED', lastCheckedAt: new Date(now - 86_400_000) }, now).status).toBe('PAUSED')
})

test('overallStatus: a slow monitor is degraded', () => {
  expect(overallStatus([{ status: 'UP', inMaintenance: false, slow: true }], [], false).key).toBe('overall.degraded')
})

test('publicMonitor: latency only while UP, certificate days for SSL, no SSL issuer', () => {
  expect(publicMonitor({ ...mc, lastLatencyMs: 13 }, now).latencyMs).toBe(13)
  expect(publicMonitor({ ...mc, status: 'DOWN', lastLatencyMs: 13 }, now).latencyMs).toBeNull()
  const ssl = publicMonitor({ ...mc, type: 'SSL', lastMeta: { daysLeft: 74, expiresAt: '2027-02-26T00:00:00.000Z', issuer: 'Let\'s Encrypt' } }, now)
  expect(ssl.cert).toEqual({ daysLeft: 74, expiresAt: '2027-02-26T00:00:00.000Z' })
  expect(JSON.stringify(ssl)).not.toContain('Encrypt')
})
