<script setup lang="ts">
import { TYPE_LABELS, type MonitorType } from '../../../../../shared/monitor-config'

definePageMeta({ layout: 'admin' })
const route = useRoute()
const editor = useEditor()
const toast = useToast()
const { data, error, refresh } = await useFetch(`/api/monitors/${route.params.id}` as '/api/monitors/:id')
useSeoMeta({ title: () => data.value?.monitor.name ?? 'Monitor' })

let timer: ReturnType<typeof setInterval>
onMounted(() => { timer = setInterval(refresh, 15_000) })
onBeforeUnmount(() => clearInterval(timer))

const m = computed(() => data.value?.monitor)
const busy = ref(false)

async function setEnabled(enabled: boolean) {
  if (!m.value) return
  busy.value = true
  try {
    // PUT replaces the whole monitor: send every field, or group, position and locations would reset.
    const { id, name, type, intervalSec, timeoutMs, failThreshold, public: isPublic, config, notifiers, group, position, downRule, locations } = m.value
    await $fetch(`/api/monitors/${id}`, {
      method: 'PUT',
      body: {
        name, type, intervalSec, timeoutMs, failThreshold, public: isPublic, config, enabled, notifierIds: notifiers.map(n => n.id),
        group, position, downRule, locations: locations.map(l => ({ workerId: l.workerId, target: l.target })),
      },
    })
    toast.add({ title: enabled ? 'Monitor resumed' : 'Monitor paused', color: 'success' })
    await refresh()
  } catch (e) {
    toast.add({ title: apiError(e).message, color: 'error' })
  } finally {
    busy.value = false
  }
}

const confirmDelete = ref(false)
async function remove() {
  busy.value = true
  try {
    await $fetch(`/api/monitors/${m.value!.id}`, { method: 'DELETE' })
    toast.add({ title: 'Monitor deleted', color: 'success' })
    await navigateTo('/admin')
  } catch (e) {
    toast.add({ title: apiError(e).message, color: 'error' })
    busy.value = false
  }
}

function lasted(from: string | Date, to: string | Date | null) {
  const min = Math.max(1, Math.round(((to ? new Date(to) : new Date()).getTime() - new Date(from).getTime()) / 60_000))
  return min < 60 ? `${min} min` : min < 2880 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.round(min / 1440)} days`
}
</script>

<template>
  <div class="space-y-8">
    <UAlert v-if="error" color="error" variant="subtle" :title="error.statusMessage ?? 'Could not load the monitor'" />

    <template v-else-if="data && m">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="space-y-1">
          <UButton to="/admin" color="neutral" variant="link" icon="i-lucide-arrow-left" class="-ms-2.5 px-2.5">Monitors</UButton>
          <div class="flex flex-wrap items-center gap-3">
            <h1 class="text-xl font-semibold">{{ m.name }}</h1>
            <UBadge :color="STATUS_META[m.status].color" variant="subtle">{{ STATUS_META[m.status].label }}</UBadge>
            <UBadge v-if="m.public" color="neutral" variant="outline" icon="i-lucide-globe">Public</UBadge>
            <UBadge v-if="m.slow" color="warning" variant="subtle" icon="i-lucide-gauge">Slow (over {{ m.slowMs }} ms)</UBadge>
          </div>
          <p class="text-sm text-muted">{{ TYPE_LABELS[m.type as MonitorType] }} · <span class="font-mono">{{ m.target }}</span> · every {{ m.intervalSec }} s</p>
        </div>
        <div v-if="editor" class="flex gap-2">
          <UButton v-if="m.enabled" color="neutral" variant="outline" icon="i-lucide-pause" :loading="busy" @click="setEnabled(false)">Pause</UButton>
          <UButton v-else color="neutral" variant="outline" icon="i-lucide-play" :loading="busy" @click="setEnabled(true)">Resume</UButton>
          <UButton :to="`/admin/monitors/${m.id}/edit`" color="neutral" variant="outline" icon="i-lucide-pencil">Edit</UButton>
          <UButton color="error" variant="ghost" icon="i-lucide-trash-2" aria-label="Delete monitor" @click="confirmDelete = true" />
        </div>
      </div>

      <UAlert v-for="w in data.maintenance" :key="w.id" color="info" variant="subtle" icon="i-lucide-wrench" :title="w.title">
        <template #description>
          <NuxtTime :datetime="w.startsAt" date-style="medium" time-style="short" /> – <NuxtTime :datetime="w.endsAt" date-style="medium" time-style="short" />. No alerts, not counted in uptime.
        </template>
      </UAlert>

      <dl class="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-default bg-(--ui-border) sm:grid-cols-4">
        <div class="bg-default p-4">
          <dt class="text-xs text-muted">Uptime 24 h</dt>
          <dd class="mt-1 text-xl font-semibold tabular-nums">{{ pct(data.stats.uptime24h) }}</dd>
        </div>
        <div class="bg-default p-4">
          <dt class="text-xs text-muted">Uptime 30 days</dt>
          <dd class="mt-1 text-xl font-semibold tabular-nums">{{ pct(data.stats.uptime30d) }}</dd>
        </div>
        <div class="bg-default p-4">
          <dt class="text-xs text-muted">Average latency 24 h</dt>
          <dd class="mt-1 text-xl font-semibold tabular-nums">{{ data.stats.avgLatency24h != null ? `${data.stats.avgLatency24h} ms` : '–' }}</dd>
        </div>
        <div class="bg-default p-4">
          <dt class="text-xs text-muted">Last check</dt>
          <dd class="mt-1 truncate text-sm">{{ m.lastMessage ?? 'Not checked yet' }}</dd>
          <dd v-if="m.lastCheckedAt" class="text-xs text-dimmed"><NuxtTime :datetime="m.lastCheckedAt" relative /></dd>
        </div>
      </dl>

      <section class="space-y-3">
        <h2 class="text-sm font-semibold">Latency, last 24 hours</h2>
        <LatencyChart :points="data.chart" />
      </section>

      <div class="grid gap-8 lg:grid-cols-2">
        <section v-if="m.locations.length > 1 || m.locations[0]?.workerId" class="space-y-3">
          <h2 class="text-sm font-semibold">Locations <span v-if="m.locations.length > 1" class="font-normal text-muted">· down when {{ m.downRule === 'ALL' ? 'all online locations' : 'any location' }} report down</span></h2>
          <ul class="divide-y divide-default rounded-lg border border-default text-sm">
            <li v-for="l in m.locations" :key="l.id" class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
              <span class="size-2.5 shrink-0 rounded-full" :class="STATUS_META[l.status].dot" />
              <span class="font-medium">{{ l.name }}</span>
              <span v-if="l.target" class="font-mono text-xs text-muted">{{ l.target.url ?? [l.target.host, l.target.port].filter(Boolean).join(':') }}</span>
              <span class="ms-auto max-w-72 truncate text-toned">{{ l.lastMessage ?? 'No result yet' }}</span>
              <span class="tabular-nums text-muted">{{ l.lastLatencyMs != null ? `${l.lastLatencyMs} ms` : '–' }}</span>
              <NuxtTime v-if="l.lastCheckedAt" :datetime="l.lastCheckedAt" relative class="text-xs text-dimmed" />
            </li>
          </ul>
        </section>

        <section class="space-y-3">
          <h2 class="text-sm font-semibold">Outages</h2>
          <p v-if="!data.outages.length" class="text-sm text-muted">None recorded.</p>
          <ul v-else class="divide-y divide-default rounded-lg border border-default text-sm">
            <li v-for="o in data.outages" :key="o.id" class="flex items-start justify-between gap-4 px-4 py-2.5">
              <div class="min-w-0">
                <p><NuxtTime :datetime="o.startedAt" date-style="medium" time-style="short" /></p>
                <p class="truncate text-xs text-muted">{{ o.cause ?? 'Check failed' }}</p>
              </div>
              <UBadge v-if="!o.resolvedAt" color="error" variant="subtle">Ongoing · {{ lasted(o.startedAt, null) }}</UBadge>
              <span v-else class="shrink-0 text-muted tabular-nums">{{ lasted(o.startedAt, o.resolvedAt) }}</span>
            </li>
          </ul>
        </section>

        <section class="space-y-3">
          <h2 class="text-sm font-semibold">Recent checks</h2>
          <p v-if="!data.recent.length" class="text-sm text-muted">No checks yet.</p>
          <ul v-else class="divide-y divide-default rounded-lg border border-default text-sm">
            <li v-for="r in data.recent" :key="r.id" class="flex items-center gap-3 px-4 py-2">
              <UIcon :name="r.ok ? 'i-lucide-check' : 'i-lucide-x'" :class="r.ok ? 'text-success' : 'text-error'" class="shrink-0" />
              <span class="min-w-0 flex-1 truncate">{{ r.message }}</span>
              <span class="shrink-0 text-xs text-muted tabular-nums">{{ r.latencyMs != null ? `${r.latencyMs} ms · ` : '' }}<NuxtTime :datetime="r.at" time-style="medium" /></span>
            </li>
          </ul>
        </section>
      </div>

      <p class="text-sm text-muted">
        Alerts:
        <template v-if="m.notifiers.length">{{ m.notifiers.map(n => n.name).join(', ') }}</template>
        <template v-else>none</template>
        · down after {{ m.failThreshold }} failed {{ m.failThreshold === 1 ? 'check' : 'checks' }} in a row
      </p>

      <UModal v-model:open="confirmDelete" :title="`Delete ${m.name}?`" description="Its check history and outages are deleted too. This cannot be undone.">
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton color="neutral" variant="ghost" @click="confirmDelete = false">Cancel</UButton>
            <UButton color="error" :loading="busy" @click="remove">Delete monitor</UButton>
          </div>
        </template>
      </UModal>
    </template>
  </div>
</template>
