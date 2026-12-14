<script setup lang="ts">
/**
 * One series over time (players or response time): smooth line + soft area in --chart-1, gaps where there's no
 * data, recessive grid lines with their labels in a gutter right of the plot, crosshair tooltip on hover and with
 * the arrow keys. Failed buckets are marked along the bottom in the error colour (with a label in the tooltip,
 * never colour alone). `smooth` replaces each value with the median of it and its neighbours, so a lone spike
 * bucket is flattened while a sustained rise still shows.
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
  smooth?: boolean
}>()

const W = 1000
const H = 160

/** Buckets further apart than this are a gap in the line (a few empty buckets are just a slow check interval). */
const GAP_BUCKETS = 3

/** Indices of points with data, split into runs wherever the data has a gap. */
const groups = computed(() => {
  const out: number[][] = []
  let lastT = -Infinity
  props.points.forEach((p, i) => {
    if (p.value == null) return void (lastT = -Infinity)
    if (p.t - lastT > props.bucketMs * GAP_BUCKETS || !out.length) out.push([])
    out[out.length - 1]!.push(i)
    lastT = p.t
  })
  return out
})

/** With `smooth`: each value becomes the median of 3 neighbouring buckets in its run (window shifted at the ends). */
const shown = computed(() => {
  if (!props.smooth) return props.points
  const out = [...props.points]
  for (const g of groups.value) {
    if (g.length < 3) continue
    g.forEach((idx, k) => {
      const s = Math.min(Math.max(0, k - 1), g.length - 3)
      const [, mid] = g.slice(s, s + 3).map(j => props.points[j]!.value!).sort((a, b) => a - b)
      out[idx] = { ...props.points[idx]!, value: mid! }
    })
  }
  return out
})

const max = computed(() => {
  const top = Math.max(1, ...shown.value.map(p => p.value ?? 0))
  // A round top so the grid labels are round numbers.
  const step = 10 ** Math.floor(Math.log10(top))
  return Math.ceil((top * 1.1) / step) * step
})
const x = (t: number) => ((t - props.from) / (props.to - props.from)) * W
const y = (v: number) => H - (v / max.value) * H
const mid = (t: number) => Math.min(props.to, t + props.bucketMs / 2)

/** Smooth path through bucket centres (quadratic curves through the midpoints: never overshoots the data). */
function curve(pts: [number, number][]) {
  if (pts.length === 1) {
    // A lone bucket is drawn across its width so it still shows.
    const [px, py] = pts[0]!
    const half = (x(props.from + props.bucketMs) - x(props.from)) / 2
    pts = [[px - half, py], [px + half, py]]
  }
  const f = (p: [number, number]) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`
  let d = `M${f(pts[0]!)}`
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i]!
    const b = pts[i + 1]!
    d += ` Q${f(a)} ${f([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])}`
  }
  d += ` L${f(pts[pts.length - 1]!)}`
  return { line: d, area: `${d} L${pts[pts.length - 1]![0].toFixed(1)},${H} L${pts[0]![0].toFixed(1)},${H} Z` }
}

/** Line and area per run of buckets with data. */
const runs = computed(() => groups.value.map(g => curve(g.map(i => {
  const p = shown.value[i]!
  return [x(mid(p.t)), y(p.value!)] as [number, number]
}))))
const grid = computed(() => [0.5, 1].map(f => ({ v: max.value * f, y: y(max.value * f) })))
const failed = computed(() => props.points.filter(p => p.failed))

const active = ref<number | null>(null)
const box = ref<HTMLElement>()
function onMove(e: PointerEvent) {
  const r = box.value!.getBoundingClientRect()
  const t = props.from + ((e.clientX - r.left) / r.width) * (props.to - props.from)
  let best = 0
  props.points.forEach((p, i) => { if (Math.abs(mid(p.t) - t) < Math.abs(mid(props.points[best]!.t) - t)) best = i })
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
  const p = active.value == null ? null : shown.value[active.value]
  if (!p) return null
  const left = (x(mid(p.t)) / W) * 100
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
  <div class="space-y-2">
    <p class="text-sm font-medium text-toned">{{ label }}</p>
    <div class="flex h-40 gap-2">
      <div
        ref="box"
        class="relative min-w-0 flex-1 touch-none rounded-md outline-offset-4 focus-visible:outline-2 focus-visible:outline-primary"
        tabindex="0"
        role="img"
        :aria-label="label"
        @pointermove="onMove"
        @pointerleave="active = null"
        @keydown="onKey"
        @blur="active = null"
      >
        <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" class="absolute inset-0 size-full overflow-visible" aria-hidden="true">
          <line v-for="g in grid" :key="g.v" x1="0" :x2="W" :y1="g.y" :y2="g.y" class="stroke-(--ui-border-muted)" stroke-width="1" stroke-dasharray="3 4" vector-effect="non-scaling-stroke" />
          <line x1="0" :x2="W" :y1="H" :y2="H" class="stroke-(--ui-border)" stroke-width="1" vector-effect="non-scaling-stroke" />
          <g v-for="(r, i) in runs" :key="i">
            <path :d="r.area" fill="var(--chart-1)" fill-opacity="0.12" />
            <path :d="r.line" fill="none" stroke="var(--chart-1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />
          </g>
          <rect v-for="p in failed" :key="p.t" :x="x(p.t)" :y="H - 4" :width="Math.max(2, x(p.t + bucketMs) - x(p.t))" height="4" class="fill-error" />
        </svg>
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
      <div class="relative w-12 shrink-0" aria-hidden="true">
        <span v-for="g in grid" :key="g.v" class="absolute start-0 -translate-y-1/2 text-xs tabular-nums text-dimmed" :style="{ top: `${(g.y / H) * 100}%` }">{{ format(g.v) }}</span>
      </div>
    </div>
  </div>
</template>
