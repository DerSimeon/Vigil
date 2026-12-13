<script setup lang="ts">
import type { MonitorType } from '../../../../../shared/monitor-config'

definePageMeta({ layout: 'admin', middleware: 'editor' })
const route = useRoute()
const { data, error } = await useFetch(`/api/monitors/${route.params.id}` as '/api/monitors/:id')
useSeoMeta({ title: () => `Edit ${data.value?.monitor.name ?? 'monitor'}` })
</script>

<template>
  <div class="max-w-3xl space-y-6">
    <UAlert v-if="error" color="error" variant="subtle" :title="error.statusMessage ?? 'Could not load the monitor'" />
    <template v-else-if="data">
      <h1 class="text-xl font-semibold">Edit {{ data.monitor.name }}</h1>
      <MonitorForm :monitor="{ ...data.monitor, type: data.monitor.type as MonitorType, config: data.monitor.config as Record<string, unknown> }" />
    </template>
  </div>
</template>
