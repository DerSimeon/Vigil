import * as z from 'zod'
import { RANGES } from '../../../shared/status-view'

const query = z.object({ monitor: z.string().max(40), range: z.enum(Object.keys(RANGES) as [keyof typeof RANGES]).default('24h') })

interface Row { t: Date, latency: number | null, players: number | null, playersMax: number | null, checks: number, failed: number }

/**
 * Public chart data for one public monitor: median response time (successful checks), players (Minecraft with
 * "show players" on) and failed checks per bucket. Up to 30 days from single checks, 90 days from the daily rollup.
 */
export default defineEventHandler(async (event) => {
  const q = await getValidatedQuery(event, query.parse)
  const m = await prisma.monitor.findFirst({ where: { id: q.monitor, public: true }, select: { id: true, type: true, config: true } })
  if (!m) throw createError({ statusCode: 404, statusMessage: 'Monitor not found' })
  const players = m.type === 'MINECRAFT' && (m.config as { showPlayers?: boolean }).showPlayers === true

  const { ms, bucketMin } = RANGES[q.range]
  const since = new Date(Date.now() - ms)
  since.setUTCSeconds(0, 0)
  const rows: Row[] = q.range === '90d'
    ? (await prisma.dailyStat.findMany({ where: { monitorId: m.id, day: { gte: since } }, orderBy: { day: 'asc' } }))
        .map(d => ({ t: d.day, latency: d.avgLatencyMs, players: d.playersAvg, playersMax: d.playersMax, checks: d.total, failed: d.total - d.up }))
    : await prisma.$queryRaw<Row[]>`
        SELECT date_bin(${`${bucketMin} minutes`}::interval, "at", ${since}) AS t,
          -- Median, not average: one slow check in a bucket must not lift the whole bucket.
          ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY "latencyMs") FILTER (WHERE "ok"))::int AS latency,
          ROUND(AVG(("meta"->>'playersOnline')::int) FILTER (WHERE "ok"))::int AS players,
          MAX(("meta"->>'playersOnline')::int) FILTER (WHERE "ok") AS "playersMax",
          COUNT(*)::int AS checks,
          (COUNT(*) FILTER (WHERE NOT "up"))::int AS failed
        FROM "CheckResult" WHERE "monitorId" = ${m.id} AND "at" >= ${since}
        GROUP BY 1 ORDER BY 1`

  setResponseHeader(event, 'cache-control', 'public, max-age=60')
  return {
    range: q.range,
    from: since.getTime(),
    bucketMs: bucketMin * 60_000,
    players,
    points: rows.map(r => ({
      t: new Date(r.t).getTime(), latency: r.latency, checks: r.checks, failed: r.failed,
      ...(players ? { players: r.players, playersMax: r.playersMax } : {}),
    })),
  }
})
