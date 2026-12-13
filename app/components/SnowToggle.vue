<script setup lang="ts">
// null = no choice yet: snow on unless the OS asks for reduced motion.
const pref = useCookie<boolean | null>('snow', { default: () => null, maxAge: 60 * 60 * 24 * 365 })
const enabled = ref(pref.value ?? false)
const canvas = ref<HTMLCanvasElement>()
const colorMode = useColorMode()
let stop: (() => void) | undefined

function apply(on: boolean) {
  stop?.()
  stop = undefined
  if (on) nextTick(() => { if (canvas.value) stop = snow(canvas.value) })
}

onMounted(() => {
  if (pref.value === null) enabled.value = !matchMedia('(prefers-reduced-motion: reduce)').matches
  apply(enabled.value)
})
watch(enabled, apply)
onBeforeUnmount(() => stop?.())

function toggle() {
  enabled.value = !enabled.value
  pref.value = enabled.value
}

function snow(el: HTMLCanvasElement) {
  const ctx = el.getContext('2d')!
  let w = 0
  let h = 0
  const resize = () => {
    const dpr = devicePixelRatio || 1
    w = innerWidth
    h = innerHeight
    el.width = w * dpr
    el.height = h * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  resize()
  addEventListener('resize', resize)

  const flakes = Array.from({ length: Math.min(150, Math.round((w * h) / 12000)) }, () => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: 1 + Math.random() * 2.5,
    vy: 0.4 + Math.random(),
    phase: Math.random() * Math.PI * 2,
  }))

  let raf = 0
  let last = performance.now()
  const frame = (t: number) => {
    const dt = Math.min((t - last) / 16.67, 3) // frame-rate independent, capped after tab switches
    last = t
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = colorMode.value === 'dark' ? 'rgba(255,255,255,0.85)' : 'rgba(148,163,184,0.7)'
    ctx.beginPath()
    for (const f of flakes) {
      f.y += f.vy * dt
      f.phase += 0.01 * dt
      f.x += Math.sin(f.phase) * 0.5 * dt
      if (f.y > h + 5) {
        f.y = -5
        f.x = Math.random() * w
      }
      ctx.moveTo(f.x + f.r, f.y)
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
    }
    ctx.fill()
    raf = requestAnimationFrame(frame)
  }
  raf = requestAnimationFrame(frame)

  return () => {
    cancelAnimationFrame(raf)
    removeEventListener('resize', resize)
    ctx.clearRect(0, 0, w, h)
  }
}
</script>

<template>
  <canvas v-show="enabled" ref="canvas" aria-hidden="true" class="pointer-events-none fixed inset-0 z-40" />
  <UButton
    icon="i-lucide-snowflake"
    :color="enabled ? 'primary' : 'neutral'"
    :variant="enabled ? 'solid' : 'outline'"
    size="lg"
    class="fixed bottom-4 right-4 z-50 rounded-full shadow-lg"
    :aria-pressed="enabled"
    :aria-label="enabled ? 'Turn snow off' : 'Turn snow on'"
    @click="toggle"
  />
</template>
