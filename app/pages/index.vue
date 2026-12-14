<script setup lang="ts">
import { groupMonitors, overallStatus, RANGES, type Range } from '../../shared/status-view'

const brand = useBrand()
const { t, tr, lang } = useI18n()
useSeoMeta({ title: () => t('page.title'), description: () => t('page.description', { brand: brand.value.name }) })

const { data, refresh } = await useFetch('/api/status')
let timer: ReturnType<typeof setInterval>
onMounted(() => { timer = setInterval(refresh, 60_000) })
onBeforeUnmount(() => clearInterval(timer))

const DAYS = 90
const dayKeys = computed(() => Array.from({ length: DAYS }, (_, i) => {
  const d = new Date()
  d.setUTCHours(0, 0, 0, 0)
  d.setUTCDate(d.getUTCDate() - (DAYS - 1 - i))
  return d.toISOString().slice(0, 10)
}))

const monitors = computed(() => (data.value?.monitors ?? []).map((m) => {
  const byDay = new Map(m.dailyStats.map(s => [String(s.day).slice(0, 10), s]))
  const up = m.dailyStats.reduce((n, s) => n + s.up, 0)
  const total = m.dailyStats.reduce((n, s) => n + s.total, 0)
  const text = tr(m)
  const state = m.inMaintenance ? 'maintenance' : m.slow ? 'slow' : m.status
  return {
    ...m, ...text, state, up, total,
    uptime: total ? (up / total) * 100 : null,
    bars: dayKeys.value.map((day) => {
      const s = byDay.get(day)
      return { day, ratio: s?.total ? s.up / s.total : null }
    }),
  }
}))
const sections = computed(() => groupMonitors(monitors.value.map(m => ({ ...m, group: m.group }))))

const openIncidents = computed(() => (data.value?.incidents ?? []).filter(i => !i.resolvedAt))
const maintenance = computed(() => data.value?.maintenance ?? [])
const overall = computed(() => overallStatus(monitors.value, openIncidents.value.map(i => i.impact), maintenance.value.some(m => m.active)))

// Hero numbers: players across all monitors that show them, uptime over 90 days, the first response time.
const players = computed(() => {
  const withPlayers = monitors.value.filter(m => m.players)
  return withPlayers.length ? withPlayers.reduce((a, m) => ({ online: a.online + m.players!.online, max: a.max + m.players!.max }), { online: 0, max: 0 }) : null
})
const uptime = computed(() => {
  const up = monitors.value.reduce((n, m) => n + m.up, 0)
  const total = monitors.value.reduce((n, m) => n + m.total, 0)
  return total ? (up / total) * 100 : null
})
const ping = computed(() => monitors.value.find(m => m.latencyMs != null))

const STATE: Record<string, { color: 'success' | 'warning' | 'error' | 'info' | 'neutral', icon: string }> = {
  UP: { color: 'success', icon: 'i-lucide-circle-check' },
  slow: { color: 'warning', icon: 'i-lucide-gauge' },
  PENDING: { color: 'warning', icon: 'i-lucide-circle-alert' },
  DOWN: { color: 'error', icon: 'i-lucide-circle-x' },
  maintenance: { color: 'info', icon: 'i-lucide-wrench' },
  PAUSED: { color: 'neutral', icon: 'i-lucide-circle-pause' },
  UNKNOWN: { color: 'neutral', icon: 'i-lucide-circle-help' },
}
const IMPACT = { MINOR: 'warning', MAJOR: 'warning', CRITICAL: 'error' } as const
const DOT = { success: 'bg-success', warning: 'bg-warning', error: 'bg-error', info: 'bg-info', neutral: 'bg-(--ui-text-dimmed)' } as const

const num = (v: number, digits = 0) => new Intl.NumberFormat(lang.value, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v)
const pctText = (v: number | null) => (v == null ? '–' : `${num(v >= 99.995 ? 100 : v, v >= 99.995 ? 0 : 2)} %`)
const dateTime = (d: string | number | Date, withDate = true) => new Intl.DateTimeFormat(lang.value, withDate ? { dateStyle: 'medium', timeStyle: 'short' } : { timeStyle: 'short' }).format(new Date(d))

function barClass(ratio: number | null) {
  if (ratio === null) return 'bg-(--ui-bg-accented)'
  if (ratio >= 0.999) return 'bg-success'
  if (ratio >= 0.95) return 'bg-warning'
  return 'bg-error'
}
const barLabel = (day: string, ratio: number | null) => (ratio === null
  ? t('bars.noData', { day: new Intl.DateTimeFormat(lang.value, { dateStyle: 'medium' }).format(new Date(day)) })
  : t('bars.uptime', { day: new Intl.DateTimeFormat(lang.value, { dateStyle: 'medium' }).format(new Date(day)), pct: num(ratio * 100, 2) }))

// Chart: one monitor, one range. Defaults to the first monitor that shows players.
const selected = ref<string | undefined>()
watchEffect(() => {
  if (!selected.value || !monitors.value.some(m => m.id === selected.value)) selected.value = (monitors.value.find(m => m.players) ?? monitors.value[0])?.id
})
const range = ref<Range>('24h')
// Client only: the chart is below the fold and shouldn't slow the first paint.
const { data: series, pending: seriesPending } = useFetch('/api/status/series', { query: { monitor: selected, range }, server: false })
const chartMonitor = computed(() => monitors.value.find(m => m.id === selected.value))
const chartTo = computed(() => (series.value ? series.value.from + RANGES[series.value.range].ms : Date.now()))
const timeFmt = (ts: number) => new Intl.DateTimeFormat(lang.value, range.value === '90d' ? { dateStyle: 'medium' } : range.value === '24h' ? { weekday: 'short', hour: '2-digit', minute: '2-digit' } : { dateStyle: 'short', timeStyle: 'short' }).format(new Date(ts))
const showTable = ref(false)
function pick(id: string) {
  selected.value = id
  document.getElementById('chart')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

// Feed: maintenance, incidents, outages and slow periods, newest first (upcoming maintenance on top).
const feed = computed(() => {
  const name = (m: { name: string, translations?: unknown }) => tr(m).name
  const items = [
    ...maintenance.value.map(m => ({ id: `m${m.id}`, at: new Date(m.startsAt).getTime(), color: 'text-info', title: t(m.active ? 'feed.maintenanceNow' : 'feed.maintenanceSoon'), text: m.title })),
    ...(data.value?.incidents ?? []).map(i => ({ id: `i${i.id}`, at: new Date(i.createdAt).getTime(), color: i.resolvedAt ? 'text-success' : 'text-warning', title: t(i.resolvedAt ? 'feed.incidentResolved' : 'feed.incident'), text: i.title })),
    ...(data.value?.events ?? []).map(e => ({
      id: `e${e.id}`, at: new Date(e.startedAt).getTime(),
      color: e.kind === 'down' ? (e.resolvedAt ? 'text-muted' : 'text-error') : 'text-warning',
      title: t(e.kind === 'down' ? 'feed.down' : 'feed.slow', { name: name(e.monitor) }),
      text: e.resolvedAt
        ? t('feed.lasted', { minutes: Math.max(1, Math.round((new Date(e.resolvedAt).getTime() - new Date(e.startedAt).getTime()) / 60_000)) })
        : t('feed.ongoing'),
    })),
  ]
  return items.sort((a, b) => b.at - a.at).slice(0, 8)
})

const subscribeOpen = ref(false)
const badgeOpen = ref(false)
</script>

<template>
  <div class="min-h-dvh">
    <div class="bg-linear-to-b from-(--hero-from) to-(--ui-bg) px-4 pb-12">
      <div class="mx-auto max-w-5xl">
        <header class="flex flex-wrap items-center justify-between gap-4 py-6">
          <NuxtLink to="/" class="flex items-center gap-3">
            <img v-if="brand.files.logo" :src="brand.files.logo" alt="" class="size-10">
            <span class="font-display text-xl font-bold">{{ brand.name }}</span>
          </NuxtLink>
          <nav :aria-label="t('nav.label')" class="flex flex-wrap items-center gap-1">
            <UButton v-for="l in brand.links" :key="l.url" :to="l.url" target="_blank" rel="noopener" color="neutral" variant="ghost" size="sm">{{ l.label }}</UButton>
            <UButton to="/history" color="neutral" variant="ghost" size="sm">{{ t('nav.history') }}</UButton>
            <LangSwitch />
            <UButton icon="i-lucide-bell" size="sm" @click="subscribeOpen = true">{{ t('subscribe.button') }}</UButton>
          </nav>
        </header>

        <section class="flex flex-wrap items-end justify-between gap-8 pt-8">
          <div class="min-w-0 flex-[1_1_28rem]">
            <p class="mb-3 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
              <span class="size-2 rounded-full" :class="DOT[overall.color]" />
              <span>{{ t('hero.live') }}</span>
            </p>
            <h1 class="text-4xl font-bold leading-tight sm:text-5xl">{{ t(`${overall.key}.headline`) }}</h1>
            <p class="mt-4 max-w-xl text-lg text-muted">{{ t(`${overall.key}.text`) }}</p>
          </div>
          <dl class="grid flex-[1_1_22rem] grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-3">
            <div v-if="players" class="rounded-xl border border-default bg-elevated/70 p-4">
              <dt class="text-xs text-muted">{{ t('hero.players') }}</dt>
              <dd class="mt-1 font-display text-2xl font-semibold tabular-nums">{{ num(players.online) }}<span class="text-sm font-normal text-dimmed"> / {{ num(players.max) }}</span></dd>
            </div>
            <div class="rounded-xl border border-default bg-elevated/70 p-4">
              <dt class="text-xs text-muted">{{ t('hero.uptime') }}</dt>
              <dd class="mt-1 font-display text-2xl font-semibold tabular-nums">{{ pctText(uptime) }}</dd>
            </div>
            <div v-if="ping" class="rounded-xl border border-default bg-elevated/70 p-4">
              <dt class="text-xs text-muted">{{ t('hero.ping', { name: ping.name }) }}</dt>
              <dd class="mt-1 font-display text-2xl font-semibold tabular-nums">{{ num(ping.latencyMs!) }}<span class="text-sm font-normal text-dimmed"> ms</span></dd>
            </div>
          </dl>
        </section>
      </div>
    </div>

    <div class="px-4 pb-16">
    <main class="mx-auto max-w-5xl space-y-10">
      <section v-for="i in openIncidents" :key="i.id" class="space-y-3 rounded-2xl border border-warning/50 bg-elevated p-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p class="text-xs font-semibold uppercase tracking-wider text-warning">{{ t('incident.label') }}</p>
            <h2 class="mt-1 text-xl font-semibold">{{ i.title }}</h2>
          </div>
          <UBadge :color="IMPACT[i.impact]" variant="subtle">{{ t(`incident.state.${i.state}`) }}</UBadge>
        </div>
        <p v-if="i.monitors.length" class="text-sm text-muted">{{ t('incident.affects', { names: i.monitors.map(m => tr(m).name).join(', ') }) }}</p>
        <ol class="space-y-3 border-s border-default ps-4">
          <li v-for="u in i.updates" :key="u.id">
            <p class="text-sm"><span class="font-medium">{{ t(`incident.state.${u.state}`) }}</span> · <span class="text-muted">{{ dateTime(u.createdAt) }}</span></p>
            <p class="whitespace-pre-line text-toned">{{ u.message }}</p>
          </li>
        </ol>
      </section>

      <section v-for="m in maintenance" :key="m.id" class="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-info/50 bg-elevated p-5">
        <div class="min-w-0 flex-[1_1_24rem]">
          <p class="text-xs font-semibold uppercase tracking-wider text-info">{{ t(m.active ? 'maintenance.now' : 'maintenance.planned') }} · {{ dateTime(m.startsAt) }} – {{ dateTime(m.endsAt, new Date(m.startsAt).toDateString() !== new Date(m.endsAt).toDateString()) }}</p>
          <h2 class="mt-1 text-xl font-semibold">{{ m.title }}</h2>
          <p v-if="m.description" class="mt-1 whitespace-pre-line text-muted">{{ m.description }}</p>
          <p v-if="m.monitors.length" class="mt-1 text-sm text-muted">{{ t('incident.affects', { names: m.monitors.map(x => tr(x).name).join(', ') }) }}</p>
        </div>
      </section>

      <section v-if="monitors.length" id="chart" class="flex scroll-mt-4 flex-wrap gap-5">
        <div class="min-w-0 flex-[1_1_36rem] space-y-4 rounded-2xl border border-default bg-elevated p-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <USelect v-model="selected" :items="monitors.map(m => ({ label: m.name, value: m.id }))" :aria-label="t('chart.monitor')" class="min-w-48" />
            <div role="group" :aria-label="t('chart.range')" class="flex gap-1 rounded-lg border border-default p-1">
              <UButton
                v-for="r in (Object.keys(RANGES) as Range[])"
                :key="r"
                size="xs"
                :color="range === r ? 'primary' : 'neutral'"
                :variant="range === r ? 'soft' : 'ghost'"
                :aria-pressed="range === r"
                @click="range = r"
              >
                {{ t(`range.${r}`) }}
              </UButton>
            </div>
          </div>
          <div v-if="series && chartMonitor" class="space-y-6" :class="{ 'opacity-60': seriesPending }">
            <StatusChart
              v-if="series.players"
              :points="series.points.map(p => ({ t: p.t, value: p.players ?? null }))"
              :from="series.from"
              :to="chartTo"
              :bucket-ms="series.bucketMs"
              :label="t(series.range === '24h' ? 'chart.players' : 'chart.playersAvg')"
              :format="v => num(v)"
              :format-time="timeFmt"
            />
            <StatusChart
              :points="series.points.map(p => ({ t: p.t, value: p.latency, failed: p.failed, checks: p.checks }))"
              :from="series.from"
              :to="chartTo"
              :bucket-ms="series.bucketMs"
              :label="t('chart.latency')"
              smooth
              :format="v => `${num(v)} ms`"
              :format-time="timeFmt"
              :failed-label="(f, c) => t('chart.failed', { failed: f, checks: c })"
            />
            <p v-if="!series.points.length" class="text-sm text-muted">{{ t('chart.empty') }}</p>
            <div>
              <UButton color="neutral" variant="link" size="sm" class="px-0" :trailing-icon="showTable ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" :aria-expanded="showTable" @click="showTable = !showTable">{{ t('chart.table') }}</UButton>
              <div v-if="showTable" class="mt-2 max-h-72 overflow-auto rounded-lg border border-default">
                <table class="w-full text-sm">
                  <thead class="sticky top-0 bg-elevated text-left text-xs text-muted">
                    <tr>
                      <th scope="col" class="px-3 py-2 font-medium">{{ t('chart.time') }}</th>
                      <th v-if="series.players" scope="col" class="px-3 py-2 text-right font-medium">{{ t('chart.players') }}</th>
                      <th scope="col" class="px-3 py-2 text-right font-medium">{{ t('chart.latency') }}</th>
                      <th scope="col" class="px-3 py-2 text-right font-medium">{{ t('chart.failedCol') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="p in [...series.points].reverse()" :key="p.t" class="border-t border-default">
                      <td class="px-3 py-1.5">{{ timeFmt(p.t) }}</td>
                      <td v-if="series.players" class="px-3 py-1.5 text-right tabular-nums">{{ p.players ?? '–' }}</td>
                      <td class="px-3 py-1.5 text-right tabular-nums">{{ p.latency != null ? `${num(p.latency)} ms` : '–' }}</td>
                      <td class="px-3 py-1.5 text-right tabular-nums">{{ p.failed }} / {{ p.checks }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          <div v-else class="h-80 animate-pulse rounded-lg bg-(--ui-bg-muted)" :aria-label="t('chart.loading')" />
        </div>

        <aside class="min-w-0 flex-[1_1_18rem] rounded-2xl border border-default bg-elevated p-5">
          <h2 class="text-lg font-semibold">{{ t('feed.title') }}</h2>
          <ol v-if="feed.length" class="mt-4 space-y-4">
            <li v-for="e in feed" :key="e.id" class="flex gap-3 text-sm">
              <time class="w-20 shrink-0 text-xs tabular-nums text-dimmed" :datetime="new Date(e.at).toISOString()">{{ new Intl.DateTimeFormat(lang, { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(e.at) }}</time>
              <p class="min-w-0"><span class="font-semibold" :class="e.color">{{ e.title }}</span><br><span class="text-toned">{{ e.text }}</span></p>
            </li>
          </ol>
          <p v-else class="mt-4 text-sm text-muted">{{ t('feed.empty') }}</p>
          <UButton to="/history" variant="link" class="mt-3 px-0" trailing-icon="i-lucide-arrow-right">{{ t('feed.all') }}</UButton>
        </aside>
      </section>

      <section v-for="sec in sections" :key="sec.group ?? ''" class="space-y-3">
        <h2 v-if="sec.group" class="text-xl font-semibold">{{ sec.monitors[0]!.group }}</h2>
        <ul class="divide-y divide-default rounded-2xl border border-default bg-elevated">
          <li v-for="m in sec.monitors" :key="m.id" class="space-y-3 p-5">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0">
                <h3 class="text-lg font-semibold">{{ m.name }}</h3>
                <p v-if="m.description" class="mt-0.5 text-sm text-muted">{{ m.description }}</p>
              </div>
              <UBadge :color="STATE[m.state]!.color" :icon="STATE[m.state]!.icon" variant="subtle" size="lg">{{ t(`status.${m.state}`) }}</UBadge>
            </div>
            <div class="flex h-7 gap-px" role="img" :aria-label="t('bars.label', { name: m.name, days: DAYS })">
              <div
                v-for="(b, i) in m.bars"
                :key="b.day"
                :title="barLabel(b.day, b.ratio)"
                class="flex-1 rounded-[2px]"
                :class="[barClass(b.ratio), { 'max-sm:hidden': i < DAYS - 30 }]"
              />
            </div>
            <div class="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted">
              <span class="sm:hidden">{{ t('bars.ago', { days: 30 }) }}</span>
              <span class="max-sm:hidden">{{ t('bars.ago', { days: DAYS }) }}</span>
              <span v-if="m.players" class="tabular-nums">{{ t('row.players', { online: num(m.players.online), max: num(m.players.max) }) }}</span>
              <span v-if="m.latencyMs != null" class="tabular-nums">{{ num(m.latencyMs) }} ms</span>
              <span v-if="m.cert" class="tabular-nums" :class="{ 'text-warning': m.cert.daysLeft <= 14 }">{{ t('row.cert', { days: m.cert.daysLeft }) }}</span>
              <span class="tabular-nums">{{ t('row.uptime', { pct: pctText(m.uptime) }) }}</span>
              <UButton class="ms-auto" color="neutral" variant="ghost" size="xs" icon="i-lucide-chart-line" :aria-label="t('row.chart', { name: m.name })" @click="pick(m.id)" />
            </div>
          </li>
        </ul>
      </section>

      <footer class="flex flex-wrap items-center justify-between gap-4 border-t border-default pt-6 text-sm text-muted">
        <span>{{ t('footer.times') }}</span>
        <span class="flex flex-wrap items-center gap-2">
          <UButton to="/history" color="neutral" variant="link" size="sm">{{ t('nav.history') }}</UButton>
          <UButton color="neutral" variant="link" size="sm" icon="i-lucide-code" @click="badgeOpen = true">{{ t('badge.button') }}</UButton>
        </span>
      </footer>
    </main>
    </div>

    <SubscribeModal v-model:open="subscribeOpen" />
    <BadgeModal v-model:open="badgeOpen" :monitors="monitors.map(m => ({ id: m.id, name: m.name }))" />
  </div>
</template>
