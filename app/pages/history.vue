<script setup lang="ts">
/** Public history, one month at a time: incidents with their updates, maintenance, outages and slow periods. */
const brand = useBrand()
const { t, tr, lang } = useI18n()
const route = useRoute()
const month = computed(() => (typeof route.query.month === 'string' ? route.query.month : undefined))
const { data } = await useFetch('/api/history', { query: { month } })
useSeoMeta({ title: () => t('history.title') })

const monthName = computed(() => {
  if (!data.value) return ''
  const [y, m] = data.value.month.split('-').map(Number) as [number, number]
  return new Intl.DateTimeFormat(lang.value, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)))
})
const dateTime = (d: string | Date) => new Intl.DateTimeFormat(lang.value, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(d))
const minutes = (a: string | Date, b: string | Date | null) => Math.max(1, Math.round(((b ? new Date(b).getTime() : Date.now()) - new Date(a).getTime()) / 60_000))

const checks = computed(() => [
  ...(data.value?.outages ?? []).map(o => ({ ...o, kind: 'down' as const, peakMs: null as number | null })),
  ...(data.value?.slowPeriods ?? []).map(p => ({ ...p, kind: 'slow' as const })),
].sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()))
const empty = computed(() => !data.value?.incidents.length && !data.value?.maintenance.length && !checks.value.length)
</script>

<template>
  <div class="mx-auto min-h-dvh max-w-3xl space-y-8 px-4 py-8">
    <header class="flex flex-wrap items-center justify-between gap-4">
      <NuxtLink to="/" class="flex items-center gap-3">
        <img v-if="brand.files.logo" :src="brand.files.logo" alt="" class="size-9">
        <span class="font-display text-lg font-bold">{{ brand.name }}</span>
      </NuxtLink>
      <div class="flex items-center gap-1">
        <LangSwitch />
        <UButton to="/" color="neutral" variant="ghost" size="sm" icon="i-lucide-arrow-left">{{ t('history.back') }}</UButton>
      </div>
    </header>

    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p class="text-sm font-semibold uppercase tracking-wider text-primary">{{ t('history.title') }}</p>
        <h1 class="mt-1 text-4xl font-bold">{{ monthName }}</h1>
      </div>
      <nav :aria-label="t('history.months')" class="flex gap-2">
        <UButton :to="data?.prev ? { query: { month: data.prev } } : undefined" :disabled="!data?.prev" color="neutral" variant="outline" icon="i-lucide-chevron-left" :aria-label="t('history.prev')" />
        <UButton :to="data?.next ? { query: { month: data.next } } : undefined" :disabled="!data?.next" color="neutral" variant="outline" icon="i-lucide-chevron-right" :aria-label="t('history.next')" />
      </nav>
    </div>

    <p v-if="empty" class="rounded-2xl border border-default bg-elevated p-6 text-muted">{{ t('history.empty') }}</p>

    <section v-if="data?.incidents.length" class="space-y-3">
      <h2 class="text-xl font-semibold">{{ t('history.incidents') }}</h2>
      <article v-for="i in data.incidents" :id="`incident-${i.id}`" :key="i.id" class="space-y-3 rounded-2xl border border-default bg-elevated p-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <h3 class="text-lg font-semibold">{{ i.title }}</h3>
          <UBadge :color="i.resolvedAt ? 'success' : 'warning'" variant="subtle">{{ t(`incident.state.${i.state}`) }}</UBadge>
        </div>
        <p class="text-sm text-muted">
          {{ dateTime(i.createdAt) }}<template v-if="i.resolvedAt"> · {{ t('history.lasted', { minutes: minutes(i.createdAt, i.resolvedAt) }) }}</template>
          <template v-if="i.monitors.length"> · {{ t('incident.affects', { names: i.monitors.map(m => tr(m).name).join(', ') }) }}</template>
        </p>
        <ol class="space-y-3 border-s border-default ps-4">
          <li v-for="u in i.updates" :key="u.id">
            <p class="text-sm"><span class="font-medium">{{ t(`incident.state.${u.state}`) }}</span> · <span class="text-muted">{{ dateTime(u.createdAt) }}</span></p>
            <p class="whitespace-pre-line text-toned">{{ u.message }}</p>
          </li>
        </ol>
      </article>
    </section>

    <section v-if="data?.maintenance.length" class="space-y-3">
      <h2 class="text-xl font-semibold">{{ t('history.maintenance') }}</h2>
      <ul class="divide-y divide-default rounded-2xl border border-default bg-elevated">
        <li v-for="m in data.maintenance" :key="m.id" class="space-y-1 p-5">
          <p class="font-semibold">{{ m.title }}</p>
          <p class="text-sm text-muted">{{ dateTime(m.startsAt) }} – {{ dateTime(m.endsAt) }}<template v-if="m.monitors.length"> · {{ m.monitors.map(x => tr(x).name).join(', ') }}</template></p>
          <p v-if="m.description" class="whitespace-pre-line text-sm text-toned">{{ m.description }}</p>
        </li>
      </ul>
    </section>

    <section v-if="checks.length" class="space-y-3">
      <h2 class="text-xl font-semibold">{{ t('history.checks') }}</h2>
      <ul class="divide-y divide-default rounded-2xl border border-default bg-elevated">
        <li v-for="c in checks" :key="c.id" class="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
          <span>
            <span class="font-semibold" :class="c.kind === 'down' ? 'text-error' : 'text-warning'">{{ t(c.kind === 'down' ? 'feed.down' : 'feed.slow', { name: tr(c.monitor).name }) }}</span>
            <span v-if="c.peakMs" class="text-muted"> · {{ t('history.peak', { ms: c.peakMs }) }}</span>
          </span>
          <span class="tabular-nums text-muted">{{ dateTime(c.startedAt) }} · {{ c.resolvedAt ? t('history.lasted', { minutes: minutes(c.startedAt, c.resolvedAt) }) : t('feed.ongoing') }}</span>
        </li>
      </ul>
    </section>
  </div>
</template>
