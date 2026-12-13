<script setup lang="ts">
/** 24 h latency line (5-minute averages) with failed buckets marked along the bottom. */
const props = defineProps<{ points: { t: number, avg: number | null, checks: number, failed: number }[] }>()

const H = 100
const max = computed(() => Math.max(10, ...props.points.map(p => p.avg ?? 0)) * 1.15)
const y = (v: number) => H - (v / max.value) * H

/** Step line: each bucket spans its own width (so a lone bucket is visible), broken where there's no data. */
const d = computed(() => {
  let out = ''
  let pen = false
  props.points.forEach((p, i) => {
    if (p.avg == null) return (pen = false)
    const v = y(p.avg).toFixed(1)
    out += `${pen ? 'L' : 'M'}${i},${v}L${i + 1},${v}`
    pen = true
  })
  return out
})

const avg = computed(() => {
  const v = props.points.filter(p => p.avg != null).map(p => p.avg!)
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null
})
const failedBuckets = computed(() => props.points.filter(p => p.failed > 0).length)
const label = (p: { t: number, avg: number | null, checks: number, failed: number }) =>
  `${new Date(p.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}: ${p.avg != null ? `${p.avg} ms` : 'no data'}${p.failed ? `, ${p.failed}/${p.checks} failed` : ''}`
</script>

<template>
  <figure class="space-y-1">
    <div class="flex justify-between text-xs text-dimmed tabular-nums">
      <span>{{ Math.round(max) }} ms</span>
      <span v-if="failedBuckets" class="text-error">{{ failedBuckets }} × 5 min with failures</span>
    </div>
    <svg
      :viewBox="`0 0 ${points.length} ${H}`"
      preserveAspectRatio="none"
      class="h-40 w-full overflow-visible"
      role="img"
      :aria-label="avg != null ? `Latency over the last 24 hours, average ${avg} ms` : 'No latency data in the last 24 hours'"
    >
      <line x1="0" :x2="points.length" :y1="H" :y2="H" class="stroke-(--ui-border)" vector-effect="non-scaling-stroke" />
      <path :d="d" fill="none" class="stroke-(--ui-primary)" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
      <g v-for="(p, i) in points" :key="p.t">
        <rect v-if="p.failed" :x="i" :y="H - 4" width="1" height="4" class="fill-(--ui-error)" />
        <rect :x="i" y="0" width="1" :height="H" fill="transparent"><title>{{ label(p) }}</title></rect>
      </g>
    </svg>
    <figcaption class="flex justify-between text-xs text-dimmed">
      <span>24 h ago</span>
      <span>now</span>
    </figcaption>
  </figure>
</template>
