import * as z from 'zod'

export const IMPACTS = ['MINOR', 'MAJOR', 'CRITICAL'] as const
export const OPEN_STATES = ['INVESTIGATING', 'IDENTIFIED', 'MONITORING'] as const
export const STATES = [...OPEN_STATES, 'RESOLVED'] as const
export type Impact = typeof IMPACTS[number]
export type IncidentState = typeof STATES[number]

const date = z.iso.datetime({ offset: true })
const monitorIds = z.array(z.string()).max(50)

/** Admin API bodies. MCP has its own input schemas (monitors by name), the rules are the same. */
export const incidentSchema = z.object({
  title: z.string().trim().min(3, 'At least 3 characters').max(120),
  message: z.string().trim().min(1, 'Write a message').max(2000),
  impact: z.enum(IMPACTS),
  state: z.enum(OPEN_STATES),
  monitorIds,
  announce: z.boolean(),
})

export const incidentUpdateSchema = z.object({
  message: z.string().trim().min(1, 'Write a message').max(2000),
  state: z.enum(STATES),
  impact: z.enum(IMPACTS),
  announce: z.boolean(),
})

export const maintenanceSchema = z.object({
  title: z.string().trim().min(3, 'At least 3 characters').max(120),
  description: z.string().trim().max(2000).optional(),
  startsAt: date,
  endsAt: date,
  monitorIds: monitorIds.min(1, 'Pick at least one monitor'),
  announce: z.boolean(),
}).refine(m => new Date(m.endsAt) > new Date(m.startsAt), { path: ['endsAt'], message: 'Must be after the start' })
  .refine(m => new Date(m.endsAt) > new Date(), { path: ['endsAt'], message: 'Must be in the future' })

export const STATE_LABELS: Record<IncidentState, string> = { INVESTIGATING: 'Investigating', IDENTIFIED: 'Identified', MONITORING: 'Monitoring', RESOLVED: 'Resolved' }
export const IMPACT_LABELS: Record<Impact, string> = { MINOR: 'Minor', MAJOR: 'Major', CRITICAL: 'Critical' }
