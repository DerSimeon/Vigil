import { expect, test } from 'bun:test'
import { newWorkerToken, parseBearer } from '../server/utils/workers'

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
