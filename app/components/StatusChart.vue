<script setup lang="ts">
/**
 * One series over time (players or response time): area + 2px line in --chart-1, gaps where there's no data,
 * three recessive grid lines, crosshair tooltip on hover and with the arrow keys. Failed buckets are marked
 * along the bottom in the error colour (with a label in the tooltip, never colour alone).
 */
const props = defineProps<{
  points: { t: number, value: number | null, failed?: number, checks?: number }[]
  from: number
  to: number
  bucketMs: number
  label: string
  format: (v: number) => string
  formatTime: (t: number) => string
  failedLabel?: (failed: number, checks: number) => string
}>()

const W = 1000
const H = 160
const max = computed(() => {
  const top = Math.max(1, ...props.points.map(p => p.value ?? 0))
  // A round top so the grid labels are round numbers.
  const step = 10 ** Math.floor(Math.log10(top))
  return Math.ceil((top * 1.1) / step) * step
})
const x = (t: number) => ((t - props.from) / (props.to - props.from)) * W
const y = (v: number) => H - (v / max.value) * H

/** Line and area per run of points with data (a gap breaks the line). */
const runs = computed(() => {
  const out: { line: string, area: string }[] = []
  let run: string[] = []
  const flush = () => {
    if (run.length) {
      const first = run[0]!.split(',')[0]
      const last = run[run.length - 1]!.split(',')[0]
      out.push({ line: run.join(' '), area: `${first},${H} ${run.join(' ')} ${last},${H}` })
    }
    run = []
  }
  for (const p of props.points) {
    if (p.value == null) {
      flush()
      continue
    }
    // Each bucket drawn across its width (its start and end), so a single bucket still shows.
    run.push(`${x(p.t).toFixed(1)},${y(p.value).toFixed(1)}`, `${x(Math.min(props.to, p.t + props.bucketMs)).toFixed(1)},${y(p.value).toFixed(1)}`)
  }
  flush()
  return out
})
const grid = computed(() => [0.5, 1].map(f => ({ v: max.value * f, y: y(max.value * f) })))
const failed = computed(() => props.points.filter(p => p.failed))

const active = ref<number | null>(null)
const box = ref<HTMLElement>()
function onMove(e: PointerEvent) {
  const r = box.value!.getBoundingClientRect()
  const t = props.from + ((e.clientX - r.left) / r.width) * (props.to - props.from)
  let best = 0
  props.points.forEach((p, i) => { if (Math.abs(p.t - t) < Math.abs(props.points[best]!.t - t)) best = i })
  active.value = props.points.length ? best : null
}
function onKey(e: KeyboardEvent) {
  if (!props.points.length) return
  if (e.key === 'ArrowLeft') active.value = Math.max(0, (active.value ?? props.points.length) - 1)
  else if (e.key === 'ArrowRight') active.value = Math.min(props.points.length - 1, (active.value ?? -1) + 1)
  else if (e.key === 'Escape') active.value = null
  else return
  e.preventDefault()
}
const tip = computed(() => {
  const p = active.value == null ? null : props.points[active.value]
  if (!p) return null
  const left = (x(p.t + props.bucketMs / 2) / W) * 100
  return {
    left: Math.min(88, Math.max(12, left)),
    line: left,
    time: props.formatTime(p.t),
    value: p.value == null ? '–' : props.format(p.value),
    failed: p.failed && props.failedLabel ? props.failedLabel(p.failed, p.checks ?? p.failed) : null,
    dotY: p.value == null ? null : (y(p.value) / H) * 100,
  }
})
</script>

<template>
  <div class="space-y-1">
    <p class="text-sm font-medium text-toned">{{ label }}</p>
    <div
      ref="box"
      class="relative h-40 touch-none rounded-md outline-offset-4 focus-visible:outline-2 focus-visible:outline-primary"
      tabindex="0"
      role="img"
      :aria-label="label"
      @pointermove="onMove"
      @pointerleave="active = null"
      @keydown="onKey"
      @blur="active = null"
    >
      <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" class="absolute inset-0 size-full overflow-visible" aria-hidden="true">
        <line v-for="g in grid" :key="g.v" x1="0" :x2="W" :y1="g.y" :y2="g.y" class="stroke-(--ui-border-muted)" stroke-width="1" vector-effect="non-scaling-stroke" />
        <line x1="0" :x2="W" :y1="H" :y2="H" class="stroke-(--ui-border)" stroke-width="1" vector-effect="non-scaling-stroke" />
        <g v-for="(r, i) in runs" :key="i">
          <polygon :points="r.area" fill="var(--chart-1)" fill-opacity="0.12" />
          <polyline :points="r.line" fill="none" stroke="var(--chart-1)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
        </g>
        <rect v-for="p in failed" :key="p.t" :x="x(p.t)" :y="H - 4" :width="Math.max(2, x(p.t + bucketMs) - x(p.t))" height="4" class="fill-error" />
      </svg>
      <span v-for="g in grid" :key="g.v" class="pointer-events-none absolute end-0 -translate-y-full pb-0.5 text-xs tabular-nums text-dimmed" :style="{ top: `${(g.y / H) * 100}%` }">{{ format(g.v) }}</span>
      <template v-if="tip">
        <span class="pointer-events-none absolute inset-y-0 w-px bg-(--ui-border-accented)" :style="{ left: `${tip.line}%` }" />
        <span v-if="tip.dotY != null" class="pointer-events-none absolute size-2.5 -translate-1/2 rounded-full border-2 border-(--ui-bg-elevated) bg-(--chart-1)" :style="{ left: `${tip.line}%`, top: `${tip.dotY}%` }" />
        <div class="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md border border-default bg-elevated px-2.5 py-1.5 text-xs shadow-sm" :style="{ left: `${tip.left}%` }">
          <p class="text-muted">{{ tip.time }}</p>
          <p class="font-semibold tabular-nums">{{ tip.value }}</p>
          <p v-if="tip.failed" class="text-error">{{ tip.failed }}</p>
        </div>
      </template>
    </div>
  </div>
</template>
