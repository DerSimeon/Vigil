<script setup lang="ts">
import { groupMonitors } from '../../../shared/status-view'

definePageMeta({ layout: 'admin' })
useSeoMeta({ title: 'Monitors' })

const editor = useEditor()
const { data: monitors, refresh } = await useFetch('/api/monitors', { default: () => [] })

let timer: ReturnType<typeof setInterval>
onMounted(() => { timer = setInterval(refresh, 15_000) })
onBeforeUnmount(() => clearInterval(timer))

const sections = computed(() => groupMonitors(monitors.value))
const counts = computed(() => ({
  down: monitors.value.filter(m => m.status === 'DOWN').length,
  pending: monitors.value.filter(m => m.status === 'PENDING').length,
}))
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-xl font-semibold">Monitors</h1>
        <p v-if="monitors.length" class="text-sm text-muted">
          {{ monitors.length }} monitors<template v-if="counts.down"> · <span class="text-error">{{ counts.down }} down</span></template><template v-if="counts.pending"> · <span class="text-warning">{{ counts.pending }} pending</span></template>
        </p>
      </div>
      <UButton v-if="editor && monitors.length" to="/admin/monitors/new" icon="i-lucide-plus">New monitor</UButton>
    </div>

    <UEmpty
      v-if="!monitors.length"
      icon="i-lucide-activity"
      title="No monitors yet"
      :description="editor ? 'Add your first HTTP, SSL, Postgres, Minecraft, TCP, UDP or ping check.' : 'An editor has not added any monitors yet.'"
      :actions="editor ? [{ label: 'New monitor', icon: 'i-lucide-plus', to: '/admin/monitors/new' }] : []"
    />

    <div v-else class="overflow-x-auto rounded-lg border border-default">
      <table class="w-full text-sm">
        <thead class="bg-elevated/50 text-left text-xs text-muted">
          <tr>
            <th class="px-4 py-2.5 font-medium">Monitor</th>
            <th class="px-4 py-2.5 font-medium max-md:hidden">Last check</th>
            <th class="px-4 py-2.5 text-right font-medium max-sm:hidden">Latency</th>
            <th class="px-4 py-2.5 text-right font-medium">24 h</th>
            <th class="px-4 py-2.5 text-right font-medium max-sm:hidden">30 d</th>
          </tr>
        </thead>
        <tbody v-for="sec in sections" :key="sec.group ?? ''" class="divide-y divide-default border-t border-default">
          <tr v-if="sec.group">
            <th colspan="5" class="bg-elevated/30 px-4 py-2 text-left text-xs font-semibold text-muted">{{ sec.group }}</th>
          </tr>
          <tr v-for="m in sec.monitors" :key="m.id" class="relative hover:bg-elevated/40">
            <td class="px-4 py-3">
              <div class="flex items-center gap-3">
                <span class="size-2.5 shrink-0 rounded-full" :class="m.stale ? STATUS_META.UNKNOWN.dot : [STATUS_META[m.status].dot, { 'animate-pulse': m.status === 'DOWN' }]" />
                <div class="min-w-0">
                  <NuxtLink :to="`/admin/monitors/${m.id}`" class="font-medium after:absolute after:inset-0">{{ m.name }}</NuxtLink>
                  <p class="truncate font-mono text-xs text-muted">{{ m.target }}<span v-if="m.locations.some(l => l.workerId)" class="font-sans"> · via {{ m.locations.map(l => l.name).join(' + ') }}</span></p>
                </div>
                <UBadge v-if="m.inMaintenance" color="info" variant="subtle" size="sm">Maintenance</UBadge>
                <UBadge v-else-if="m.stale" color="neutral" variant="subtle" size="sm">No data</UBadge>
                <UBadge v-else-if="m.status !== 'UP'" :color="STATUS_META[m.status].color" variant="subtle" size="sm">{{ STATUS_META[m.status].label }}</UBadge>
                <UIcon v-if="m.public" name="i-lucide-globe" class="size-3.5 shrink-0 text-dimmed" aria-label="On the public status page" />
              </div>
            </td>
            <td class="px-4 py-3 max-md:hidden">
              <p class="max-w-64 truncate text-toned">{{ m.lastMessage ?? '–' }}</p>
              <NuxtTime v-if="m.lastCheckedAt" :datetime="m.lastCheckedAt" relative class="text-xs text-dimmed" />
            </td>
            <td class="px-4 py-3 text-right tabular-nums max-sm:hidden">{{ m.lastLatencyMs != null ? `${m.lastLatencyMs} ms` : '–' }}</td>
            <td class="px-4 py-3 text-right tabular-nums">{{ pct(m.uptime24h) }}</td>
            <td class="px-4 py-3 text-right tabular-nums max-sm:hidden">{{ pct(m.uptime30d) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
