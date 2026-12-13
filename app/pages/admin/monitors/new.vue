<script setup lang="ts">
definePageMeta({ layout: 'admin', middleware: 'editor' })
useSeoMeta({ title: 'New monitor' })
</script>

<template>
  <div class="max-w-3xl space-y-6">
    <h1 class="text-xl font-semibold">New monitor</h1>
    <MonitorForm />
  </div>
</template>
