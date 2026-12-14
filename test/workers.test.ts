import { expect, test } from 'bun:test'
import { assignedResults, newWorkerToken, parseBearer } from '../server/utils/workers'
import { workerResultsSchema } from '../shared/worker-api'

test('newWorkerToken: vgw_ prefix, 47 chars, random', () => {
  const a = newWorkerToken()
  expect(a.startsWith('vgw_')).toBe(true)
  expect(a.length).toBe(47)
  expect(newWorkerToken()).not.toBe(a)
})

test('parseBearer', () => {
  expect(parseBearer('Bearer abc')).toBe('abc')
  expect(parseBearer('bearer abc')).toBe('abc')
  expect(parseBearer('Basic abc')).toBeNull()
  expect(parseBearer(undefined)).toBeNull()
})

const ok = (results: unknown[]) => workerResultsSchema.safeParse({ results }).success
const one = { monitorId: 'a', ok: true, latencyMs: 12, message: 'Connected', meta: { playersOnline: 3 } }

test('workerResultsSchema limits', () => {
  expect(ok([one])).toBe(true)
  expect(ok([])).toBe(false)
  expect(ok(Array.from({ length: 101 }, () => one))).toBe(false)
  expect(ok([{ ...one, message: 'x'.repeat(501) }])).toBe(false)
  expect(ok([{ ...one, meta: 'x' }])).toBe(false)
  expect(ok([{ ...one, meta: { big: 'x'.repeat(3000) } }])).toBe(false)
})

test('assignedResults drops foreign and disabled ids', () => {
  expect(assignedResults([{ monitorId: 'a' }, { monitorId: 'b' }], new Set(['a']))).toEqual([{ monitorId: 'a' }])
})

test('workerResultsSchema rejects duplicate monitor ids', () => {
  expect(ok([one, { ...one, ok: false }])).toBe(false)
})
