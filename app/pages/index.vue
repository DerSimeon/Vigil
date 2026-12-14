<script setup lang="ts">
import { groupMonitors, overallStatus } from '../../shared/status-view'

const brand = useBrand()
useSeoMeta({ title: 'Status', description: () => `Current status of ${brand.value.name}` })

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
  return {
    ...m,
    uptime: total ? (up / total) * 100 : null,
    bars: dayKeys.value.map((day) => {
      const s = byDay.get(day)
      return { day, ratio: s?.total ? s.up / s.total : null }
    }),
  }
}))

const openIncidents = computed(() => (data.value?.incidents ?? []).filter(i => !i.resolvedAt))
const pastIncidents = computed(() => (data.value?.incidents ?? []).filter(i => i.resolvedAt))
const maintenance = computed(() => data.value?.maintenance ?? [])

const sections = computed(() => groupMonitors(monitors.value))
const overall = computed(() => overallStatus(monitors.value, openIncidents.value.map(i => i.impact), maintenance.value.some(m => m.active)))

const STATUS = {
  UP: { color: 'success', label: 'Operational' },
  PENDING: { color: 'warning', label: 'Degraded' },
  DOWN: { color: 'error', label: 'Down' },
  PAUSED: { color: 'neutral', label: 'Paused' },
  UNKNOWN: { color: 'neutral', label: 'No data' },
} as const
const IMPACT = { MINOR: 'warning', MAJOR: 'warning', CRITICAL: 'error' } as const
const stateLabel = (s: string) => s.charAt(0) + s.slice(1).toLowerCase()

function barClass(ratio: number | null) {
  if (ratio === null) return 'bg-elevated'
  if (ratio >= 0.999) return 'bg-success'
  if (ratio >= 0.95) return 'bg-warning'
  return 'bg-error'
}

function barLabel(day: string, ratio: number | null) {
  return ratio === null ? `${day}: no data` : `${day}: ${(ratio * 100).toFixed(2)}% uptime`
}
</script>

<template>
  <main class="mx-auto max-w-3xl px-4 py-12 space-y-8">
    <header class="flex flex-wrap items-center justify-between gap-4">
      <h1 class="flex items-center gap-3 text-2xl font-semibold">
        <img v-if="brand.files.logo" :src="brand.files.logo" alt="" class="size-12">
        {{ brand.name }} Status
      </h1>
      <nav v-if="brand.links.length" aria-label="Links" class="flex flex-wrap gap-1">
        <UButton v-for="l in brand.links" :key="l.url" :to="l.url" target="_blank" rel="noopener" color="neutral" variant="ghost" size="sm" trailing-icon="i-lucide-arrow-up-right">{{ l.label }}</UButton>
      </nav>
    </header>

    <UAlert :color="overall.color" variant="subtle" :title="overall.text" />

    <section v-for="i in openIncidents" :key="i.id" class="rounded-lg border border-default p-4 space-y-3">
      <div class="flex items-start justify-between gap-4">
        <h2 class="font-semibold">{{ i.title }}</h2>
        <UBadge :color="IMPACT[i.impact]" variant="subtle">{{ stateLabel(i.state) }}</UBadge>
      </div>
      <p v-if="i.monitors.length" class="text-sm text-muted">Affects {{ i.monitors.map(m => m.name).join(', ') }}</p>
      <ol class="space-y-3 border-s border-default ps-4">
        <li v-for="u in i.updates" :key="u.id">
          <p class="text-sm"><span class="font-medium">{{ stateLabel(u.state) }}</span> · <NuxtTime :datetime="u.createdAt" date-style="medium" time-style="short" class="text-muted" /></p>
          <p class="text-toned whitespace-pre-line">{{ u.message }}</p>
        </li>
      </ol>
    </section>

    <section v-for="m in maintenance" :key="m.id" class="rounded-lg border border-info/40 p-4 space-y-1">
      <div class="flex items-start justify-between gap-4">
        <h2 class="font-semibold">{{ m.title }}</h2>
        <UBadge color="info" variant="subtle">{{ m.active ? 'In progress' : 'Scheduled' }}</UBadge>
      </div>
      <p class="text-sm text-muted">
        <NuxtTime :datetime="m.startsAt" date-style="medium" time-style="short" /> –
        <NuxtTime :datetime="m.endsAt" date-style="medium" time-style="short" />
        <template v-if="m.monitors.length"> · {{ m.monitors.map(x => x.name).join(', ') }}</template>
      </p>
      <p v-if="m.description" class="text-toned whitespace-pre-line">{{ m.description }}</p>
    </section>

    <section v-for="sec in sections" :key="sec.group ?? ''" class="space-y-2">
      <h2 v-if="sec.group" class="text-sm font-semibold uppercase tracking-wide text-muted">{{ sec.group }}</h2>
      <ul class="divide-y divide-default rounded-lg border border-default">
        <li v-for="m in sec.monitors" :key="m.id" class="p-4 space-y-3">
          <div class="flex items-center justify-between gap-4">
            <span class="font-medium">{{ m.name }}</span>
            <div class="flex items-center gap-3 text-sm">
              <span v-if="m.players" class="text-muted tabular-nums">{{ m.players.online }} / {{ m.players.max }} players</span>
              <span v-if="m.uptime !== null" class="text-muted tabular-nums">{{ m.uptime.toFixed(2) }}%</span>
              <UBadge v-if="m.inMaintenance" color="info" variant="subtle">Maintenance</UBadge>
              <UBadge v-else :color="STATUS[m.status].color" variant="subtle">{{ STATUS[m.status].label }}</UBadge>
            </div>
          </div>
          <div class="flex h-8 gap-px" role="img" :aria-label="`${m.name}: daily uptime, last ${DAYS} days`">
            <div
              v-for="(b, i) in m.bars"
              :key="b.day"
              :title="barLabel(b.day, b.ratio)"
              class="flex-1 rounded-[2px]"
              :class="[barClass(b.ratio), { 'max-sm:hidden': i < DAYS - 30 }]"
            />
          </div>
          <div class="flex justify-between text-xs text-dimmed">
            <span class="sm:hidden">30 days ago</span>
            <span class="max-sm:hidden">{{ DAYS }} days ago</span>
            <span>Today</span>
          </div>
        </li>
      </ul>
    </section>

    <section v-if="pastIncidents.length" class="space-y-3">
      <h2 class="text-lg font-semibold">Resolved in the last 7 days</h2>
      <details v-for="i in pastIncidents" :key="i.id" class="rounded-lg border border-default p-4">
        <summary class="cursor-pointer font-medium">
          {{ i.title }} · <NuxtTime :datetime="i.resolvedAt!" date-style="medium" class="text-muted font-normal" />
        </summary>
        <ol class="mt-3 space-y-3 border-s border-default ps-4">
          <li v-for="u in i.updates" :key="u.id">
            <p class="text-sm"><span class="font-medium">{{ stateLabel(u.state) }}</span> · <NuxtTime :datetime="u.createdAt" date-style="medium" time-style="short" class="text-muted" /></p>
            <p class="text-toned whitespace-pre-line">{{ u.message }}</p>
          </li>
        </ol>
      </details>
    </section>
  </main>
</template>
