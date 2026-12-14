import { expect, test } from 'bun:test'
import { configSchemas, mergeMonitorPatch, monitorDefaults, monitorSchema } from '../shared/monitor-config'

const base = { ...monitorDefaults, name: 'Prod', type: 'MINECRAFT' as const }

test('monitorSchema accepts new fields', () => {
  const m = monitorSchema.parse({ ...base, group: '  Game Network ', position: 2 })
  expect(m.group).toBe('Game Network')
  expect(m.position).toBe(2)
})

test('empty group becomes null', () => {
  expect(monitorSchema.parse({ ...base, group: '' }).group).toBeNull()
})

test('group longer than 80 rejected', () => {
  expect(monitorSchema.safeParse({ ...base, group: 'x'.repeat(81) }).success).toBe(false)
})

test('position 1001 rejected', () => {
  expect(monitorSchema.safeParse({ ...base, position: 1001 }).success).toBe(false)
})

test('MINECRAFT showPlayers defaults to false', () => {
  expect(configSchemas.MINECRAFT.parse({ host: 'game-prod' }).showPlayers).toBe(false)
})

test('safeUnsealConfig: unreadable secret gives null instead of throwing', async () => {
  const { safeUnsealConfig } = await import('../server/utils/monitors')
  expect(safeUnsealConfig('POSTGRES', { connectionString: 'not-sealed', query: 'SELECT 1' })).toBeNull()
  expect(safeUnsealConfig('TCP', { host: 'h', port: 1 })).toEqual({ host: 'h', port: 1 })
})

test('locations default to Vigil only', () => {
  expect(monitorSchema.parse(base).locations).toEqual([{ workerId: null, target: null }])
})

test('two Vigil locations rejected', () => {
  expect(monitorSchema.safeParse({ ...base, locations: [{ workerId: null }, { workerId: null }] }).success).toBe(false)
})

test('empty locations rejected', () => {
  expect(monitorSchema.safeParse({ ...base, locations: [] }).success).toBe(false)
})

test('downRule defaults to ALL', () => {
  expect(monitorSchema.parse(base).downRule).toBe('ALL')
})

test('mergeMonitorPatch: same type merges config, keeps the rest', () => {
  const current = { ...base, config: { host: 'a', port: 25565, showPlayers: false }, locations: [{ workerId: 'w', target: { host: 'x' } }] }
  const m = mergeMonitorPatch(current, { name: 'Prod 2', config: { port: 25577 }, public: undefined })
  expect(m.name).toBe('Prod 2')
  expect(m.public).toBe(current.public)
  expect(m.config).toEqual({ host: 'a', port: 25577, showPlayers: false })
  expect(m.locations).toEqual(current.locations)
})

test('mergeMonitorPatch: new type starts config over and drops overrides', () => {
  const current = { ...base, config: { host: 'a', port: 25565 }, locations: [{ workerId: 'w', target: { host: 'x' } }] }
  const m = mergeMonitorPatch(current, { type: 'TCP', config: { host: 'db', port: 5432 } })
  expect(m.config).toEqual({ host: 'db', port: 5432 })
  expect(m.locations).toEqual([{ workerId: 'w', target: null }])
})
