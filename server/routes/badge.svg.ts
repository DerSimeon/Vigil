import { overallStatus, publicMonitor } from '../../shared/status-view'
import { translated } from '../../shared/i18n'

/**
 * Public status badge: /badge.svg (whole page) or /badge.svg?monitor=<id> (one public monitor), in ?lang or the
 * visitor's language. Shields-style, flat; a CDN may hold it a minute, browsers always revalidate.
 */
const COLORS = { success: '#2E9E63', warning: '#C98A12', error: '#D2403A', info: '#3B7DD8', neutral: '#6B7785' } as const

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
// ponytail: width from a fixed per-character estimate (Verdana 11px ≈ 6.5 px); a font-metrics table if it ever looks off.
const textWidth = (s: string) => Math.round([...s].length * 6.5) + 12

export default defineEventHandler(async (event) => {
  const lang = await requestLang(event)
  const t = await translator(lang)
  const id = getQuery(event).monitor
  const now = new Date()
  const brand = getBranding().name

  let label: string
  let color: keyof typeof COLORS
  let message: string
  if (typeof id === 'string') {
    const m = await prisma.monitor.findFirst({
      where: { id, public: true },
      select: { id: true, name: true, type: true, status: true, group: true, position: true, intervalSec: true, lastCheckedAt: true, config: true, lastMeta: true, translations: true, slow: true, lastLatencyMs: true, maintenances: { where: { startsAt: { lte: now }, endsAt: { gt: now } }, select: { id: true } } },
    })
    if (!m) throw createError({ statusCode: 404, statusMessage: 'Monitor not found' })
    const p = publicMonitor({ ...m, dailyStats: [], inMaintenance: m.maintenances.length > 0 }, now.getTime())
    label = translated(m, lang).name
    const state = p.inMaintenance ? 'maintenance' : p.slow ? 'slow' : p.status
    color = ({ UP: 'success', slow: 'warning', PENDING: 'warning', DOWN: 'error', maintenance: 'info' } as Record<string, keyof typeof COLORS>)[state] ?? 'neutral'
    message = t(`status.${state}`)
  } else {
    const [monitors, impacts, maint] = await Promise.all([
      prisma.monitor.findMany({ where: { public: true }, select: { id: true, name: true, type: true, status: true, group: true, position: true, intervalSec: true, lastCheckedAt: true, config: true, lastMeta: true, slow: true, maintenances: { where: { startsAt: { lte: now }, endsAt: { gt: now } }, select: { id: true } } } }),
      prisma.incident.findMany({ where: { resolvedAt: null }, select: { impact: true } }),
      prisma.maintenance.count({ where: { startsAt: { lte: now }, endsAt: { gt: now } } }),
    ])
    const list = monitors.map(m => publicMonitor({ ...m, dailyStats: [], inMaintenance: m.maintenances.length > 0 }, now.getTime()))
    const o = overallStatus(list, impacts.map(i => i.impact), maint > 0)
    label = brand
    color = o.color
    message = t(`badge.${o.key}`)
  }

  const lw = textWidth(label)
  const mw = textWidth(message)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + mw}" height="20" role="img" aria-label="${esc(label)}: ${esc(message)}">`
    + `<title>${esc(label)}: ${esc(message)}</title>`
    + `<clipPath id="r"><rect width="${lw + mw}" height="20" rx="4"/></clipPath><g clip-path="url(#r)">`
    + `<rect width="${lw}" height="20" fill="#24313D"/><rect x="${lw}" width="${mw}" height="20" fill="${COLORS[color]}"/></g>`
    + `<g fill="#fff" text-anchor="middle" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11">`
    + `<text x="${lw / 2}" y="14">${esc(label)}</text><text x="${lw + mw / 2}" y="14">${esc(message)}</text></g></svg>`

  // Browsers and image proxies (GitHub camo) revalidate on every view: a CDN treats .svg as a static file and
  // stretches a plain max-age to hours (Cloudflare: 4 h), which kept old states on screen. no-cache is never
  // stretched. CDN-Cache-Control lets the CDN itself still hold it for a minute.
  setResponseHeaders(event, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-cache', 'cdn-cache-control': 'max-age=60', 'vary': 'accept-language' })
  return svg
})
