import { expect, test } from 'bun:test'
import { cleanTarget, combine, savedLocations, locationConfig, locationTargetSchema, overallTransition, uptimeOk } from '../shared/locations'

const now = 1_000_000_000
const fresh = (status: string) => ({ status, lastCheckedAt: new Date(now - 5_000) })
const stale = (status: string) => ({ status, lastCheckedAt: new Date(now - 600_000) })

test('combine ALL', () => {
  expect(combine('ALL', [fresh('UP'), fresh('DOWN')], 60, now)).toBe('UP')
  expect(combine('ALL', [fresh('DOWN'), fresh('DOWN')], 60, now)).toBe('DOWN')
  expect(combine('ALL', [fresh('DOWN'), fresh('PENDING')], 60, now)).toBe('PENDING')
})

test('combine ANY', () => {
  expect(combine('ANY', [fresh('UP'), fresh('DOWN')], 60, now)).toBe('DOWN')
  expect(combine('ANY', [fresh('UP'), fresh('PENDING')], 60, now)).toBe('PENDING')
  expect(combine('ANY', [fresh('UP'), fresh('UP')], 60, now)).toBe('UP')
})

test('combine: stale voter ignored', () => {
  expect(combine('ALL', [fresh('UP'), stale('DOWN')], 60, now)).toBe('UP')
  expect(combine('ALL', [fresh('DOWN'), stale('UP')], 60, now)).toBe('DOWN')
})

test('combine: no voters is UNKNOWN', () => {
  expect(combine('ALL', [{ status: 'UNKNOWN', lastCheckedAt: null }], 60, now)).toBe('UNKNOWN')
  expect(combine('ANY', [stale('UP')], 60, now)).toBe('UNKNOWN')
})

test('overallTransition', () => {
  expect(overallTransition('UP', 'DOWN')).toEqual({ status: 'DOWN', event: 'down' })
  expect(overallTransition('DOWN', 'PENDING')).toEqual({ status: 'DOWN', event: null })
  expect(overallTransition('DOWN', 'UP')).toEqual({ status: 'UP', event: 'up' })
  expect(overallTransition('UP', 'UNKNOWN')).toEqual({ status: 'UP', event: null })
  expect(overallTransition('PENDING', 'UP')).toEqual({ status: 'UP', event: null })
  expect(overallTransition('UNKNOWN', 'PENDING')).toEqual({ status: 'PENDING', event: null })
})

test('uptimeOk', () => {
  expect(uptimeOk('ALL', false, true)).toBe(true)
  expect(uptimeOk('ANY', false, true)).toBe(false)
  expect(uptimeOk('ALL', false, false)).toBe(false)
  expect(uptimeOk('ANY', true, false)).toBe(true)
})

test('locationTargetSchema rejects fields of other types', () => {
  expect(locationTargetSchema('TCP').safeParse({ url: 'https://x' }).success).toBe(false)
  expect(locationTargetSchema('PING').safeParse({ port: 1 }).success).toBe(false)
  expect(locationTargetSchema('POSTGRES').safeParse({ host: 'x' }).success).toBe(false)
  expect(locationTargetSchema('MINECRAFT').safeParse({ host: 'haven-proxy', port: 25577 }).success).toBe(true)
  expect(locationTargetSchema('HTTP').safeParse({ url: 'ftp://x' }).success).toBe(false)
})

test('locationConfig merges the override over the monitor config', () => {
  expect(locationConfig('MINECRAFT', { host: 'play.havenbay.de', port: 25565, showPlayers: true }, { host: 'haven-proxy', port: 25577 }))
    .toEqual({ host: 'haven-proxy', port: 25577, showPlayers: true })
  expect(locationConfig('TCP', { host: 'a', port: 1 }, null)).toEqual({ host: 'a', port: 1 })
})

test('cleanTarget drops empty fields and rejects other types\' fields', () => {
  expect(cleanTarget('TCP', { host: '', port: null })).toEqual({ target: null })
  expect(cleanTarget('TCP', { url: 'http://x' })).toHaveProperty('error')
})

test('cleanTarget keeps an override entered for the new type on a type change', () => {
  expect(cleanTarget('HTTP', { url: 'http://haven-web:8080' })).toEqual({ target: { url: 'http://haven-web:8080' } })
})

test('savedLocations clears a hidden override (lone Vigil location)', () => {
  expect(savedLocations('TCP', [{ workerId: null, target: { host: 'x' } }])).toEqual([{ workerId: null, target: null }])
})

test('savedLocations keeps overrides while they are shown', () => {
  const ls = [{ workerId: null, target: { host: 'a' } }, { workerId: 'w', target: { host: 'b' } }]
  expect(savedLocations('TCP', ls)).toEqual(ls)
  expect(savedLocations('POSTGRES', ls)).toEqual([{ workerId: null, target: null }, { workerId: 'w', target: null }])
})
